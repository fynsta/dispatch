// What the copy of mail keeps of Gmail's ID of a message (X-GM-MSGID, `email_id`), the same in every folder it is in: its
// copies found by it, and what they share. cache.js holds the database and says these again, so callers ask it.
import { database, inTransaction, uidsOf } from './cacheDb.ts'

/**
 * The UIDs of up to `limit` messages of a folder kept from before the copy had Gmail's IDs.
 */
export function wantingEmailIds(accountId: string, path: string, limit: number): number[] {
  const db = database()
  if (!db) return []
  return uidsOf(db.prepare('SELECT uid FROM messages WHERE account = ? AND folder = ? AND email_id IS NULL LIMIT ?').all(accountId, path, limit))
}

/**
 * Keeps Gmail's IDs of messages, `ids` mapping UIDs to one, or '' where the host gives none.
 */
export function putEmailIds(accountId: string, path: string, ids: Map<number, string>) {
  const db = database()
  if (!db || !ids.size) return
  const set = db.prepare('UPDATE messages SET email_id = ? WHERE account = ? AND folder = ? AND uid = ?')
  inTransaction(() => {
    ids.forEach((id, uid) => set.run(id, accountId, path, uid))
    share(accountId, path, [...ids.keys()])
  })
}

// What a message's copy in one folder takes from its copy in another, on Gmail, where it is one message in each: what
// was fetched of it, and what was worked out from that. The message as it came goes with the bytes it takes, its HTML
// with the preview and the page worked out from it.
const SHARED = ['body', 'files', 'zone', 'meeting', 'reply_to', ['source', 'source_bytes'], ['html', 'snippet', 'action']]

/**
 * Shares what the copy has of the messages at `uids` in a folder, just kept or given Gmail's ID, with their copies in other
 * folders, both ways, where Gmail's ID says they are the same message, so that what was fetched in one is not fetched
 * again in the next. Called in the transaction that kept it, so nothing is left to share later.
 */
export function share(accountId: string, path: string, uids: number[]) {
  const db = database()
  if (!db || !uids.length) return
  // Another copy of the row being filled. `o.email_id <> ''` lets SQLite find it by messages_by_email, which leaves out
  // messages without an ID, rather than among every message of the account.
  const same = "o.account = messages.account AND o.email_id = messages.email_id AND o.email_id <> '' AND o.rowid <> messages.rowid"
  // The rows kept and every copy of them.
  const copies = "account = ? AND email_id <> '' AND email_id IN (SELECT k.email_id FROM messages k WHERE k.account = ? AND k.folder = ? AND k.uid IN (SELECT value FROM json_each(?)) AND k.email_id <> '')"
  const asked = [accountId, accountId, path, JSON.stringify(uids)]
  const other = (column: string) => `SELECT rowid FROM messages o WHERE ${same} AND o.${column} IS NOT NULL ORDER BY o.rowid LIMIT 1`
  // Aliased, as `messages` in `other` is the row being filled.
  const from: (column: string, first: string) => string = (column, first): string => `(SELECT d.${column} FROM messages d WHERE d.rowid = (${other(first)}))`
  const sets = SHARED.map((group) => {
    const [first, ...rest] = [group].flat()
    return [first, ...rest].map((column) => `${column} = CASE WHEN ${first} IS NULL THEN coalesce(${from(column, first)}, ${column}) ELSE ${column} END`).join(', ')
  })
  // Only rows another copy has something for: others would be written, and their text indexed, again for nothing.
  const gains = SHARED.map((group) => [group].flat()[0])
    .map((column) => `(messages.${column} IS NULL AND o.${column} IS NOT NULL)`)
    .join(' OR ')
  const filling = `EXISTS (SELECT 1 FROM messages o WHERE ${same} AND (${gains}))`
  db.prepare(`UPDATE messages SET ${sets.join(', ')} WHERE ${copies} AND ${filling}`).run(...asked)
  // The images its HTML shows from its own parts, which go by the row they belong to.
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

/**
 * Every copy of the messages Gmail's IDs name, as gmail-copy.js reads them: by folder and UID, with their flags and labels.
 */
export function gmailCopies(accountId: string, emailIds: string[]): Copy[] {
  const db = database()
  if (!db || !emailIds.length) return []
  const rows = db.prepare(`SELECT folder, uid, email_id, seen, starred, draft, answered, forwarded, labels FROM messages WHERE account = ? AND email_id <> '' AND email_id IN (${emailIds.map(() => '?').join(',')})`)
  return (rows.all(accountId, ...emailIds) as CopyRow[]).map((r) => ({ folder: r.folder, uid: r.uid, emailId: r.email_id, seen: Boolean(r.seen), starred: Boolean(r.starred), draft: Boolean(r.draft), answered: Boolean(r.answered), forwarded: Boolean(r.forwarded), labels: JSON.parse(r.labels ?? '[]') }))
}

/**
 * Gmail's IDs of messages: those of a folder by UID, or those of conversations ({ threadId, ids }), as the copy has them.
 */
export function emailIdsOf(accountId: string, { folder, uids = [], conversations = [] }: { folder?: string; uids?: number[]; conversations?: { threadId?: string | null; ids?: string[] }[] }): string[] {
  const db = database()
  if (!db) return []
  const inFolder = db.prepare('SELECT email_id FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  const inConversation = db.prepare('SELECT email_id FROM messages WHERE account = ? AND (thread_id = ? OR message_id IN (SELECT value FROM json_each(?)))')
  const ids = ([...uids.map((uid) => inFolder.get(accountId, folder ?? null, uid)), ...conversations.flatMap((c) => inConversation.all(accountId, c.threadId ?? null, JSON.stringify(c.threadId ? [] : (c.ids ?? []))))] as ({ email_id: string | null } | undefined)[])
  return [...new Set((ids.map((r) => r?.email_id).filter(Boolean) as string[]))]
}

/**
 * Gmail's ID of a message, which the copy has kept for it: of the one at `uid` in `folder`, else of the one with `messageId` in
 * whichever folder, as Gmail's ID is the same in each. Null where the copy has none.
 */
export function emailIdOf(accountId: string, { folder, uid, messageId }: { folder?: string | null; uid?: number | null; messageId?: string | null }): string | null {
  const db = database()
  if (!db) return null
  type IdRow = { id: string } | undefined
  const byUid = folder && uid != null ? (db.prepare("SELECT email_id AS id FROM messages WHERE account = ? AND folder = ? AND uid = ? AND email_id <> ''").get(accountId, folder, uid) as IdRow) : null
  if (byUid?.id) return byUid.id
  if (!messageId) return null
  return (db.prepare("SELECT email_id AS id FROM messages WHERE account = ? AND message_id = ? AND email_id <> '' LIMIT 1").get(accountId, messageId) as IdRow)?.id ?? null
}
