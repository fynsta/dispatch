// Gmail's message ID (X-GM-MSGID, column `email_id`), which is the same in every folder a message is in: finds a
// message's copies and shares fetched data between them. cache.ts wraps these, so callers go through it.
import { database, inTransaction, uidsOf } from './cacheDb.ts'

/** UIDs of up to `limit` messages in a folder cached before Gmail IDs were stored. */
export function wantingEmailIds(accountId: string, path: string, limit: number): number[] {
  const db = database()
  if (!db) return []
  return uidsOf(db.prepare('SELECT uid FROM messages WHERE account = ? AND folder = ? AND email_id IS NULL LIMIT ?').all(accountId, path, limit))
}

/** Stores Gmail IDs; `ids` maps UID to ID, or '' where the host gives none. */
export function putEmailIds(accountId: string, path: string, ids: Map<number, string>) {
  const db = database()
  if (!db || !ids.size) return
  const set = db.prepare('UPDATE messages SET email_id = ? WHERE account = ? AND folder = ? AND uid = ?')
  inTransaction(() => {
    ids.forEach((id, uid) => set.run(id, accountId, path, uid))
    share(accountId, path, [...ids.keys()])
  })
}

// Columns a message copy takes from its copies in other folders (on Gmail each folder holds the same message): fetched
// data and what was derived from it. Columns in a sub-array move together: the raw source with its size, the HTML with
// the preview and action derived from it.
const SHARED = ['body', 'headers', 'files', 'zone', 'meeting', 'reply_to', ['source', 'source_bytes'], ['html', 'snippet', 'action']]

/**
 * Copies cached data both ways between the messages at `uids` (just stored or just given a Gmail ID) and their copies in
 * other folders, so data fetched for one copy isn't fetched again for another. Runs in the transaction that stored the
 * rows, so nothing is left unshared.
 */
export function share(accountId: string, path: string, uids: number[]) {
  const db = database()
  if (!db || !uids.length) return
  // Another copy of the row being filled. `o.email_id <> ''` lets SQLite use the messages_by_email index, which omits
  // messages without an ID, instead of scanning every message of the account.
  const sameMessage = "o.account = messages.account AND o.email_id = messages.email_id AND o.email_id <> '' AND o.rowid <> messages.rowid"
  // The given rows and every copy of them.
  const copies = "account = ? AND email_id <> '' AND email_id IN (SELECT k.email_id FROM messages k WHERE k.account = ? AND k.folder = ? AND k.uid IN (SELECT value FROM json_each(?)) AND k.email_id <> '')"
  const asked = [accountId, accountId, path, JSON.stringify(uids)]
  const other = (column: string) => `SELECT rowid FROM messages o WHERE ${sameMessage} AND o.${column} IS NOT NULL ORDER BY o.rowid LIMIT 1`
  // Aliased because `messages` inside `other` refers to the row being filled.
  const from: (column: string, first: string) => string = (column, first): string => `(SELECT d.${column} FROM messages d WHERE d.rowid = (${other(first)}))`
  const sets = SHARED.map((group) => {
    const [first, ...rest] = [group].flat()
    return [first, ...rest].map((column) => `${column} = CASE WHEN ${first} IS NULL THEN coalesce(${from(column, first)}, ${column}) ELSE ${column} END`).join(', ')
  })
  // Only update rows another copy can fill; otherwise rows would be rewritten and their text re-indexed for nothing.
  const gains = SHARED.map((group) => [group].flat()[0])
    .map((column) => `(messages.${column} IS NULL AND o.${column} IS NOT NULL)`)
    .join(' OR ')
  const filling = `EXISTS (SELECT 1 FROM messages o WHERE ${sameMessage} AND (${gains}))`
  db.prepare(`UPDATE messages SET ${sets.join(', ')} WHERE ${copies} AND ${filling}`).run(...asked)
  // Inline images are separate rows in `images` keyed by message rowid, so they are copied separately.
  const wanting = (db.prepare(`SELECT * FROM (SELECT rowid, (${other('images')}) AS donor FROM messages WHERE ${copies} AND images IS NULL) WHERE donor IS NOT NULL`).all(...asked) as { rowid: number, donor: number }[])
  const pictures = db.prepare('INSERT OR REPLACE INTO images (message, cid, type, data) SELECT ?, cid, type, data FROM images WHERE message = ?')
  const done = db.prepare('UPDATE messages SET images = (SELECT images FROM messages WHERE rowid = ?) WHERE rowid = ?')
  for (const { rowid, donor } of wanting) {
    pictures.run(rowid, donor)
    done.run(donor, rowid)
  }
}

type CopyRow = { folder: string; uid: number; email_id: string; seen: number; starred: number; draft: number; answered: number; forwarded: number; labels: string | null }
export type Copy = { folder: string; uid: number; emailId: string; seen: boolean; starred: boolean; draft: boolean; answered: boolean; forwarded: boolean; labels: string[] }

/** Every cached copy of the messages with these Gmail IDs: folder, UID, flags and labels (read by gmail-copy.ts). */
export function gmailCopies(accountId: string, emailIds: string[]): Copy[] {
  const db = database()
  if (!db || !emailIds.length) return []
  const rows = db.prepare(`SELECT folder, uid, email_id, seen, starred, draft, answered, forwarded, labels FROM messages WHERE account = ? AND email_id <> '' AND email_id IN (${emailIds.map(() => '?').join(',')})`)
  return (rows.all(accountId, ...emailIds) as CopyRow[]).map((r) => ({ folder: r.folder, uid: r.uid, emailId: r.email_id, seen: Boolean(r.seen), starred: Boolean(r.starred), draft: Boolean(r.draft), answered: Boolean(r.answered), forwarded: Boolean(r.forwarded), labels: JSON.parse(r.labels ?? '[]') }))
}

/** Cached Gmail IDs for messages given by folder UIDs and/or by conversation ({ threadId, ids }). */
export function emailIdsOf(accountId: string, { folder, uids = [], conversations = [] }: { folder?: string; uids?: number[]; conversations?: { threadId?: string | null; ids?: string[] }[] }): string[] {
  const db = database()
  if (!db) return []
  const inFolder = db.prepare('SELECT email_id FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  const inConversation = db.prepare('SELECT email_id FROM messages WHERE account = ? AND (thread_id = ? OR message_id IN (SELECT value FROM json_each(?)))')
  const ids = ([...uids.map((uid) => inFolder.get(accountId, folder ?? null, uid)), ...conversations.flatMap((c) => inConversation.all(accountId, c.threadId ?? null, JSON.stringify(c.threadId ? [] : (c.ids ?? []))))] as ({ email_id: string | null } | undefined)[])
  return [...new Set((ids.map((r) => r?.email_id).filter(Boolean) as string[]))]
}

/** The cached Gmail ID of the message at `uid` in `folder`, else of the one with `messageId` in any folder; null if none. */
export function emailIdOf(accountId: string, { folder, uid, messageId }: { folder?: string | null; uid?: number | null; messageId?: string | null }): string | null {
  const db = database()
  if (!db) return null
  type IdRow = { id: string } | undefined
  const byUid = folder && uid != null ? (db.prepare("SELECT email_id AS id FROM messages WHERE account = ? AND folder = ? AND uid = ? AND email_id <> ''").get(accountId, folder, uid) as IdRow) : null
  if (byUid?.id) return byUid.id
  if (!messageId) return null
  return (db.prepare("SELECT email_id AS id FROM messages WHERE account = ? AND message_id = ? AND email_id <> '' LIMIT 1").get(accountId, messageId) as IdRow)?.id ?? null
}
