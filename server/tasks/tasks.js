import { app } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { listAccounts } from '../accounts/accounts.js'
import * as caldav from '../calendar/caldav.js'
import * as gtasks from './gtasks.js'
import { calendarOf, DAY, day, isDay, readTodo, repeatOf } from '../calendar/ical.js'
import * as log from '../log.js'
import * as mstodo from './mstodo.js'
import { unreachable } from '../mail/reach.js'
import { parseRule, walls } from '../calendar/recur.js'
import * as reminders from './reminders.js'
import { changeTodo, newTodo } from './todos.js'
import { computer } from '../system.js'
import { phrase, t } from '../words.js'

/*
 * Tasks (see TASKS.md), in tasks.db beside the settings: the list on this Mac, which is Dispatch's own and held nowhere
 * else, so the file is kept, backed up and never made again; and a copy of the task lists of accounts, which comes back
 * from where it came from, kept in step as calendars are: those an IMAP account's host keeps on its CalDAV server (see
 * caldav.js), as iCalendar, and those of Google Tasks (gtasks.js) and Microsoft To Do (mstodo.js), as each task's
 * fields; and on a Mac, Apple's Reminders (reminders.js), once shown, whose lists are an account's of their own, 'reminders'. A change goes to the server first, and the list is fetched again, so the copy is always what the server made of it.
 *
 * Google's, Microsoft's and Reminders' are sources of one shape: lists(account), changes(account, list) → { cursor, all | changed,
 * removed }, each task { remote, parent, title, notes, due, important, done, created, messageId, subject, steps? }, and
 * create, update and remove, with KEEPS, what their lists keep beside a title, notes and a tick.
 *
 * While an account's server can't be reached, what is changed in its lists is changed in the copy at once and waits in
 * `waiting`, in order, to be done there once it answers (see `flush`); meanwhile its lists are not fetched, which would
 * take the changes back. A task made meanwhile in Google's or Microsoft's has an ID of its own until then.
 *
 * A task as the UI has it: { id, list, title, notes, due, important, done, parent, created, mail }. `due` is a day
 * (YYYY-MM-DD) or an ISO instant, or null; `done` when it was done, or null; `parent` the ID of the task it is a step of;
 * `mail` the conversation it was made from, { messageId, accountId, subject, from, date }, or null.
 */

const VERSION = 1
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
  CREATE TABLE links (task TEXT PRIMARY KEY, message_id TEXT NOT NULL, account TEXT, subject TEXT, sender TEXT, date TEXT);
  CREATE INDEX links_by_message ON links (message_id);
