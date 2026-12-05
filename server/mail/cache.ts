import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { shownAction } from './actions.ts'
import { headedOf } from '../trust/authentication.ts'
import type { Receiver } from '../trust/authentication.ts'
import { named } from '../text/addresses.ts'
import { decodedUri } from '../net/hosts.ts'
import { fromMail } from '../contacts/saved-names.ts'
import { dataDir } from '../platform.ts'
import { counted, inTransaction, setDatabase, uidsOf } from './cacheDb.ts'
import { summary, type MessageRow } from './cachePages.ts'
import { copiesOf, keptFolderFor, recipientsOf, recipientsText } from './cacheReading.ts'
import { addWoken } from './woken.ts'
import { closeSources, openSources, readSource, sweepSources, writeSource } from './cacheSources.ts'
import { originOf } from './forwarded.ts'
import { SAME_MAIL_MS, firstQuoted } from './quotedmail.ts'
import { replySubject } from './subjects.ts'
import { previewOf } from './preview.ts'
import { share } from './cacheGmail.ts'
import { openStore } from '../store.ts'
import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import type { Folder, Person } from '../api/mail.js'

const VERSION = 28
const ADDED = {
  16: "ALTER TABLE messages ADD COLUMN email_id TEXT; CREATE INDEX messages_by_email ON messages (account, email_id) WHERE email_id <> ''",
  17: (db: DatabaseSync) => {
    db.exec('ALTER TABLE messages ADD COLUMN origin TEXT')
    const set = db.prepare('UPDATE messages SET origin = ? WHERE rowid = ?')
    for (const found of db.prepare('SELECT rowid, subject, body FROM messages WHERE body IS NOT NULL').iterate()) {
      const row = (found as { rowid: number, subject: string, body: string })
      const origin = originOf(row.body, row.subject)
      if (origin) set.run(JSON.stringify(origin), row.rowid)
    }
  },
  18: (db: DatabaseSync) => db.exec(FLIGHTS),
  19: (db: DatabaseSync) => db.exec(STAYS),
  20: 'ALTER TABLE messages ADD COLUMN meeting INTEGER',
  21: 'ALTER TABLE messages ADD COLUMN list TEXT',
  22: (db: DatabaseSync) => db.exec(INVITES),
  23: (db: DatabaseSync) => db.exec(WAITING),
  24: (db: DatabaseSync) => {
    const set = db.prepare('UPDATE messages SET sender = ?, recipients = ?, from_text = ?, to_text = ?, cc_text = ?, bcc_text = ?, people = ? WHERE rowid = ?')
    for (const found of db.prepare('SELECT rowid, sender, recipients, cc_text, bcc_text FROM messages').iterate()) {
      const row = found as { rowid: number; sender: string; recipients: string; cc_text: string; bcc_text: string }
      const columns = peopleColumns({ from: named(JSON.parse(row.sender)), to: JSON.parse(row.recipients).map(named), cc: recipientsOf(row.cc_text).map(named), bcc: recipientsOf(row.bcc_text).map(named) })
      set.run(...columns, row.rowid)
    }
  },
  25: 'ALTER TABLE messages ADD COLUMN headers BLOB',
  26: (db: DatabaseSync) => db.exec(TRANSLATIONS),
  27: (db: DatabaseSync) => {
    addColumn(db, 'invites', 'repeat TEXT')
    addColumn(db, 'invites', 'lastEnds TEXT')
    addColumn(db, 'messages', 'invite INTEGER')
  },
  28: (db: DatabaseSync) => {
    const answer = quotedMailAnswerer(db)
    for (const found of db.prepare(`SELECT rowid, account, subject, date, body FROM messages WHERE parents = '[]' AND body IS NOT NULL`).iterate()) {
      const row = found as Unreferenced & { account: string; body: string }
      answer(row.account, row, row.body)
    }
  },
}
function addColumn(db: DatabaseSync, table: string, column: string) {
  const columns = db.prepare('SELECT name FROM pragma_table_info(?)').all(table) as { name: string }[]
  if (!columns.some((c) => c.name === column.split(' ')[0])) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column}`)
}
const TRANSLATIONS ='CREATE TABLE IF NOT EXISTS translations (account TEXT NOT NULL, key TEXT NOT NULL, texts TEXT NOT NULL, PRIMARY KEY (account, key))'
const WAITING = 'CREATE TABLE IF NOT EXISTS waiting (seq INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, action TEXT NOT NULL)'
const FLIGHTS = 'CREATE TABLE IF NOT EXISTS flights (account TEXT NOT NULL, message_id TEXT NOT NULL, sent TEXT NOT NULL, booked TEXT NOT NULL, cancelled TEXT NOT NULL, codes TEXT NOT NULL, named TEXT NOT NULL, PRIMARY KEY (account, message_id))'
const STAYS = 'CREATE TABLE IF NOT EXISTS stays (account TEXT NOT NULL, message_id TEXT NOT NULL, sent TEXT NOT NULL, booked TEXT NOT NULL, cancelled TEXT NOT NULL, PRIMARY KEY (account, message_id))'
const INVITES =
  'CREATE TABLE IF NOT EXISTS invites (account TEXT NOT NULL, message_id TEXT NOT NULL, sent TEXT NOT NULL, meeting TEXT NOT NULL, sequence TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, location TEXT NOT NULL, cancelled TEXT NOT NULL, repeat TEXT, lastEnds TEXT, PRIMARY KEY (account, message_id))'
const TEXT_INDEX = `
  CREATE VIRTUAL TABLE text USING fts5 (subject, people, body, content = 'messages', content_rowid = 'rowid', tokenize = 'unicode61 remove_diacritics 2');
  CREATE TRIGGER messages_added AFTER INSERT ON messages BEGIN
    INSERT INTO text (rowid, subject, people, body) VALUES (new.rowid, fold(new.subject), fold(new.people), fold(new.body));
  END;
  CREATE TRIGGER messages_removed AFTER DELETE ON messages BEGIN
    INSERT INTO text (text, rowid, subject, people, body) VALUES ('delete', old.rowid, fold(old.subject), fold(old.people), fold(old.body));
    DELETE FROM refs WHERE message = old.rowid;
    DELETE FROM images WHERE message = old.rowid;
  END;
  CREATE TRIGGER messages_changed AFTER UPDATE OF subject, people, body ON messages BEGIN
    INSERT INTO text (text, rowid, subject, people, body) VALUES ('delete', old.rowid, fold(old.subject), fold(old.people), fold(old.body));
    INSERT INTO text (rowid, subject, people, body) VALUES (new.rowid, fold(new.subject), fold(new.people), fold(new.body));
  END;`
const SCHEMA = `
  CREATE TABLE folders (
    account TEXT NOT NULL, path TEXT NOT NULL, uidvalidity TEXT, modseq TEXT,
    -- 1 once every message's headers are here; until then the list shows what is.
    complete INTEGER NOT NULL DEFAULT 0, synced TEXT,
    -- The UIDNEXT of the last whole sync, above which QRESYNC looks for new mail, and when the flags of all of a folder's
    -- messages were last fetched, on hosts without CONDSTORE.
    uidnext INTEGER, flags_checked TEXT,
    PRIMARY KEY (account, path)
  );
  -- Each account's folders as listFolders last listed them, and what separates a folder from the one it is in, for when
  -- its server cannot be reached.
  CREATE TABLE lists (account TEXT PRIMARY KEY, folders TEXT NOT NULL, delimiter TEXT);
  CREATE TABLE messages (
    account TEXT NOT NULL, folder TEXT NOT NULL, uid INTEGER NOT NULL,
    message_id TEXT, thread_id TEXT, parents TEXT NOT NULL, sender TEXT NOT NULL, recipients TEXT NOT NULL,
    from_text TEXT NOT NULL, to_text TEXT NOT NULL, cc_text TEXT NOT NULL, bcc_text TEXT NOT NULL, people TEXT NOT NULL,
    subject TEXT NOT NULL, date TEXT NOT NULL, seen INTEGER NOT NULL, starred INTEGER NOT NULL, draft INTEGER NOT NULL,
    bulk INTEGER NOT NULL, attachment INTEGER NOT NULL, snippet TEXT NOT NULL,
    -- The plain text, null until fetched; only recent mail has it.
    body TEXT,
    -- All its headers as they came, gzipped, fetched with the plain text; null until then.
    headers BLOB,
    -- The attachments' names, sizes and types, as JSON, null until fetched; only mail with attachments has them.
    files TEXT,
    -- Gmail's labels of the user's own, by their folders' paths, as JSON; null elsewhere.
    labels TEXT,
    -- The HTML, gzipped, null until fetched and empty for a message without any; only the newest mail has it.
    html BLOB,
    -- The sender's offset from UTC, from the Date header, "+0200"; empty where it gives none, null until fetched.
    zone TEXT,
    -- The page it points to, { name, url } as JSON, from its HTML (see actions.js); empty for none, null until worked out.
    action TEXT,
    -- 1 once the images its HTML shows from its own parts are looked at (see the images table), null until then.
    images INTEGER,
    -- 1 once the user has answered it, from its \\Answered flag.
    answered INTEGER NOT NULL DEFAULT 0,
    -- 1 once the user has forwarded it, from its $Forwarded keyword.
    forwarded INTEGER NOT NULL DEFAULT 0,
    -- Whom to answer, its Reply-To, as JSON; null until fetched.
    reply_to TEXT,
    -- Of recent mail, the file in cache/sources that keeps it as it came (see cacheSources.ts), and the
    -- bytes it takes; empty for one too large to keep, null until fetched.
    source TEXT,
    source_bytes INTEGER,
    -- Gmail's ID of the message, the same in every folder it is in, whose copies there share what is kept of it; empty
    -- where the host gives none, null until fetched.
    email_id TEXT,
    -- Of a forward, whom the mail it passes on is from, as JSON; null for other mail.
    origin TEXT,
    -- 1 for mail about a meeting: an invitation, an answer to one, a cancelling; null until fetched with its structure.
    meeting INTEGER,
    -- 1 once what it says of its meeting is in invites; null until read.
    invite INTEGER,
    -- The List-Id of the mailing list it came through; empty for none, null for mail kept before it was.
    list TEXT,
    UNIQUE (account, folder, uid)
  );
  -- The images an HTML message shows from its own parts, by Content-ID without the angle brackets and in lower case,
  -- decoded; they go with the message.
  CREATE TABLE images (message INTEGER NOT NULL, cid TEXT NOT NULL, type TEXT NOT NULL, data BLOB NOT NULL, PRIMARY KEY (message, cid));
  CREATE INDEX messages_by_date ON messages (account, folder, date DESC, uid DESC);
  CREATE INDEX messages_by_id ON messages (account, message_id);
  CREATE INDEX messages_by_thread ON messages (account, thread_id);
  CREATE INDEX messages_by_email ON messages (account, email_id) WHERE email_id <> '';
  -- What AI said a conversation is about (see summary.js), by its account and the Message-IDs it had then.
  CREATE TABLE summaries (account TEXT NOT NULL, key TEXT NOT NULL, text TEXT NOT NULL, made TEXT NOT NULL, PRIMARY KEY (account, key));
  CREATE TABLE refs (message INTEGER NOT NULL, account TEXT NOT NULL, ref TEXT NOT NULL);
  CREATE INDEX refs_by_ref ON refs (account, ref);
  CREATE INDEX refs_by_message ON refs (message);
  ${FLIGHTS};
  ${STAYS};
  ${INVITES};
  ${WAITING};
  ${TRANSLATIONS};
  ${TEXT_INDEX}
