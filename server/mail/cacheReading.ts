// What the copy of mail (cache.ts, which keeps it) answers about its folders and messages. Other areas ask here.
import { listAccounts } from '../accounts/accounts.ts'
import { database } from './cacheDb.ts'
import { summary, type MessageRow } from './cachePages.ts'
import { oncePerMessage } from './listed.ts'
import { withWoke } from './woken.ts'
import type { Folder, Summary } from '../api/mail.js'

export const isOpen = () => Boolean(database())

export type FolderState = { uidvalidity: string | null; modseq: string | null; complete: boolean; synced: string | null; uidnext: number | null; flagsChecked: string | null }

/** The folder's sync state as of the last sync, or null before its first sync. */
export function folder(accountId: string, path: string): FolderState | null {
  const row = database()?.prepare('SELECT uidvalidity, modseq, complete, synced, uidnext, flags_checked FROM folders WHERE account = ? AND path = ?').get(accountId, path) as (Omit<FolderState, 'complete' | 'flagsChecked'> & { complete: number; flags_checked: string | null }) | undefined
  if (!row) return null
  const { flags_checked: flagsChecked, ...rest } = row
  return { ...rest, complete: Boolean(row.complete), flagsChecked }
}

/** An account's folders as last listed, or null. */
export function folderList(accountId: string): Folder[] | null {
  const row = database()?.prepare('SELECT folders FROM lists WHERE account = ?').get(accountId) as { folders: string } | undefined
  return row ? JSON.parse(row.folders) : null
}

const LEFT_OUT = ['spam', 'trash', 'drafts']

/** The paths of the account's Spam, Trash and Drafts, whose mail says nothing of whom the user writes with. */
export const leftOut = (accountId: string) => (folderList(accountId) ?? []).filter((f) => LEFT_OUT.includes(f.role ?? '')).map((f) => f.path)

/** The path of the account's folder with `role` as last listed, without asking the server. */
export const keptFolderFor = (accountId: string, role: string) => folderList(accountId)?.find((f) => f.role === role)?.path

const inboxOf = (accountId: string) => keptFolderFor(accountId, 'inbox') ?? 'INBOX'

/** People as the cache's text columns keep them: "Name <address>" joined by commas, which `recipientsOf` reads back. */
export const recipientsText = (list: { name?: string; address?: string }[] = []) =>
  list.map((p) => [p.name, p.address && `<${p.address}>`].filter(Boolean).join(' ')).filter(Boolean).join(', ')

/** People as `recipientsText` wrote them; a name containing a comma ("Müller, Hans") is kept whole. */
export function recipientsOf(text: string) {
  return text
    .replace(/^[\s,]+|[\s,]+$/g, '')
    .split(/(?<=>)\s*,\s*/)
    .flatMap((entry) => {
      const found = entry.match(/^([^<>]*)<([^<>\s]+@[^<>\s]+)>$/)
      return found ? [{ name: found[1].trim(), address: found[2].toLowerCase() }] : []
    })
}

/**
 * Messages for Spotlight indexing (spotlight.ts): dated `since` or later, at most `limit`, newest first, one per
 * account and Message-ID, excluding the folders in `skip` ([{ account, path }]), drafts and messages without a
 * Message-ID; with sender and recipients, and the plain text where stored.
 */
export function forSpotlight(since: string, skip: { account: string; path: string }[], limit: number) {
  const db = database()
  if (!db) return []
  const skipped = skip.map(() => '(account = ? AND folder = ?)').join(' OR ') || '0'
  const rows = db
    .prepare(
      // Of a message's copies (on Gmail one per label), prefer the one that has the text.
      `SELECT * FROM (
         SELECT account, message_id, date, subject, sender, recipients, body, snippet,
           row_number() OVER (PARTITION BY account, message_id ORDER BY body IS NULL, date DESC) AS copy
         FROM messages WHERE date >= ? AND message_id IS NOT NULL AND uid > 0 AND draft = 0 AND NOT (${skipped})
           AND account IN (SELECT value FROM json_each(?))
       ) WHERE copy = 1 ORDER BY date DESC LIMIT ?`,
    )
    // Only accounts Dispatch still has: cached mail of a removed account must not appear in Spotlight.
    .all(since, ...skip.flatMap((f) => [f.account, f.path]), JSON.stringify(listAccounts().map((a) => a.id)), limit)
  return (rows as (Pick<MessageRow, 'account' | 'date' | 'subject' | 'sender' | 'recipients' | 'body' | 'snippet'> & { message_id: string })[]).map((row) => ({ accountId: row.account, messageId: row.message_id, date: row.date, subject: row.subject, from: JSON.parse(row.sender), to: JSON.parse(row.recipients), text: row.body ?? row.snippet }))
}