`
// A task's files, in a table of their own so that a database made before them takes it up when opened: on this Mac and on
// CalDAV they are kept whole (`content`), as CalDAV's ATTACH lines are read; To Do's are fetched when one is opened.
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
// { kind: 'create', task, fields, parent, mail }, { kind: 'update', task, was, patch }, { kind: 'remove', remote, parent },
// naming tasks by their IDs here. Each with the `title` of its task, to say what it was.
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
// A Google task assigned to the account in Docs or Chat, which is deleted there too and has no steps: added to a database
// made before them when opened.
const ASSIGNED = 'ALTER TABLE tasks ADD COLUMN assigned INTEGER NOT NULL DEFAULT 0'
/** The most a task can be given in one file, in bytes; a source may take less. */
export const LARGEST = 25_000_000
export const LOCAL = 'local'
/** The source of Reminders' lists, which tasks.js takes as an account's. */
export const REMINDERS = 'reminders'
// An account's lists are fetched every five minutes; after failing, twice as long each time, up to a day.
const EVERY = 5 * 60_000
const LONGEST = 24 * 3600_000
// Tasks done longer ago than this are not listed, though kept.
const DONE_SHOWN = 30 * 86_400_000

let db = null

/** Opens tasks.db, in `dir` or the app data folder, with the list on this Mac in it. */
export function open(dir = app.getPath('userData')) {
  if (db) return db
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, 'tasks.db')
  db = new DatabaseSync(file)
  // The Mac's own tasks are in here, so another version takes the file over rather than making it again.
  if (db.prepare('PRAGMA user_version').get().user_version === 0) {
    db.exec(SCHEMA)
    db.exec(`PRAGMA user_version = ${VERSION}`)
  }
  db.exec(FILES)
  db.exec(WAITING)
  db.exec(POSITIONS)
  db.exec(TYPED)
  if (!db.prepare('PRAGMA table_info(tasks)').all().some((c) => c.name === 'assigned')) db.exec(ASSIGNED)
  db.exec('DELETE FROM positions WHERE task NOT IN (SELECT id FROM tasks)')
  db.exec('DELETE FROM typed WHERE task NOT IN (SELECT id FROM tasks)')
  chmodSync(file, 0o600)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL')
  // The first list on this Mac, unless there is another: one that was deleted stays so.
  db.prepare("INSERT INTO lists (id, source, name, writable) SELECT ?, ?, 'On this Mac', 1 WHERE NOT EXISTS (SELECT 1 FROM lists WHERE source = ?)").run(LOCAL, LOCAL, LOCAL)
  return db
}

export function close() {
  db?.close()
  db = null
}

const data = () => db ?? open()

function inTransaction(work) {
  data().exec('BEGIN')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

const hash = (text) => createHash('sha1').update(text).digest('hex').slice(0, 16)
const listIdFor = (source, remote) => `${source}:${hash(remote)}`
// Google's, Microsoft's and Reminders' sources, by the kind of account.
const SOURCES = { google: gtasks, microsoft: mstodo, reminders }
// What a list keeps beside a title, notes and a tick: a time on its day, whether a task is important, steps, and a reminder.
const ALL = { time: true, important: true, steps: true, reminder: true, repeat: true, files: true }
/** A CalDAV task's ID: the same for as long as it is in its list. */
const taskIdFor = (list, uid) => `t${hash(`${list}\n${uid}`)}`

// --- Lists and tasks

/**
 * Where a list's tasks come from: 'local', 'caldav', 'google', 'microsoft' or 'reminders'; null for an account that no
 * longer shows them.
 */
function kindOf(list) {
  if (list.source === LOCAL) return LOCAL
  const account = accountOf(list.source)
  if (caldav.of(account) && account.kind === 'password') return 'caldav'
  return SOURCES[account?.kind]?.of(account) ? account.kind : null
}

/**
 * The task lists: { id, source, kind, name, color, writable, hidden, keeps, error, waiting }, the accounts' by name, then
 * those on this Mac, the first of them first. `source` is 'local' or the account's ID; `keeps` what the list keeps beside
 * a title, notes and a tick; `waiting` whether changes wait for its server.
 */
export function lists() {
  const accounts = listAccounts()
  // Reminders' after the accounts', and the one on this Mac last.
  const order = (source) => (source === LOCAL ? accounts.length + 1 : source === REMINDERS ? accounts.length : accounts.findIndex((a) => a.id === source))
  return data()
    .prepare('SELECT id, source, name, color, writable, hidden, error FROM lists')
    .all()
    .map((l) => ({ ...l, kind: kindOf(l) }))
    .filter((l) => l.kind)
    .map((l) => ({
      id: l.id,
      source: l.source,
      kind: l.kind,
      name: l.name,
      color: l.color ?? null,
      writable: Boolean(l.writable),
      hidden: Boolean(l.hidden),
      keeps: SOURCES[l.kind]?.KEEPS ?? ALL,
      error: l.error ?? null,
      waiting: waitsFor(l.source),
    }))
    .sort((a, b) => order(a.source) - order(b.source) || Number(b.id === LOCAL) - Number(a.id === LOCAL) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}

/** The list a task goes in when none is named: the first on this Mac. */
export const firstList = () => lists().find((l) => l.source === LOCAL)?.id ?? null

/** Makes another list on this Mac; returns it. */
export function makeList(given = {}) {
  const name = nameOf(given.name)
  const id = `local:${randomUUID()}`
  data().prepare('INSERT INTO lists (id, source, name, color, writable) VALUES (?, ?, ?, ?, 1)').run(id, LOCAL, name, colorOf(given.color))
  log.info('tasks: list made')
  return lists().find((l) => l.id === id)
}

/** Shows or hides a list in the views, in Dispatch alone; and one on this Mac takes another name or color. */
export function changeList(id, given) {
  const list = listRow(id)
  if (!list) throw new Error(t('That list no longer exists.'))
  if (typeof given.hidden === 'boolean') data().prepare('UPDATE lists SET hidden = ? WHERE id = ?').run(given.hidden ? 1 : 0, id)
  if (('name' in given || 'color' in given) && list.source !== LOCAL) throw new Error(t('{list} is named where it is kept.', { list: list.name }))
  if ('name' in given) data().prepare('UPDATE lists SET name = ? WHERE id = ?').run(nameOf(given.name), id)
  if ('color' in given) data().prepare('UPDATE lists SET color = ? WHERE id = ?').run(colorOf(given.color), id)
  return lists().find((l) => l.id === id) ?? null
}

/** Deletes a list on this Mac and the tasks in it, but the last; returns how many tasks went with it. */
export function deleteList(id) {
  const list = listRow(id)
  if (!list) throw new Error(t('That list no longer exists.'))
  if (list.source !== LOCAL) throw new Error(t('{list} is deleted where it is kept.', { list: list.name }))
  if (data().prepare('SELECT count(*) AS n FROM lists WHERE source = ?').get(LOCAL).n < 2) throw new Error(computer(t('The last list on this Mac can’t be deleted.')))
  const { n } = data().prepare('SELECT count(*) AS n FROM tasks WHERE list = ? AND parent IS NULL').get(id)
  drop(id)
  log.info('tasks: list deleted', { tasks: n })
  return n
}

function nameOf(name) {
  const named = typeof name === 'string' ? name.trim() : ''
  if (!named) throw new Error(t('Give the list a name.'))
  return named.slice(0, 200)
}

/** A list's color as #rrggbb, or null for its account's or the accent. */
function colorOf(color) {
  if (color == null || color === '') return null
  if (typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)) return color.toLowerCase()
  throw new Error(t('That is not a color.'))
}

/**
 * Puts tasks in the order `ids` gives, among themselves: they take the places they had, in that order, so that the rest
 * keep theirs. Every task gets a place first, those never moved after the others as they were made, which is how they show.
 */
export function order(ids) {
  if (!Array.isArray(ids) || !ids.length) throw new Error(t('There is nothing to put in order.'))
  inTransaction(() => {
    let last = db.prepare('SELECT max(position) AS last FROM positions').get().last ?? 0
    for (const { id } of db.prepare('SELECT id FROM tasks WHERE id NOT IN (SELECT task FROM positions) ORDER BY created, rowid').all()) {
      db.prepare('INSERT INTO positions (task, position) VALUES (?, ?)').run(id, ++last)
    }
    const places = ids.map((id) => db.prepare('SELECT position FROM positions WHERE task = ?').get(String(id))?.position)
    if (places.some((p) => p === undefined)) throw new Error(t('That task is no longer there.'))
    places.sort((a, b) => a - b).forEach((place, i) => db.prepare('UPDATE positions SET position = ? WHERE task = ?').run(place, String(ids[i])))
  })
  log.info('tasks: put in order', { tasks: ids.length })
}

const shape = (row, files = []) => ({
  id: row.id,
  list: row.list,
  title: row.title,
  notes: row.notes,
  due: row.due ?? null,
  important: Boolean(row.important),
  done: row.done ?? null,
  remind: row.remind ?? null,
  repeat: row.repeat ?? null,
  parent: row.parent ?? null,
  created: row.created,
  position: row.position ?? null,
  attachments: files,
  mail: row.message_id ? { messageId: row.message_id, accountId: row.account ?? null, subject: row.subject ?? null, from: row.sender ?? null, date: row.date ?? null } : null,
})

const fileShape = (f) => ({ id: f.id, name: f.name, type: f.type, size: f.size })

const SELECT = 'SELECT t.*, k.message_id, k.account, k.subject, k.sender, k.date, p.position FROM tasks t LEFT JOIN links k ON k.task = t.id LEFT JOIN positions p ON p.task = t.id'

/** Every task not done, and those done in the last month, in the lists shown. */
export function all(now = Date.now()) {
  const shown = new Set(lists().filter((l) => !l.hidden).map((l) => l.id))
  const files = new Map()
  for (const f of data().prepare('SELECT id, task, name, type, size FROM files ORDER BY rowid').all()) files.set(f.task, [...(files.get(f.task) ?? []), fileShape(f)])
  return data()
    .prepare(`${SELECT} WHERE t.done IS NULL OR t.done >= ? ORDER BY t.created, t.rowid`)
    .all(new Date(now - DONE_SHOWN).toISOString())
    .filter((t) => shown.has(t.list))
    .map((t) => shape(t, files.get(t.id)))
}

/** The Message-IDs of the mail open tasks were made from, in the lists shown, as has:task finds it. */
export const mailWithTasks = () => [...new Set(all().filter((t) => !t.done && t.mail).map((t) => t.mail.messageId))]

/** One task by its ID; null once it has gone. */
export function task(id) {
  const row = data().prepare(`${SELECT} WHERE t.id = ?`).get(id)
  return row ? shape(row, filesOf(id)) : null
}

const filesOf = (id) => data().prepare('SELECT id, name, type, size FROM files WHERE task = ? ORDER BY rowid').all(id).map(fileShape)

/** Forgets the lists of an account that is removed, or whose calendars are no longer shown. */
export function forget(accountId) {
  for (const { id } of data().prepare('SELECT id FROM lists WHERE source = ?').all(accountId)) drop(id)
  data().prepare('DELETE FROM waiting WHERE source = ?').run(accountId)
}

function drop(id) {
  inTransaction(() => {
    for (const table of ['links', 'positions']) db.prepare(`DELETE FROM ${table} WHERE task IN (SELECT id FROM tasks WHERE list = ?)`).run(id)
    for (const table of ['tasks', 'resources']) db.prepare(`DELETE FROM ${table} WHERE list = ?`).run(id)
    db.prepare('DELETE FROM lists WHERE id = ?').run(id)
  })
}

// --- Keeping the accounts' lists in step

let remindersShown = false
/** Reminders as an account, which shows its tasks while Settings says so. */
const remindersAccount = () => ({ id: REMINDERS, kind: 'reminders', tasks: remindersShown })
const accountOf = (source) => (source === REMINDERS ? remindersAccount() : (listAccounts().find((a) => a.id === source) ?? null))

/** Keeps a row for each list an account has, and drops those it no longer has; returns whether any came or went. */
function ensureRows(source, found) {
  const before = new Set(data().prepare('SELECT id FROM lists WHERE source = ?').all(source).map((l) => l.id))
  const ids = new Set(found.map((l) => listIdFor(source, l.remote)))
  inTransaction(() => {
    for (const list of found) {
      db.prepare(
        `INSERT INTO lists (id, source, remote, name, color, writable) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET remote = excluded.remote, name = excluded.name, color = coalesce(excluded.color, color), writable = excluded.writable`,
      ).run(listIdFor(source, list.remote), source, list.remote, list.name, list.color ?? null, list.writable ? 1 : 0)
    }
  })
  const gone = [...before].filter((id) => !ids.has(id))
  gone.forEach(drop)
  return gone.length > 0 || [...ids].some((id) => !before.has(id))
}

/**
 * Asks each account whose tasks are shown, or the one `source` names, which task lists it has; returns whether any came
 * or went. An account whose tasks are no longer shown loses its lists.
 */
async function discover(source) {
  let changed = false
  for (const account of [...listAccounts(), remindersAccount()].filter((a) => !source || a.id === source)) {
    const from = account.kind === 'password' ? (caldav.of(account) ? caldav.taskLists : null) : SOURCES[account.kind]?.of(account) ? SOURCES[account.kind].lists : null
    if (!from) {
      if (data().prepare('SELECT 1 FROM lists WHERE source = ?').get(account.id)) (forget(account.id), (changed = true))
      continue
    }
    try {
      changed = ensureRows(account.id, await from(account)) || changed
    } catch (error) {
      log.failing(`tasks ${account.id}`, 'tasks: could not list an account’s task lists', { account: account.id, error })
    }
  }
  return changed
}

/** Takes what the server says changed into a list: its resources, their tasks, and its cursor for next time. */
function apply(list, { cursor, all, changed = [], removed = [] }) {
  inTransaction(() => {
    if (all) {
      const hrefs = new Set(all.map((r) => r.href))
      for (const { href } of db.prepare('SELECT href FROM resources WHERE list = ?').all(list.id)) if (!hrefs.has(href)) removed.push(href)
    }
    for (const href of removed) {
      db.prepare('DELETE FROM links WHERE task IN (SELECT id FROM tasks WHERE list = ? AND href = ?)').run(list.id, href)
      db.prepare('DELETE FROM tasks WHERE list = ? AND href = ?').run(list.id, href)
      db.prepare('DELETE FROM resources WHERE list = ? AND href = ?').run(list.id, href)
    }
    for (const resource of [...(all ?? []), ...changed]) store(list, resource)
    db.prepare('UPDATE lists SET cursor = ?, checked = ?, failures = 0, error = NULL WHERE id = ?').run(cursor ?? null, new Date().toISOString(), list.id)
  })
  return Boolean(all || changed.length || removed.length)
}

/** Keeps a resource and the tasks in it, which take the place of those it had. */
function store(list, { href, etag, ics }) {
  const read = calendarOf(ics)
  const todos = (read?.todos ?? []).map((t) => readTodo(t, read.zones)).filter((t) => t.uid && !t.cancelled)
  db.prepare('INSERT OR REPLACE INTO resources (list, href, etag, ics) VALUES (?, ?, ?, ?)').run(list.id, href, etag ?? null, todos.length ? ics : null)
  const kept = new Set(todos.map((t) => taskIdFor(list.id, t.uid)))
  // A task that says not when it was made keeps when it was first seen, so that those never put in order keep theirs.
  const seen = new Map()
  for (const { id, created } of db.prepare('SELECT id, created FROM tasks WHERE list = ? AND href = ?').all(list.id, href)) {
    seen.set(id, created)
    if (!kept.has(id)) db.prepare('DELETE FROM links WHERE task = ?').run(id)
  }
  db.prepare('DELETE FROM tasks WHERE list = ? AND href = ?').run(list.id, href)
  for (const todo of todos) {
    const id = taskIdFor(list.id, todo.uid)
    db.prepare('INSERT OR REPLACE INTO tasks (id, list, href, uid, parent, title, notes, due, important, done, created, remind, repeat) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      id,
      list.id,
      href,
      todo.uid,
      todo.parent ? taskIdFor(list.id, todo.parent) : null,
      todo.title,
      todo.notes,
      todo.due,
      todo.important ? 1 : 0,
      todo.done,
      todo.created ?? seen.get(id) ?? new Date().toISOString(),
      todo.remind,
      todo.repeat,
    )
    setFiles(id, todo.attachments.map((a) => ({ ...a, remote: a.id })))
    // The mail a task came from, as the server keeps it, where this Mac knows no more of it.
    if (todo.messageId) db.prepare('INSERT OR IGNORE INTO links (task, message_id) VALUES (?, ?)').run(id, todo.messageId)
  }
}

/** Takes the files a source says a task has in the place of those it had: [{ remote, name, type, size, content? }], `content` base64. */
function setFiles(task, found) {
  db.prepare('DELETE FROM files WHERE task = ?').run(task)
  for (const f of found) {
    db.prepare('INSERT OR REPLACE INTO files (id, task, remote, name, type, size, content) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      `f${hash(`${task}\n${f.remote ?? randomUUID()}`)}`,
      task,
      f.remote ?? null,
      f.name,
      f.type,
      f.size,
      f.content ? Buffer.from(f.content, 'base64') : null,
    )
  }
}

const listRow = (id) => data().prepare('SELECT * FROM lists WHERE id = ?').get(id)

/**
 * Takes what Google or Microsoft says changed into a list: each task, and a task's steps where it gives them, in the
 * place of those it had.
 */
function applyTasks(list, { cursor, all, changed = [], removed = [] }) {
  const idOf = (remote) => taskIdFor(list.id, remote)
  inTransaction(() => {
    const drop = (id) => {
      for (const table of ['links', 'tasks']) db.prepare(`DELETE FROM ${table} WHERE ${table === 'links' ? 'task' : 'id'} IN (SELECT id FROM tasks WHERE id = ? OR parent = ?)`).run(id, id)
    }
    const given = [...(all ?? []), ...changed]
    if (all) {
      const kept = new Set(given.flatMap((t) => [t.remote, ...(t.steps ?? []).map((s) => s.remote)]).map(idOf))
      for (const { id } of db.prepare('SELECT id FROM tasks WHERE list = ?').all(list.id)) if (!kept.has(id)) drop(id)
    }
    for (const remote of removed) drop(idOf(remote))
    const put = (t) => {
      const id = idOf(t.remote)
      // Where it stands among tasks never put in order is by when it was first seen: Google says only when a task last changed.
      const first = db.prepare('SELECT created FROM tasks WHERE id = ?').get(id)?.created
      db.prepare('INSERT OR REPLACE INTO tasks (id, list, remote, parent, title, notes, due, important, done, created, remind, repeat, assigned) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        id,
        list.id,
        t.remote,
        t.parent ? idOf(t.parent) : null,
        t.title,
        t.notes ?? '',
        t.due ?? null,
        t.important ? 1 : 0,
        t.done ?? null,
        first ?? t.created ?? new Date().toISOString(),
        t.remind ?? null,
        t.repeat ?? null,
        t.assigned ? 1 : 0,
      )
      if (t.messageId) db.prepare('INSERT OR IGNORE INTO links (task, message_id, subject) VALUES (?, ?, ?)').run(id, t.messageId, t.subject ?? null)
      if (t.attachments) setFiles(id, t.attachments)
      if (!t.steps) return
      const steps = new Set(t.steps.map((s) => idOf(s.remote)))
      for (const { id: step } of db.prepare('SELECT id FROM tasks WHERE parent = ?').all(id)) if (!steps.has(step)) drop(step)
      t.steps.forEach(put)
    }
    given.forEach(put)
    db.prepare('UPDATE lists SET cursor = ?, checked = ?, failures = 0, error = NULL WHERE id = ?').run(cursor ?? null, new Date().toISOString(), list.id)
  })
  return Boolean(all || changed.length || removed.length)
}

/** Fetches what changed in one of an account's lists; returns whether anything did. */
export async function refresh(id) {
  const list = listRow(id)
  const kind = list && kindOf(list)
  const account = kind && kind !== LOCAL && accountOf(list.source)
  // What waits for the account would be taken back by what its server has now.
  if (!account || waitsFor(list.source)) return false
  const key = `tasks ${id}`
  try {
    const etags = Object.fromEntries(data().prepare('SELECT href, etag FROM resources WHERE list = ?').all(id).map((r) => [r.href, r.etag]))
    const changed = kind === 'caldav' ? apply(list, await caldav.changes(account, { ...list, etags })) : applyTasks(list, await SOURCES[kind].changes(account, list))
    if (log.recovered(key)) log.info('tasks: working again', { list: id })
    return changed
  } catch (error) {
    // Access withdrawn says so on the list; a list deleted at the account's host goes once the account says which it has.
    if ([404, 410].includes(error.status) && (await discover(list.source)) && !listRow(id)) return true
    data().prepare('UPDATE lists SET checked = ?, failures = failures + 1, error = ? WHERE id = ?').run(new Date().toISOString(), error.message, id)
    log.failing(key, 'tasks: could not fetch', { list: id, error })
    return false
  }
}

/** Fetches now what may have changed: one account's lists, after asking it which it has, or all of them. */
export async function refreshNow(source) {
  let changed = false
  for (const waiting of sourcesWaiting().filter((s) => !source || s === source)) changed = (await flush(waiting)) || changed
  changed = (await discover(source)) || changed
  const rows = data().prepare(`SELECT id FROM lists WHERE source != ?${source ? ' AND source = ?' : ''}`).all(LOCAL, ...(source ? [source] : []))
  for (const { id } of rows) changed = (await refresh(id)) || changed
  return changed
}

let timer = null
let notify = null
let tell = () => {}
let unwatch = null

/**
 * Shows Reminders' lists or no longer: shown, they are fetched with the others, and again whenever Reminders says it
 * changed; no longer, they are forgotten here, and stay in Reminders.
 */
export async function showReminders(shown) {
  remindersShown = Boolean(shown)
  watchReminders()
  return refreshNow(REMINDERS)
}

/** Fetches Reminders' lists again whenever Reminders changes, while they are shown and the lists are fetched. */
function watchReminders() {
  unwatch?.()
  unwatch = null
  if (!remindersShown || !timer) return
  let busy = null
  unwatch = reminders.watch(() => {
    busy ??= refreshNow(REMINDERS)
      .then((changed) => changed && notify?.())
      .catch((error) => log.warn('tasks: could not fetch Reminders', { error }))
      .finally(() => (busy = null))
  })
}

/** Hears `(text, alert)` that changes wait for an account's server, and what became of them once it answered. */
export function onNotice(listener) {
  tell = listener
}

/** Fetches each list when it is due, one at a time, after doing what waits for its account, and calls `onChange` when any changed. */
export function start(onChange) {
  notify = onChange
  if (timer) return
  let busy = false
  let listed = 0
  const round = async () => {
    if (busy) return
    busy = true
    try {
      let changed = false
      for (const source of sourcesWaiting()) changed = (await flush(source)) || changed
      if (Date.now() - listed > LONGEST / 4) (changed = await discover()), (listed = Date.now())
      for (const list of data().prepare('SELECT id, checked, failures FROM lists WHERE source != ?').all(LOCAL)) {
        const wait = Math.min(EVERY * 2 ** list.failures, LONGEST)
        if (!list.checked || Date.parse(list.checked) + wait <= Date.now()) changed = (await refresh(list.id)) || changed
      }
      if (changed) onChange()
    } catch (error) {
      log.warn('tasks: could not check', { error })
    } finally {
      busy = false
    }
  }
  round()
  timer = setInterval(round, 60_000)
  timer.unref?.()
  watchReminders()
}

export function stop() {
  clearInterval(timer)
  timer = null
  unwatch?.()
  unwatch = null
}

// --- Writing

/**
 * A list that tasks can be written to, with the account it is in and the source that writes it (null for this Mac's and
 * CalDAV's, which are written here); throws for one that can't be.
 */
function writerFor(id) {
  const list = listRow(id)
  if (!list) throw new Error(t('That list no longer exists.'))
  const kind = kindOf(list)
  if (kind === LOCAL) return { list, account: null, source: null }
  const account = accountOf(list.source)
  if (!kind || !account || !list.writable) throw new Error(t('{name} cannot be changed from Dispatch.', { name: list.name }))
  return { list, account, source: SOURCES[kind] ?? null }
}

const row = (id) => {
  const found = data().prepare('SELECT * FROM tasks WHERE id = ?').get(id)
  if (!found) throw new Error(t('That task is no longer there.'))
  return found
}

/** A day (YYYY-MM-DD), an instant, or null; what is neither is refused. */
function dueOf(due) {
  if (due == null || due === '') return null
  const dated = typeof due === 'string' && /^\d{4}-\d{2}-\d{2}/.test(due)
  if (dated && !isDay(due.slice(0, 10))) throw new Error(t('That is not a day or a time.'))
  if (typeof due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(due)) return due
  if (typeof due === 'string' && !Number.isNaN(Date.parse(due))) return new Date(due).toISOString()
  throw new Error(t('That is not a day or a time.'))
}

/** An instant, or a refusal for what is not one. */
function instantOf(at) {
  if (typeof at === 'string' && /T/.test(at) && !Number.isNaN(Date.parse(at))) return new Date(at).toISOString()
  throw new Error(t('That is not a time to remind at.'))
}

/** A repeat as Dispatch keeps it, an RRULE (see repeatOf), or a refusal for what is not one. */
function ruleOf(rule) {
  const kept = repeatOf(String(rule))
  if (!kept) throw new Error(t('That is not a way to repeat.'))
  return kept
}

/** What a request may give a task, read and checked: only the fields it gives. */
function fieldsOf(given) {
  const fields = {}
  if (typeof given.title === 'string') fields.title = given.title.trim()
  if (typeof given.notes === 'string') fields.notes = given.notes.trim()
  if ('due' in given) fields.due = dueOf(given.due)
  if ('remind' in given) fields.remind = given.remind == null || given.remind === '' ? null : instantOf(given.remind)
  if ('repeat' in given) fields.repeat = given.repeat == null || given.repeat === '' ? null : ruleOf(given.repeat)
  if (typeof given.important === 'boolean') fields.important = given.important
  if (typeof given.done === 'boolean') fields.done = given.done
  if ('parent' in given) fields.parent = given.parent ? String(given.parent) : null
  return fields
}

/** A refusal from the server for a task changed elsewhere meanwhile, in a task's words. */
const conflict = (error) => (error.status === 412 ? Object.assign(new Error(t('That task was changed elsewhere meanwhile. Try again now that it has been fetched.')), { status: 412 }) : error)

/**
 * Makes a task in a list from `given` (see fieldsOf, and `mail`, the conversation it is made from); returns it. A step
 * goes in the list of the task it is a step of.
 */
export async function create(listId, given, { mail } = {}) {
  const fields = { done: false, important: false, notes: '', due: null, remind: null, repeat: null, parent: null, ...fieldsOf(given) }
  if (!fields.title) throw new Error(t('Give the task a name.'))
  const parent = fields.parent && row(fields.parent)
  if (parent && parent.parent) throw new Error(t('A step can’t have steps of its own.'))
  if (parent?.assigned) throw new Error(t('A task assigned to you in Docs or Chat can’t have steps.'))
  const { list, account, source } = writerFor(parent ? parent.list : listId)
  let id
  if (source) {
    const { parent: _, ...rest } = fields
    id = await reaching(
      list,
      async () => {
        const remote = await source.create(account, list, { ...fields, parent: parent?.remote ?? null, messageId: mail?.messageId ?? null, subject: mail?.subject ?? null })
        await refresh(list.id)
        return taskIdFor(list.id, remote)
      },
      () => {
        const made = `w${randomUUID()}`
        insertRow(made, list.id, parent?.id ?? null, fields)
        wait(list, { kind: 'create', task: made, title: fields.title, fields: rest, parent: parent?.id ?? null, mail: mail?.messageId ? { messageId: mail.messageId, subject: mail.subject ?? null } : null })
        return made
      },
    )
  } else if (!account) {
    id = randomUUID()
    insertRow(id, list.id, parent?.id ?? null, fields)
  } else {
    const { uid, ics } = newTodo({ ...fields, parent: parent?.uid ?? null, messageId: mail?.messageId ?? null })
    const href = caldav.hrefFor(list.remote, uid)
    await reaching(
      list,
      async () => (await caldav.put(account, href, ics), await refresh(list.id)),
      () => putLater(list, new URL(href).pathname, ics, { create: true, title: fields.title }),
    )
    id = taskIdFor(list.id, uid)
  }
  if (mail?.messageId) link(id, mail)
  log.info('tasks: made', { list: list.id })
  return task(id) ?? { id }
}

/** A task kept here, as it is made: on this Mac, or in an account's list until it is there too. */
function insertRow(id, list, parent, fields) {
  const now = new Date().toISOString()
  data()
    .prepare('INSERT INTO tasks (id, list, parent, title, notes, due, important, done, created, remind, repeat) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, list, parent, fields.title, fields.notes, fields.due, fields.important ? 1 : 0, fields.done ? now : null, now, fields.remind, fields.repeat)
}

/** Keeps the conversation a task came from, with what the task shows of it. */
function link(id, { messageId, accountId, subject, from, date }) {
  data()
    .prepare('INSERT OR REPLACE INTO links (task, message_id, account, subject, sender, date) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, String(messageId), accountId ?? null, subject ?? null, from ?? null, date ?? null)
}

/**
 * Changes a task: its fields (see fieldsOf), and with `list` moves it, and its steps, to another list, where it has
 * another ID. Returns it as it is now.
 */
export async function change(id, given) {
  const before = row(id)
  if (given.list && given.list !== before.list) return move(before, String(given.list))
  const fields = fieldsOf(given)
  // A repeating task ticked off makes the next one, but in To Do, which makes it itself, and none once its rule has run
  // out, by its UNTIL or COUNT; the one done repeats no more.
  const repeats = fields.done === true && !before.done && before.repeat && !before.parent && kindOf(listRow(before.list)) !== 'microsoft'
  const following = repeats && nextOf(task(id), before.repeat)
  if (following) fields.repeat = null
  const changed = await changeFields(id, before, fields)
  if (!following) return changed
  const next = await create(before.list, following, { mail: task(id)?.mail ?? undefined })
  const { typed } = following
  if (typed.due || typed.remind) data().prepare('INSERT OR REPLACE INTO typed (task, due, remind) VALUES (?, ?, ?)').run(next.id, typed.due, typed.remind)
  for (const step of data().prepare('SELECT title FROM tasks WHERE parent = ? ORDER BY created').all(id)) await create(before.list, { title: step.title, parent: next.id })
  log.info('tasks: next made', { list: before.list })
  return { ...task(id), next: next.id }
}

async function changeFields(id, before, fields) {
  if (fields.parent !== undefined && fields.parent !== null) {
    const parent = row(fields.parent)
    if (parent.list !== before.list || parent.parent || parent.id === id) throw new Error(t('A task can only be a step of a task in its own list.'))
    if (data().prepare('SELECT 1 FROM tasks WHERE parent = ?').get(id)) throw new Error(t('A task with steps can’t be a step itself.'))
    if (before.assigned) throw new Error(t('A task assigned to you in Docs or Chat can’t be a step.'))
    if (parent.assigned) throw new Error(t('A task assigned to you in Docs or Chat can’t have steps.'))
  }
  const { list, account, source } = writerFor(before.list)
  if (source) {
    // A source that can't put a task under another makes it again there.
    if ('parent' in fields && fields.parent !== before.parent && source.reparents === false) return remake(before, fields)
    const patch = { ...fields }
    if ('parent' in fields) patch.parent = fields.parent ? row(fields.parent).remote : null
    if (fields.done && before.done) delete patch.done
    // To Do repeats from the day a task is due, which goes with the rule.
    if (patch.repeat && !('due' in patch)) patch.due = before.due
    await reaching(
      list,
      async () => {
        await source.update(account, list, { remote: before.remote, parent: before.parent ? remoteOf(before.parent) : null }, patch)
        await refresh(list.id)
      },
      () => {
        setRow(id, before, fields)
        wait(list, { kind: 'update', task: id, was: before.parent, title: before.title, patch: { ...patch, ...('parent' in fields && { parent: fields.parent }) } })
      },
    )
    return task(id)
  }
  if (!account) {
    setRow(id, before, fields)
  } else {
    const patch = { ...fields }
    if ('parent' in fields) patch.parent = fields.parent ? row(fields.parent).uid : null
    // Done again keeps when it was first done.
    if (fields.done && before.done) delete patch.done
    await writeTodo(list, account, before, patch)
  }
  log.info('tasks: changed', { list: list.id })
  return task(id)
}

/** Changes the fields of a task kept here (see fieldsOf), as they are given. */
function setRow(id, before, fields) {
  const set = []
  const values = []
  for (const field of ['title', 'notes', 'due', 'remind', 'repeat', 'parent']) if (field in fields) (set.push(`${field} = ?`), values.push(fields[field]))
  if ('important' in fields) (set.push('important = ?'), values.push(fields.important ? 1 : 0))
  if ('done' in fields) (set.push('done = ?'), values.push(fields.done ? (before.done ?? new Date().toISOString()) : null))
  if (set.length) data().prepare(`UPDATE tasks SET ${set.join(', ')} WHERE id = ?`).run(...values, id)
}

/** Changes a CalDAV task's resource by `patch` (see todos.js), refusing if it changed elsewhere meanwhile, and fetches the list again. */
async function writeTodo(list, account, before, patch) {
  const resource = data().prepare('SELECT etag, ics FROM resources WHERE list = ? AND href = ?').get(list.id, before.href)
  if (!resource?.ics) throw new Error(t('That task is no longer there.'))
  const ics = changeTodo(resource.ics, before.uid, patch)
  await reaching(
    list,
    async () => {
      try {
        await caldav.put(account, new URL(before.href, list.remote).href, ics, { etag: resource.etag, create: false })
      } catch (error) {
        if (unreachable(error)) throw error
        await refresh(list.id)
        throw conflict(error)
      }
      await refresh(list.id)
    },
    () => putLater(list, before.href, ics, { etag: resource.etag, title: before.title }),
  )
}

// --- Files

const megabytes = (bytes) => `${Math.round(bytes / 100_000) / 10} MB`

/**
 * Adds a file to a task: { filename, contentType, content }, its bytes in base64. This Mac's tasks keep it here, CalDAV's
 * as an ATTACH line, To Do's as a file attachment; Google's and Reminders' keep none, and say so. Returns the task.
 */
export async function attach(id, given) {
  const before = row(id)
  if (before.parent) throw new Error(t('A step can’t have files.'))
  const { list, account, source } = writerFor(before.list)
  if (source && !source.KEEPS.files) throw new Error(t('{list} keeps no files.', { list: list.name }))
  if (source && waitsFor(list.source)) throw offline(list)
  const content = typeof given.content === 'string' ? given.content : ''
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(content)) throw new Error(t('That file could not be read.'))
  const name = String(given.filename ?? '').replace(/[\\/\r\n"]/g, '_').trim() || 'file'
  const type = typeof given.contentType === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(given.contentType) ? given.contentType : 'application/octet-stream'
  const size = Buffer.from(content, 'base64').length
  const most = Math.min(LARGEST, source?.LARGEST ?? LARGEST)
  if (size > most) throw new Error(t('{file} is too large for {list}, which takes files up to {size}.', { file: name, list: list.name, size: megabytes(most) }))
  const file = { name, type, content, size }
  if (source) {
    await source.attach(account, list, { remote: before.remote }, file).catch(offlineSays(list))
    const kept = await source.files(account, list, { remote: before.remote })
    inTransaction(() => setFiles(id, kept))
  } else if (!account) {
    data().prepare('INSERT INTO files (id, task, remote, name, type, size, content) VALUES (?, ?, NULL, ?, ?, ?, ?)').run(randomUUID(), id, name, type, size, Buffer.from(content, 'base64'))
  } else {
    await writeTodo(list, account, before, { attach: file })
  }
  log.info('tasks: file added', { list: list.id })
  return task(id)
}

/** Takes a file away from a task; returns the task. */
export async function detach(id, fileId) {
  const before = row(id)
  const file = data().prepare('SELECT * FROM files WHERE id = ? AND task = ?').get(fileId, id)
  if (!file) throw new Error(t('That file is no longer there.'))
  const { list, account, source } = writerFor(before.list)
  if (source && waitsFor(list.source)) throw offline(list)
  if (source) {
    await source.detach(account, list, { remote: before.remote }, file.remote).catch(offlineSays(list))
    const kept = await source.files(account, list, { remote: before.remote })
    inTransaction(() => setFiles(id, kept))
  } else if (!account) {
    data().prepare('DELETE FROM files WHERE id = ?').run(fileId)
  } else {
    await writeTodo(list, account, before, { detach: file.remote })
  }
  log.info('tasks: file taken away', { list: list.id })
  return task(id)
}

/** A refusal of what can't wait, a file, while a list's server can't be reached. */
const offline = (list) => new Error(t('{list} can’t be reached now. Its files change once it can.', { list: list.name }))
const offlineSays = (list) => (error) => {
  throw unreachable(error) ? offline(list) : error
}

const attachCopy = (id, f) => attach(id, { filename: f.name, contentType: f.type, content: f.content.toString('base64') })

/** A task's file, to open or save: { name, type, content }, its bytes; null once it has gone. */
export async function file(fileId) {
  const found = data().prepare('SELECT * FROM files WHERE id = ?').get(fileId)
  if (!found) return null
  const content = found.content ? Buffer.from(found.content) : null
  if (content) return { name: found.name, type: found.type, content }
  const before = row(found.task)
  const { list, account, source } = writerFor(before.list)
  if (!source?.download) return null
  return { name: found.name, type: found.type, content: Buffer.from(await source.download(account, list, { remote: before.remote }, found.remote), 'base64') }
}

/** A task made again with `fields` in its own list, as a step of another or one no longer, and deleted where it was. */
async function remake(before, fields) {
  const was = task(before.id)
  const made = await create(before.list, { title: was.title, notes: was.notes, due: was.due, remind: was.remind, important: was.important, done: Boolean(was.done), ...fields }, { mail: was.mail ?? undefined })
  await removeRows([before])
  return made
}

/** Moves a task and its steps to another list: made there, then deleted here. */
async function move(before, to) {
  if (before.parent) throw new Error(t('A step moves with its task.'))
  // Made again elsewhere, it would be deleted where it was assigned.
  if (before.assigned) throw new Error(t('A task assigned to you in Docs or Chat stays in its list.'))
  const { list: target, source: into } = writerFor(to)
  const files = data().prepare('SELECT id FROM files WHERE task = ?').all(before.id)
  if (files.length && into && !into.KEEPS.files) throw new Error(t('{list} keeps no files, and this task has some.', { list: target.name }))
  if (files.length && into && waitsFor(target.source)) throw offline(target)
  const steps = data().prepare('SELECT * FROM tasks WHERE parent = ?').all(before.id)
  const mailOf = (id) => task(id)?.mail ?? undefined
  const fieldsFrom = (t) => ({ title: t.title, notes: t.notes, due: t.due, remind: t.remind ?? null, important: Boolean(t.important), done: Boolean(t.done) })
  const made = await create(to, { ...fieldsFrom(before), repeat: before.repeat ?? null }, { mail: mailOf(before.id) })
  for (const { id } of files) await attachCopy(made.id, await file(id))
  placeAt(made.id, task(before.id)?.position)
  for (const step of steps) placeAt((await create(to, { ...fieldsFrom(step), parent: made.id }, { mail: mailOf(step.id) })).id, task(step.id)?.position)
  await removeRows([...steps, before])
  log.info('tasks: moved', { from: before.list, to })
  return task(made.id)
}

/**
 * Deletes a task and its steps; returns what they were, as `restore` takes them back: [{ ...task }], the task first. A
 * step deleted alone is that step.
 */
export async function remove(id) {
  const before = row(id)
  // Google would delete it where it was assigned as well, which Undo can't give back.
  if (before.assigned) throw new Error(t('A task assigned to you in Docs or Chat is deleted where it was assigned. Tick it off instead.'))
  const steps = data().prepare('SELECT * FROM tasks WHERE parent = ?').all(id)
  // Its files go with it in what is returned, for `restore` to give back; one that can't be fetched is lost.
  const gone = []
  for (const r of [before, ...steps]) {
    const files = []
    for (const { id: fileId } of data().prepare('SELECT id FROM files WHERE task = ?').all(r.id)) {
      const f = await file(fileId).catch(() => null)
      if (f) files.push({ filename: f.name, contentType: f.type, content: f.content.toString('base64') })
    }
    gone.push({ ...task(r.id), ...(files.length && { files }) })
  }
  await removeRows([...steps, before])
  log.info('tasks: deleted', { list: before.list })
  return gone
}

async function removeRows(rows) {
  for (const r of rows) {
    const { list, account, source } = writerFor(r.list)
    if (source) {
      const parent = r.parent ? remoteOf(r.parent) : null
      // One made while its account couldn't be reached was never there: what waits to make and change it goes with it.
      if (!r.remote) {
        unwaitTask(r.id)
        deleteRow(r.id)
        continue
      }
      await reaching(
        list,
        () => source.remove(account, list, { remote: r.remote, parent }),
        () => (unwaitTask(r.id), deleteRow(r.id), wait(list, { kind: 'remove', remote: r.remote, parent, title: r.title })),
      )
      continue
    }
    if (!account) {
      deleteRow(r.id)
      continue
    }
    const resource = data().prepare('SELECT etag FROM resources WHERE list = ? AND href = ?').get(list.id, r.href)
    await reaching(
      list,
      async () => {
        try {
          await caldav.remove(account, new URL(r.href, list.remote).href, { etag: resource?.etag })
        } catch (error) {
          if (unreachable(error)) throw error
          await refresh(list.id)
          throw conflict(error)
        }
      },
      () => deleteLater(list, r.href, resource?.etag ?? null, r.title),
    )
  }
  for (const listId of new Set(rows.map((r) => r.list))) if (listRow(listId)?.source !== LOCAL) await refresh(listId)
}

function deleteRow(id) {
  data().prepare('DELETE FROM links WHERE task = ?').run(id)
  data().prepare('DELETE FROM positions WHERE task = ?').run(id)
  data().prepare('DELETE FROM tasks WHERE id = ?').run(id)
}

/** Gives a task made again the place the one it replaces had in the order the user gave, if it had one. */
function placeAt(id, position) {
  if (position != null) data().prepare('INSERT OR REPLACE INTO positions (task, position) VALUES (?, ?)').run(id, position)
}

/** Makes again what `remove` deleted, the task and then its steps; returns the task. */
export async function restore(gone) {
  const [first, ...steps] = gone
  const fieldsFrom = (t) => ({ title: t.title, notes: t.notes, due: t.due, remind: t.remind ?? null, repeat: t.repeat ?? null, important: t.important, done: Boolean(t.done) })
  const made = await create(first.list, { ...fieldsFrom(first), parent: first.parent && task(first.parent) ? first.parent : null }, { mail: first.mail ?? undefined })
  placeAt(made.id, first.position)
  for (const step of steps) placeAt((await create(made.list, { ...fieldsFrom(step), parent: made.id }, { mail: step.mail ?? undefined })).id, step.position)
  for (const f of first.files ?? []) await attach(made.id, f).catch((error) => log.warn('tasks: could not give a file back', { error }))
  return task(made.id)
}

// --- What waits for an account's server

const sourcesWaiting = () => data().prepare('SELECT source FROM waiting GROUP BY source ORDER BY min(seq)').all().map((w) => w.source)
const waitsFor = (source) => Boolean(data().prepare('SELECT 1 FROM waiting WHERE source = ?').get(source))
const waitingIn = (listId) => data().prepare('SELECT seq, action FROM waiting WHERE list = ? ORDER BY seq').all(listId).map((w) => ({ seq: w.seq, action: JSON.parse(w.action) }))
const setWaiting = (seq, action) => data().prepare('UPDATE waiting SET action = ? WHERE seq = ?').run(JSON.stringify(action), seq)
const unwait = (seq) => data().prepare('DELETE FROM waiting WHERE seq = ?').run(seq)
const unwaitTask = (id) => data().prepare("DELETE FROM waiting WHERE json_extract(action, '$.task') = ?").run(id)
/** A task's ID at its source, or null for one not there yet, or gone. */
const remoteOf = (id) => data().prepare('SELECT remote FROM tasks WHERE id = ?').get(id)?.remote ?? null
/** Whose tasks they are, as a notice names them. */
const ownerOf = (source) => (source === REMINDERS ? t('Reminders') : (accountOf(source)?.email ?? t('An account')))

/** Keeps what is to be done in a list once its account's server answers; the first to wait says so. */
function wait(list, action) {
  const first = !waitsFor(list.source)
  data().prepare('INSERT INTO waiting (source, list, action) VALUES (?, ?, ?)').run(list.source, list.id, JSON.stringify(action))
  log.info('tasks: kept until the server answers', { list: list.id, kind: action.kind })
  if (first) tell(t('{owner} can’t be reached. Dispatch makes your changes to its tasks once it can.', { owner: ownerOf(list.source) }))
}

/**
 * Does `work` against a list's server, unless something waits for its account already; then, or when the server can't be
 * reached, `instead`, which changes the copy and keeps what is to be done. Returns what either returned.
 */
async function reaching(list, work, instead) {
  if (!waitsFor(list.source)) {
    try {
      return await work()
    } catch (error) {
      if (!unreachable(error)) throw error
      log.warn('tasks: the server can’t be reached', { list: list.id, error })
    }
  }
  return instead()
}

/** A CalDAV resource changed here, to put once the server answers: in what waits to put it already, if anything does. */
function putLater(list, href, ics, { etag = null, create = false, title }) {
  inTransaction(() => store(list, { href, etag, ics }))
  const waiting = waitingIn(list.id).find((w) => w.action.href === href)
  if (waiting) setWaiting(waiting.seq, { ...waiting.action, ics })
  else wait(list, { kind: 'put', href, ics, etag, create, title })
}

/** A CalDAV resource deleted here, to delete once the server answers; one made meanwhile was never there. */
function deleteLater(list, href, etag, title) {
  inTransaction(() => {
    db.prepare('DELETE FROM links WHERE task IN (SELECT id FROM tasks WHERE list = ? AND href = ?)').run(list.id, href)
    db.prepare('DELETE FROM tasks WHERE list = ? AND href = ?').run(list.id, href)
    db.prepare('DELETE FROM resources WHERE list = ? AND href = ?').run(list.id, href)
  })
  const waiting = waitingIn(list.id).find((w) => w.action.href === href)
  if (waiting?.action.create) unwait(waiting.seq)
  else if (waiting) setWaiting(waiting.seq, { kind: 'delete', href, etag: waiting.action.etag, title })
  else wait(list, { kind: 'delete', href, etag, title })
}

// The runs doing what waits, by account: a round and Fetch again at once share one, so nothing is done twice.
const flushing = new Map()

/**
 * Does what waits for an account, in order, once its server answers: what the server refuses is dropped and told of, and
 * one that can't be reached again stops it, to go on next round. Its lists are then fetched whole, so the copy is what the
 * server made of it all. Resolves to whether anything was done.
 */
function flush(source) {
  if (!flushing.has(source)) flushing.set(source, flushNow(source).finally(() => flushing.delete(source)))
  return flushing.get(source)
}

async function flushNow(source) {
  const account = accountOf(source)
  let done = 0
  const refused = []
  for (let next; (next = data().prepare('SELECT * FROM waiting WHERE source = ? ORDER BY seq LIMIT 1').get(source)); ) {
    const action = JSON.parse(next.action)
    try {
      const list = listRow(next.list)
      if (!list || !account) throw new Error(t('its list is gone'))
      await replay(list, account, action)
      done++
    } catch (error) {
      if (unreachable(error)) return done > 0
      log.warn('tasks: the server refused', { list: next.list, kind: action.kind, error })
      refused.push(`${what(action)} (${error.message})`)
      // A task it would not make goes, and what waits to change it with it.
      if (action.kind === 'create') (unwaitTask(action.task), deleteRow(action.task))
    }
    unwait(next.seq)
  }
  data().prepare('UPDATE lists SET cursor = NULL, checked = NULL WHERE source = ?').run(source)
  for (const { id } of data().prepare('SELECT id FROM lists WHERE source = ?').all(source)) await refresh(id)
  log.info('tasks: done what waited', { source, done, refused: refused.length })
  if (refused.length) tell(t('{owner} is back, but would not take all you changed in its tasks: {refused}.', { owner: ownerOf(source), refused: refused.join('; ') }), true)
  else tell(t('{owner} is back. What you changed in its tasks meanwhile is done.', { owner: ownerOf(source) }))
  return true
}

/** Does at its server what waited for it. */
async function replay(list, account, action) {
  const url = action.href && new URL(action.href, list.remote).href
  if (action.kind === 'put') return void (await caldav.put(account, url, action.ics, action.create ? {} : { etag: action.etag, create: false }))
  if (action.kind === 'delete') return void (await caldav.remove(account, url, { etag: action.etag }))
  const source = SOURCES[kindOf(list)]
  if (!source) throw new Error(t('{name} cannot be changed from Dispatch', { name: list.name }))
  if (action.kind === 'create') {
    const parent = action.parent ? remoteOf(action.parent) : null
    if (action.parent && !parent) throw new Error(t('the task it is a step of is not there'))
    const remote = await source.create(account, list, { ...action.fields, parent, messageId: action.mail?.messageId ?? null, subject: action.mail?.subject ?? null })
    return renamed(action.task, list.id, remote)
  }
  if (action.kind === 'update') {
    const remote = remoteOf(action.task)
    if (!remote) throw new Error(t('it is no longer there'))
    const patch = { ...action.patch }
    if ('parent' in patch) patch.parent = patch.parent ? remoteOf(patch.parent) : null
    return void (await source.update(account, list, { remote, parent: action.was ? remoteOf(action.was) : null }, patch))
  }
  if (action.kind === 'remove') await source.remove(account, list, { remote: action.remote, parent: action.parent })
}

/** A task made while its account couldn't be reached takes the ID it has now that it is there, here and in what waits. */
function renamed(made, listId, remote) {
  const id = taskIdFor(listId, remote)
  inTransaction(() => {
    db.prepare('UPDATE tasks SET id = ?, remote = ? WHERE id = ?').run(id, remote, made)
    for (const [table, column] of [
      ['tasks', 'parent'],
      ['links', 'task'],
      ['files', 'task'],
      ['positions', 'task'],
    ])
      db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${column} = ?`).run(id, made)
    for (const w of db.prepare('SELECT seq, action FROM waiting').all()) {
      const action = JSON.parse(w.action)
      const swap = (value) => (value === made ? id : value)
      const next = { ...action, task: swap(action.task), parent: swap(action.parent), was: swap(action.was), ...(action.patch && { patch: { ...action.patch, ...('parent' in action.patch && { parent: swap(action.patch.parent) }) } }) }
      if (JSON.stringify(next) !== JSON.stringify(action)) setWaiting(w.seq, next)
    }
  })
}