`

export type File = { name: string; size: number; type: string }

export type Image = { cid: string; type: string; data: Uint8Array }

let db: DatabaseSync | null = null

export function open(dir = join(dataDir(), 'cache')) {
  if (db) return
  db = openStore(join(dir, 'mail.db'), { version: VERSION, schema: SCHEMA, migrations: ADDED, rebuildable: true, keep: ['waiting'], fold: true })
  setDatabase(db)
  openSources(dir)
  sweep()
  if (process.platform === 'darwin') execFile('tmutil', ['addexclusion', dir], () => {})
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

export const keptAccounts: () => string[] = (): string[] => (db?.prepare('SELECT account FROM folders UNION SELECT account FROM messages').all() as { account: string }[] | undefined)?.map((r) => r.account) ?? []

export function forget(accountId: string) {
  if (!db) return
  inTransaction((db) => {
    db.prepare('DELETE FROM messages WHERE account = ?').run(accountId)
    db.prepare('DELETE FROM folders WHERE account = ?').run(accountId)
    db.prepare('DELETE FROM lists WHERE account = ?').run(accountId)
    db.prepare('DELETE FROM summaries WHERE account = ?').run(accountId)
    db.prepare('DELETE FROM translations WHERE account = ?').run(accountId)
    db.prepare('DELETE FROM flights WHERE account = ?').run(accountId)
    db.prepare('DELETE FROM stays WHERE account = ?').run(accountId)
    db.prepare('DELETE FROM invites WHERE account = ?').run(accountId)
  })
}

export const summaryOf: (accountId: string, key: string) => string | null = (accountId, key): string | null => (db?.prepare('SELECT text FROM summaries WHERE account = ? AND key = ?').get(accountId, key) as { text: string } | undefined)?.text ?? null

export function saveSummary(accountId: string, key: string, text: string) {
  db?.prepare('INSERT OR REPLACE INTO summaries (account, key, text, made) VALUES (?, ?, ?, ?)').run(accountId, key, text, new Date().toISOString())
}

export function translationOf(accountId: string, key: string): string[] | null {
  const row = db?.prepare('SELECT texts FROM translations WHERE account = ? AND key = ?').get(accountId, key) as { texts: string } | undefined
  return row ? JSON.parse(row.texts) : null
}

export function saveTranslation(accountId: string, key: string, texts: string[]) {
  db?.prepare('INSERT OR REPLACE INTO translations (account, key, texts) VALUES (?, ?, ?)').run(accountId, key, JSON.stringify(texts))
}

export function folderDelimiter(accountId: string): string | null {
  return (db?.prepare('SELECT delimiter FROM lists WHERE account = ?').get(accountId) as { delimiter: string | null } | undefined)?.delimiter ?? null
}

export function saveFolderList(accountId: string, list: Folder[], delimiter: string | null = null) {
  db?.prepare(
    'INSERT INTO lists (account, folders, delimiter) VALUES (?, ?, ?) ON CONFLICT (account) DO UPDATE SET folders = excluded.folders, delimiter = coalesce(excluded.delimiter, delimiter)',
  ).run(accountId, JSON.stringify(list), delimiter)
}

export function uids(accountId: string, path: string) {
  if (!db) return []
  return uidsOf(db.prepare('SELECT uid FROM messages WHERE account = ? AND folder = ?').all(accountId, path))
}

function peopleColumns(m: { from?: Person; to?: Person[]; cc?: Person[]; bcc?: Person[] }) {
  const fields = [recipientsText([m.from ?? {}]), recipientsText(m.to), recipientsText(m.cc), recipientsText(m.bcc)]
  return [JSON.stringify(m.from ?? {}), JSON.stringify(m.to ?? []), ...fields, fields.filter(Boolean).join(', ')]
}

type Summarised = {
uid: number; messageId?: string|null; threadId?: string|null; parents?: string[]; from: Person; to?: Person[]
cc?: Person[]; bcc?: Person[]; replyTo?: Person[]; subject?: string; date: string; seen?: boolean; starred?: boolean
draft?: boolean; answered?: boolean; forwarded?: boolean; bulk?: boolean; attachment?: boolean; snippet?: string
body?: string|null; files?: File[]|null; labels?: string[]|null; zone?: string|null; emailId?: string|null
origin?: Person|null; meeting?: boolean; list?: string
}

export function wokenElsewhere(accountId: string, messageIds: (string | null)[]) {
  const snoozed = keptFolderFor(accountId, 'snoozed')
  if (!snoozed) return
  const at = new Date().toISOString()
  const back = messageIds.filter((id): id is string => copiesOf(accountId, id).some((copy) => copy.folder === snoozed))
  if (back.length) addWoken(...back.map((messageId) => ({ accountId, folder: 'INBOX', messageId, at })))
}

export function put(accountId: string, path: string, records: Summarised[]) {
  if (!db || !records.length) return
  const upsert = db.prepare(
    `INSERT INTO messages (account, folder, uid, message_id, thread_id, parents, sender, recipients, from_text, to_text, cc_text, bcc_text,
       people, subject, date, seen, starred, draft, answered, forwarded, bulk, attachment, snippet, body, files, labels, zone, reply_to, email_id, origin, meeting, list)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (account, folder, uid) DO UPDATE SET message_id = excluded.message_id, thread_id = excluded.thread_id,
       parents = CASE excluded.parents WHEN '[]' THEN parents ELSE excluded.parents END,
       sender = excluded.sender, recipients = excluded.recipients, from_text = excluded.from_text, to_text = excluded.to_text, cc_text = excluded.cc_text,
       bcc_text = excluded.bcc_text, people = excluded.people, subject = excluded.subject, date = excluded.date, seen = excluded.seen,
       starred = excluded.starred, draft = excluded.draft, answered = excluded.answered, forwarded = excluded.forwarded, bulk = excluded.bulk, attachment = excluded.attachment, snippet = CASE WHEN html IS NULL THEN excluded.snippet ELSE snippet END,
       body = coalesce(excluded.body, body), files = coalesce(excluded.files, files), labels = coalesce(excluded.labels, labels),
       zone = coalesce(excluded.zone, zone), reply_to = coalesce(excluded.reply_to, reply_to), email_id = coalesce(excluded.email_id, email_id),
       origin = coalesce(excluded.origin, origin), meeting = coalesce(excluded.meeting, meeting), list = excluded.list
     RETURNING rowid, parents`,
  )
  const unref = db.prepare('DELETE FROM refs WHERE message = ?')
  const ref = db.prepare('INSERT INTO refs (message, account, ref) VALUES (?, ?, ?)')
  inTransaction(() => {
    for (const m of records) {
      const { rowid, parents } = (upsert.get(
        accountId,
        path,
        m.uid,
        m.messageId ?? null,
        m.threadId ?? null,
        JSON.stringify(m.parents ?? []),
        ...peopleColumns(m),
        m.subject ?? '',
        m.date,
        m.seen ? 1 : 0,
        m.starred ? 1 : 0,
        m.draft ? 1 : 0,
        m.answered ? 1 : 0,
        m.forwarded ? 1 : 0,
        m.bulk ? 1 : 0,
        m.attachment ? 1 : 0,
        m.snippet ?? '',
        m.body ?? null,
        m.files ? JSON.stringify(m.files) : null,
        m.labels ? JSON.stringify(m.labels) : null,
        m.zone ?? null,
        m.replyTo ? JSON.stringify(m.replyTo) : null,
        m.emailId === undefined ? null : (m.emailId ?? ''),
        m.origin ? JSON.stringify(m.origin) : null,
        m.meeting === undefined ? null : m.meeting ? 1 : 0,
        m.list ?? '',
      ) as { rowid: number; parents: string })
      unref.run(rowid)
      for (const id of JSON.parse(parents) as string[]) ref.run(rowid, accountId, id)
    }
    share(accountId, path, records.map((m) => m.uid))
  })
}

const lacking = (missing: string) => (accountId: string, path: string, since: string, limit: number) =>
  db ? uidsOf(db.prepare(`SELECT uid FROM messages WHERE account = ? AND folder = ? AND ${missing} AND date >= ? ORDER BY date DESC LIMIT ?`).all(accountId, path, since, limit)) : []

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

export const wantingBodies = lacking('(body IS NULL OR headers IS NULL)')
export const putHeaders = putting('headers', (lines: string) => gzipSync(lines))
const putBodyText = putting('body', (body: string) => body)

export function putBodies(accountId: string, path: string, bodies: Map<number, string>) {
  putBodyText(accountId, path, bodies)
  answerQuotedMail(accountId, path, bodies)
}

type Unreferenced = { rowid: number; subject: string; date: string }

function quotedMailAnswerer(db: DatabaseSync) {
  const quoted = db.prepare(
    `SELECT message_id FROM messages WHERE account = ? AND lower(json_extract(sender, '$.address')) = ? AND date BETWEEN ? AND ? AND message_id IS NOT NULL LIMIT 1`,
  )
  const answer = db.prepare('UPDATE messages SET parents = ? WHERE rowid = ?')
  const ref = db.prepare('INSERT INTO refs (message, account, ref) VALUES (?, ?, ?)')
  const around = (sent: string, by: number) => new Date(Date.parse(sent) + by).toISOString()
  return (accountId: string, reply: Unreferenced, body: string) => {
    const writer = replySubject(reply.subject) ? firstQuoted(body, new Date(reply.date)) : null
    const parent = writer && (quoted.get(accountId, writer.address, around(writer.sent, -SAME_MAIL_MS), around(writer.sent, SAME_MAIL_MS)) as { message_id: string } | undefined)
    if (!parent) return
    answer.run(JSON.stringify([parent.message_id]), reply.rowid)
    ref.run(reply.rowid, accountId, parent.message_id)
  }
}

function answerQuotedMail(accountId: string, path: string, bodies: Map<number, string>) {
  if (!db) return
  const unreferenced = db.prepare(`SELECT rowid, subject, date FROM messages WHERE account = ? AND folder = ? AND uid = ? AND parents = '[]'`)
  const answer = quotedMailAnswerer(db)
  inTransaction(() => {
    bodies.forEach((body, uid) => {
      const reply = unreferenced.get(accountId, path, uid) as Unreferenced | undefined
      if (reply) answer(accountId, reply, body)
    })
  })
}
export const wantingHtml = lacking('html IS NULL')

export function dropOld(since: string) {
  if (!db) return
  inTransaction((db) => {
    db.prepare('DELETE FROM images WHERE message IN (SELECT rowid FROM messages WHERE date < ? AND images IS NOT NULL)').run(since)
    db.prepare('UPDATE messages SET body = NULL, html = NULL, images = NULL WHERE date < ? AND (body IS NOT NULL OR html IS NOT NULL OR images IS NOT NULL)').run(since)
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

export function wantingImages(accountId: string, path: string, since: string, limit: number) {
  if (!db) return []
  const rows = db
    .prepare('SELECT uid, html FROM messages WHERE account = ? AND folder = ? AND images IS NULL AND length(html) > 0 AND date >= ? ORDER BY date DESC LIMIT ?')
    .all(accountId, path, since, limit)
  return (rows as { uid: number, html: Uint8Array }[]).map((r) => ({ uid: r.uid, html: gunzipSync(r.html).toString('utf8') }))
}

export const imageBytes = () => counted(db?.prepare('SELECT coalesce(sum(length(data)), 0) AS n FROM images').get())

export function putImages(accountId: string, path: string, images: Map<number, Image[]>) {
  if (!db || !images.size) return
  const find = db.prepare('SELECT rowid FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  const clear = db.prepare('DELETE FROM images WHERE message = ?')
  const add = db.prepare('INSERT OR REPLACE INTO images (message, cid, type, data) VALUES (?, ?, ?, ?)')
  const done = db.prepare('UPDATE messages SET images = 1 WHERE rowid = ?')
  inTransaction(() => {
    images.forEach((list, uid) => {
      const row = find.get(accountId, path, uid)
      if (!row) return
      clear.run(row.rowid)
      for (const { cid, type, data } of list) add.run(row.rowid, cid, type, data)
      done.run(row.rowid)
    })
    share(accountId, path, [...images.keys()])
  })
}

export const wantingSources = lacking('source IS NULL')

export function putSources(accountId: string, path: string, sources: Map<number, Buffer | null>) {
  if (!db || !sources.size) return
  const set = db.prepare('UPDATE messages SET source = ?, source_bytes = ? WHERE account = ? AND folder = ? AND uid = ?')
  inTransaction(() => {
    sources.forEach((bytes, uid) => {
      const kept = bytes ? writeSource(bytes) : { name: '', bytes: null }
      set.run(kept.name, kept.bytes, accountId, path, uid)
    })
    share(accountId, path, [...sources.keys()])
  })
}

export function keptSource(accountId: string, path: string, uid: number) {
  const name = (db?.prepare('SELECT source FROM messages WHERE account = ? AND folder = ? AND uid = ?').get(accountId, path, uid) as { source: string | null } | undefined)?.source
  return name ? readSource(name) : null
}

export const sourceBytes = () => counted(db?.prepare("SELECT coalesce(sum(source_bytes), 0) AS n FROM (SELECT DISTINCT source, source_bytes FROM messages WHERE source <> '')").get())

export function dropOldSources(since: string) {
  if (!db) return
  db.prepare('UPDATE messages SET source = NULL, source_bytes = NULL WHERE date < ? AND source IS NOT NULL').run(since)
  sweep()
}

export function sweep() {
  if (!db) return 0
  return sweepSources(new Set((db.prepare("SELECT DISTINCT source FROM messages WHERE source <> ''").all() as { source: string }[]).map((r) => r.source)))
}

const imagesOf: (rowid: number) => Map<string, Image> = (rowid): Map<string, Image> => new Map((db!.prepare('SELECT cid, type, data FROM images WHERE message = ?').all(rowid) as Image[]).map((r) => [r.cid, r]))

function withImages(html: string, images: Map<string, Pick<Image, 'type' | 'data'>>) {
  if (!images.size) return html
  return html.replace(/cid:([^"'\s)>]+)/gi, (all, cid) => {
    const image = images.get(decodedUri(cid).toLowerCase())
    return image ? `data:${image.type};base64,${Buffer.from(image.data).toString('base64')}` : all
  })
}

function actionText(html: string, row: Pick<MessageRow, 'sender' | 'headers'>, account: Receiver) {
  const head = row.headers ? gunzipSync(row.headers).toString() : ''
  const action = shownAction(headedOf(head, JSON.parse(row.sender) ?? {}), html, account)
  return action ? JSON.stringify(action) : ''
}

export const wantingFiles = (accountId: string, path: string, limit: number) => lacking('attachment = 1 AND files IS NULL')(accountId, path, '', limit)
export const putFiles = putting('files', (list: File[]) => JSON.stringify(list))
export const wantingZones = lacking('zone IS NULL')
export const putZones = putting('zone', (zone: string) => zone)
export const wantingMeetings = (accountId: string, path: string, limit: number) => lacking('meeting IS NULL')(accountId, path, '', limit)
export const putMeetings = putting('meeting', (meeting: boolean) => (meeting ? 1 : 0))
export const wantingInvites = (accountId: string, path: string, limit: number) => lacking('meeting = 1 AND invite IS NULL')(accountId, path, '', limit)
export const putInvitesRead = putting('invite', () => 1)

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
    `UPDATE messages SET ${columns.map((c) => `${c} = ?`).join(', ')} WHERE account = ? AND folder = ? AND uid = ? AND (${columns.join(', ')}) IS NOT (${columns.map(() => '?').join(', ')})`,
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

export function putLabels(accountId: string, path: string, labels: Map<number, string[]>) {
  if (!db || !labels.size) return 0
  const set = db.prepare('UPDATE messages SET labels = ? WHERE account = ? AND folder = ? AND uid = ? AND labels IS NOT ?')
  return inTransaction(() => {
    let changed = 0
    for (const [uid, list] of labels) changed += Number(set.run(JSON.stringify(list), accountId, path, uid, JSON.stringify(list)).changes)
    return changed
  })
}

export function putLabelsById(accountId: string, labels: Map<string, string[]>, path?: string) {
  if (!db) return 0
  const rows = db.prepare('SELECT rowid, message_id, labels FROM messages WHERE account = ? AND (? IS NULL OR folder = ?)')
  const set = db.prepare('UPDATE messages SET labels = ? WHERE rowid = ?')
  return inTransaction(() => {
    let changed = 0
    for (const row of rows.all(accountId, path ?? null, path ?? null) as { rowid: number; message_id: string | null; labels: string | null }[]) {
      const now = JSON.stringify((row.message_id && labels.get(row.message_id)) || [])
      if (now !== (row.labels ?? '[]')) changed += Number(set.run(now, row.rowid).changes)
    }
    return changed
  })
}

export function renameLabel(accountId: string, from: string, to: string | null) {
  if (!db) return
  const rows = db.prepare('SELECT rowid, labels FROM messages WHERE account = ? AND EXISTS (SELECT 1 FROM json_each(messages.labels) WHERE value = ?)')
  const set = db.prepare('UPDATE messages SET labels = ? WHERE rowid = ?')
  inTransaction(() => {
    for (const row of rows.all(accountId, from) as { rowid: number; labels: string }[]) {
      const now = new Set((JSON.parse(row.labels) as string[]).filter((l) => l !== from))
      if (to) now.add(to)
      set.run(JSON.stringify([...now].sort()), row.rowid)
    }
  })
}

const conversationRows = (accountId: string, { threadId = null, ids = [] }: { threadId?: string | null; ids?: string[] }) =>
  db!
    .prepare('SELECT rowid, folder, labels FROM messages WHERE account = ? AND (thread_id = ? OR message_id IN (SELECT value FROM json_each(?)))')
    .all(accountId, threadId, JSON.stringify(ids)) as (Pick<MessageRow, 'folder' | 'labels'> & { rowid: number })[]

export function leaveLabelFolders(accountId: string, conversations: { threadId?: string | null; ids?: string[] }[], paths: string[]) {
  if (!db || !paths.length) return
  const drop = db.prepare('DELETE FROM messages WHERE rowid = ?')
  inTransaction(() => {
    for (const conversation of conversations) for (const row of conversationRows(accountId, conversation)) if (paths.includes(row.folder)) drop.run(row.rowid)
  })
}

export function label(accountId: string, conversations: { threadId?: string | null; ids?: string[] }[], { add = [], remove = [] }: { add?: string[]; remove?: string[] }) {
  if (!db || !conversations.length) return
  const set = db.prepare('UPDATE messages SET labels = ? WHERE rowid = ?')
  inTransaction(() => {
    for (const conversation of conversations) {
      for (const row of conversationRows(accountId, conversation)) {
        const now: Set<string> = new Set(JSON.parse(row.labels ?? '[]'))
        add.forEach((l) => now.add(l))
        remove.forEach((l) => now.delete(l))
        set.run(JSON.stringify([...now].sort()), row.rowid)
      }
    }
  })
}

export function remove(accountId: string, path: string, uids: number[]) {
  if (!db || !uids.length) return
  const drop = db.prepare('DELETE FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  inTransaction(() => uids.forEach((uid) => drop.run(accountId, path, uid)))
}

const COLUMNS =
  'message_id, thread_id, parents, sender, recipients, from_text, to_text, cc_text, bcc_text, people, subject, date, seen, starred, draft, answered, forwarded, bulk, attachment, snippet, body, headers, files, labels, html, zone, action, images, reply_to, source, source_bytes, email_id, origin, meeting, list'

export function copy(accountId: string, from: string, to: string, pairs: { from: number; to?: number | null }[], { keep = false } = {}) {
  if (!db || !pairs.length) return
  const find = db.prepare('SELECT rowid FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  const drop = db.prepare('DELETE FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  const clone = db.prepare(`INSERT INTO messages (account, folder, uid, ${COLUMNS}) SELECT account, ?, ?, ${COLUMNS} FROM messages WHERE rowid = ? RETURNING rowid`)
  const refs = db.prepare('INSERT INTO refs (message, account, ref) SELECT ?, account, ref FROM refs WHERE message = ?')
  const pictures = db.prepare('INSERT INTO images (message, cid, type, data) SELECT ?, cid, type, data FROM images WHERE message = ?')
  inTransaction(() => {
    for (const pair of pairs) {
      const source = (find.get(accountId, from, pair.from) as { rowid: number } | undefined)
      if (source && pair.to && (from !== to || pair.to !== pair.from)) {
        drop.run(accountId, to, pair.to)
        const made = (clone.get(to, pair.to, source.rowid) as { rowid: number }).rowid
        refs.run(made, source.rowid)
        pictures.run(made, source.rowid)
      }
      if (!keep) drop.run(accountId, from, pair.from)
    }
  })
}

export function kept(accountId: string, path: string, uid: number) {
  const row = (db?.prepare('SELECT rowid, * FROM messages WHERE account = ? AND folder = ? AND uid = ?').get(accountId, path, uid) as (MessageRow & { rowid: number }) | undefined)
  return row ? { ...summary(row), cc: recipientsOf(row.cc_text).map(fromMail), replyTo: row.reply_to ? JSON.parse(row.reply_to) : [], body: row.body, headers: row.headers && gunzipSync(row.headers).toString('utf8'), html: row.html?.length ? withImages(gunzipSync(row.html).toString('utf8'), imagesOf(row.rowid)) : null } : null
}

export function count(accountId: string, path: string) {
  if (!db) return 0
  return counted(db.prepare('SELECT count(*) AS n FROM messages WHERE account = ? AND folder = ?').get(accountId, path))
}
