// tasks.db (see tasks.js): its tables, opening it, and the rows every part of the tasks reads and writes.
import { join } from 'node:path'
import { onForget } from '../forget.ts'
import { dataDir } from '../platform.ts'
import { openStore } from '../store.ts'
import { t } from '../words.ts'

const VERSION = 3
const SCHEMA = `
  CREATE TABLE lists (
    id TEXT PRIMARY KEY,
    -- 'local', or the ID of the account whose list it is.
    source TEXT NOT NULL,
    remote TEXT, name TEXT NOT NULL, color TEXT, writable INTEGER NOT NULL DEFAULT 1,
    cursor TEXT, checked TEXT, failures INTEGER NOT NULL DEFAULT 0, error TEXT,
    -- Left out of the views, in Dispatch alone.
    hidden INTEGER NOT NULL DEFAULT 0
  );
  -- A CalDAV list's resources, each as the server gave it; ics is null for one that holds no task, kept for its ETag.
  CREATE TABLE resources (list TEXT NOT NULL, href TEXT NOT NULL, etag TEXT, ics TEXT, PRIMARY KEY (list, href));
  CREATE TABLE tasks (
    id TEXT PRIMARY KEY, list TEXT NOT NULL,
    -- Where a CalDAV task is, and its UID; a Google or Microsoft task's ID there; null for the Mac's own.
    href TEXT, uid TEXT, remote TEXT,
    parent TEXT, title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', due TEXT, important INTEGER NOT NULL DEFAULT 0,
    done TEXT, created TEXT NOT NULL,
    -- When to remind of it, an instant; a task due at a time without one reminds then.
    remind TEXT,
    -- How it repeats, as an iCalendar RRULE (see repeatOf in ical.js); ticked off, the next one is made.
    repeat TEXT
  );
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE INDEX tasks_by_list ON tasks (list, href);
  -- The conversation a task was made from, by its Message-ID, with what the task shows of it.
  CREATE TABLE links (task TEXT PRIMARY KEY, message_id TEXT NOT NULL, account TEXT, subject TEXT, sender TEXT, date TEXT, address TEXT);
  CREATE INDEX links_by_message ON links (message_id);
`
// A task's files: on this Mac and on CalDAV they are kept whole (`content`), as CalDAV's ATTACH lines are read; To Do's are fetched when one is opened.
const FILES = `
  CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY, task TEXT NOT NULL,
    -- Where the source keeps it: To Do's ID for it, or the ID of an ATTACH line; null for the Mac's own.
    remote TEXT, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, content BLOB
  );
  CREATE INDEX IF NOT EXISTS files_by_task ON files (task);
  CREATE TRIGGER IF NOT EXISTS files_gone AFTER DELETE ON tasks BEGIN DELETE FROM files WHERE task = old.id; END;
`
// What waits for an account's server, in the order it was done: a CalDAV resource to put or delete, { kind: 'put', href,
// ics, etag, create } or { kind: 'delete', href, etag }; or a task of Google's or Microsoft's to make, change or delete,
// { kind: 'create', task, fields, parent, mail }, { kind: 'update', task, was, patch }, { kind: 'remove', task, remote, parent },
// naming tasks by their IDs here; or a file of To Do's to add or take away, { kind: 'attach', task, file } or { kind:
// 'detach', task, file, remote }. Each with the `title` of its task, to say what it was.
const WAITING = `
  CREATE TABLE IF NOT EXISTS waiting (seq INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, list TEXT NOT NULL, action TEXT NOT NULL);
`
// The order the user gave tasks, Dispatch's own for every list, apart from the tasks a sync makes again: lower first, and
// a task never moved after every one that was, as they were made.
const POSITIONS = `
  CREATE TABLE IF NOT EXISTS positions (task TEXT PRIMARY KEY, position REAL NOT NULL);
`
// A repeating task's due time or reminder as its rule gave it, a wall time here (YYYY-MM-DDTHH:MM:SS), where that time
// isn't one that day, as 02:30 the night the clocks go forward, and the instant kept is an hour later: so that the next
// comes back to 02:30. Apart from the tasks a sync makes again, and only read while the instant is still the one it gives.
const TYPED = `
  CREATE TABLE IF NOT EXISTS typed (task TEXT PRIMARY KEY, due TEXT, remind TEXT);
`
// A Google task assigned to the account in Docs or Chat, which is deleted there too and has no steps.
const ASSIGNED = 'ALTER TABLE tasks ADD COLUMN assigned INTEGER NOT NULL DEFAULT 0'
// The changes to a database of an older version, by the version each makes (see store.js).
const MIGRATIONS: Record<number, string | ((db: Database) => void)> = {
  // 2: what version 1 took up as it was opened, which a file of it may have some of already.
  2: (db) => {
    db.exec(`${FILES}${WAITING}${POSITIONS}${TYPED}`)
    if (!db.prepare('PRAGMA table_info(tasks)').all().some((c) => c.name === 'assigned')) db.exec(ASSIGNED)
  },
  // 3: the address of whom the mail is from, beside their name.
  3: 'ALTER TABLE links ADD COLUMN address TEXT',
}
export const LOCAL = 'local'