/** What waited, as a notice says it. */
const what = (action) => {
  const kind = action.kind === 'put' ? (action.create ? 'create' : 'update') : action.kind
  const said = { create: phrase('Make “{title}”'), update: phrase('Change “{title}”'), remove: phrase('Delete “{title}”'), delete: phrase('Delete “{title}”') }[kind]
  return t(said, { title: action.title })
}

// --- Reminders

/** When to remind of a task: its reminder, or the time it is due at; null for neither. */
export const remindAt = (task) => task.remind ?? (task.due && task.due.length > 10 ? task.due : null)

/**
 * The tasks to remind of whose time came after `since` and by `until` (ms): not done, in the lists shown, a step's as its own.
 */
export function due(since, until) {
  return all(until).filter((t) => {
    const at = !t.done && remindAt(t) && Date.parse(remindAt(t))
    return at && at > since && at <= until
  })
}

const dayKey = (date) => date.toLocaleDateString('sv')

/** The tasks due today or before and not done, but steps, as the morning's notification counts them, by when they are due. */
export function dueToday(now = new Date()) {
  const today = dayKey(now)
  return all(now.getTime())
    .filter((t) => !t.done && !t.parent && t.due && (t.due.length === 10 ? t.due : dayKey(new Date(t.due))) <= today)
    .sort((a, b) => a.due.localeCompare(b.due))
}

