import { gunzipSync } from 'node:zlib'
import { foldSql, type Migration, type SqlFunction } from '../store.ts'
import { named } from '../text/addresses.ts'
import { wordsOfHtml } from '../text/html.ts'
import { FILE_TEXTS } from './cacheFileTexts.ts'
import { linkKeptReplies } from './cacheQuotes.ts'
import { peopleColumns, recipientsOf } from './cacheRows.ts'
import { originOf } from './forwarded.ts'
import type { DatabaseSync } from 'node:sqlite'

const TRANSLATIONS = 'CREATE TABLE IF NOT EXISTS translations (account TEXT NOT NULL, key TEXT NOT NULL, texts TEXT NOT NULL, PRIMARY KEY (account, key))'
const WAITING = 'CREATE TABLE IF NOT EXISTS waiting (seq INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, action TEXT NOT NULL)'
const FLIGHTS = 'CREATE TABLE IF NOT EXISTS flights (account TEXT NOT NULL, message_id TEXT NOT NULL, sent TEXT NOT NULL, booked TEXT NOT NULL, cancelled TEXT NOT NULL, codes TEXT NOT NULL, named TEXT NOT NULL, PRIMARY KEY (account, message_id))'
const STAYS = 'CREATE TABLE IF NOT EXISTS stays (account TEXT NOT NULL, message_id TEXT NOT NULL, sent TEXT NOT NULL, booked TEXT NOT NULL, cancelled TEXT NOT NULL, PRIMARY KEY (account, message_id))'
const INVITES =
  'CREATE TABLE IF NOT EXISTS invites (account TEXT NOT NULL, message_id TEXT NOT NULL, sent TEXT NOT NULL, meeting TEXT NOT NULL, sequence TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL, location TEXT NOT NULL, cancelled TEXT NOT NULL, repeat TEXT, lastEnds TEXT, PRIMARY KEY (account, message_id))'
const TEXT_TRIGGERS = `
  CREATE TRIGGER messages_added AFTER INSERT ON messages BEGIN
    INSERT INTO text (rowid, subject, people, body) VALUES (new.rowid, fold(new.subject), fold(new.people), searched(new.body, new.html));
  END;
  CREATE TRIGGER messages_removed AFTER DELETE ON messages BEGIN
    INSERT INTO text (text, rowid, subject, people, body) VALUES ('delete', old.rowid, fold(old.subject), fold(old.people), searched(old.body, old.html));
    DELETE FROM refs WHERE message = old.rowid;
    DELETE FROM images WHERE message = old.rowid;
  END;
  CREATE TRIGGER messages_changed AFTER UPDATE OF subject, people, body, html ON messages BEGIN
    INSERT INTO text (text, rowid, subject, people, body) VALUES ('delete', old.rowid, fold(old.subject), fold(old.people), searched(old.body, old.html));
    INSERT INTO text (rowid, subject, people, body) VALUES (new.rowid, fold(new.subject), fold(new.people), searched(new.body, new.html));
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
    -- The source its attachments' text was read from, by which file_texts keeps it; empty for none, null until read.
    file_text TEXT,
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
  CREATE VIRTUAL TABLE text USING fts5 (subject, people, body, content = 'messages', content_rowid = 'rowid', tokenize = 'unicode61 remove_diacritics 2');
  ${TEXT_TRIGGERS}
  ${FILE_TEXTS}
`

const searched: SqlFunction = (body, html) =>
  foldSql(body || (html instanceof Uint8Array && html.length ? wordsOfHtml(gunzipSync(html).toString('utf8')) : null))

function addColumn(db: DatabaseSync, table: string, column: string) {
  const columns = db.prepare('SELECT name FROM pragma_table_info(?)').all(table) as { name: string }[]
  if (!columns.some((c) => c.name === column.split(' ')[0])) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column}`)
}

function keepOrigins(db: DatabaseSync) {
  const set = db.prepare('UPDATE messages SET origin = ? WHERE rowid = ?')
  for (const found of db.prepare('SELECT rowid, subject, body FROM messages WHERE body IS NOT NULL').iterate()) {
    const { rowid, subject, body } = found as { rowid: number; subject: string; body: string }
    const origin = originOf(body, subject)
    if (origin) set.run(JSON.stringify(origin), rowid)
  }
}

function renamePeople(db: DatabaseSync) {
  const set = db.prepare('UPDATE messages SET sender = ?, recipients = ?, from_text = ?, to_text = ?, cc_text = ?, bcc_text = ?, people = ? WHERE rowid = ?')
  for (const found of db.prepare('SELECT rowid, sender, recipients, cc_text, bcc_text FROM messages').iterate()) {
    const row = found as { rowid: number; sender: string; recipients: string; cc_text: string; bcc_text: string }
    const { sender, recipients, from_text, to_text, cc_text, bcc_text, people } = peopleColumns({ from: named(JSON.parse(row.sender)), to: JSON.parse(row.recipients).map(named), cc: recipientsOf(row.cc_text).map(named), bcc: recipientsOf(row.bcc_text).map(named) })
    set.run(sender, recipients, from_text, to_text, cc_text, bcc_text, people, row.rowid)
  }
}

const HTML_ONLY = "(body IS NULL OR body = '') AND length(html) > 0"

function indexHtml(db: DatabaseSync) {
  db.exec(`INSERT INTO text (text, rowid, subject, people, body) SELECT 'delete', rowid, fold(subject), fold(people), fold(body) FROM messages WHERE ${HTML_ONLY}`)
  db.exec('DROP TRIGGER messages_added; DROP TRIGGER messages_removed; DROP TRIGGER messages_changed')
  db.exec(TEXT_TRIGGERS)
  db.exec(`INSERT INTO text (rowid, subject, people, body) SELECT rowid, fold(subject), fold(people), searched(body, html) FROM messages WHERE ${HTML_ONLY}`)
}

const MIGRATIONS: Record<number, Migration> = {
  16: "ALTER TABLE messages ADD COLUMN email_id TEXT; CREATE INDEX messages_by_email ON messages (account, email_id) WHERE email_id <> ''",
  17: (db) => {
    addColumn(db, 'messages', 'origin TEXT')
    keepOrigins(db)
  },
  18: FLIGHTS,
  19: STAYS,
  20: 'ALTER TABLE messages ADD COLUMN meeting INTEGER',
  21: 'ALTER TABLE messages ADD COLUMN list TEXT',
  22: INVITES,
  23: WAITING,
  24: renamePeople,
  25: 'ALTER TABLE messages ADD COLUMN headers BLOB',
  26: TRANSLATIONS,
  27: (db) => {
    addColumn(db, 'invites', 'repeat TEXT')
    addColumn(db, 'invites', 'lastEnds TEXT')
    addColumn(db, 'messages', 'invite INTEGER')
  },
  28: linkKeptReplies,
  29: linkKeptReplies,
  30: indexHtml,
  31: (db) => {
    addColumn(db, 'messages', 'file_text TEXT')
    db.exec(FILE_TEXTS)
  },
}

export const COPY = { version: 31, schema: SCHEMA, migrations: MIGRATIONS, rebuildable: true, keep: ['waiting'], functions: { fold: foldSql, searched } }
