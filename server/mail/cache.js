import { app } from 'electron'
import { execFile } from 'node:child_process'
import { chmodSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { gunzipSync, gzipSync } from 'node:zlib'
import { listAccounts, woken } from '../accounts/accounts.js'
import { actionOf } from './actions.js'
import { fold as folded } from '../fold.js'
import { matching } from './cacheQuery.js'
import { closeSources, openSources, readSource, sweepSources, writeSource } from './cacheSources.js'
import { previewOf } from './preview.js'

/*
 * The copy of mail kept on this Mac, in cache/mail.db in the app data folder (see CACHE.md): per account, folder and UID,
 * what the list shows of a message, its plain text where it is recent, its HTML where it is newer still, and a full-text
 * index of the text. sync.js fills it
 * from the servers, and mail.js changes it as it changes the servers; until `open`, as in most tests, nothing is kept.
 */

// A copy of another version is dropped and synced again, rather than changed: all of it comes back from the servers. A
// change to what is kept, or to how it is worked out, counts it up.
const VERSION = 16
// Changes from the version before that only add, made in place so as not to sync all of it again.
const ADDED = { 15: "ALTER TABLE messages ADD COLUMN email_id TEXT; CREATE INDEX messages_by_email ON messages (account, email_id) WHERE email_id <> ''" }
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
  ${TEXT_INDEX}
`
// The most a search answers with, per account.
const FOUND = 200

let db = null

/** Opens the copy, in `dir` or the app data folder, making it the first time. */
export function open(dir = join(app.getPath('userData'), 'cache')) {
  if (db) return
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, 'mail.db')
  db = new DatabaseSync(file)
  db.function('fold', { deterministic: true }, (text) => (text == null ? null : folded(text)))
  chmodSync(file, 0o600)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL')
  const was = db.prepare('PRAGMA user_version').get().user_version
  if (was === VERSION - 1 && ADDED[was]) {
    db.exec('BEGIN')
    db.exec(ADDED[was])
    db.exec(`PRAGMA user_version = ${VERSION}`)
    db.exec('COMMIT')
  } else if (was !== VERSION) {
    const tables = db.prepare("SELECT name, type FROM sqlite_master WHERE type IN ('table', 'trigger') AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'text_%'").all()
    db.exec('BEGIN')
    for (const { name, type } of tables) db.exec(`DROP ${type.toUpperCase()} IF EXISTS "${name}"`)
    db.exec(SCHEMA)
    db.exec(`PRAGMA user_version = ${VERSION}`)
    db.exec('COMMIT')
  }
  openSources(dir)
  sweep()
  // Everything here comes back from the servers, so it stays out of Time Machine.
  if (process.platform === 'darwin') execFile('tmutil', ['addexclusion', dir], () => {})
}

/** Closes the copy; afterwards nothing is kept until it opens again. */
export function close() {
  db?.close()
  db = null
  closeSources()
}

export const isOpen = () => Boolean(db)

function inTransaction(work) {
  db.exec('BEGIN')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

/**
 * What was last synced of a folder: { uidvalidity, modseq, complete, synced, uidnext, flagsChecked }, or null before its
 * first sync.
 */
export function folder(accountId, path) {
  if (!db) return null
  const row = db.prepare('SELECT uidvalidity, modseq, complete, synced, uidnext, flags_checked FROM folders WHERE account = ? AND path = ?').get(accountId, path)
  if (!row) return null
  const { flags_checked: flagsChecked, ...rest } = row
  return { ...rest, complete: Boolean(row.complete), flagsChecked }
}

/** Keeps how far a folder synced; `uidnext` and `flagsChecked` stay as they were unless given. */
export function saveFolder(accountId, path, { uidvalidity = null, modseq = null, complete = false, uidnext = null, flagsChecked = null }) {
  db?.prepare(
    `INSERT INTO folders (account, path, uidvalidity, modseq, complete, synced, uidnext, flags_checked) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (account, path) DO UPDATE SET uidvalidity = excluded.uidvalidity, modseq = excluded.modseq, complete = excluded.complete,
       synced = excluded.synced, uidnext = coalesce(excluded.uidnext, uidnext), flags_checked = coalesce(excluded.flags_checked, flags_checked)`,
  ).run(accountId, path, uidvalidity, modseq, complete ? 1 : 0, new Date().toISOString(), uidnext, flagsChecked)
}

/** Drops a folder's copy, as when its UIDVALIDITY changed and its UIDs mean other messages now. */
export function dropFolder(accountId, path) {
  if (!db) return
  inTransaction(() => {
    db.prepare('DELETE FROM messages WHERE account = ? AND folder = ?').run(accountId, path)
    db.prepare('DELETE FROM folders WHERE account = ? AND path = ?').run(accountId, path)
  })
}

/**
 * Moves the copy of a folder, and of the folders in it, to the path it was renamed to, as IMAP renames them all; what was
 * kept under the new paths before goes.
 */
export function renameFolder(accountId, from, to, delimiter) {
  if (!db) return
  const under = (column) => `(${column} = ? OR substr(${column}, 1, ?) = ?)`
  const args = [from, from.length + delimiter.length, from + delimiter]
  const target = [to, to.length + delimiter.length, to + delimiter]
  inTransaction(() => {
    db.prepare(`DELETE FROM messages WHERE account = ? AND ${under('folder')}`).run(accountId, ...target)
    db.prepare(`DELETE FROM folders WHERE account = ? AND ${under('path')}`).run(accountId, ...target)
    db.prepare(`UPDATE messages SET folder = ? || substr(folder, ?) WHERE account = ? AND ${under('folder')}`).run(to, from.length + 1, accountId, ...args)
    db.prepare(`UPDATE folders SET path = ? || substr(path, ?) WHERE account = ? AND ${under('path')}`).run(to, from.length + 1, accountId, ...args)
  })
}

/** Everything kept of an account, removed with it. */
export function forget(accountId) {
  if (!db) return
  inTransaction(() => {
    db.prepare('DELETE FROM messages WHERE account = ?').run(accountId)
    db.prepare('DELETE FROM folders WHERE account = ?').run(accountId)
    db.prepare('DELETE FROM lists WHERE account = ?').run(accountId)
    db.prepare('DELETE FROM summaries WHERE account = ?').run(accountId)
  })
}

/** The summary kept of a conversation, by its account and `key`, or null. */
export const summaryOf = (accountId, key) => db?.prepare('SELECT text FROM summaries WHERE account = ? AND key = ?').get(accountId, key)?.text ?? null

export function saveSummary(accountId, key, text) {
  db?.prepare('INSERT OR REPLACE INTO summaries (account, key, text, made) VALUES (?, ?, ?, ?)').run(accountId, key, text, new Date().toISOString())
}

/** An account's folders as last listed, or null. */
export function folderList(accountId) {
  const row = db?.prepare('SELECT folders FROM lists WHERE account = ?').get(accountId)
  return row ? JSON.parse(row.folders) : null
}

/** What separates an account's folder from the one it is in, as its server last said, or null. */
export function folderDelimiter(accountId) {
  return db?.prepare('SELECT delimiter FROM lists WHERE account = ?').get(accountId)?.delimiter ?? null
}

/** Keeps an account's folders as listed; `delimiter` stays as it was unless given. */
export function saveFolderList(accountId, list, delimiter = null) {
  db?.prepare(
    'INSERT INTO lists (account, folders, delimiter) VALUES (?, ?, ?) ON CONFLICT (account) DO UPDATE SET folders = excluded.folders, delimiter = coalesce(excluded.delimiter, delimiter)',
  ).run(accountId, JSON.stringify(list), delimiter)
}

/**
 * The messages for Spotlight (spotlight.js): those dated `since` or later, at most `limit`, newest first, once each by
 * account and Message-ID, outside the folders `skip` names ([{ account, path }]) and without drafts or those with no
 * Message-ID; with whom they are from and to, and their plain text where kept.
 */
export function forSpotlight(since, skip, limit) {
  if (!db) return []
  const skipped = skip.map(() => '(account = ? AND folder = ?)').join(' OR ') || '0'
  return db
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
    .all(since, ...skip.flatMap((f) => [f.account, f.path]), JSON.stringify(listAccounts().map((a) => a.id)), limit)
    .map((row) => ({ accountId: row.account, messageId: row.message_id, date: row.date, subject: row.subject, from: JSON.parse(row.sender), to: JSON.parse(row.recipients), text: row.body ?? row.snippet }))
}

/** The UIDs kept of a folder. */
export function uids(accountId, path) {
  if (!db) return []
  return db.prepare('SELECT uid FROM messages WHERE account = ? AND folder = ?').all(accountId, path).map((r) => r.uid)
}

/** People as `people` wrote them, "Name <address>" joined by commas, a name with a comma in it ("Müller, Hans") whole. */
function recipientsOf(text) {
  return text
    .replace(/^[\s,]+|[\s,]+$/g, '')
    .split(/(?<=>)\s*,\s*/)
    .flatMap((entry) => {
      const found = entry.match(/^([^<>]*)<([^<>\s]+@[^<>\s]+)>$/)
      return found ? [{ name: found[1].trim(), address: found[2].toLowerCase() }] : []
    })
}

const people = (list = []) => list.map((p) => [p.name, p.address && `<${p.address}>`].filter(Boolean).join(' ')).join(', ')

/**
 * Keeps messages of a folder, as mail.js summarises them with their cc, bcc and whether they have attachments,
 * and with `body` their plain text. A message kept already is brought up to date; its plain text stays unless given, and
 * its preview once its HTML is kept, which may have made a better one (see putHtml).
 */
export function put(accountId, path, records) {
  if (!db || !records.length) return
  const upsert = db.prepare(
    `INSERT INTO messages (account, folder, uid, message_id, thread_id, parents, sender, recipients, from_text, to_text, cc_text, bcc_text,
       people, subject, date, seen, starred, draft, answered, forwarded, bulk, attachment, snippet, body, files, labels, zone, reply_to, email_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (account, folder, uid) DO UPDATE SET message_id = excluded.message_id, thread_id = excluded.thread_id, parents = excluded.parents,
       sender = excluded.sender, recipients = excluded.recipients, from_text = excluded.from_text, to_text = excluded.to_text, cc_text = excluded.cc_text,
       bcc_text = excluded.bcc_text, people = excluded.people, subject = excluded.subject, date = excluded.date, seen = excluded.seen,
       starred = excluded.starred, draft = excluded.draft, answered = excluded.answered, forwarded = excluded.forwarded, bulk = excluded.bulk, attachment = excluded.attachment, snippet = CASE WHEN html IS NULL THEN excluded.snippet ELSE snippet END,
       body = coalesce(excluded.body, body), files = coalesce(excluded.files, files), labels = excluded.labels,
       zone = coalesce(excluded.zone, zone), reply_to = coalesce(excluded.reply_to, reply_to), email_id = coalesce(excluded.email_id, email_id)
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
      const { rowid } = upsert.get(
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
      )
      unref.run(rowid)
      for (const id of m.parents ?? []) ref.run(rowid, accountId, id)
    }
  })
}