/**
 * Whether the morning's notification is due now: once a day, at `at` (HH:MM) or later that day, which it then keeps as
 * told; a Mac that was asleep or a Dispatch that was closed tells it when it can, that same day.
 */
export function morningDue(at, now = new Date()) {
  const [hours, minutes] = String(at).split(':').map(Number)
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return false
  const time = new Date(now)
  time.setHours(hours, minutes, 0, 0)
  const today = dayKey(now)
  if (now < time || data().prepare("SELECT value FROM meta WHERE key = 'morning'").get()?.value === today) return false
  data().prepare("INSERT INTO meta (key, value) VALUES ('morning', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(today)
  return true
}

// --- Repeating

/**
 * A day or an instant, here on this Mac, as a wall time read as UTC, as recur.js works them out; and back. An instant
 * with the wall time it was `typed` as (see TYPED) is that wall time while it is still that instant.
 */
function wallOf(due, typed) {
  if (typed && due.length > 10 && new Date(typed).toISOString() === new Date(due).toISOString()) return Date.parse(`${typed}Z`)
  const at = due.length > 10 ? new Date(due) : new Date(`${due}T00:00:00`)
  return Date.UTC(at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), at.getMinutes(), at.getSeconds())
}
function fromWall(wall, timed) {
  const w = new Date(wall)
  const at = new Date(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate(), w.getUTCHours(), w.getUTCMinutes(), w.getUTCSeconds())
  return timed ? at.toISOString() : at.toLocaleDateString('sv')
}
/** A wall time as it is kept in TYPED, where it isn't a time here that day; else undefined. */
const typedOf = (wall) => (wallOf(fromWall(wall, true)) === wall ? undefined : new Date(wall).toISOString().slice(0, 19))

