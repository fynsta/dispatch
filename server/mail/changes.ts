import * as cache from './cache.ts'
import * as cached from './cacheReading.ts'
import * as log from '../log.ts'
import { anyOf } from './criteria.ts'
import { t } from '../text/words.ts'
import { SNOOZED, destinationFor, folderFor, folders, noFolder, roleOf } from './folders.ts'
import { about, imap, inMailbox, opened, pack, withConnection, type MailAccount } from './imap.ts'
import { providerOf } from './providers.ts'
import type { ImapFlow, SearchObject } from 'imapflow'
import type { FileMessage } from './mailfiles.ts'
import type { Moved } from '../api/mail.js'
import { inConversation } from './finding.ts'
import * as cacheGmail from './cacheGmail.ts'
import * as cachePages from './cachePages.ts'

export type Moving = { uid?: number | null; messageId?: string | null }

/** The server's own explanation for a failed command in place of ImapFlow's generic "Command failed"; the original error if the server said nothing more. */
export function failedWhy(account: MailAccount, error: Error & { code?: string; responseText?: string }) {
  const who = providerOf(account).host ?? account.imap?.host
  const said = String(error.responseText ?? '')
    .replace(/\[[A-Z-]+\]\s*|\s*\((?:Failure|Success)\)\s*$/g, '')
    .trim()
  const words = (text: string) => Object.assign(new Error(text), { code: error.code })
  if (/too many simultaneous connections/i.test(said))
    return words(t('{host} has too many connections open for {account} just now, from Dispatch and the other apps and devices that read it. Try again in a few minutes.', { host: who, account: account.email }))
  if (/temporary|try again later/i.test(said)) return words(t('{host} has a passing problem and didn’t send this message. Try again in a few minutes.', { host: who }))
  if (error.code === 'NoConnection') return words(t('{host} broke off the connection before it sent this message. Try again in a moment.', { host: who }))
  if (said) return words(t('{host} wouldn’t send this message: “{said}.”', { host: who, said: said.replace(/[.\s]+$/, '') }))
  return error
}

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
  await withConnection(account, async (client) => {
    const list = await client.list()
    const there = new Set(list.map((f) => f.path))
    const delimiter = list.find((f) => f.path === path)?.delimiter ?? list.find((f) => f.delimiter)?.delimiter ?? '/'
    const shown = list.find((f) => f.path === path)
    const own = shown && !shown.specialUse && shown.path.toUpperCase() !== 'INBOX' && !SNOOZED.includes(shown.name)
    // A folder name can't contain the delimiter, which would split it into two folders.
    const clean = (folder: string) => folder.replaceAll(delimiter, ' ').trim() || 'Folder'
    const stem = clean(String(name ?? '').replace(/\.[^.]*$/, '') || 'Imported mail')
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
        if (!client.usable) throw Object.assign(new Error(t('{n} messages were imported before {account} could no longer be reached.', { n: counts.imported, account: account.email })), counts)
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

/** Refreshes this connection's view of `path`; a message that the watcher connection saw arrive isn't visible here until then. */
export const refresh = (account: MailAccount, path: string) => inMailbox(account, path, (client) => client.noop())

export async function setFlag(account: MailAccount, path: string, uids: number[], flag: string, value: boolean) {
  await inMailbox(account, path, async (client) => {
    await toldOf(account, client, path, uids)
    return answered(client, await (value ? client.messageFlagsAdd(pack(uids), [flag], { uid: true }) : client.messageFlagsRemove(pack(uids), [flag], { uid: true })))
  })
  cache.setFlag(account.id, path, uids.map(Number), flag, value)
}

/**
 * Moves `messages` ({ uid, messageId }) to the folder with role `to.role`, or to `to.path`; messages moved from Trash or
 * Spam are deleted permanently. Returns what `restore` needs to move them back, or null when they can't come back.
 */
export async function move(account: MailAccount, path: string, messages: { uid: number; messageId?: string | null }[], to: { role?: string; path?: string }): Promise<Moved | null> {
  // On Gmail, Done removes the Inbox label wherever it is done from: moving out of a label's folder would remove that
  // label instead (and out of Starred the star), leaving the mail in the inbox. So the inbox copies are the ones moved,
  // found by their Gmail IDs (or Message-IDs where the cache has none); if there are none, the mail is already done.
  if (isGmailDone(account, path, to) && (await roleOf(account, path)) !== 'snoozed') {
    const inInbox = await inMailbox(account, 'INBOX', async (client) =>
      (await Promise.all(messages.map(async (m) => ({ uid: await uidOf(client, m.messageId, gmailIdOf(account, m, path)), messageId: m.messageId })))).filter((m) => m.uid),
    )
    return inInbox.length ? move(account, 'INBOX', (inInbox as { uid: number, messageId?: string | null }[]), to) : null
  }
  // Gmail has no Archive folder: moving to All Mail removes the Inbox label, which is how Gmail archives.
  const role = (to.role as string)
  const destination = to.path ?? (await destinationFor(account, path, role))
  if (!destination) throw noFolder(account, role)
  const uids = pack(messages.map((m) => m.uid))
  return inMailbox(account, path, async (client) => {
    await toldOf(account, client, path, messages.map((m) => m.uid))
    if (destination === path) {
      if (to.role === 'trash') {
        await expunge(client, messages.map((m) => m.uid))
        cache.remove(account.id, path, messages.map((m) => m.uid))
      }
      return null
    }
    const { uidMap } = await moveOn(client, uids, destination)
    // Hosts without UIDPLUS don't report where the messages went; restore then finds them by Message-ID.
    const moved = messages.map((m) => ({ was: m.uid, uid: uidMap?.get(m.uid), messageId: m.messageId ?? null }))
    cache.copy(account.id, path, destination, moved.map((m) => ({ from: m.was, to: m.uid })))
    return { accountId: account.id, from: destination, to: path, messages: moved }
  })
}

/** Whether a move is Done on Gmail from somewhere other than the inbox (a label's folder, Starred or Important). Snoozed mail is already out of the inbox and is done by leaving Snoozed. */
export const isGmailDone = (account: MailAccount, path: string, to: { role?: string; path?: string }) => providerOf(account).labels && to.role === 'archive' && !to.path && path !== 'INBOX'

/** Permanently deletes every message in `path` (Clear Trash); returns how many were deleted. */
export async function emptyFolder(account: MailAccount, path: string) {
  return inMailbox(account, path, async (client) => {
    const uids = (await client.search({ all: true }, { uid: true })) || []
    if (uids.length) await expunge(client, uids)
    cache.remove(account.id, path, uids)
    return uids.length
  })
}

/**
 * Adds and removes Gmail labels (by folder path) on conversations without moving them: each conversation
 * ({ threadId, ids }) is found in All Mail by Gmail's thread ID and its messages' Message-IDs, so every message of
 * it gets the label, as Gmail labels a conversation. Removing a label takes the conversation out of that label's folder.
 */
export async function label(account: MailAccount, conversations: { threadId?: string | null; ids?: string[] }[], { add = [], remove = [] }: { add?: string[]; remove?: string[] }) {
  if (!providerOf(account).labels) throw new Error(t('{account} has folders, not labels.', { account: account.email }))
  const all = await folderFor(account, 'all')
  if (!all) throw new Error(t('{account} has no All Mail.', { account: account.email }))
  await inMailbox(account, all, async (client) => {
    const uids: number[] = []
    for (const { threadId, ids = [] } of conversations) {
      const byId = ids.filter(Boolean).map((messageId): SearchObject => {
        const emailId = gmailIdOf(account, { messageId })
        return emailId ? { emailId } : { header: { 'message-id': messageId } }
      })
      const query = anyOf([...(threadId ? [{ threadId }] : []), ...byId])
      if (query) uids.push(...((await client.search(query, { uid: true })) || []))
    }
    if (!uids.length) return
    await toldOf(account, client, all, uids)
    if (add.length) answered(client, await client.messageFlagsAdd(pack(uids), add, { uid: true, useLabels: true }))
    if (remove.length) answered(client, await client.messageFlagsRemove(pack(uids), remove, { uid: true, useLabels: true }))
  })
  cache.label(account.id, conversations, { add, remove })
}

/** Moves messages back to where `move` took them from; returns their UIDs there as { was, uid }. */
export async function restore(account: MailAccount, { from, to, messages }: Omit<Moved, 'accountId'>) {
  // On Gmail archived mail is still in All Mail, so it goes back by regaining its label rather than by leaving All Mail.
  const role = await roleOf(account, to)
  const label = providerOf(account).labels && from === (await folderFor(account, 'all')) && (role === 'inbox' || role === null) ? (role === 'inbox' ? '\\Inbox' : to) : null
  const restored = await inMailbox(account, from, async (client): Promise<{ was: number; from: number; uid?: number; messageId: string | null }[]> => {
    const located = await Promise.all(messages.map(async (m) => ({ ...m, uid: m.uid ?? (await uidOf(client, m.messageId, gmailIdOf(account, m))) })))
    const present = located.filter((m): m is typeof m & { uid: number } => Boolean(m.uid))
    if (!present.length) return []
    await toldOf(account, client, from, present.map((m) => m.uid))
    const uids = pack(present.map((m) => m.uid))
    if (label) {
      answered(client, await client.messageFlagsAdd(uids, [label], { uid: true, useLabels: true }))
      return present.map((m) => ({ was: m.was, from: m.uid, messageId: m.messageId }))
    }
    const { uidMap } = await moveOn(client, uids, to)
    return present.map((m) => ({ was: m.was, from: m.uid, uid: uidMap?.get(m.uid), messageId: m.messageId }))
  })
  if (restored.some((m) => !m.uid)) {
    // They are back: one not found (e.g. the connection fails now) is left for the next sync of `to` to bring in.
    await inMailbox(account, to, async (client) => {
      for (const m of restored) m.uid ??= await uidOf(client, m.messageId, gmailIdOf(account, m))
    }).catch((error) => log.warn('imap: could not find messages moved back', { ...about(account), error }))
  }
  // With a label the message stays in All Mail as well.
  cache.copy(account.id, from, to, restored.map((m) => ({ from: m.from, to: m.uid })), { keep: Boolean(label) })
  return restored.map(({ was, uid }) => ({ was, uid: uid ?? null }))
}

/**
 * Makes sure Gmail has told this connection about the messages with `uids` in the open folder: for a message it hasn't
 * announced, Gmail answers OK to an action and does nothing, though a search finds it. This happens with mail that
 * arrived after the folder was selected, which only an EXISTS response announces (at a NOOP, not every one, and without
 * saying which UIDs), so the folder is selected again, which reveals everything.
 */
export async function toldOf(account: MailAccount, client: ImapFlow, path: string, uids: (number | string)[]) {
  if (!providerOf(account).labels || !uids.length) return
  if (Math.max(...uids.map(Number)) < opened(client).uidNext) return
  await client.mailboxClose()
  await client.mailboxOpen(path)
}

/**
 * Moves messages (UIDs as an IMAP set) from the folder open on `client` to `destination`; returns ImapFlow's { uidMap }
 * of the new UIDs if the host reports them. A host without MOVE gets a copy followed by our own `expunge`, instead of
 * ImapFlow's, whose EXPUNGE could remove other messages marked \Deleted.
 */
export async function moveOn(client: ImapFlow, uids: string, destination: string): Promise<{ uidMap?: Map<number, number> }> {
  if (has(client, 'MOVE')) {
    const result = answered(client, await client.messageMove(uids, destination, { uid: true }))
    if (result === false) throw new Error(t('The server would not move the messages.'))
    return result ?? {}
  }
  const copied = answered(client, await client.messageCopy(uids, destination, { uid: true }))
  if (!copied) throw new Error(t('The server would not move the messages.'))
  await expunge(client, uids)
  return copied
}

/**
 * Permanently deletes messages (UIDs as a list or IMAP set) from the folder open on `client`; throws if the server
 * refuses. With UIDPLUS, UID EXPUNGE removes only them. Without it, EXPUNGE removes every message marked \Deleted,
 * including ones another app marked and hasn't expunged yet: those lose the mark while it runs and get it back after.
 */
export async function expunge(client: ImapFlow, uids: string | number[]) {
  const refused = () => new Error(t('The server would not delete the messages.'))
  if (has(client, 'UIDPLUS')) {
    if (answered(client, await client.messageDelete(typeof uids === 'string' ? uids : pack(uids), { uid: true })) === false) throw refused()
    return
  }
  const ours = new Set(typeof uids === 'string' ? expand(uids) : uids.map(Number))
  const others = ((await client.search({ deleted: true }, { uid: true })) || []).filter((uid) => !ours.has(uid))
  if (others.length && answered(client, await client.messageFlagsRemove(pack(others), ['\\Deleted'], { uid: true })) === false) throw refused()
  try {
    if (answered(client, await client.messageDelete(pack([...ours]), { uid: true })) === false) throw refused()
  } finally {
    if (others.length && client.usable) await client.messageFlagsAdd(pack(others), ['\\Deleted'], { uid: true }).catch(() => {})
  }
}

/** Whether the host supports an extension, also counting those built into IMAP4rev2 once enabled (MOVE, UIDPLUS). */
const has = (client: ImapFlow, name: string) => client.capabilities.has(name) || Boolean(client.enabled?.has('IMAP4REV2'))

/** Expands an IMAP UID set such as 1:3,7 into a list. */
const expand = (set: string) =>
  String(set)
    .split(',')
    .flatMap((part) => {
      const [start, end = start] = part.split(':').map(Number)
      return Array.from({ length: end - start + 1 }, (_, i) => start + i)
    })

/**
 * ImapFlow returns false for a failed command, including one whose connection dropped. A dropped connection is thrown
 * as unreachable so the action stays queued instead of passing for done (see outbox.ts).
 */
export function answered<T>(client: ImapFlow, result: T) {
  if (result === false && !client.usable) throw Object.assign(new Error('Connection not available'), { code: 'NoConnection' })
  return result
}

/** The UID of the message with `messageId` in `path`, if present. */
export const uidFor = (account: MailAccount, path: string, messageId: string) => inMailbox(account, path, (client) => uidOf(client, messageId, gmailIdOf(account, { messageId })))

/** Gmail's ID of a message ({ uid, messageId, emailId }, with `folder` if given by UID), taken from the message itself or else the cache; undefined off Gmail or when unknown. */
function gmailIdOf(account: MailAccount, { uid, messageId, emailId }: Moving & { emailId?: string }, folder: string | undefined = undefined) {
  if (!providerOf(account).labels) return undefined
  return emailId ?? cacheGmail.emailIdOf(account.id, { folder, uid, messageId }) ?? undefined
}

/**
 * The UID of the message in the open folder, found by its Gmail ID when known (Gmail finds that immediately); a
 * Message-ID search answers late for new mail on Gmail, which is the fallback when there's no Gmail ID.
 */
export async function uidOf(client: ImapFlow, messageId: string | null | undefined, emailId?: string) {
  if (!messageId && !emailId) return undefined
  const uids = (await client.search(emailId ? { emailId } : { header: { 'message-id': messageId as string } }, { uid: true })) || []
  return uids.at(-1)
}

export async function unread(account: MailAccount) {
  // Once the inbox is fully cached (it syncs whenever the server reports a change), the cache supplies the count, also offline.
  if (cached.folder(account.id, 'INBOX')?.complete) return cachePages.unseen(account.id, 'INBOX')
  const client = await imap(account)
  // With the inbox open, the server answers STATUS from what this connection has seen, and the connection only hears of
  // new mail at its next command or once it idles again, 15 seconds after its last one. NOOP is that command.
  if (client.mailbox && client.mailbox.path === 'INBOX') await client.noop()
  return ((await client.status('INBOX', { unseen: true })) || null)?.unseen ?? 0
}

/** Returns a message from Sent to the inbox, unread, as a reminder (a copy, or on Gmail the Inbox label); returns whether it was in Sent. */
export async function sentToInbox(account: MailAccount, messageId: string | null | undefined) {
  const sent = await folderFor(account, 'sent')
  if (!sent || !messageId) return false
  const found = await inMailbox(account, sent, async (client) => {
    const uid = await uidOf(client, messageId, gmailIdOf(account, { messageId }))
    if (!uid) return false
    if (providerOf(account).labels) await client.messageFlagsAdd(String(uid), ['\\Inbox'], { uid: true, useLabels: true })
    else await client.messageCopy(String(uid), 'INBOX', { uid: true })
    return true
  })
  if (!found) return false
  await inMailbox(account, 'INBOX', async (client) => {
    await client.noop()
    const uid = await uidOf(client, messageId, gmailIdOf(account, { messageId }))
    if (uid) await client.messageFlagsRemove(String(uid), ['\\Seen'], { uid: true })
  })
  return true
}

/** Whether someone has replied to the message with `messageId`, in the inbox or wherever mail goes once done. */
export async function answeredBySomeone(account: MailAccount, messageId: string) {
  const places = ['INBOX', await folderFor(account, providerOf(account).keptIn('archive'))].filter((p) => p !== undefined)
  for (const folder of new Set(places)) {
    const found = await inConversation(account, folder, { ids: [messageId] })
    if (found.some((m) => m.messageId !== messageId && m.parents.includes(messageId) && m.from.address?.toLowerCase() !== account.email)) return true
  }
  return false
}