/** Message-IDs and subjects of a folder's messages by UID, used to describe queued actions. */
export function described(accountId: string, path: string, uids: number[]) {
  const db = database()
  if (!db || !uids.length) return []
  const get = db.prepare('SELECT uid, message_id, subject FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  return uids.flatMap((uid) => {
    const row = get.get(accountId, path, uid) as Pick<MessageRow, 'uid' | 'message_id' | 'subject'> | undefined
    return row ? [{ uid: row.uid, messageId: row.message_id, subject: row.subject }] : []
  })
}

/** IDs of the accounts whose cache has a message with `messageId`. */
export function accountsWith(messageId: string | null | undefined): string[] {
  const db = database()
  if (!db || !messageId) return []
  return (db.prepare('SELECT DISTINCT account FROM messages WHERE message_id = ?').all(messageId) as { account: string }[]).map((r) => r.account)
}

/**
 * The kept messages in a folder that came through the mailing list `list`, as list summaries; `whole` once the copy holds
 * all of the folder and knows each message's list, so the server has none it doesn't.
 */
export function inList(accountId: string, path: string, list: string) {
  const db = database()
  if (!db) return { messages: [], whole: false }
  const rows = db.prepare('SELECT * FROM messages WHERE account = ? AND folder = ? AND list = ?').all(accountId, path, list) as MessageRow[]
  const unknown = db.prepare('SELECT 1 FROM messages WHERE account = ? AND folder = ? AND list IS NULL LIMIT 1').get(accountId, path)
  return { messages: rows.map(summary), whole: Boolean(folder(accountId, path)?.complete) && !unknown }
}

/** The newest cached copy of the message with `messageId` in an account, as a list summary; null if none. */
export function withMessageId(accountId: string, messageId: string | null | undefined) {
  const db = database()
  if (!db || !messageId) return null
  const row = db.prepare('SELECT * FROM messages WHERE account = ? AND message_id = ? ORDER BY date DESC LIMIT 1').get(accountId, messageId) as MessageRow | undefined
  return row ? summary(row) : null
}

/** The newest cached copy of the message with `messageId` in the first account that has it; null if none. */
export function withMessageIdAnywhere(messageId: string | null | undefined) {
  const holders = new Set(accountsWith(messageId))
  const holder = listAccounts().find((account) => holders.has(account.id))
  return holder ? withMessageId(holder.id, messageId) : null
}

/** Every cached copy of the message with `messageId` in an account, by folder and UID (on Gmail there is one per label). */
export function copiesOf(accountId: string, messageId: string | null | undefined): { folder: string; uid: number }[] {
  const db = database()
  if (!db || !messageId) return []
  const rows = db.prepare('SELECT folder, uid FROM messages WHERE account = ? AND message_id = ? AND uid > 0').all(accountId, messageId) as { folder: string; uid: number }[]
  return rows.map((r) => ({ folder: r.folder, uid: r.uid }))
}

/** The UID the message with `messageId` has in a folder's cache (on Gmail a message is in each of its labels' folders). */
export function uidWith(accountId: string, path: string, messageId: string | null | undefined): number | null {
  const db = database()
  if (!db || !messageId) return null
  return (db.prepare('SELECT uid FROM messages WHERE account = ? AND folder = ? AND message_id = ?').get(accountId, path, messageId) as { uid: number } | undefined)?.uid ?? null
}