/**
 * A rule that repeats on the day of the month it starts on, kept there when a month is too short for it: from the 31st,
 * the last day of each month; from the 29th or 30th, the last of the days up to it; and from the 29th of February, the
 * last day of February. Otherwise as it was. The next of a task then comes back to its day after February has passed.
 */
function anchored(rule, wall) {
  const parsed = parseRule(rule)
  const date = new Date(wall)
  const [d, month] = [date.getUTCDate(), date.getUTCMonth()]
  if (parsed.byDay.length || parsed.byMonthDay.length || parsed.bySetPos.length || d < 29) return rule
  const days = d === 31 ? 'BYMONTHDAY=-1' : `BYMONTHDAY=${Array.from({ length: d - 27 }, (_, i) => 28 + i).join(',')};BYSETPOS=-1`
  if (parsed.freq === 'MONTHLY' && !parsed.byMonth.length) return `${rule};${days}`
  if (parsed.freq === 'YEARLY' && month === 1 && d === 29) return `${rule}${parsed.byMonth.length ? '' : ';BYMONTH=2'};${days}`
  return rule
}

/**
 * The next of a repeating task due `due`: { due, repeat }, its next day by the rule, on again until it is today or
 * later, so that one done late doesn't come back overdue, with the rule it then repeats by, as many fewer times to go as
 * it was moved on when it has a COUNT. Null when the rule has run out. Without a due day, from today. A time that isn't
 * one that day is due an hour later, as the clocks go, with `typed` the time the rule gave, which `typed` takes again.
 */
