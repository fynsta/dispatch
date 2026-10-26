// What the copy of mail keeps of Gmail's ID of a message (X-GM-MSGID, `email_id`), the same in every folder it is in: its
// copies found by it, and what they share. cache.js holds the database and says these again, so callers ask it.
import { database, inTransaction } from './cache.js'

/** The UIDs of up to `limit` messages of a folder kept from before the copy had Gmail's IDs. */
export function wantingEmailIds(accountId, path, limit) {
  const db = database()
  if (!db) return []
  return db.prepare('SELECT uid FROM messages WHERE account = ? AND folder = ? AND email_id IS NULL LIMIT ?').all(accountId, path, limit).map((r) => r.uid)
}

/** Keeps Gmail's IDs of messages, `ids` mapping UIDs to one, or '' where the host gives none. */
export function putEmailIds(accountId, path, ids) {
  const db = database()
  if (!db || !ids.size) return
  const set = db.prepare('UPDATE messages SET email_id = ? WHERE account = ? AND folder = ? AND uid = ?')
  inTransaction(() => ids.forEach((id, uid) => set.run(id, accountId, path, uid)))
}

// What a message's copy in one folder takes from its copy in another, on Gmail, where it is one message in each: what
// was fetched of it, and what was worked out from that. The message as it came goes with the bytes it takes, its HTML
// with the preview and the page worked out from it.
const SHARED = ['body', 'files', 'zone', 'reply_to', ['source', 'source_bytes'], ['html', 'snippet', 'action']]

/**
 * Fills in what the copy has of a folder's messages from their copies in its other folders, where Gmail's ID says they
 * are the same message, so that what was fetched in one is not fetched again in the next. Returns how many it filled.
 */
export function shareKept(accountId, path) {
  const db = database()
  if (!db) return 0
  const other = (column) => `SELECT rowid FROM messages o WHERE o.account = messages.account AND o.email_id = messages.email_id AND o.rowid <> messages.rowid AND o.${column} IS NOT NULL ORDER BY o.rowid LIMIT 1`
  // Aliased, as `messages` in `other` is the row being filled.
  const from = (column, first) => `(SELECT d.${column} FROM messages d WHERE d.rowid = (${other(first)}))`
  const sets = SHARED.map((group) => {
    const [first, ...rest] = [group].flat()
    return [first, ...rest].map((column) => `${column} = CASE WHEN ${first} IS NULL THEN coalesce(${from(column, first)}, ${column}) ELSE ${column} END`).join(', ')
  })
  // Only rows another copy has something for: others would be written, and their text indexed, again each sync for nothing.
  const gains = SHARED.map((group) => [group].flat()[0])
    .map((column) => `(messages.${column} IS NULL AND o.${column} IS NOT NULL)`)
    .join(' OR ')
  const filling = `EXISTS (SELECT 1 FROM messages o WHERE o.account = messages.account AND o.email_id = messages.email_id AND o.rowid <> messages.rowid AND (${gains}))`
  let filled = 0
  inTransaction(() => {
    filled = db.prepare(`UPDATE messages SET ${sets.join(', ')} WHERE account = ? AND folder = ? AND email_id <> '' AND ${filling}`).run(accountId, path).changes
    // The images its HTML shows from its own parts, which go by the row they belong to.
    const wanting = db.prepare(`SELECT * FROM (SELECT rowid, (${other('images')}) AS donor FROM messages WHERE account = ? AND folder = ? AND email_id <> '' AND images IS NULL) WHERE donor IS NOT NULL`).all(accountId, path)
    const pictures = db.prepare('INSERT OR REPLACE INTO images (message, cid, type, data) SELECT ?, cid, type, data FROM images WHERE message = ?')
    const done = db.prepare('UPDATE messages SET images = (SELECT images FROM messages WHERE rowid = ?) WHERE rowid = ?')
    for (const { rowid, donor } of wanting) {
      pictures.run(rowid, donor)
      done.run(donor, rowid)
    }
    filled += wanting.length
  })
  return filled
}

/** Every copy of the messages Gmail's IDs name, as gmail-copy.js reads them: by folder and UID, with their flags and labels. */
export function gmailCopies(accountId, emailIds) {
  const db = database()
  if (!db || !emailIds.length) return []
  const rows = db.prepare(`SELECT folder, uid, email_id, seen, starred, draft, answered, forwarded, labels FROM messages WHERE account = ? AND email_id IN (${emailIds.map(() => '?').join(',')})`)
  return rows.all(accountId, ...emailIds).map((r) => ({ folder: r.folder, uid: r.uid, emailId: r.email_id, seen: Boolean(r.seen), starred: Boolean(r.starred), draft: Boolean(r.draft), answered: Boolean(r.answered), forwarded: Boolean(r.forwarded), labels: JSON.parse(r.labels ?? '[]') }))
}

/** Gmail's IDs of messages: those of a folder by UID, or those of conversations ({ threadId, ids }), as the copy has them. */
export function emailIdsOf(accountId, { folder, uids = [], conversations = [] }) {
  const db = database()
  if (!db) return []
  const inFolder = db.prepare('SELECT email_id FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  const inConversation = db.prepare('SELECT email_id FROM messages WHERE account = ? AND (thread_id = ? OR message_id IN (SELECT value FROM json_each(?)))')
  const ids = [...uids.map((uid) => inFolder.get(accountId, folder, uid)), ...conversations.flatMap((c) => inConversation.all(accountId, c.threadId ?? null, JSON.stringify(c.threadId ? [] : (c.ids ?? []))))]
  return [...new Set(ids.map((r) => r?.email_id).filter(Boolean))]
}

/**
 * Gmail's ID of a message, which the copy has kept for it: of the one at `uid` in `folder`, else of the one with `messageId` in
 * whichever folder, as Gmail's ID is the same in each. Null where the copy has none.
 */
export function emailIdOf(accountId, { folder, uid, messageId }) {
  const db = database()
  if (!db) return null
  const byUid = folder && uid != null ? db.prepare("SELECT email_id AS id FROM messages WHERE account = ? AND folder = ? AND uid = ? AND email_id <> ''").get(accountId, folder, uid) : null
  if (byUid?.id) return byUid.id
  if (!messageId) return null
  return db.prepare("SELECT email_id AS id FROM messages WHERE account = ? AND message_id = ? AND email_id <> '' LIMIT 1").get(accountId, messageId)?.id ?? null
}
