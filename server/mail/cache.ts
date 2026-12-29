import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { shownAction } from './actions.ts'
import { Incoming, type Receiver } from '../trust/incoming.ts'
import { ownAddresses } from './identities.ts'
import { dataDir, packaged } from '../platform.ts'
import { inTransaction, lacking, marks, setDatabase } from './cacheDb.ts'
import { columnsOf, type File, type MessageRow, type Summarised } from './cacheRows.ts'
import { COPY } from './cacheSchema.ts'
import { closeSources, openSources, sweepSources } from './cacheSources.ts'
import { linkRepliesByQuote } from './cacheQuotes.ts'
import { previewOf } from './preview.ts'
import { share } from './cacheGmail.ts'
import { openStore } from '../store.ts'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type { Folder } from '../api/mail.ts'

let db: DatabaseSync | null = null

export function open(dir = join(dataDir(), 'cache')) {
  if (db) return
  db = openStore(join(dir, 'mail.db'), COPY)
  setDatabase(db)
  openSources(dir)
  sweepSources()
  if (packaged() && process.platform === 'darwin') execFile('tmutil', ['addexclusion', dir], () => {})
}

export function close() {
  db?.close()
  db = null
  setDatabase(null)
  closeSources()
}

export function saveFolder(accountId: string, path: string, { uidvalidity = null, modseq = null, complete = false, uidnext = null, flagsChecked = null }: { uidvalidity?: string | null; modseq?: string | null; complete?: boolean; uidnext?: number | null; flagsChecked?: string | null }) {
  db?.prepare(
    `INSERT INTO folders (account, path, uidvalidity, modseq, complete, synced, uidnext, flags_checked) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (account, path) DO UPDATE SET uidvalidity = excluded.uidvalidity, modseq = excluded.modseq, complete = excluded.complete,
       synced = excluded.synced, uidnext = coalesce(excluded.uidnext, uidnext), flags_checked = coalesce(excluded.flags_checked, flags_checked)`,
  ).run(accountId, path, uidvalidity, modseq, complete ? 1 : 0, new Date().toISOString(), uidnext, flagsChecked)
}

export function markSynced(accountId: string, path: string) {
  db?.prepare('UPDATE folders SET synced = ? WHERE account = ? AND path = ?').run(new Date().toISOString(), accountId, path)
}

export function dropFolder(accountId: string, path: string) {
  if (!db) return
  inTransaction((db) => {
    db.prepare('DELETE FROM messages WHERE account = ? AND folder = ?').run(accountId, path)
    db.prepare('DELETE FROM folders WHERE account = ? AND path = ?').run(accountId, path)
  })
}

export function renameFolder(accountId: string, from: string, to: string, delimiter: string) {
  if (!db) return
  const under = (column: string) => `(${column} = ? OR substr(${column}, 1, ?) = ?)`
  const args = [from, from.length + delimiter.length, from + delimiter]
  const target = [to, to.length + delimiter.length, to + delimiter]
  inTransaction((db) => {
    db.prepare(`DELETE FROM messages WHERE account = ? AND ${under('folder')}`).run(accountId, ...target)
    db.prepare(`DELETE FROM folders WHERE account = ? AND ${under('path')}`).run(accountId, ...target)
    db.prepare(`UPDATE messages SET folder = ? || substr(folder, ?) WHERE account = ? AND ${under('folder')}`).run(to, from.length + 1, accountId, ...args)
    db.prepare(`UPDATE folders SET path = ? || substr(path, ?) WHERE account = ? AND ${under('path')}`).run(to, from.length + 1, accountId, ...args)
  })
}

const OF_AN_ACCOUNT = ['messages', 'folders', 'lists', 'summaries', 'translations', 'flights', 'stays', 'invites']

export function forget(accountId: string) {
  if (!db) return
  inTransaction((db) => OF_AN_ACCOUNT.forEach((table) => db.prepare(`DELETE FROM ${table} WHERE account = ?`).run(accountId)))
  sweepSources()
}

export function saveFolderList(accountId: string, list: Folder[], delimiter: string | null = null) {
  db?.prepare(
    'INSERT INTO lists (account, folders, delimiter) VALUES (?, ?, ?) ON CONFLICT (account) DO UPDATE SET folders = excluded.folders, delimiter = coalesce(excluded.delimiter, delimiter)',
  ).run(accountId, JSON.stringify(list), delimiter)
}

const KEPT_WHERE_NULL = ['body', 'files', 'labels', 'zone', 'reply_to', 'email_id', 'origin', 'meeting']

