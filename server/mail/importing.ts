import * as log from '../log.ts'
import { t } from '../text/words.ts'
import { accountName } from '../accounts/names.ts'
import { folders, knownFolders } from './folders.ts'
import { nameParts } from '../text/filenames.ts'
import { about, opened, withConnection, type MailAccount } from './imap.ts'
import type { FileMessage } from './mailfiles.ts'

/**
 * Imports mail from files (read by mailfiles.ts) into `path`: each message keeps its read and flagged state and its
 * sent date, and a message whose Message-ID the folder already has is skipped, so re-importing a file adds only new
 * mail. Uses a dedicated connection, like `sources`. `onProgress(imported)` is called per message. A message the server
 * refuses is counted in `failed`; a lost connection ends the import and reports how far it got.
 *
 * Messages with `folders` (from Outlook archives) go into a folder named after the file (`name`), with the archive's
 * folders recreated inside it: under `path` if that is a user's own folder, otherwise at the top level, since folders
 * can't go in Inbox, Sent and the other special folders. An existing folder of that name is reused. Returns its path as
 * `folder` and, as `shown`, the folder inside it that received the most mail.
 */
export async function importInto(account: MailAccount, path: string, messages: AsyncIterable<FileMessage>, { onProgress, name }: { onProgress?: (imported: number) => void; name?: string } = {}) {
  const counts = { imported: 0, skipped: 0, failed: 0 }
  const into: Map<string, number> = new Map() // folder → number of messages imported
  let archive: string | undefined
  const target = (await knownFolders(account)).find((f) => f.path === path)
  const own = Boolean(target && !target.role)
  await withConnection(account, async (client) => {
    const list = await client.list()
    const there = new Set(list.map((f) => f.path))
    const delimiter = list.find((f) => f.path === path)?.delimiter ?? list.find((f) => f.delimiter)?.delimiter ?? '/'
    // A folder name can't contain the delimiter, which would split it into two folders.
    const clean = (folder: string) => folder.replaceAll(delimiter, ' ').trim() || 'Folder'
    const stem = clean(nameParts(String(name ?? '')).stem || 'Imported mail')
    const folderOf = (m: FileMessage) => {
      if (!m.folders) return path
      archive ??= own ? `${path}${delimiter}${stem}` : stem
      return [archive, ...m.folders.map(clean)].join(delimiter)
    }

    // Create each folder and its ancestors, which a server may otherwise leave as names that only hold folders.
    const made = async (folder: string) => {
      const parts = folder.split(delimiter)
      for (let i = archive ? archive.split(delimiter).length : parts.length; i <= parts.length; i++) {
        const path = parts.slice(0, i).join(delimiter)
        if (there.has(path) && !list.find((f) => f.path === path)?.flags.has('\\Noselect')) continue
        await client.mailboxCreate(path).catch((error: { responseText?: string; serverResponseCode?: string }) => {
          if (!/exist/i.test(`${error.responseText ?? ''} ${error.serverResponseCode ?? ''}`)) throw error
        })
        there.add(path)
      }
    }
    const have: Map<string, Set<string>> = new Map() // folder → its Message-IDs
    const known = async (folder: string) => {
      if (have.has(folder)) return (have.get(folder) as Set<string>)
      const ids: Set<string> = new Set()
      if (!there.has(folder) || list.find((f) => f.path === folder)?.flags.has('\\Noselect')) {
        await made(folder)
      } else {
        await client.mailboxOpen(folder, { readOnly: true })
        if (opened(client).exists) for await (const m of client.fetch('1:*', { envelope: true })) if (m.envelope?.messageId) ids.add(m.envelope.messageId)
        await client.mailboxClose()
      }
      have.set(folder, ids)
      return ids
    }

    for await (const m of messages) {
      const folder = folderOf(m)
      // The archive's folder is shown even when none of the mail is at its top level.
      if (archive && !have.has(archive)) await known(archive)
      const ids = await known(folder)
      if (m.messageId && ids.has(m.messageId)) {
        counts.skipped++
        continue
      }
      try {
        const flags = [m.seen && '\\Seen', m.flagged && '\\Flagged'].filter((f) => typeof f === 'string')
        if (!(await client.append(folder, m.raw, flags, m.date))) throw new Error(t('The server did not take it.'))
        if (m.messageId) ids.add(m.messageId)
        into.set(folder, (into.get(folder) ?? 0) + 1)
        counts.imported++
        onProgress?.(counts.imported)
      } catch (error) {
        if (!client.usable) throw Object.assign(new Error(t('{n} messages were imported before {account} could no longer be reached.', { n: counts.imported, account: accountName(account) })), counts)
        counts.failed++
        log.warn('import: a message was refused', { ...about(account), error })
      }
    }
  })
  // The created folders appear once the folder list is fetched again.
  if (archive) await folders(account).catch((error) => log.warn('import: could not list the folders again', { ...about(account), error }))
  log.info('import: done', { ...about(account), ...counts, archive: Boolean(archive) })
  // Show the folder that took the most mail, since the archive's own folder may hold only folders.
  const most = [...into].reduce((a, b) => (b[1] > a[1] ? b : a), ([archive, 0] as [string | undefined, number]))[0]
  return archive ? { ...counts, folder: archive, shown: most } : counts
}