export function nextRepeat(due, rule, now = new Date(), typed = undefined) {
  const today = now.toLocaleDateString('sv')
  const timed = Boolean(due && due.length > 10)
  const start = wallOf(due ?? today, typed)
  const kept = anchored(rule, start)
  const parsed = parseRule(kept)
  // An UNTIL at a time ends the rule at that time, in UTC as an instant and else as a wall time, for a task due at a time; one
  // by its day, or for a task due on a day, ends it after that day.
  const until = parsed.until?.slice(0, 8)
  const at = timed ? parsed.until?.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/) : null
  const limit = at && Date.UTC(+at[1], +at[2] - 1, +at[3], +at[4], +at[5], +at[6])
  const ends = (wall) => {
    if (!until) return false
    if (!at) return day(wall).replace(/-/g, '') > until
    return (at[7] ? Date.parse(fromWall(wall, true)) : wall) > limit
  }
  let n = 0
  for (const wall of walls(parsed, start, Math.max(start, wallOf(today)) + 2000 * 366 * DAY, ends)) {
    if (n++ === 0) continue
    const next = fromWall(wall, timed)
    if ((timed ? new Date(next).toLocaleDateString('sv') : next) < today) continue
    const skipped = timed && typedOf(wall)
    return { due: next, repeat: parsed.count == null ? kept : kept.replace(/COUNT=\d+/, `COUNT=${parsed.count - (n - 1)}`), ...(skipped && { typed: skipped }) }
  }
  return null
}

