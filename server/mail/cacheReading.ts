import { gunzipSync } from 'node:zlib'
import { listAccounts } from '../accounts/accounts.ts'
import { fromMail } from '../contacts/saved-names.ts'
import { counted, database, marks, uidsOf } from './cacheDb.ts'
import { withImages } from './cacheImages.ts'
import { recipientsOf, summary, type MessageRow } from './cacheRows.ts'
import { oncePerMessage } from './listed.ts'
import { withWoke } from './woken.ts'
import { roleIn } from './foldernames.ts'
import { Folders, type Folder, type Summary } from '../api/mail.ts'

export const isOpen = () => Boolean(database())

export type FolderState = { uidvalidity: string | null; modseq: string | null; complete: boolean; synced: string | null; uidnext: number | null; flagsChecked: string | null }

export function folder(accountId: string, path: string): FolderState | null {
  const row = database()?.prepare('SELECT uidvalidity, modseq, complete, synced, uidnext, flags_checked FROM folders WHERE account = ? AND path = ?').get(accountId, path) as (Omit<FolderState, 'complete' | 'flagsChecked'> & { complete: number; flags_checked: string | null }) | undefined
  if (!row) return null
  const { flags_checked: flagsChecked, ...rest } = row
  return { ...rest, complete: Boolean(row.complete), flagsChecked }
}

export const isCopied = (accountId: string, path = 'INBOX') => Boolean(folder(accountId, path)?.complete)

export const allCopied = (accountId: string, paths: string[]) => paths.length > 0 && paths.every((path) => isCopied(accountId, path))

export const syncedSince = (accountId: string, paths: string[], date: string) => paths.every((path) => (folder(accountId, path)?.synced ?? '') > date)

export function folderList(accountId: string): Folders | null {
  const row = database()?.prepare('SELECT folders FROM lists WHERE account = ?').get(accountId) as { folders: string } | undefined
  return row ? new Folders(JSON.parse(row.folders)) : null
}

const LEFT_OUT = ['spam', 'trash', 'drafts']

export const leftOut = (accountId: string) => (folderList(accountId)?.all ?? []).filter((f) => LEFT_OUT.includes(roleIn(f) ?? '')).map((f) => f.path)

const inboxOf = (accountId: string) => folderList(accountId)?.byRole('inbox')?.path ?? 'INBOX'

export const folderDelimiter = (accountId: string) =>
  (database()?.prepare('SELECT delimiter FROM lists WHERE account = ?').get(accountId) as { delimiter: string | null } | undefined)?.delimiter ?? null

export const keptAccounts = () => ((database()?.prepare('SELECT account FROM folders UNION SELECT account FROM messages').all() ?? []) as { account: string }[]).map((row) => row.account)

export const uids = (accountId: string, path: string) => uidsOf(database()?.prepare('SELECT uid FROM messages WHERE account = ? AND folder = ?').all(accountId, path) ?? [])

export const count = (accountId: string, path: string) => counted(database()?.prepare('SELECT count(*) AS n FROM messages WHERE account = ? AND folder = ?').get(accountId, path))

export function kept(accountId: string, path: string, uid: number) {
  const row = database()?.prepare('SELECT rowid, * FROM messages WHERE account = ? AND folder = ? AND uid = ?').get(accountId, path, uid) as (MessageRow & { rowid: number }) | undefined
  if (!row) return null
  return {
    ...summary(row),
    cc: recipientsOf(row.cc_text).map(fromMail),
    replyTo: row.reply_to ? JSON.parse(row.reply_to) : [],
    body: row.body,
    headers: row.headers && gunzipSync(row.headers).toString('utf8'),
    html: row.html?.length ? withImages(gunzipSync(row.html).toString('utf8'), row.rowid) : null,
  }
}

export function forSpotlight(since: string, skip: { account: string; path: string }[], limit: number) {
  const db = database()
  if (!db) return []
  const skipped = skip.map(() => '(account = ? AND folder = ?)').join(' OR ') || '0'
  const rows = db
    .prepare(
      `SELECT * FROM (
         SELECT account, message_id, date, subject, sender, recipients, body, snippet,
           row_number() OVER (PARTITION BY account, message_id ORDER BY body IS NULL, date DESC) AS copy
         FROM messages WHERE date >= ? AND message_id IS NOT NULL AND uid > 0 AND draft = 0 AND NOT (${skipped})
           AND account IN (SELECT value FROM json_each(?))
       ) WHERE copy = 1 ORDER BY date DESC LIMIT ?`,
    )
    .all(since, ...skip.flatMap((f) => [f.account, f.path]), JSON.stringify(listAccounts().map((a) => a.id)), limit)
  return (rows as (Pick<MessageRow, 'account' | 'date' | 'subject' | 'sender' | 'recipients' | 'body' | 'snippet'> & { message_id: string })[]).map((row) => ({ accountId: row.account, messageId: row.message_id, date: row.date, subject: row.subject, from: JSON.parse(row.sender), to: JSON.parse(row.recipients), text: row.body ?? row.snippet }))
}

export function described(accountId: string, path: string, uids: number[]) {
  const db = database()
  if (!db || !uids.length) return []
  const get = db.prepare('SELECT uid, message_id, subject FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  return uids.flatMap((uid) => {
    const row = get.get(accountId, path, uid) as Pick<MessageRow, 'uid' | 'message_id' | 'subject'> | undefined
    return row ? [{ uid: row.uid, messageId: row.message_id, subject: row.subject }] : []
  })
}