export type Database = import('node:sqlite').DatabaseSync
export type ListRow = { id: string; source: string; remote: string | null; name: string; color: string | null; writable: number; cursor: string | null; checked: string | null; failures: number; error: string | null; hidden: number }
export type ResourceRow = { list: string; href: string; etag: string | null; ics: string | null }
export type TaskRow = { id: string; list: string; href: string | null; uid: string | null; remote: string | null; parent: string | null; title: string; notes: string; due: string | null; important: number; done: string | null; created: string; remind: string | null; repeat: string | null; assigned: number }
export type LinkRow = { task: string; message_id: string; account: string | null; subject: string | null; sender: string | null; date: string | null; address: string | null }
export type FileRow = { id: string; task: string; remote: string | null; name: string; type: string; size: number; content: Uint8Array | null }
export type WaitingRow = { seq: number; source: string; list: string; action: string }
export type PositionRow = { task: string; position: number }
export type TypedRow = { task: string; due: string | null; remind: string | null }

let db: Database | null = null

/** Opens tasks.db, in `dir` or the app data folder, with the list on this Mac in it. */
export function open(dir = dataDir()) {
  if (db) return db
  // The Mac's own tasks and the changes waiting for servers are in here, so it is never made again.
  const opened: Database = openStore(join(dir, 'tasks.db'), { version: VERSION, schema: `${SCHEMA}${FILES}${WAITING}${POSITIONS}${TYPED}${ASSIGNED};`, migrations: MIGRATIONS, newer: t('The tasks were saved by a newer Dispatch.') })
  db = opened
  opened.exec('DELETE FROM positions WHERE task NOT IN (SELECT id FROM tasks)')
  opened.exec('DELETE FROM typed WHERE task NOT IN (SELECT id FROM tasks)')
  // The first list on this Mac, unless there is another: one that was deleted stays so.
  opened.prepare("INSERT INTO lists (id, source, name, writable) SELECT ?, ?, 'On this Mac', 1 WHERE NOT EXISTS (SELECT 1 FROM lists WHERE source = ?)").run(LOCAL, LOCAL, LOCAL)
  return opened
}

export function close() {
  db?.close()
  db = null
}

export const data = () => db ?? open()

export const listRow = (id: string) => (data().prepare('SELECT * FROM lists WHERE id = ?').get(id) as ListRow | undefined)

export function inTransaction<T>(work: () => T) {
  const db = data()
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

export const row = (id: string) => {
  const found = (data().prepare('SELECT * FROM tasks WHERE id = ?').get(id) as TaskRow | undefined)
  if (!found) throw new Error(t('That task is no longer there.'))
  return found
}

export function deleteRow(id: string) {
  data().prepare('DELETE FROM links WHERE task = ?').run(id)
  data().prepare('DELETE FROM positions WHERE task = ?').run(id)
  data().prepare('DELETE FROM tasks WHERE id = ?').run(id)
}

/**
 * Forgets a list and its tasks here.
 */
export function dropList(id: string) {
  inTransaction(() => {
    for (const table of ['links', 'positions']) data().prepare(`DELETE FROM ${table} WHERE task IN (SELECT id FROM tasks WHERE list = ?)`).run(id)
    for (const table of ['tasks', 'resources']) data().prepare(`DELETE FROM ${table} WHERE list = ?`).run(id)
    data().prepare('DELETE FROM lists WHERE id = ?').run(id)
  })
}

/**
 * Forgets the lists of an account that is removed, or whose calendars are no longer shown.
 */
export function forget(accountId: string) {
  for (const { id } of (data().prepare('SELECT id FROM lists WHERE source = ?').all(accountId) as Pick<ListRow, 'id'>[])) dropList(id)
  data().prepare('DELETE FROM waiting WHERE source = ?').run(accountId)
}
onForget(forget)

/**
 * Whether changes in an account's lists wait for its server (see waiting.js).
 */
export const waitsFor = (source: string) => Boolean(data().prepare('SELECT 1 FROM waiting WHERE source = ?').get(source))