/** The recent messages of a folder whose plain text is not kept yet, newest first, by UID. */
export function wantingBodies(accountId, path, since, limit) {
  if (!db) return []
  return db
    .prepare('SELECT uid FROM messages WHERE account = ? AND folder = ? AND body IS NULL AND date >= ? ORDER BY date DESC LIMIT ?')
    .all(accountId, path, since, limit)
    .map((r) => r.uid)
}

/** Keeps the plain text of messages, `bodies` mapping UIDs to it; a message without any keeps ''. */
export function putBodies(accountId, path, bodies) {
  if (!db || !bodies.size) return
  const set = db.prepare('UPDATE messages SET body = ? WHERE account = ? AND folder = ? AND uid = ?')
  inTransaction(() => bodies.forEach((body, uid) => set.run(body, accountId, path, uid)))
}

/** The messages of a folder since `since` whose HTML is not kept yet, newest first, by UID. */
export function wantingHtml(accountId, path, since, limit) {
  if (!db) return []
  return db
    .prepare('SELECT uid FROM messages WHERE account = ? AND folder = ? AND html IS NULL AND date >= ? ORDER BY date DESC LIMIT ?')
    .all(accountId, path, since, limit)
    .map((r) => r.uid)
}

/**
 * Lets go of the text, the HTML and the images of messages older than `since`, which are then not wanted again. What the
 * list shows, and the page a message points to, stay.
 */