/** The day a repeating task is due next (see nextRepeat), or null when its rule has run out. */
export const nextDue = (due, rule, now = new Date()) => nextRepeat(due, rule, now)?.due ?? null

/**
 * The next of a repeating task: what it says, due next, its reminder moved on as far, and `typed`, their times as TYPED
 * keeps them; null when its rule has run out.
 */
function nextOf(done, rule) {
  const typed = data().prepare('SELECT due, remind FROM typed WHERE task = ?').get(done.id)
  const next = nextRepeat(done.due, rule, new Date(), typed?.due)
  if (!next) return null
  const { due, repeat } = next
  // Moved on as many days as it is due later, by the clock, so that one at 8:00 stays at 8:00 when the clocks change, and
  // one at 02:30 comes back to it after the night they skip it.
  const dayOf = (at, kept) => Math.floor(wallOf(at, kept) / DAY)
  // Without a due day, the reminder is the day it is made for, and moves to the day the next is due.
  const from = done.due ? dayOf(done.due, typed?.due) : done.remind && dayOf(done.remind, typed?.remind)
  const remind = done.remind ? wallOf(done.remind, typed?.remind) + (dayOf(due, next.typed) - from) * DAY : null
  return {
    title: done.title,
    notes: done.notes,
    important: done.important,
    due,
    repeat,
    remind: remind ? fromWall(remind, true) : null,
    typed: { due: next.typed ?? null, remind: (remind && typedOf(remind)) ?? null },
  }
}