export function accountsWith(messageId: string | null | undefined): string[] {
  const db = database()
  if (!db || !messageId) return []
  return (db.prepare('SELECT DISTINCT account FROM messages WHERE message_id = ?').all(messageId) as { account: string }[]).map((r) => r.account)
}

export function inList(accountId: string, path: string, list: string) {
  const db = database()
  if (!db) return { messages: [], whole: false }
  const rows = db.prepare('SELECT * FROM messages WHERE account = ? AND folder = ? AND list = ?').all(accountId, path, list) as MessageRow[]
  const unknown = db.prepare('SELECT 1 FROM messages WHERE account = ? AND folder = ? AND list IS NULL LIMIT 1').get(accountId, path)
  return { messages: rows.map(summary), whole: isCopied(accountId, path) && !unknown }
}

export function withMessageId(accountId: string, messageId: string | null | undefined) {
  const db = database()
  if (!db || !messageId) return null
  const row = db.prepare('SELECT * FROM messages WHERE account = ? AND message_id = ? ORDER BY date DESC LIMIT 1').get(accountId, messageId) as MessageRow | undefined
  return row ? summary(row) : null
}

export function withMessageIdAnywhere(messageId: string | null | undefined) {
  const holders = new Set(accountsWith(messageId))
  const holder = listAccounts().find((account) => holders.has(account.id))
  return holder ? withMessageId(holder.id, messageId) : null
}

export function copiesOf(accountId: string, messageId: string | null | undefined): { folder: string; uid: number }[] {
  const db = database()
  if (!db || !messageId) return []
  const rows = db.prepare('SELECT folder, uid FROM messages WHERE account = ? AND message_id = ? AND uid > 0').all(accountId, messageId) as { folder: string; uid: number }[]
  return rows.map((r) => ({ folder: r.folder, uid: r.uid }))
}

export function uidWith(accountId: string, path: string, messageId: string | null | undefined): number | null {
  const db = database()
  if (!db || !messageId) return null
  return (db.prepare('SELECT uid FROM messages WHERE account = ? AND folder = ? AND message_id = ?').get(accountId, path, messageId) as { uid: number } | undefined)?.uid ?? null
}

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

export function correspondence(accountId: string, skip: string[] = leftOut(accountId)) {
  const db = database()
  if (!db) return []
  const found = db
    .prepare(
      `SELECT message_id, folder, sender, to_text, cc_text, date, bulk, answered FROM messages
       WHERE account = ? AND draft = 0 AND folder NOT IN (${marks(skip)}) ORDER BY date DESC`,
    )
    .all(accountId, ...skip)
  const rows = found as Pick<MessageRow, 'message_id' | 'folder' | 'sender' | 'to_text' | 'cc_text' | 'date' | 'bulk' | 'answered'>[]
  const inbox = inboxOf(accountId)
  const inInbox = new Set(rows.filter((row) => row.folder === inbox && row.message_id).map((row) => row.message_id))
  return oncePerMessage(rows, (row) => row.message_id)
    .map((row) => ({
      messageId: row.message_id,
      from: JSON.parse(row.sender),
      to: recipientsOf(`${row.to_text}, ${row.cc_text}`),
      direct: recipientsOf(row.to_text).map((p) => p.address),
      date: row.date,
      bulk: Boolean(row.bulk),
      answered: Boolean(row.answered),
      inbox: row.folder === inbox || inInbox.has(row.message_id),
    }))
}

export function inInbox(accountId: string, messageId: string | null | undefined) {
  const db = database()
  if (!db || !messageId) return null
  const row = db.prepare('SELECT * FROM messages WHERE account = ? AND folder = ? AND message_id = ? LIMIT 1').get(accountId, inboxOf(accountId), messageId) as MessageRow | undefined
  return row ? (withWoke(accountId, [summary(row)])[0] ?? null) : null
}

const SHOWN_IN = ['all', 'archive', undefined, 'sent', 'drafts', 'spam', 'trash']

export function whereIs(accountId: string, messageId: string | null | undefined): Summary | null {
  const db = database()
  if (!db || !messageId) return null
  const inbox = inInbox(accountId, messageId)
  if (inbox) return inbox
  const folders = folderList(accountId)
  const rank = (path: string) => SHOWN_IN.indexOf(folders?.at(path)?.role ?? undefined)
  const rows = db.prepare('SELECT * FROM messages WHERE account = ? AND message_id = ? AND uid > 0').all(accountId, messageId) as MessageRow[]
  const [best] = rows.filter((r) => rank(r.folder) >= 0).sort((a, b) => rank(a.folder) - rank(b.folder))
  return (best && withWoke(accountId, [summary(best)])[0]) ?? null
}

export function placeOf(messageId: string, accountId?: string): (Summary & { place?: Folder }) | null {
  const found = (accountId ? [accountId] : accountsWith(messageId)).map((holder) => whereIs(holder, messageId)).find(Boolean)
  if (!found) return null
  const place = folderList(found.accountId)?.at(found.folder)
  return { ...found, ...(place && { place }) }
}

export function seen(accountId: string, path: string, uid: number) {
  const row = database()?.prepare('SELECT seen FROM messages WHERE account = ? AND folder = ? AND uid = ?').get(accountId, path, uid)
  return row ? Boolean(row.seen) : null
}