export function dropOld(since) {
  if (!db) return
  inTransaction(() => {
    db.prepare('DELETE FROM images WHERE message IN (SELECT rowid FROM messages WHERE date < ? AND images IS NOT NULL)').run(since)
    db.prepare('UPDATE messages SET body = NULL, html = NULL, images = NULL WHERE date < ? AND (body IS NOT NULL OR html IS NOT NULL OR images IS NOT NULL)').run(since)
  })
}

/** Keeps the HTML of messages, `html` mapping UIDs to it, and the page each points to; a message without any keeps ''. */
export function putHtml(accountId, path, html) {
  if (!db || !html.size) return
  const sender = db.prepare('SELECT sender, snippet FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  const set = db.prepare('UPDATE messages SET html = ?, action = ?, snippet = ? WHERE account = ? AND folder = ? AND uid = ?')
  inTransaction(() =>
    html.forEach((text, uid) => {
      const row = sender.get(accountId, path, uid)
      if (row) set.run(text ? gzipSync(text) : new Uint8Array(), actionText(text, row.sender), previewOf(row.snippet, text), accountId, path, uid)
    }),
  )
}

/**
 * The newest messages since `since` whose HTML is kept, and not yet looked at for images, as { uid, html }, up to `limit`.
 * The images are those its parts hold, so a message is only looked at once its HTML is here.
 */
export function wantingImages(accountId, path, since, limit) {
  if (!db) return []
  return db
    .prepare('SELECT uid, html FROM messages WHERE account = ? AND folder = ? AND images IS NULL AND length(html) > 0 AND date >= ? ORDER BY date DESC LIMIT ?')
    .all(accountId, path, since, limit)
    .map((r) => ({ uid: r.uid, html: gunzipSync(r.html).toString('utf8') }))
}

/** The bytes of all images kept, to keep them within what the copy may use. */
export const imageBytes = () => db?.prepare('SELECT coalesce(sum(length(data)), 0) AS n FROM images').get().n ?? 0

/**
 * Keeps the images of messages, `images` mapping UIDs to [{ cid, type, data }]; a message without any is looked at all the same.
 * Replaces what was kept of a message.
 */
export function putImages(accountId, path, images) {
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
  })
}

/** The UIDs of up to `limit` messages of a folder since `since` not yet kept as they came, newest first. */
export function wantingSources(accountId, path, since, limit) {
  if (!db) return []
  return db
    .prepare('SELECT uid FROM messages WHERE account = ? AND folder = ? AND source IS NULL AND date >= ? ORDER BY date DESC LIMIT ?')
    .all(accountId, path, since, limit)
    .map((r) => r.uid)
}

/** Keeps messages as they came, `sources` mapping UIDs to their bytes, or to null for one not to keep, which isn't asked for again. */
export function putSources(accountId, path, sources) {
  if (!db || !sources.size) return
  const set = db.prepare('UPDATE messages SET source = ?, source_bytes = ? WHERE account = ? AND folder = ? AND uid = ?')
  inTransaction(() =>
    sources.forEach((bytes, uid) => {
      const kept = bytes ? writeSource(bytes) : { name: '', bytes: null }
      set.run(kept.name, kept.bytes, accountId, path, uid)
    }),
  )
}

/** Whether the copy keeps a message as it came. */
export const hasSource = (accountId, path, uid) => Boolean(db?.prepare('SELECT source FROM messages WHERE account = ? AND folder = ? AND uid = ?').get(accountId, path, uid)?.source)

/** A message as it came, as the copy keeps it; null where it doesn't. */
export function keptSource(accountId, path, uid) {
  const name = db?.prepare('SELECT source FROM messages WHERE account = ? AND folder = ? AND uid = ?').get(accountId, path, uid)?.source
  return name ? readSource(name) : null
}

/** The bytes the messages kept as they came take, to keep them within what the copy may use; a file several rows name counts once. */
export const sourceBytes = () => db?.prepare("SELECT coalesce(sum(source_bytes), 0) AS n FROM (SELECT DISTINCT source, source_bytes FROM messages WHERE source <> '')").get().n ?? 0