function updated(column: string) {
  if (column === 'parents') return "CASE excluded.parents WHEN '[]' THEN parents ELSE excluded.parents END"
  if (column === 'snippet') return 'CASE WHEN html IS NULL THEN excluded.snippet ELSE snippet END'
  return KEPT_WHERE_NULL.includes(column) ? `coalesce(excluded.${column}, ${column})` : `excluded.${column}`
}

export function put(accountId: string, path: string, records: Summarised[]) {
  if (!db || !records.length) return
  const columns = Object.keys(columnsOf(records[0]))
  const upsert = db.prepare(
    `INSERT INTO messages (account, folder, uid, ${columns.join(', ')}) VALUES (?, ?, ?, ${marks(columns)})
     ON CONFLICT (account, folder, uid) DO UPDATE SET ${columns.map((column) => `${column} = ${updated(column)}`).join(', ')}
     RETURNING rowid, parents`,
  )
  const unref = db.prepare('DELETE FROM refs WHERE message = ?')
  const ref = db.prepare('INSERT INTO refs (message, account, ref) VALUES (?, ?, ?)')
  inTransaction(() => {
    for (const m of records) {
      const { rowid, parents } = upsert.get(accountId, path, m.uid, ...Object.values(columnsOf(m))) as { rowid: number; parents: string }
      unref.run(rowid)
      for (const id of JSON.parse(parents) as string[]) ref.run(rowid, accountId, id)
    }
    share(accountId, path, records.map((m) => m.uid))
  })
}

const putting =
  <V>(column: string, stored: (value: V) => SQLInputValue) =>
  (accountId: string, path: string, values: Map<number, V>) => {
    if (!db || !values.size) return
    const set = db.prepare(`UPDATE messages SET ${column} = ? WHERE account = ? AND folder = ? AND uid = ?`)
    inTransaction(() => {
      values.forEach((value, uid) => set.run(stored(value), accountId, path, uid))
      share(accountId, path, [...values.keys()])
    })
  }

const putBodyText = putting('body', (body: string) => body)

export function putBodies(accountId: string, path: string, bodies: Map<number, string>) {
  putBodyText(accountId, path, bodies)
  linkRepliesByQuote(accountId, path, bodies)
}

const lackingAtAnyAge = (missing: string) => (accountId: string, path: string, limit: number) => lacking(missing)(accountId, path, '', limit)

export const wantingBodies = lacking('(body IS NULL OR headers IS NULL)')
export const putHeaders = putting('headers', (lines: string) => gzipSync(lines))
export const wantingHtml = lacking('html IS NULL')
export const wantingFiles = lackingAtAnyAge('attachment = 1 AND files IS NULL')
export const putFiles = putting('files', (list: File[]) => JSON.stringify(list))
export const wantingZones = lacking('zone IS NULL')
export const putZones = putting('zone', (zone: string) => zone)
export const wantingMeetings = lackingAtAnyAge('meeting IS NULL')
export const putMeetings = putting('meeting', (meeting: boolean) => (meeting ? 1 : 0))
export const wantingInvites = lackingAtAnyAge('meeting = 1 AND invite IS NULL')
export const putInvitesRead = putting('invite', () => 1)

export function dropOld(since: string) {
  if (!db) return
  inTransaction((db) => {
    db.prepare('DELETE FROM images WHERE message IN (SELECT rowid FROM messages WHERE date < ? AND images IS NOT NULL)').run(since)
    db.prepare('UPDATE messages SET body = NULL, html = NULL, images = NULL, file_text = NULL WHERE date < ? AND (body IS NOT NULL OR html IS NOT NULL OR images IS NOT NULL OR file_text IS NOT NULL)').run(since)
  })
}

