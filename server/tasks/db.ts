import { join } from 'node:path'
import { onForget } from '../forget.ts'
import { dataDir } from '../platform.ts'
import { lazyStore, openStore } from '../store.ts'
import { waitingTable } from '../queue.ts'
import type { Kind } from '../syncing.ts'
import { t } from '../text/words.ts'
import type { DatabaseSync } from 'node:sqlite'
import type { Action } from './waiting.ts'

const VERSION = 5
const SCHEMA = `
  CREATE TABLE lists (
    id TEXT PRIMARY KEY,
    -- 'local', or the ID of the account whose list it is.
    source TEXT NOT NULL,
    remote TEXT, name TEXT NOT NULL, color TEXT, writable INTEGER NOT NULL DEFAULT 1,
    cursor TEXT, checked TEXT, failures INTEGER NOT NULL DEFAULT 0, error TEXT,
    -- Left out of the views, in Dispatch alone.
    hidden INTEGER NOT NULL DEFAULT 0,
    -- The source's mark of the list as its lists were last asked for (FoundList's stamp).
    stamp TEXT,
    -- An account's list renamed or recolored in Dispatch alone, over the name and color its source gives.
    own_name TEXT, own_color TEXT
  );
  -- A CalDAV list's resources, each as the server gave it; ics is null for one that holds no task, kept for its ETag.
  CREATE TABLE resources (list TEXT NOT NULL, href TEXT NOT NULL, etag TEXT, ics TEXT, PRIMARY KEY (list, href));
  CREATE TABLE tasks (
    id TEXT PRIMARY KEY, list TEXT NOT NULL,
    -- The task's ID where its source keeps it (a CalDAV task's UID); null for the Mac's own.
    remote TEXT,
    parent TEXT, title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', due TEXT, important INTEGER NOT NULL DEFAULT 0,
    done TEXT, created TEXT NOT NULL,
    -- When to remind of it, an instant; a task due at a time without one reminds then.
    remind TEXT,
    -- How it repeats, as an iCalendar RRULE (see repeatOf in rrule.ts); ticked off, the next one is made.
    repeat TEXT
  );
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE INDEX tasks_by_list ON tasks (list);
  -- The conversation a task was made from, by its Message-ID, with what the task shows of it.
  CREATE TABLE links (task TEXT PRIMARY KEY, message_id TEXT NOT NULL, account TEXT, subject TEXT, sender TEXT, date TEXT, address TEXT);
  CREATE INDEX links_by_message ON links (message_id);
`
const FILES = `
  CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY, task TEXT NOT NULL,
    -- Where the source keeps it: To Do's ID for it, or the ID of an ATTACH line; null for the Mac's own.
    remote TEXT, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL, content BLOB
  );
  CREATE INDEX IF NOT EXISTS files_by_task ON files (task);
  CREATE TRIGGER IF NOT EXISTS files_gone AFTER DELETE ON tasks BEGIN DELETE FROM files WHERE task = old.id; END;
`
const WAITING = `
  CREATE TABLE IF NOT EXISTS waiting (seq INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL, list TEXT NOT NULL, action TEXT NOT NULL);
`
const POSITIONS = `
  CREATE TABLE IF NOT EXISTS positions (task TEXT PRIMARY KEY, position REAL NOT NULL);
`
const TYPED = `
  CREATE TABLE IF NOT EXISTS typed (task TEXT PRIMARY KEY, due TEXT, remind TEXT);
`
const ASSIGNED = 'ALTER TABLE tasks ADD COLUMN assigned INTEGER NOT NULL DEFAULT 0'
const MIGRATIONS: Record<number, string | ((db: DatabaseSync) => void)> = {
  2: (db) => {
    db.exec(`${FILES}${WAITING}${POSITIONS}${TYPED}`)
    if (!db.prepare('PRAGMA table_info(tasks)').all().some((c) => c.name === 'assigned')) db.exec(ASSIGNED)
  },
  3: 'ALTER TABLE links ADD COLUMN address TEXT',
  4: 'ALTER TABLE lists ADD COLUMN stamp TEXT',
  5: 'ALTER TABLE lists ADD COLUMN own_name TEXT; ALTER TABLE lists ADD COLUMN own_color TEXT',
}
export const LOCAL = 'local'
export const LISTS: Kind = { area: 'tasks', table: 'lists', one: 'list', many: 'task lists' }

export type ListRow = { id: string; source: string; remote: string | null; name: string; color: string | null; writable: number; cursor: string | null; checked: string | null; failures: number; error: string | null; hidden: number; stamp: string | null; own_name: string | null; own_color: string | null }
export type ResourceRow = { list: string; href: string; etag: string | null; ics: string | null }
export type TaskRow = { id: string; list: string; remote: string | null; parent: string | null; title: string; notes: string; due: string | null; important: number; done: string | null; created: string; remind: string | null; repeat: string | null; assigned: number }
export type LinkRow = { task: string; message_id: string; account: string | null; subject: string | null; sender: string | null; date: string | null; address: string | null }
export type FileRow = { id: string; task: string; remote: string | null; name: string; type: string; size: number; content: Uint8Array | null }
export type WaitingRow = { seq: number; source: string; list: string; action: string }
export type PositionRow = { task: string; position: number }
export type TypedRow = { task: string; due: string | null; remind: string | null }

export const { open, close, data, inTransaction } = lazyStore((dir: string = dataDir()) => {
  const opened: DatabaseSync = openStore(join(dir, 'tasks.db'), { version: VERSION, schema: `${SCHEMA}${FILES}${WAITING}${POSITIONS}${TYPED}${ASSIGNED};`, migrations: MIGRATIONS, newer: t('The tasks were saved by a newer Dispatch.') })
  opened.exec('DELETE FROM positions WHERE task NOT IN (SELECT id FROM tasks)')
  opened.exec('DELETE FROM typed WHERE task NOT IN (SELECT id FROM tasks)')
  opened.prepare("INSERT INTO lists (id, source, name, writable) SELECT ?, ?, 'On this Mac', 1 WHERE NOT EXISTS (SELECT 1 FROM lists WHERE source = ?)").run(LOCAL, LOCAL, LOCAL)
  return opened
})

export const listRow = (id: string) => (data().prepare('SELECT * FROM lists WHERE id = ?').get(id) as ListRow | undefined)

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

export function dropList(id: string) {
  inTransaction(() => {
    for (const table of ['links', 'positions']) data().prepare(`DELETE FROM ${table} WHERE task IN (SELECT id FROM tasks WHERE list = ?)`).run(id)
    for (const table of ['tasks', 'resources']) data().prepare(`DELETE FROM ${table} WHERE list = ?`).run(id)
    data().prepare('DELETE FROM lists WHERE id = ?').run(id)
  })
}

export function forget(accountId: string) {
  for (const { id } of (data().prepare('SELECT id FROM lists WHERE source = ?').all(accountId) as Pick<ListRow, 'id'>[])) dropList(id)
  waiting.forget(accountId)
}
onForget(forget)

export const waiting = waitingTable<Action, WaitingRow>(data, 'source')
