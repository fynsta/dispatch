import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { gunzipSync, gzipSync } from 'node:zlib'
import { listAccounts } from '../accounts/accounts.ts'
import { actionOf } from './actions.ts'
import { dataDir } from '../platform.ts'
import { counted, inTransaction, setDatabase, uidsOf } from './cacheDb.ts'
import { summary, withWoke } from './cachePages.ts'
import { closeSources, openSources, readSource, sweepSources, writeSource } from './cacheSources.ts'
import { originOf } from './forwarded.ts'
import { previewOf } from './preview.ts'
import { share } from './cacheGmail.ts'
import { openStore } from '../store.ts'

export { emailIdOf, emailIdsOf, gmailCopies, putEmailIds, wantingEmailIds } from './cacheGmail.ts'
export { conversation, page, pageAfter, search, searchPage, unseen, withAddress } from './cachePages.ts'

/*
 * The copy of mail kept on this Mac, in cache/mail.db in the app data folder (see CACHE.md): per account, folder and UID,
 * what the list shows of a message, its plain text where it is recent, its HTML where it is newer still, and a full-text
 * index of the text. sync.js fills it
 * from the servers, and mail.ts changes it as it changes the servers; until `open`, as in most tests, nothing is kept.
 */

// A copy of another version is dropped and synced again, rather than changed: all of it comes back from the servers. A
// change to what is kept, or to how it is worked out, counts it up.
const VERSION = 20
// Changes that only add, by the version each makes, made in place so as not to sync all of it again.
const ADDED = {
  16: "ALTER TABLE messages ADD COLUMN email_id TEXT; CREATE INDEX messages_by_email ON messages (account, email_id) WHERE email_id <> ''",
  // Forwards kept with their text know whom they pass on mail from at once; the rest as they are fetched again.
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
  // Mail kept from before is looked at as sync fetches its structure (see wantingMeetings).
  20: 'ALTER TABLE messages ADD COLUMN meeting INTEGER',
}
// What each message says of flights, as flights.ts reads them, kept by cacheBookings.ts: those it books and cancels, the
// booking codes it gives and the flights it names, as JSON.
const FLIGHTS = 'CREATE TABLE IF NOT EXISTS flights (account TEXT NOT NULL, message_id TEXT NOT NULL, sent TEXT NOT NULL, booked TEXT NOT NULL, cancelled TEXT NOT NULL, codes TEXT NOT NULL, named TEXT NOT NULL, PRIMARY KEY (account, message_id))'
// What each message says of stays, as hotels.ts reads them, kept by cacheBookings.ts: those it books and cancels, as JSON.
const STAYS = 'CREATE TABLE IF NOT EXISTS stays (account TEXT NOT NULL, message_id TEXT NOT NULL, sent TEXT NOT NULL, booked TEXT NOT NULL, cancelled TEXT NOT NULL, PRIMARY KEY (account, message_id))'
// The full-text index and the triggers that keep it in step with `messages`. What goes in is folded (see fold.js), as what is
// looked for is, so ß finds ss and ø finds o, which the tokenizer's own folding of accents doesn't.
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
  -- Each account's folders as mail.folders last listed them, and what separates a folder from the one it is in, for when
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
    -- Of recent mail, the file in cache/sources that keeps it as it came (see cacheSources.js), and the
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
  ${TEXT_INDEX}