/** The To and Cc recipients of the messages in `places`, their names by lower-cased address ('' for none); for Sent, the people the user has written to. */
export function recipients(places: { account: string; path: string }[]) {
  const found = new Map<string, string>()
  const db = database()
  if (!db) return found
  const rows = db.prepare('SELECT to_text, cc_text FROM messages WHERE account = ? AND folder = ?')
  for (const { account, path } of places) {
    for (const row of rows.all(account, path)) for (const { name, address } of recipientsOf(`${row.to_text}, ${row.cc_text}`)) if (!found.get(address)) found.set(address, name)
  }
  return found
}

/**
 * Sender and To/Cc recipients of an account's messages, newest first, excluding the folders in `skip` and drafts:
 * [{ messageId, from, to: [{ name, address }], date }], `from` as the message names its sender. A message in several
 * folders appears once.
 */
export function correspondence(accountId: string, skip: string[] = leftOut(accountId)) {
  const db = database()
  if (!db) return []
  const found = db
    .prepare(
      `SELECT message_id, folder, sender, to_text, cc_text, date, bulk, answered FROM messages
       WHERE account = ? AND draft = 0 AND folder NOT IN (${skip.map(() => '?').join(', ')}) ORDER BY date DESC`,
    )
    .all(accountId, ...skip)
  const rows = found as Pick<MessageRow, 'message_id' | 'folder' | 'sender' | 'to_text' | 'cc_text' | 'date' | 'bulk' | 'answered'>[]
  // A message counts as in the inbox if any of its copies is (on Gmail one copy is also in All Mail).
  const inbox = inboxOf(accountId)
  const inInbox = new Set(rows.filter((row) => row.folder === inbox && row.message_id).map((row) => row.message_id))
  return oncePerMessage(rows, (row) => row.message_id)
    .map((row) => ({
      messageId: row.message_id,
      from: JSON.parse(row.sender),
      // Same format as people() writes: "Name <address>", joined by commas.
      to: recipientsOf(`${row.to_text}, ${row.cc_text}`),
      // The To recipients only, not Cc.
      direct: recipientsOf(row.to_text).map((p) => p.address),
      date: row.date,
      bulk: Boolean(row.bulk),
      answered: Boolean(row.answered),
      inbox: row.folder === inbox || inInbox.has(row.message_id),
    }))
}

/** The cached copy of a message in the account's inbox, as a list summary, or null if it isn't there. */
export function inInbox(accountId: string, messageId: string | null | undefined) {
  const db = database()
  if (!db || !messageId) return null
  const row = db.prepare('SELECT * FROM messages WHERE account = ? AND folder = ? AND message_id = ? LIMIT 1').get(accountId, inboxOf(accountId), messageId) as MessageRow | undefined
  return row ? (withWoke(accountId, [summary(row)])[0] ?? null) : null
}

// Preference for which folder shows a message that is in several: the inbox first, then folders without a role.
const SHOWN_IN = ['all', 'archive', undefined, 'sent', 'drafts', 'spam', 'trash']

/** The copy of the message with `messageId` that a link to it opens, by the folder it is in; null if the cache doesn't have it. */
export function whereIs(accountId: string, messageId: string | null | undefined): Summary | null {
  const db = database()
  if (!db || !messageId) return null
  const inbox = inInbox(accountId, messageId)
  if (inbox) return inbox
  const roles = new Map((folderList(accountId) ?? []).map((f) => [f.path, f.role]))
  const rank = (path: string) => SHOWN_IN.indexOf(roles.get(path) ?? undefined)
  const rows = db.prepare('SELECT * FROM messages WHERE account = ? AND message_id = ? AND uid > 0').all(accountId, messageId) as MessageRow[]
  const [best] = rows.filter((r) => rank(r.folder) >= 0).sort((a, b) => rank(a.folder) - rank(b.folder))
  return (best && withWoke(accountId, [summary(best)])[0]) ?? null
}

/** Whether a cached message is read; null if the cache has no such message. */
export function seen(accountId: string, path: string, uid: number) {
  const row = database()?.prepare('SELECT seen FROM messages WHERE account = ? AND folder = ? AND uid = ?').get(accountId, path, uid)
  return row ? Boolean(row.seen) : null
}