/** Lets go of the messages kept as they came of mail older than `since`, which are then not wanted again. */
export function dropOldSources(since) {
  if (!db) return
  db.prepare('UPDATE messages SET source = NULL, source_bytes = NULL WHERE date < ? AND source IS NOT NULL').run(since)
  sweep()
}

/** Lets go of the files of messages kept as they came that no message names any more, as when it left the folder; returns how many. */
export function sweep() {
  if (!db) return 0
  return sweepSources(new Set(db.prepare("SELECT DISTINCT source FROM messages WHERE source <> ''").all().map((r) => r.source)))
}

/** The images kept of a message, by Content-ID. */
const imagesOf = (rowid) => new Map(db.prepare('SELECT cid, type, data FROM images WHERE message = ?').all(rowid).map((r) => [r.cid, r]))

/** Shows the images a message's HTML names by `cid:` from the copy, as data: URIs, the way mailparser does for a message just fetched. */
export function withImages(html, images) {
  if (!images.size) return html
  return html.replace(/cid:([^"'\s)>]+)/gi, (all, cid) => {
    const image = images.get(safely(cid).toLowerCase())
    return image ? `data:${image.type};base64,${Buffer.from(image.data).toString('base64')}` : all
  })
}
const safely = (text) => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** What the action column keeps for a message's HTML and its sender, as kept. */
const actionText = (html, sender) => {
  const action = actionOf(html, JSON.parse(sender)?.address)
  return action ? JSON.stringify(action) : ''
}

/** The UIDs of up to `limit` messages of a folder with attachments whose names are not kept yet, newest first. */
export function wantingFiles(accountId, path, limit) {
  if (!db) return []
  return db
    .prepare('SELECT uid FROM messages WHERE account = ? AND folder = ? AND attachment = 1 AND files IS NULL ORDER BY date DESC LIMIT ?')
    .all(accountId, path, limit)
    .map((r) => r.uid)
}

/** The UIDs of up to `limit` messages of a folder since `since` whose sender's offset from UTC is not kept yet, newest first. */
export function wantingZones(accountId, path, since, limit) {
  if (!db) return []
  return db
    .prepare('SELECT uid FROM messages WHERE account = ? AND folder = ? AND zone IS NULL AND date >= ? ORDER BY date DESC LIMIT ?')
    .all(accountId, path, since, limit)
    .map((r) => r.uid)
}

/** Keeps the senders' offsets from UTC of messages, `zones` mapping UIDs to "+0200" or ''. */
export function putZones(accountId, path, zones) {
  if (!db || !zones.size) return
  const set = db.prepare('UPDATE messages SET zone = ? WHERE account = ? AND folder = ? AND uid = ?')
  inTransaction(() => zones.forEach((zone, uid) => set.run(zone, accountId, path, uid)))
}

/** Keeps the attachments of messages, `files` mapping UIDs to [{ name, size, type }]. */
export function putFiles(accountId, path, files) {
  if (!db || !files.size) return
  const set = db.prepare('UPDATE messages SET files = ? WHERE account = ? AND folder = ? AND uid = ?')
  inTransaction(() => files.forEach((list, uid) => set.run(JSON.stringify(list), accountId, path, uid)))
}

/** The UIDs of up to `limit` messages of a folder kept from before the copy had Gmail's IDs. */
export function wantingEmailIds(accountId, path, limit) {
  if (!db) return []
  return db.prepare('SELECT uid FROM messages WHERE account = ? AND folder = ? AND email_id IS NULL LIMIT ?').all(accountId, path, limit).map((r) => r.uid)
}

/** Keeps Gmail's IDs of messages, `ids` mapping UIDs to one, or '' where the host gives none. */
export function putEmailIds(accountId, path, ids) {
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

/**
 * The messages of an account from, to or copied to `address`, newest first, leaving out the folders `skip`; a message in
 * two folders, as Gmail keeps them, shows once. Each as the list shows it, with `files`, its attachments where they are known.
 */
export function withAddress(accountId, address, skip = []) {
  const list = folded(address).match(/[\p{L}\p{N}]+/gu)
  if (!db || !list) return []
  // The index finds the address's words in the people a message names; the address itself, in angle brackets, is then exact.
  const exact = like(`<${address}>`)
  const rows = db
    .prepare(
      `SELECT * FROM messages WHERE account = ? AND rowid IN (SELECT rowid FROM text WHERE text MATCH ?)
         AND (fold(from_text) LIKE ? ESCAPE '\\' OR fold(to_text) LIKE ? ESCAPE '\\' OR fold(cc_text) LIKE ? ESCAPE '\\')
         AND folder NOT IN (${skip.map(() => '?').join(', ')})
       ORDER BY date DESC, uid DESC`,
    )
    .all(accountId, `people : "${list.join(' ')}"`, exact, exact, exact, ...skip)
  const seen = new Set()
  return withWoke(
    accountId,
    rows.filter((row) => !row.message_id || (!seen.has(row.message_id) && seen.add(row.message_id))).map((row) => ({ ...summary(row), files: JSON.parse(row.files ?? '[]'), zone: row.zone || null })),
  )
}

const FLAGS = { '\\Seen': 'seen', '\\Flagged': 'starred', '\\Draft': 'draft', '\\Answered': 'answered', $Forwarded: 'forwarded' }

/** Sets or clears a flag of messages, as the server now has it; returns how many changed. */
export function setFlag(accountId, path, uids, flag, value) {
  const column = FLAGS[flag]
  if (!db || !column || !uids.length) return 0
  const set = db.prepare(`UPDATE messages SET ${column} = ? WHERE account = ? AND folder = ? AND uid = ? AND ${column} != ?`)
  return inTransaction(() => uids.reduce((sum, uid) => sum + Number(set.run(value ? 1 : 0, accountId, path, uid, value ? 1 : 0).changes), 0))
}

/** Brings flags up to date from the server's FETCH FLAGS, `flags` mapping UIDs to their Set of flags; returns how many changed. */
export function putFlags(accountId, path, flags) {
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

/** Brings Gmail's labels up to date from the server's FETCH X-GM-LABELS, `labels` mapping UIDs to their own labels; returns how many changed. */
export function putLabels(accountId, path, labels) {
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
export function label(accountId, conversations, { add = [], remove = [] }) {
  if (!db || !conversations.length) return
  const rows = db.prepare(
    `SELECT rowid, folder, labels FROM messages WHERE account = ? AND (thread_id = ? OR message_id IN (SELECT value FROM json_each(?)))`,
  )
  const set = db.prepare('UPDATE messages SET labels = ? WHERE rowid = ?')
  const drop = db.prepare('DELETE FROM messages WHERE rowid = ?')
  inTransaction(() => {
    for (const { threadId = null, ids = [] } of conversations) {
      for (const row of rows.all(accountId, threadId, JSON.stringify(threadId ? [] : ids))) {
        if (remove.includes(row.folder)) {
          drop.run(row.rowid)
          continue
        }
        const now = new Set(JSON.parse(row.labels ?? '[]'))
        add.forEach((l) => now.add(l))
        remove.forEach((l) => now.delete(l))
        set.run(JSON.stringify([...now].sort()), row.rowid)
      }
    }
  })
}

/** Removes messages of a folder, which the server no longer has there. */
export function remove(accountId, path, uids) {
  if (!db || !uids.length) return
  const drop = db.prepare('DELETE FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  inTransaction(() => uids.forEach((uid) => drop.run(accountId, path, uid)))
}

const COLUMNS =
  'message_id, thread_id, parents, sender, recipients, from_text, to_text, cc_text, bcc_text, people, subject, date, seen, starred, draft, answered, forwarded, bulk, attachment, snippet, body, files, labels, html, zone, action, images, reply_to, source, source_bytes, email_id'

/**
 * Copies messages of folder `from` into folder `to` under their UIDs there, `pairs` being [{ from, to }] UIDs;
 * with `keep` false they leave `from`. A pair without a UID in `to` only leaves; the next sync of `to` brings it.
 */
export function copy(accountId, from, to, pairs, { keep = false } = {}) {
  if (!db || !pairs.length) return
  const find = db.prepare('SELECT rowid FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  const drop = db.prepare('DELETE FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  const clone = db.prepare(`INSERT INTO messages (account, folder, uid, ${COLUMNS}) SELECT account, ?, ?, ${COLUMNS} FROM messages WHERE rowid = ? RETURNING rowid`)
  const refs = db.prepare('INSERT INTO refs (message, account, ref) SELECT ?, account, ref FROM refs WHERE message = ?')
  const pictures = db.prepare('INSERT INTO images (message, cid, type, data) SELECT ?, cid, type, data FROM images WHERE message = ?')
  inTransaction(() => {
    for (const pair of pairs) {
      const source = find.get(accountId, from, pair.from)
      if (source && pair.to && (from !== to || pair.to !== pair.from)) {
        drop.run(accountId, to, pair.to)
        const made = clone.get(to, pair.to, source.rowid).rowid
        refs.run(made, source.rowid)
        pictures.run(made, source.rowid)
      }
      if (!keep) drop.run(accountId, from, pair.from)
    }
  })
}

/** What the copy has of messages of a folder, by UID: their Message-IDs and subjects, to say what waits to be done to them. */
export function described(accountId, path, uids) {
  if (!db || !uids.length) return []
  const get = db.prepare('SELECT uid, message_id, subject FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  return uids.flatMap((uid) => {
    const row = get.get(accountId, path, uid)
    return row ? [{ uid: row.uid, messageId: row.message_id, subject: row.subject }] : []
  })
}

/** The IDs of the accounts whose copy of mail holds a message with `messageId`. */
export function accountsWith(messageId) {
  if (!db || !messageId) return []
  return db.prepare('SELECT DISTINCT account FROM messages WHERE message_id = ?').all(messageId).map((r) => r.account)
}

/** The newest copy of the message with `messageId` in an account, as the list shows it; null where there is none. */
export function withMessageId(accountId, messageId) {
  if (!db || !messageId) return null
  const row = db.prepare('SELECT * FROM messages WHERE account = ? AND message_id = ? ORDER BY date DESC LIMIT 1').get(accountId, messageId)
  return row ? summary(row) : null
}

/** Every copy of the message with `messageId` in an account, by folder and UID, as on Gmail, where it is in each of its labels. */
export function copiesOf(accountId, messageId) {
  if (!db || !messageId) return []
  return db.prepare('SELECT folder, uid FROM messages WHERE account = ? AND message_id = ? AND uid > 0').all(accountId, messageId).map((r) => ({ folder: r.folder, uid: r.uid }))
}

/** Every copy of the messages Gmail's IDs name, as gmail-copy.js reads them: by folder and UID, with their flags and labels. */
export function gmailCopies(accountId, emailIds) {
  if (!db || !emailIds.length) return []
  const rows = db.prepare(`SELECT folder, uid, email_id, seen, starred, draft, answered, forwarded, labels FROM messages WHERE account = ? AND email_id IN (${emailIds.map(() => '?').join(',')})`)
  return rows.all(accountId, ...emailIds).map((r) => ({ folder: r.folder, uid: r.uid, emailId: r.email_id, seen: Boolean(r.seen), starred: Boolean(r.starred), draft: Boolean(r.draft), answered: Boolean(r.answered), forwarded: Boolean(r.forwarded), labels: JSON.parse(r.labels ?? '[]') }))
}

/** Gmail's IDs of messages: those of a folder by UID, or those of conversations ({ threadId, ids }), as the copy has them. */
export function emailIdsOf(accountId, { folder, uids = [], conversations = [] }) {
  if (!db) return []
  const inFolder = db.prepare('SELECT email_id FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  const inConversation = db.prepare('SELECT email_id FROM messages WHERE account = ? AND (thread_id = ? OR message_id IN (SELECT value FROM json_each(?)))')
  const ids = [...uids.map((uid) => inFolder.get(accountId, folder, uid)), ...conversations.flatMap((c) => inConversation.all(accountId, c.threadId ?? null, JSON.stringify(c.threadId ? [] : (c.ids ?? []))))]
  return [...new Set(ids.map((r) => r?.email_id).filter(Boolean))]
}

/** The UID the message with `messageId` has in a folder's copy, as on Gmail, where a message is in each of its labels. */
export function uidWith(accountId, path, messageId) {
  if (!db || !messageId) return null
  return db.prepare('SELECT uid FROM messages WHERE account = ? AND folder = ? AND message_id = ?').get(accountId, path, messageId)?.uid ?? null
}

/**
 * Gmail's ID of a message, which the copy has kept for it: of the one at `uid` in `folder`, else of the one with `messageId` in
 * whichever folder, as Gmail's ID is the same in each. Null where the copy has none.
 */
export function emailIdOf(accountId, { folder, uid, messageId }) {
  if (!db) return null
  const byUid = folder && uid != null ? db.prepare("SELECT email_id AS id FROM messages WHERE account = ? AND folder = ? AND uid = ? AND email_id <> ''").get(accountId, folder, uid) : null
  if (byUid?.id) return byUid.id
  if (!messageId) return null
  return db.prepare("SELECT email_id AS id FROM messages WHERE account = ? AND message_id = ? AND email_id <> '' LIMIT 1").get(accountId, messageId)?.id ?? null
}

/** A message as the copy has it, to read without its server: what the list shows, its Cc, its plain text and its HTML if kept, with the images of its own parts it shows. */
export function kept(accountId, path, uid) {
  const row = db?.prepare('SELECT rowid, * FROM messages WHERE account = ? AND folder = ? AND uid = ?').get(accountId, path, uid)
  return row ? { ...summary(row), cc: row.cc_text, replyTo: row.reply_to ? JSON.parse(row.reply_to) : [], body: row.body, html: row.html?.length ? withImages(gunzipSync(row.html).toString('utf8'), imagesOf(row.rowid)) : null } : null
}

/** How many messages a folder's copy has. */
export function count(accountId, path) {
  if (!db) return 0
  return db.prepare('SELECT count(*) AS n FROM messages WHERE account = ? AND folder = ?').get(accountId, path).n
}

/** How many messages of a folder's copy are unread; with `split`, of those in the splits of the inbox it names (see `homeIn`). */
export function unseen(accountId, path, split) {
  if (!db) return 0
  const { sql, params } = split ? homeIn(split) : { sql: '1', params: [] }
  return db.prepare(`SELECT count(*) AS n FROM messages WHERE account = ? AND folder = ? AND seen = 0 AND (${sql})`).get(accountId, path, ...params).n
}

/** The addresses the messages in `places` ([{ account, path }]) went to, To and Cc, lowercased: from Sent, whom the user has written to. */
export function recipients(places) {
  const found = new Set()
  if (!db) return found
  const rows = db.prepare('SELECT to_text, cc_text FROM messages WHERE account = ? AND folder = ?')
  for (const { account, path } of places) {
    for (const row of rows.all(account, path)) for (const [, address] of `${row.to_text} ${row.cc_text}`.matchAll(/<([^<>\s]+@[^<>\s]+)>/g)) found.add(address.toLowerCase())
  }
  return found
}

/**
 * Who each message of an account is from and went to, To and Cc, leaving out the folders `skip` and drafts, newest first:
 * [{ from, to: [{ name, address }], date }], `from` as the message names its sender. A message in two folders shows once.
 */
export function correspondence(accountId, skip = []) {
  if (!db) return []
  const rows = db
    .prepare(
      `SELECT message_id, sender, to_text, cc_text, date FROM messages
       WHERE account = ? AND draft = 0 AND folder NOT IN (${skip.map(() => '?').join(', ')}) ORDER BY date DESC`,
    )
    .all(accountId, ...skip)
  const seen = new Set()
  return rows
    .filter((row) => !row.message_id || (!seen.has(row.message_id) && seen.add(row.message_id)))
    .map((row) => ({
      from: JSON.parse(row.sender),
      // As people() wrote them: "Name <address>", joined by commas.
      to: recipientsOf(`${row.to_text}, ${row.cc_text}`),
      date: row.date,
    }))
}

/**
 * The messages of a folder from the `offset`th newest on, `limit` of them, as the list shows them; with `split`, only
 * those in the splits of the inbox it names (see `homeIn`).
 */
export function page(accountId, path, offset, limit, split) {
  if (!db) return []
  const { sql, params } = split ? homeIn(split) : { sql: '1', params: [] }
  const rows = db
    .prepare(`SELECT * FROM messages WHERE account = ? AND folder = ? AND (${sql}) ORDER BY date DESC, uid DESC LIMIT ? OFFSET ?`)
    .all(accountId, path, ...params, limit, offset)
  return withWoke(accountId, rows.map(summary))
}

/**
 * The messages of a folder newest first, or with `oldest` oldest first, `limit` of them after the message `after`
 * ({ date, uid }, or a message as the list shows it) or from the first, as the list shows them, and how many come after
 * them; with `split`, only those in the splits of the inbox it names (see `homeIn`). The list's pages go by the last
 * message rather than by how many came before, as mail moved out of the folder since would make a count skip as many.
 * A message back from snoozing goes by when it came back, as new mail would, so it is on the first page however old it is.
 */
export function pageAfter(accountId, path, after, limit, split, oldest = false) {
  if (!db) return { messages: [], left: 0 }
  const { sql, params } = split ? homeIn(split) : { sql: '1', params: [] }
  const when = wokeOrDate(accountId, path)
  const beyond = (at) => (at ? { sql: `(${when.sql}, uid) ${oldest ? '>' : '<'} (?, ?)`, params: [...when.params, at.woke ?? at.date, at.uid] } : { sql: '1', params: [] })
  const from = beyond(after)
  const order = oldest ? 'ASC' : 'DESC'
  const rows = db
    .prepare(`SELECT * FROM messages WHERE account = ? AND folder = ? AND (${sql}) AND ${from.sql} ORDER BY ${when.sql} ${order}, uid ${order} LIMIT ?`)
    .all(accountId, path, ...params, ...from.params, ...when.params, limit)
  const messages = withWoke(accountId, rows.map(summary))
  const rest = rows.length === limit ? beyond(messages.at(-1)) : null
  const left = rest ? db.prepare(`SELECT count(*) AS n FROM messages WHERE account = ? AND folder = ? AND (${sql}) AND ${rest.sql}`).get(accountId, path, ...params, ...rest.params).n : 0
  return { messages, left }
}

/** What a folder's list goes by, as SQL: when a message came back from snoozing (see `withWoke`), else its date. */
function wokeOrDate(accountId, path) {
  const list = woken().filter((w) => w.accountId === accountId && w.folder === path && w.messageId)
  if (!list.length) return { sql: 'date', params: [] }
  const at = new Map()
  for (const w of list) if (!(at.get(w.messageId) > w.at)) at.set(w.messageId, w.at)
  return {
    sql: `coalesce(CASE message_id ${[...at].map(() => 'WHEN ? THEN ?').join(' ')} END, date)`,
    params: [...at].flat(),
  }
}

/**
 * The messages of a split inbox (see splits.js) whose split is one of `homes`, as SQL: the inbox's splits find what
 * `queries` do, `me` in them one of `own`, in this order, and a message is in the first that finds it; a home is the index of a query, or -1 for
 * the inbox's own list, what none of them finds.
 */
function homeIn({ queries, homes, own = [] }, now = new Date()) {
  const found = queries.map((q) => matching(q, now, own))
  const none = (list) => list.map((f) => `NOT (${f.sql})`)
  const home = (i) => (i < 0 ? none(found) : [found[i].sql, ...none(found.slice(0, i))])
  const paramsOf = (i) => (i < 0 ? found : [found[i], ...found.slice(0, i)]).flatMap((f) => f.params)
  if (!homes.length) return { sql: '0', params: [] }
  return { sql: homes.map((i) => `(${home(i).join(' AND ') || '1'})`).join(' OR '), params: homes.flatMap(paramsOf) }
}

/**
 * The messages of a conversation in `folders`: those with the host's thread ID `threadId`, or else those that have or
 * answer one of the Message-IDs `ids`, and those that have or answer theirs, as far as replies to replies go. A message in
 * two of the folders shows once, from the first; oldest first.
 */
export function conversation(accountId, folders, { threadId, ids = [] }) {
  if (!db) return []
  const inFolders = `folder IN (${folders.map(() => '?').join(', ')})`
  let rows
  if (threadId) {
    rows = db.prepare(`SELECT * FROM messages WHERE account = ? AND thread_id = ? AND ${inFolders}`).all(accountId, threadId, ...folders)
  } else {
    const found = new Map()
    const known = new Set(ids)
    let frontier = [...known]
    for (let round = 0; frontier.length && round < 10 && found.size < 500; round++) {
      const list = frontier.map(() => '?').join(', ')
      const more = db
        .prepare(
          `SELECT rowid, * FROM messages WHERE account = ? AND ${inFolders}
             AND (message_id IN (${list}) OR rowid IN (SELECT message FROM refs WHERE account = ? AND ref IN (${list})))`,
        )
        .all(accountId, ...folders, ...frontier, accountId, ...frontier)
      frontier = []
      for (const row of more) {
        if (found.has(row.rowid)) continue
        found.set(row.rowid, row)
        for (const id of [row.message_id, ...JSON.parse(row.parents)]) if (id && !known.has(id)) (known.add(id), frontier.push(id))
      }
    }
    rows = [...found.values()]
  }
  return withWoke(accountId, once(rows.map(summary), folders)).sort((a, b) => a.date.localeCompare(b.date) || a.uid - b.uid)
}

/** Messages in several folders once each, from the folder that comes first in `folders`. */
function once(messages, folders) {
  const rank = (m) => folders.indexOf(m.folder)
  const seen = new Set()
  return messages
    .toSorted((a, b) => rank(a) - rank(b))
    .filter((m) => !m.messageId || (!seen.has(m.messageId) && seen.add(m.messageId)))
}

/**
 * Searches the folders `places` ({ path, outOf }, as mail.searchFolders names them) for a query in Gmail's words, as query.js reads them, without its `in:` terms: words and
 * "phrases" in the subject, the people and the plain text, a bare word also as the start of a longer one; from:, to:, cc:,
 * bcc: and with: (from, to or cc) in a name or address, `me` one of `own`, the account's addresses; subject: in the subject, label: among Gmail's labels,
 * filename: in an attachment's name, has:attachment, rfc822msgid:, is:, before:, after:, older_than:, newer_than:,
 * each turned around by a leading -, and either of those OR joins. Newest first, a message in two of the folders once, from the first;
 * at most `most` of them.
 */
export function search(accountId, places, text, now = new Date(), own = [], most = FOUND) {
  return searchPage(accountId, places, text, { now, own, most }).messages
}

/**
 * A page of what `search` finds, the first or that after the message `after` ({ date, uid, folder, id }, the last one shown), and
 * how many messages come after it; `most` to a page.
 */
export function searchPage(accountId, places, text, { after = null, own = [], now = new Date(), most = FOUND } = {}) {
  if (!db || !places.length) return { messages: [], left: 0 }
  const folders = places.map((p) => p.path)
  // A folder's mail, or with `outOf` only what is not in that folder as well.
  const inPlace = places.map((p) => (p.outOf ? "(folder = ? AND coalesce(message_id, '') NOT IN (SELECT message_id FROM messages WHERE account = ? AND folder = ? AND message_id IS NOT NULL))" : 'folder = ?'))
  const found = matching(text, now, own)
  const where = ['account = ?', `(${inPlace.join(' OR ')})`, `(${found.sql})`]
  const params = [accountId, ...places.flatMap((p) => (p.outOf ? [p.path, accountId, p.outOf] : [p.path])), ...found.params]
  // After the last one shown, whose copy in another of the folders may come next. A UID is a folder's own, so another
  // folder's message may have the same time and UID; one without a Message-ID has no copies to leave out.
  const beyond = (at) => ({ sql: "(date, uid, folder) < (?, ?, ?) AND (? = '' OR coalesce(message_id, '') != ?)", params: [at.date, at.uid, at.folder ?? '', at.id ?? '', at.id ?? ''] })
  const from = after ? beyond(after) : { sql: '1', params: [] }
  const select = db.prepare(`SELECT * FROM messages WHERE ${where.join(' AND ')} AND ${from.sql} ORDER BY date DESC, uid DESC, folder DESC LIMIT ?`)
  // Copies of a message in one folder, or in the folders, make fewer messages than rows: read on until there are a page of them.
  let messages
  for (let limit = most * folders.length; ; limit *= 4) {
    const rows = select.all(...params, ...from.params, limit)
    messages = withWoke(accountId, once(rows.map(summary), folders))
      .sort((a, b) => b.date.localeCompare(a.date) || b.uid - a.uid || (a.folder < b.folder) - (a.folder > b.folder))
      .slice(0, most)
    if (messages.length >= most || rows.length < limit) break
  }
  if (messages.length < most) return { messages, left: 0 }
  const last = messages.at(-1)
  const rest = beyond({ date: last.date, uid: last.uid, folder: last.folder, id: last.messageId })
  const left = db
    .prepare(`SELECT count(DISTINCT coalesce(message_id, folder || ' ' || uid)) AS n FROM messages WHERE ${where.join(' AND ')} AND ${rest.sql}`)
    .get(...params, ...rest.params).n
  return { messages, left }
}

// Text is compared as fold.js folds it; SQL's LIKE and lower() fold only ASCII.
export const like = (value) => `%${folded(value).replace(/[\\%_]/g, (c) => `\\${c}`)}%`

/** A kept message as the list shows it, as mail.js summarises one. */
function summary(row) {
  return {
    id: `${row.account}:${row.folder}:${row.uid}`,
    accountId: row.account,
    folder: row.folder,
    uid: row.uid,
    messageId: row.message_id,
    parents: JSON.parse(row.parents),
    threadId: row.thread_id,
    from: JSON.parse(row.sender),
    to: JSON.parse(row.recipients),
    subject: row.subject,
    date: row.date,
    woke: null,
    seen: Boolean(row.seen),
    starred: Boolean(row.starred),
    draft: Boolean(row.draft),
    answered: Boolean(row.answered),
    forwarded: Boolean(row.forwarded),
    bulk: Boolean(row.bulk),
    ...(row.labels != null && { labels: JSON.parse(row.labels) }),
    snippet: row.snippet,
    ...(row.action && { action: JSON.parse(row.action) }),
  }
}

/** When messages came back from snoozing, which is kept apart from them, as for those fetched live. */
function withWoke(accountId, messages) {
  const list = woken().filter((w) => w.accountId === accountId)
  if (!list.length) return messages
  const at = new Map(list.map((w) => [`${w.folder}\n${w.messageId}`, w.at]))
  return messages.map((m) => ({ ...m, woke: at.get(`${m.folder}\n${m.messageId}`) ?? null }))
}

/** Whether a message of a folder's copy is read: null when the copy has no such message. */
export function seen(accountId, path, uid) {
  const row = db?.prepare('SELECT seen FROM messages WHERE account = ? AND folder = ? AND uid = ?').get(accountId, path, uid)
  return row ? Boolean(row.seen) : null
}