`
export type DatabaseSync = import('node:sqlite').DatabaseSync

export type MessageRow = import('./cachePages.ts').MessageRow

export type Person = import('../api/mail.js').Person

export type Folder = import('../api/mail.js').Folder

export type File = { name: string; size: number; type: string }

export type Image = { cid: string; type: string; data: Uint8Array }

let db: DatabaseSync | null = null

/** Opens the copy, in `dir` or the app data folder, making it the first time. */
export function open(dir = join(dataDir(), 'cache')) {
  if (db) return
  db = openStore(join(dir, 'mail.db'), { version: VERSION, schema: SCHEMA, migrations: ADDED, rebuildable: true, fold: true })
  setDatabase(db)
  openSources(dir)
  sweep()
  // Everything here comes back from the servers, so it stays out of Time Machine.
  if (process.platform === 'darwin') execFile('tmutil', ['addexclusion', dir], () => {})
}

/** Closes the copy; afterwards nothing is kept until it opens again. */
export function close() {
  db?.close()
  db = null
  setDatabase(null)
  closeSources()
}

export const isOpen = () => Boolean(db)

export type FolderState = { uidvalidity: string | null; modseq: string | null; complete: boolean; synced: string | null; uidnext: number | null; flagsChecked: string | null }

/**
 * What was last synced of a folder, or null before its first sync.
 */
export function folder(accountId: string, path: string): FolderState | null {
  if (!db) return null
  const row = (db.prepare('SELECT uidvalidity, modseq, complete, synced, uidnext, flags_checked FROM folders WHERE account = ? AND path = ?').get(accountId, path) as (Omit<FolderState, 'complete' | 'flagsChecked'> & { complete: number, flags_checked: string | null }) | undefined)
  if (!row) return null
  const { flags_checked: flagsChecked, ...rest } = row
  return { ...rest, complete: Boolean(row.complete), flagsChecked }
}

/**
 * Keeps how far a folder synced; `uidnext` and `flagsChecked` stay as they were unless given.
 */
export function saveFolder(accountId: string, path: string, { uidvalidity = null, modseq = null, complete = false, uidnext = null, flagsChecked = null }: { uidvalidity?: string | null; modseq?: string | null; complete?: boolean; uidnext?: number | null; flagsChecked?: string | null }) {
  db?.prepare(
    `INSERT INTO folders (account, path, uidvalidity, modseq, complete, synced, uidnext, flags_checked) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (account, path) DO UPDATE SET uidvalidity = excluded.uidvalidity, modseq = excluded.modseq, complete = excluded.complete,
       synced = excluded.synced, uidnext = coalesce(excluded.uidnext, uidnext), flags_checked = coalesce(excluded.flags_checked, flags_checked)`,
  ).run(accountId, path, uidvalidity, modseq, complete ? 1 : 0, new Date().toISOString(), uidnext, flagsChecked)
}

/**
 * Drops a folder's copy, as when its UIDVALIDITY changed and its UIDs mean other messages now.
 */
export function dropFolder(accountId: string, path: string) {
  if (!db) return
  inTransaction((db) => {
    db.prepare('DELETE FROM messages WHERE account = ? AND folder = ?').run(accountId, path)
    db.prepare('DELETE FROM folders WHERE account = ? AND path = ?').run(accountId, path)
  })
}

/**
 * Moves the copy of a folder, and of the folders in it, to the path it was renamed to, as IMAP renames them all; what was
 * kept under the new paths before goes.
 */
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

/**
 * The accounts the copy keeps folders or mail of, by ID.
 */
export const keptAccounts: () => string[] = (): string[] => (db?.prepare('SELECT account FROM folders UNION SELECT account FROM messages').all() as { account: string }[] | undefined)?.map((r) => r.account) ?? []

/**
 * Everything kept of an account, removed with it.
 */
export function forget(accountId: string) {
  if (!db) return
  inTransaction((db) => {
    db.prepare('DELETE FROM messages WHERE account = ?').run(accountId)
    db.prepare('DELETE FROM folders WHERE account = ?').run(accountId)
    db.prepare('DELETE FROM lists WHERE account = ?').run(accountId)
    db.prepare('DELETE FROM summaries WHERE account = ?').run(accountId)
    db.prepare('DELETE FROM flights WHERE account = ?').run(accountId)
    db.prepare('DELETE FROM stays WHERE account = ?').run(accountId)
  })
}

/**
 * The summary kept of a conversation, by its account and `key`, or null.
 */
export const summaryOf: (accountId: string, key: string) => string | null = (accountId, key): string | null => (db?.prepare('SELECT text FROM summaries WHERE account = ? AND key = ?').get(accountId, key) as { text: string } | undefined)?.text ?? null

export function saveSummary(accountId: string, key: string, text: string) {
  db?.prepare('INSERT OR REPLACE INTO summaries (account, key, text, made) VALUES (?, ?, ?, ?)').run(accountId, key, text, new Date().toISOString())
}

/**
 * An account's folders as last listed, or null.
 */
export function folderList(accountId: string): Folder[] | null {
  const row = (db?.prepare('SELECT folders FROM lists WHERE account = ?').get(accountId) as { folders: string } | undefined)
  return row ? JSON.parse(row.folders) : null
}

/**
 * What separates an account's folder from the one it is in, as its server last said, or null.
 */
export function folderDelimiter(accountId: string): string | null {
  return (db?.prepare('SELECT delimiter FROM lists WHERE account = ?').get(accountId) as { delimiter: string | null } | undefined)?.delimiter ?? null
}

/**
 * Keeps an account's folders as listed; `delimiter` stays as it was unless given.
 */
export function saveFolderList(accountId: string, list: Folder[], delimiter: string | null = null) {
  db?.prepare(
    'INSERT INTO lists (account, folders, delimiter) VALUES (?, ?, ?) ON CONFLICT (account) DO UPDATE SET folders = excluded.folders, delimiter = coalesce(excluded.delimiter, delimiter)',
  ).run(accountId, JSON.stringify(list), delimiter)
}

/**
 * The messages for Spotlight (spotlight.js): those dated `since` or later, at most `limit`, newest first, once each by
 * account and Message-ID, outside the folders `skip` names ([{ account, path }]) and without drafts or those with no
 * Message-ID; with whom they are from and to, and their plain text where kept.
 */
export function forSpotlight(since: string, skip: { account: string; path: string }[], limit: number) {
  if (!db) return []
  const skipped = skip.map(() => '(account = ? AND folder = ?)').join(' OR ') || '0'
  const rows = db
    .prepare(
      // Of a message's copies, as on Gmail in each of its labels, the one with its text.
      `SELECT * FROM (
         SELECT account, message_id, date, subject, sender, recipients, body, snippet,
           row_number() OVER (PARTITION BY account, message_id ORDER BY body IS NULL, date DESC) AS copy
         FROM messages WHERE date >= ? AND message_id IS NOT NULL AND uid > 0 AND draft = 0 AND NOT (${skipped})
           AND account IN (SELECT value FROM json_each(?))
       ) WHERE copy = 1 ORDER BY date DESC LIMIT ?`,
    )
    // Only of accounts Dispatch has: mail kept of one removed since is not Spotlight's to show.
    .all(since, ...skip.flatMap((f) => [f.account, f.path]), JSON.stringify(listAccounts().map((a: import('../accounts/accounts.ts').Account) => a.id)), limit)
  return (rows as (Pick<MessageRow, 'account' | 'date' | 'subject' | 'sender' | 'recipients' | 'body' | 'snippet'> & { message_id: string })[]).map((row) => ({ accountId: row.account, messageId: row.message_id, date: row.date, subject: row.subject, from: JSON.parse(row.sender), to: JSON.parse(row.recipients), text: row.body ?? row.snippet }))
}

/**
 * The UIDs kept of a folder.
 */
export function uids(accountId: string, path: string) {
  if (!db) return []
  return uidsOf(db.prepare('SELECT uid FROM messages WHERE account = ? AND folder = ?').all(accountId, path))
}

/**
 * People as `people` wrote them, "Name <address>" joined by commas, a name with a comma in it ("Müller, Hans") whole.
 */
function recipientsOf(text: string) {
  return text
    .replace(/^[\s,]+|[\s,]+$/g, '')
    .split(/(?<=>)\s*,\s*/)
    .flatMap((entry) => {
      const found = entry.match(/^([^<>]*)<([^<>\s]+@[^<>\s]+)>$/)
      return found ? [{ name: found[1].trim(), address: found[2].toLowerCase() }] : []
    })
}

const people = (list: Person[] = []) => list.map((p) => [p.name, p.address && `<${p.address}>`].filter(Boolean).join(' ')).join(', ')

/**
 * A message as mail.ts summarises it to keep: what the list shows, its Cc, Bcc and Reply-To, whether it has attachments,
 * and what of it was fetched besides.
 */
export type Summarised = {
uid: number; messageId?: string|null; threadId?: string|null; parents?: string[]; from: Person; to?: Person[]
cc?: Person[]; bcc?: Person[]; replyTo?: Person[]; subject?: string; date: string; seen?: boolean; starred?: boolean
draft?: boolean; answered?: boolean; forwarded?: boolean; bulk?: boolean; attachment?: boolean; snippet?: string
body?: string|null; files?: File[]|null; labels?: string[]|null; zone?: string|null; emailId?: string|null
origin?: Person|null; meeting?: boolean
}

/**
 * Keeps messages of a folder, as mail.ts summarises them with their cc, bcc and whether they have attachments,
 * and with `body` their plain text. A message kept already is brought up to date; its plain text stays unless given, and
 * its preview once its HTML is kept, which may have made a better one (see putHtml).
 */
export function put(accountId: string, path: string, records: Summarised[]) {
  if (!db || !records.length) return
  const upsert = db.prepare(
    `INSERT INTO messages (account, folder, uid, message_id, thread_id, parents, sender, recipients, from_text, to_text, cc_text, bcc_text,
       people, subject, date, seen, starred, draft, answered, forwarded, bulk, attachment, snippet, body, files, labels, zone, reply_to, email_id, origin, meeting)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (account, folder, uid) DO UPDATE SET message_id = excluded.message_id, thread_id = excluded.thread_id, parents = excluded.parents,
       sender = excluded.sender, recipients = excluded.recipients, from_text = excluded.from_text, to_text = excluded.to_text, cc_text = excluded.cc_text,
       bcc_text = excluded.bcc_text, people = excluded.people, subject = excluded.subject, date = excluded.date, seen = excluded.seen,
       starred = excluded.starred, draft = excluded.draft, answered = excluded.answered, forwarded = excluded.forwarded, bulk = excluded.bulk, attachment = excluded.attachment, snippet = CASE WHEN html IS NULL THEN excluded.snippet ELSE snippet END,
       body = coalesce(excluded.body, body), files = coalesce(excluded.files, files), labels = excluded.labels,
       zone = coalesce(excluded.zone, zone), reply_to = coalesce(excluded.reply_to, reply_to), email_id = coalesce(excluded.email_id, email_id),
       origin = coalesce(excluded.origin, origin), meeting = coalesce(excluded.meeting, meeting)
     RETURNING rowid`,
  )
  const unref = db.prepare('DELETE FROM refs WHERE message = ?')
  const ref = db.prepare('INSERT INTO refs (message, account, ref) VALUES (?, ?, ?)')
  inTransaction(() => {
    for (const m of records) {
      const from = people([m.from])
      const to = people(m.to)
      const cc = people(m.cc)
      const bcc = people(m.bcc)
      const { rowid } = (upsert.get(
        accountId,
        path,
        m.uid,
        m.messageId ?? null,
        m.threadId ?? null,
        JSON.stringify(m.parents ?? []),
        JSON.stringify(m.from ?? {}),
        JSON.stringify(m.to ?? []),
        from,
        to,
        cc,
        bcc,
        [from, to, cc, bcc].filter(Boolean).join(', '),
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
      ) as { rowid: number })
      unref.run(rowid)
      for (const id of m.parents ?? []) ref.run(rowid, accountId, id)
    }
    share(accountId, path, records.map((m) => m.uid))
  })
}

/**
 * The recent messages of a folder whose plain text is not kept yet, newest first, by UID.
 */
export function wantingBodies(accountId: string, path: string, since: string, limit: number) {
  if (!db) return []
  return uidsOf(db.prepare('SELECT uid FROM messages WHERE account = ? AND folder = ? AND body IS NULL AND date >= ? ORDER BY date DESC LIMIT ?').all(accountId, path, since, limit))
}

/**
 * Keeps the plain text of messages, `bodies` mapping UIDs to it; a message without any keeps ''.
 */
export function putBodies(accountId: string, path: string, bodies: Map<number, string>) {
  if (!db || !bodies.size) return
  const set = db.prepare('UPDATE messages SET body = ? WHERE account = ? AND folder = ? AND uid = ?')
  inTransaction(() => {
    bodies.forEach((body, uid) => set.run(body, accountId, path, uid))
    share(accountId, path, [...bodies.keys()])
  })
}

/**
 * The messages of a folder since `since` whose HTML is not kept yet, newest first, by UID.
 */
export function wantingHtml(accountId: string, path: string, since: string, limit: number) {
  if (!db) return []
  return uidsOf(db.prepare('SELECT uid FROM messages WHERE account = ? AND folder = ? AND html IS NULL AND date >= ? ORDER BY date DESC LIMIT ?').all(accountId, path, since, limit))
}

/**
 * Lets go of the text, the HTML and the images of messages older than `since`, which are then not wanted again. What the
 * list shows, and the page a message points to, stay.
 */
export function dropOld(since: string) {
  if (!db) return
  inTransaction((db) => {
    db.prepare('DELETE FROM images WHERE message IN (SELECT rowid FROM messages WHERE date < ? AND images IS NOT NULL)').run(since)
    db.prepare('UPDATE messages SET body = NULL, html = NULL, images = NULL WHERE date < ? AND (body IS NOT NULL OR html IS NOT NULL OR images IS NOT NULL)').run(since)
  })
}

/**
 * Keeps the HTML of messages, `html` mapping UIDs to it, and the page each points to; a message without any keeps ''.
 */
export function putHtml(accountId: string, path: string, html: Map<number, string>) {
  if (!db || !html.size) return
  const sender = db.prepare('SELECT sender, subject, snippet FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  const set = db.prepare('UPDATE messages SET html = ?, action = ?, snippet = ? WHERE account = ? AND folder = ? AND uid = ?')
  inTransaction(() => {
    html.forEach((text, uid) => {
      const row = (sender.get(accountId, path, uid) as Pick<MessageRow, 'sender' | 'subject' | 'snippet'> | undefined)
      if (row) set.run(text ? gzipSync(text) : new Uint8Array(), actionText(text, row.sender), previewOf(row.snippet, text, row.subject), accountId, path, uid)
    })
    share(accountId, path, [...html.keys()])
  })
}

/**
 * The newest messages since `since` whose HTML is kept, and not yet looked at for images, as { uid, html }, up to `limit`.
 * The images are those its parts hold, so a message is only looked at once its HTML is here.
 */
export function wantingImages(accountId: string, path: string, since: string, limit: number) {
  if (!db) return []
  const rows = db
    .prepare('SELECT uid, html FROM messages WHERE account = ? AND folder = ? AND images IS NULL AND length(html) > 0 AND date >= ? ORDER BY date DESC LIMIT ?')
    .all(accountId, path, since, limit)
  return (rows as { uid: number, html: Uint8Array }[]).map((r) => ({ uid: r.uid, html: gunzipSync(r.html).toString('utf8') }))
}

/** The bytes of all images kept, to keep them within what the copy may use. */
export const imageBytes = () => counted(db?.prepare('SELECT coalesce(sum(length(data)), 0) AS n FROM images').get())

/**
 * Keeps the images of messages, `images` mapping UIDs to [{ cid, type, data }]; a message without any is looked at all the same.
 * Replaces what was kept of a message.
 */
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

/**
 * The UIDs of up to `limit` messages of a folder since `since` not yet kept as they came, newest first.
 */
export function wantingSources(accountId: string, path: string, since: string, limit: number) {
  if (!db) return []
  return uidsOf(db.prepare('SELECT uid FROM messages WHERE account = ? AND folder = ? AND source IS NULL AND date >= ? ORDER BY date DESC LIMIT ?').all(accountId, path, since, limit))
}

/**
 * Keeps messages as they came, `sources` mapping UIDs to their bytes, or to null for one not to keep, which isn't asked for again.
 */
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

const sourceOf: (accountId: string, path: string, uid: number) => string | null | undefined = (accountId, path, uid): string | null | undefined => (db?.prepare('SELECT source FROM messages WHERE account = ? AND folder = ? AND uid = ?').get(accountId, path, uid) as { source: string | null } | undefined)?.source

/**
 * Whether the copy keeps a message as it came.
 */
export const hasSource: (accountId: string, path: string, uid: number) => boolean = (accountId, path, uid): boolean => Boolean(sourceOf(accountId, path, uid))

/**
 * A message as it came, as the copy keeps it; null where it doesn't.
 */
export function keptSource(accountId: string, path: string, uid: number) {
  const name = sourceOf(accountId, path, uid)
  return name ? readSource(name) : null
}

/** The bytes the messages kept as they came take, to keep them within what the copy may use; a file several rows name counts once. */
export const sourceBytes = () => counted(db?.prepare("SELECT coalesce(sum(source_bytes), 0) AS n FROM (SELECT DISTINCT source, source_bytes FROM messages WHERE source <> '')").get())

/**
 * Lets go of the messages kept as they came of mail older than `since`, which are then not wanted again.
 */
export function dropOldSources(since: string) {
  if (!db) return
  db.prepare('UPDATE messages SET source = NULL, source_bytes = NULL WHERE date < ? AND source IS NOT NULL').run(since)
  sweep()
}

/** Lets go of the files of messages kept as they came that no message names any more, as when it left the folder; returns how many. */
export function sweep() {
  if (!db) return 0
  return sweepSources(new Set((db.prepare("SELECT DISTINCT source FROM messages WHERE source <> ''").all() as { source: string }[]).map((r) => r.source)))
}

/**
 * The images kept of a message, by Content-ID, while the copy is open.
 */
const imagesOf: (rowid: number) => Map<string, Image> = (rowid): Map<string, Image> => new Map((db!.prepare('SELECT cid, type, data FROM images WHERE message = ?').all(rowid) as Image[]).map((r) => [r.cid, r]))

/**
 * Shows the images a message's HTML names by `cid:` from the copy, as data: URIs, the way mailparser does for a message just fetched.
 */
export function withImages(html: string, images: Map<string, Pick<Image, 'type' | 'data'>>) {
  if (!images.size) return html
  return html.replace(/cid:([^"'\s)>]+)/gi, (all, cid) => {
    const image = images.get(safely(cid).toLowerCase())
    return image ? `data:${image.type};base64,${Buffer.from(image.data).toString('base64')}` : all
  })
}
const safely = (text: string) => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/**
 * What the action column keeps for a message's HTML and its sender, as kept.
 */
const actionText: (html: string, sender: string) => string = (html, sender): string => {
  const action = actionOf(html, JSON.parse(sender)?.address)
  return action ? JSON.stringify(action) : ''
}

/**
 * The UIDs of up to `limit` messages of a folder with attachments whose names are not kept yet, newest first.
 */
export function wantingFiles(accountId: string, path: string, limit: number) {
  if (!db) return []
  return uidsOf(db.prepare('SELECT uid FROM messages WHERE account = ? AND folder = ? AND attachment = 1 AND files IS NULL ORDER BY date DESC LIMIT ?').all(accountId, path, limit))
}

/**
 * The UIDs of up to `limit` messages of a folder since `since` whose sender's offset from UTC is not kept yet, newest first.
 */
export function wantingZones(accountId: string, path: string, since: string, limit: number) {
  if (!db) return []
  return uidsOf(db.prepare('SELECT uid FROM messages WHERE account = ? AND folder = ? AND zone IS NULL AND date >= ? ORDER BY date DESC LIMIT ?').all(accountId, path, since, limit))
}

/**
 * Keeps the senders' offsets from UTC of messages, `zones` mapping UIDs to "+0200" or ''.
 */
export function putZones(accountId: string, path: string, zones: Map<number, string>) {
  if (!db || !zones.size) return
  const set = db.prepare('UPDATE messages SET zone = ? WHERE account = ? AND folder = ? AND uid = ?')
  inTransaction(() => {
    zones.forEach((zone, uid) => set.run(zone, accountId, path, uid))
    share(accountId, path, [...zones.keys()])
  })
}

/**
 * The UIDs of up to `limit` messages of a folder kept from before the copy knew whether mail is about a meeting, newest first.
 */
export function wantingMeetings(accountId: string, path: string, limit: number) {
  if (!db) return []
  return uidsOf(db.prepare('SELECT uid FROM messages WHERE account = ? AND folder = ? AND meeting IS NULL ORDER BY date DESC LIMIT ?').all(accountId, path, limit))
}

/**
 * Keeps whether messages are about a meeting, `meetings` mapping UIDs to it.
 */
export function putMeetings(accountId: string, path: string, meetings: Map<number, boolean>) {
  if (!db || !meetings.size) return
  const set = db.prepare('UPDATE messages SET meeting = ? WHERE account = ? AND folder = ? AND uid = ?')
  inTransaction(() => {
    meetings.forEach((meeting, uid) => set.run(meeting ? 1 : 0, accountId, path, uid))
    share(accountId, path, [...meetings.keys()])
  })
}

/**
 * Keeps the attachments of messages, `files` mapping UIDs to [{ name, size, type }].
 */
export function putFiles(accountId: string, path: string, files: Map<number, File[]>) {
  if (!db || !files.size) return
  const set = db.prepare('UPDATE messages SET files = ? WHERE account = ? AND folder = ? AND uid = ?')
  inTransaction(() => {
    files.forEach((list, uid) => set.run(JSON.stringify(list), accountId, path, uid))
    share(accountId, path, [...files.keys()])
  })
}

const FLAGS: Record<string, string> = { '\\Seen': 'seen', '\\Flagged': 'starred', '\\Draft': 'draft', '\\Answered': 'answered', $Forwarded: 'forwarded' }

/**
 * Sets or clears a flag of messages, as the server now has it; returns how many changed.
 */
export function setFlag(accountId: string, path: string, uids: number[], flag: string, value: boolean) {
  const column = FLAGS[flag]
  if (!db || !column || !uids.length) return 0
  const set = db.prepare(`UPDATE messages SET ${column} = ? WHERE account = ? AND folder = ? AND uid = ? AND ${column} != ?`)
  return inTransaction(() => uids.reduce((sum, uid) => sum + Number(set.run(value ? 1 : 0, accountId, path, uid, value ? 1 : 0).changes), 0))
}

/**
 * Brings flags up to date from the server's FETCH FLAGS, `flags` mapping UIDs to their Set of flags; returns how many changed.
 */
export function putFlags(accountId: string, path: string, flags: Map<number, Set<string>>) {
  if (!db || !flags.size) return 0
  const set = db.prepare(
    'UPDATE messages SET seen = ?, starred = ?, draft = ?, answered = ?, forwarded = ? WHERE account = ? AND folder = ? AND uid = ? AND (seen, starred, draft, answered, forwarded) IS NOT (?, ?, ?, ?, ?)',
  )
  return inTransaction(() => {
    let changed = 0
    for (const [uid, list] of flags) {
      const values = ['\\Seen', '\\Flagged', '\\Draft', '\\Answered', '$Forwarded'].map((f) => (list.has(f) ? 1 : 0))
      changed += Number(set.run(...values, accountId, path, uid, ...values).changes)
    }
    return changed
  })
}

/**
 * Brings Gmail's labels up to date from the server's FETCH X-GM-LABELS, `labels` mapping UIDs to their own labels; returns how many changed.
 */
export function putLabels(accountId: string, path: string, labels: Map<number, string[]>) {
  if (!db || !labels.size) return 0
  const set = db.prepare('UPDATE messages SET labels = ? WHERE account = ? AND folder = ? AND uid = ? AND labels IS NOT ?')
  return inTransaction(() => {
    let changed = 0
    for (const [uid, list] of labels) changed += Number(set.run(JSON.stringify(list), accountId, path, uid, JSON.stringify(list)).changes)
    return changed
  })
}

/**
 * Adds labels to conversations and takes others off, in every folder the copy has their messages in, as mail.label does on
 * Gmail; each conversation is { threadId, ids }. A label taken off takes them out of that label's folder.
 */
export function label(accountId: string, conversations: { threadId?: string | null; ids?: string[] }[], { add = [], remove = [] }: { add?: string[]; remove?: string[] }) {
  if (!db || !conversations.length) return
  const rows = db.prepare(
    `SELECT rowid, folder, labels FROM messages WHERE account = ? AND (thread_id = ? OR message_id IN (SELECT value FROM json_each(?)))`,
  )
  const set = db.prepare('UPDATE messages SET labels = ? WHERE rowid = ?')
  const drop = db.prepare('DELETE FROM messages WHERE rowid = ?')
  inTransaction(() => {
    for (const { threadId = null, ids = [] } of conversations) {
      for (const row of (rows.all(accountId, threadId, JSON.stringify(threadId ? [] : ids)) as (Pick<MessageRow, 'folder' | 'labels'> & { rowid: number })[])) {
        if (remove.includes(row.folder)) {
          drop.run(row.rowid)
          continue
        }
        const now: Set<string> = new Set(JSON.parse(row.labels ?? '[]'))
        add.forEach((l) => now.add(l))
        remove.forEach((l) => now.delete(l))
        set.run(JSON.stringify([...now].sort()), row.rowid)
      }
    }
  })
}

/**
 * Removes messages of a folder, which the server no longer has there.
 */
export function remove(accountId: string, path: string, uids: number[]) {
  if (!db || !uids.length) return
  const drop = db.prepare('DELETE FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  inTransaction(() => uids.forEach((uid) => drop.run(accountId, path, uid)))
}

const COLUMNS =
  'message_id, thread_id, parents, sender, recipients, from_text, to_text, cc_text, bcc_text, people, subject, date, seen, starred, draft, answered, forwarded, bulk, attachment, snippet, body, files, labels, html, zone, action, images, reply_to, source, source_bytes, email_id, origin, meeting'

/**
 * Copies messages of folder `from` into folder `to` under their UIDs there, `pairs` being [{ from, to }] UIDs;
 * with `keep` false they leave `from`. A pair without a UID in `to` only leaves; the next sync of `to` brings it.
 */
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

/**
 * What the copy has of messages of a folder, by UID: their Message-IDs and subjects, to say what waits to be done to them.
 */
export function described(accountId: string, path: string, uids: number[]) {
  if (!db || !uids.length) return []
  const get = db.prepare('SELECT uid, message_id, subject FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  return uids.flatMap((uid) => {
    const row = (get.get(accountId, path, uid) as Pick<MessageRow, 'uid' | 'message_id' | 'subject'> | undefined)
    return row ? [{ uid: row.uid, messageId: row.message_id, subject: row.subject }] : []
  })
}

/**
 * The IDs of the accounts whose copy of mail holds a message with `messageId`.
 */
export function accountsWith(messageId: string | null | undefined): string[] {
  if (!db || !messageId) return []
  return (db.prepare('SELECT DISTINCT account FROM messages WHERE message_id = ?').all(messageId) as { account: string }[]).map((r) => r.account)
}

/**
 * The newest copy of the message with `messageId` in an account, as the list shows it; null where there is none.
 */
export function withMessageId(accountId: string, messageId: string | null | undefined) {
  if (!db || !messageId) return null
  const row = (db.prepare('SELECT * FROM messages WHERE account = ? AND message_id = ? ORDER BY date DESC LIMIT 1').get(accountId, messageId) as MessageRow | undefined)
  return row ? summary(row) : null
}

/**
 * Every copy of the message with `messageId` in an account, by folder and UID, as on Gmail, where it is in each of its labels.
 */
export function copiesOf(accountId: string, messageId: string | null | undefined): { folder: string; uid: number }[] {
  if (!db || !messageId) return []
  const rows = (db.prepare('SELECT folder, uid FROM messages WHERE account = ? AND message_id = ? AND uid > 0').all(accountId, messageId) as { folder: string, uid: number }[])
  return rows.map((r) => ({ folder: r.folder, uid: r.uid }))
}

/**
 * The UID the message with `messageId` has in a folder's copy, as on Gmail, where a message is in each of its labels.
 */
export function uidWith(accountId: string, path: string, messageId: string | null | undefined): number | null {
  if (!db || !messageId) return null
  return (db.prepare('SELECT uid FROM messages WHERE account = ? AND folder = ? AND message_id = ?').get(accountId, path, messageId) as { uid: number } | undefined)?.uid ?? null
}

/**
 * A message as the copy has it, to read without its server: what the list shows, its Cc, its plain text and its HTML if kept, with the images of its own parts it shows.
 */
export function kept(accountId: string, path: string, uid: number) {
  const row = (db?.prepare('SELECT rowid, * FROM messages WHERE account = ? AND folder = ? AND uid = ?').get(accountId, path, uid) as (MessageRow & { rowid: number }) | undefined)
  return row ? { ...summary(row), cc: row.cc_text, replyTo: row.reply_to ? JSON.parse(row.reply_to) : [], body: row.body, html: row.html?.length ? withImages(gunzipSync(row.html).toString('utf8'), imagesOf(row.rowid)) : null } : null
}

/**
 * How many messages a folder's copy has.
 */
export function count(accountId: string, path: string) {
  if (!db) return 0
  return counted(db.prepare('SELECT count(*) AS n FROM messages WHERE account = ? AND folder = ?').get(accountId, path))
}

/**
 * The addresses the messages in `places` went to, To and Cc, lowercased: from Sent, whom the user has written to.
 */
export function recipients(places: { account: string; path: string }[]) {
  const found: Set<string> = new Set()
  if (!db) return found
  const rows = db.prepare('SELECT to_text, cc_text FROM messages WHERE account = ? AND folder = ?')
  for (const { account, path } of places) {
    for (const row of rows.all(account, path)) for (const [, address] of `${row.to_text} ${row.cc_text}`.matchAll(/<([^<>\s]+@[^<>\s]+)>/g)) found.add(address.toLowerCase())
  }
  return found
}

/**
 * Who each message of an account is from and went to, To and Cc, leaving out the folders `skip` and drafts, newest first:
 * [{ messageId, from, to: [{ name, address }], date }], `from` as the message names its sender. A message in two folders shows once.
 */
export function correspondence(accountId: string, skip: string[] = []) {
  if (!db) return []
  const found = db
    .prepare(
      `SELECT message_id, folder, sender, to_text, cc_text, date, bulk, answered FROM messages
       WHERE account = ? AND draft = 0 AND folder NOT IN (${skip.map(() => '?').join(', ')}) ORDER BY date DESC`,
    )
    .all(accountId, ...skip)
  const rows = (found as Pick<MessageRow, 'message_id' | 'folder' | 'sender' | 'to_text' | 'cc_text' | 'date' | 'bulk' | 'answered'>[])
  // A message is in the inbox where any of its copies is, as Gmail keeps one in All Mail too.
  const inbox = folderList(accountId)?.find((f) => f.role === 'inbox')?.path ?? 'INBOX'
  const inInbox = new Set(rows.filter((row) => row.folder === inbox && row.message_id).map((row) => row.message_id))
  const seen = new Set()
  return rows
    .filter((row) => !row.message_id || (!seen.has(row.message_id) && seen.add(row.message_id)))
    .map((row) => ({
      messageId: row.message_id,
      from: JSON.parse(row.sender),
      // As people() wrote them: "Name <address>", joined by commas.
      to: recipientsOf(`${row.to_text}, ${row.cc_text}`),
      // Whom it was written to, not copied.
      direct: recipientsOf(row.to_text).map((p) => p.address),
      date: row.date,
      bulk: Boolean(row.bulk),
      answered: Boolean(row.answered),
      inbox: row.folder === inbox || inInbox.has(row.message_id),
    }))
}

/**
 * The copy of a message in the account's inbox, as the list shows it, or null where it isn't there.
 */
export function inInbox(accountId: string, messageId: string | null | undefined) {
  if (!db || !messageId) return null
  const inbox = folderList(accountId)?.find((f) => f.role === 'inbox')?.path ?? 'INBOX'
  const row = (db.prepare('SELECT * FROM messages WHERE account = ? AND folder = ? AND message_id = ? LIMIT 1').get(accountId, inbox, messageId) as MessageRow | undefined)
  return row ? (withWoke(accountId, [summary(row)])[0] ?? null) : null
}

// Where a message is shown when it is in more than one folder, after its inbox: those without a role in between.
const SHOWN_IN = ['all', 'archive', undefined, 'sent', 'drafts', 'spam', 'trash']

/**
 * The folder to show a message with `messageId` in, with its date, as its link opens it; null where the copy hasn't it.
 */
export function whereIs(accountId: string, messageId: string | null | undefined) {
  if (!db || !messageId) return null
  const inbox = inInbox(accountId, messageId)
  if (inbox) return { folder: inbox.folder, inbox: true, date: inbox.date }
  const roles = new Map((folderList(accountId) ?? []).map((f) => [f.path, f.role]))
  const rank = (path: string) => SHOWN_IN.indexOf(roles.get(path) ?? undefined)
  const rows = (db.prepare('SELECT folder, date FROM messages WHERE account = ? AND message_id = ? AND uid > 0').all(accountId, messageId) as { folder: string, date: string }[])
  const [best] = rows.filter((r) => rank(r.folder) >= 0).sort((a, b) => rank(a.folder) - rank(b.folder))
  return best ? { folder: best.folder, inbox: false, date: best.date } : null
}

/**
 * Whether a message of a folder's copy is read: null when the copy has no such message.
 */
export function seen(accountId: string, path: string, uid: number) {
  const row = db?.prepare('SELECT seen FROM messages WHERE account = ? AND folder = ? AND uid = ?').get(accountId, path, uid)
  return row ? Boolean(row.seen) : null
}