export function putHtml(account: Receiver & { id: string }, path: string, html: Map<number, string>) {
  if (!db || !html.size) return
  const sender = db.prepare('SELECT sender, subject, snippet, headers FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  const set = db.prepare('UPDATE messages SET html = ?, action = ?, snippet = ? WHERE account = ? AND folder = ? AND uid = ?')
  inTransaction(() => {
    html.forEach((text, uid) => {
      const row = (sender.get(account.id, path, uid) as Pick<MessageRow, 'sender' | 'subject' | 'snippet' | 'headers'> | undefined)
      if (row) set.run(text ? gzipSync(text) : new Uint8Array(), actionText(text, row, account), previewOf(row.snippet, text, row.subject), account.id, path, uid)
    })
    share(account.id, path, [...html.keys()])
  })
}

function actionText(html: string, row: Pick<MessageRow, 'sender' | 'headers'>, account: Receiver) {
  const head = row.headers ? gunzipSync(row.headers).toString() : ''
  const action = shownAction(Incoming.headed(head, JSON.parse(row.sender) ?? {}, account, ownAddresses()), html)
  return action ? JSON.stringify(action) : ''
}

export const FLAG_FIELDS = { '\\Seen': 'seen', '\\Flagged': 'starred', '\\Draft': 'draft', '\\Answered': 'answered', $Forwarded: 'forwarded' } as const

export type FlagField = (typeof FLAG_FIELDS)[keyof typeof FLAG_FIELDS]

export function setFlag(accountId: string, path: string, uids: number[], flag: string, value: boolean) {
  const column = (FLAG_FIELDS as Record<string, FlagField>)[flag]
  if (!db || !column || !uids.length) return 0
  const set = db.prepare(`UPDATE messages SET ${column} = ? WHERE account = ? AND folder = ? AND uid = ? AND ${column} != ?`)
  return inTransaction(() => uids.reduce((sum, uid) => sum + Number(set.run(value ? 1 : 0, accountId, path, uid, value ? 1 : 0).changes), 0))
}

export function putFlags(accountId: string, path: string, flags: Map<number, Set<string>>) {
  if (!db || !flags.size) return 0
  const columns = Object.values(FLAG_FIELDS)
  const set = db.prepare(
    `UPDATE messages SET ${columns.map((c) => `${c} = ?`).join(', ')} WHERE account = ? AND folder = ? AND uid = ? AND (${columns.join(', ')}) IS NOT (${marks(columns)})`,
  )
  return inTransaction(() => {
    let changed = 0
    for (const [uid, list] of flags) {
      const values = Object.keys(FLAG_FIELDS).map((f) => (list.has(f) ? 1 : 0))
      changed += Number(set.run(...values, accountId, path, uid, ...values).changes)
    }
    return changed
  })
}

export function remove(accountId: string, path: string, uids: number[]) {
  if (!db || !uids.length) return
  const drop = db.prepare('DELETE FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  inTransaction(() => uids.forEach((uid) => drop.run(accountId, path, uid)))
}

type Place = { accountId: string; folder: string; uid: number }

function cloning(db: DatabaseSync) {
  const { columns } = db.prepare("SELECT group_concat(name, ', ') AS columns FROM pragma_table_info('messages') WHERE name NOT IN ('account', 'folder', 'uid')").get() as { columns: string }
  const messages = db.prepare(`INSERT INTO messages (account, folder, uid, ${columns}) SELECT ?, ?, ?, ${columns} FROM messages WHERE rowid = ? RETURNING rowid`)
  const refs = db.prepare('INSERT INTO refs (message, account, ref) SELECT ?, ?, ref FROM refs WHERE message = ?')
  const pictures = db.prepare('INSERT INTO images (message, cid, type, data) SELECT ?, cid, type, data FROM images WHERE message = ?')
  return (rowid: number, { accountId, folder, uid }: Place) => {
    const made = (messages.get(accountId, folder, uid, rowid) as { rowid: number }).rowid
    refs.run(made, accountId, rowid)
    pictures.run(made, rowid)
    return made
  }
}

export function bring(from: Place, to: Place) {
  if (!db) return
  const source = db.prepare('SELECT rowid FROM messages WHERE account = ? AND folder = ? AND uid = ?').get(from.accountId, from.folder, from.uid) as { rowid: number } | undefined
  if (!source) return
  const made = cloning(db)(source.rowid, to)
  db.prepare('UPDATE messages SET thread_id = NULL, email_id = NULL, labels = NULL, invite = NULL WHERE rowid = ?').run(made)
}

export function copy(accountId: string, from: string, to: string, pairs: { from: number; to?: number | null }[], { keep = false } = {}) {
  if (!db || !pairs.length) return
  const find = db.prepare('SELECT rowid FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  const drop = db.prepare('DELETE FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  const clone = cloning(db)
  inTransaction(() => {
    for (const pair of pairs) {
      const source = (find.get(accountId, from, pair.from) as { rowid: number } | undefined)
      if (source && pair.to && (from !== to || pair.to !== pair.from)) {
        drop.run(accountId, to, pair.to)
        clone(source.rowid, { accountId, folder: to, uid: pair.to })
      }
      if (!keep) drop.run(accountId, from, pair.from)
    }
  })
}
