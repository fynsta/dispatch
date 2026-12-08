import * as log from '../log.ts'
import { t, tn } from '../text/words.ts'
import { accountName } from '../accounts/names.ts'
import { knownFolders, listFolders } from './folders.ts'
import { nameParts } from '../text/filenames.ts'
import { about, opened, withConnection, type MailAccount } from './imap.ts'
import type { FileMessage } from './mailfiles.ts'

export async function importInto(account: MailAccount, path: string, messages: AsyncIterable<FileMessage>, { onProgress, name }: { onProgress?: (imported: number) => void; name?: string } = {}) {
  const counts = { imported: 0, skipped: 0, failed: 0 }
  const into: Map<string, number> = new Map()
  let archive: string | undefined
  const target = (await knownFolders(account)).find((f) => f.path === path)
  const own = Boolean(target && !target.role)
  await withConnection(account, async (client) => {
    const list = await client.list()
    const there = new Set(list.map((f) => f.path))
    const delimiter = list.find((f) => f.path === path)?.delimiter ?? list.find((f) => f.delimiter)?.delimiter ?? '/'
    const clean = (folder: string) => folder.replaceAll(delimiter, ' ').trim() || 'Folder'
    const stem = clean(nameParts(String(name ?? '')).stem || 'Imported mail')
    const folderOf = (m: FileMessage) => {
      if (!m.folders) return path
      archive ??= own ? `${path}${delimiter}${stem}` : stem
      return [archive, ...m.folders.map(clean)].join(delimiter)
    }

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
    const have: Map<string, Set<string>> = new Map()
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
      if (archive && !have.has(archive)) await known(archive)
      const ids = await known(folder)
      if (m.messageId && ids.has(m.messageId)) {
        counts.skipped++
        continue
      }
      try {
        const flags = [m.seen && '\\Seen', m.flagged && '\\Flagged'].filter((f) => typeof f === 'string')
        if (!(await client.append(folder, m.raw, flags, m.date))) throw new Error(t('The server refused it.'))
        if (m.messageId) ids.add(m.messageId)
        into.set(folder, (into.get(folder) ?? 0) + 1)
        counts.imported++
        onProgress?.(counts.imported)
      } catch (error) {
        if (!client.usable) throw Object.assign(new Error(tn(counts.imported, '{n} message was imported before {account} could no longer be reached.', '{n} messages were imported before {account} could no longer be reached.', { account: accountName(account) })), counts)
        counts.failed++
        log.warn('import: a message was refused', { ...about(account), error })
      }
    }
  })
  if (archive) await listFolders(account).catch((error) => log.warn('import: could not list the folders again', { ...about(account), error }))
  log.info('import: done', { ...about(account), ...counts, archive: Boolean(archive) })
  const most = [...into].reduce((a, b) => (b[1] > a[1] ? b : a), ([archive, 0] as [string | undefined, number]))[0]
  return archive ? { ...counts, folder: archive, shown: most } : counts
}
