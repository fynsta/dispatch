import { app } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { listAccounts } from './accounts.js'
import * as caldav from './caldav.js'
import * as gtasks from './gtasks.js'
import { calendarOf, readTodo } from './ical.js'
import * as log from './log.js'
import * as mstodo from './mstodo.js'
import * as reminders from './reminders.js'
import { changeTodo, newTodo } from './todos.js'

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
    -- How it repeats, as an iCalendar RRULE of FREQ and INTERVAL alone; ticked off, the next one is made.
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
  chmodSync(file, 0o600)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL')
  db.prepare("INSERT OR IGNORE INTO lists (id, source, name, writable) VALUES (?, ?, 'On this Mac', 1)").run(LOCAL, LOCAL)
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
 * The task lists: { id, source, kind, name, color, writable, hidden, keeps, error }, the accounts' by name, then the one on
 * this Mac. `source` is 'local' or the account's ID; `keeps` what the list keeps beside a title, notes and a tick.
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
    }))
    .sort((a, b) => order(a.source) - order(b.source) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}

/** Shows or hides a list in the views, in Dispatch alone. */
export function setHidden(id, hidden) {
  if (!data().prepare('UPDATE lists SET hidden = ? WHERE id = ?').run(hidden ? 1 : 0, id).changes) throw new Error('That list no longer exists.')
  return lists().find((l) => l.id === id) ?? null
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
  attachments: files,
  mail: row.message_id ? { messageId: row.message_id, accountId: row.account ?? null, subject: row.subject ?? null, from: row.sender ?? null, date: row.date ?? null } : null,
})

const fileShape = (f) => ({ id: f.id, name: f.name, type: f.type, size: f.size })

const SELECT = 'SELECT t.*, k.message_id, k.account, k.subject, k.sender, k.date FROM tasks t LEFT JOIN links k ON k.task = t.id'

/** Every task not done, and those done in the last month, in the lists shown. */
export function all(now = Date.now()) {
  const shown = new Set(lists().filter((l) => !l.hidden).map((l) => l.id))
  const files = new Map()
  for (const f of data().prepare('SELECT id, task, name, type, size FROM files ORDER BY rowid').all()) files.set(f.task, [...(files.get(f.task) ?? []), fileShape(f)])
  return data()
    .prepare(`${SELECT} WHERE t.done IS NULL OR t.done >= ? ORDER BY t.created`)
    .all(new Date(now - DONE_SHOWN).toISOString())
    .filter((t) => shown.has(t.list))
    .map((t) => shape(t, files.get(t.id)))
}

/** One task by its ID; null once it has gone. */
export function task(id) {
  const row = data().prepare(`${SELECT} WHERE t.id = ?`).get(id)
  return row ? shape(row, filesOf(id)) : null
}

const filesOf = (id) => data().prepare('SELECT id, name, type, size FROM files WHERE task = ? ORDER BY rowid').all(id).map(fileShape)

/** Forgets the lists of an account that is removed, or whose calendars are no longer shown. */
export function forget(accountId) {
  for (const { id } of data().prepare('SELECT id FROM lists WHERE source = ?').all(accountId)) drop(id)
}

function drop(id) {
  inTransaction(() => {
    db.prepare('DELETE FROM links WHERE task IN (SELECT id FROM tasks WHERE list = ?)').run(id)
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
  for (const { id } of db.prepare('SELECT id FROM tasks WHERE list = ? AND href = ?').all(list.id, href)) {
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
      todo.created ?? new Date().toISOString(),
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
      db.prepare('INSERT OR REPLACE INTO tasks (id, list, remote, parent, title, notes, due, important, done, created, remind, repeat) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        id,
        list.id,
        t.remote,
        t.parent ? idOf(t.parent) : null,
        t.title,
        t.notes ?? '',
        t.due ?? null,
        t.important ? 1 : 0,
        t.done ?? null,
        t.created ?? new Date().toISOString(),
        t.remind ?? null,
        t.repeat ?? null,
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
  if (!account) return false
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
  let changed = await discover(source)
  const rows = data().prepare(`SELECT id FROM lists WHERE source != ?${source ? ' AND source = ?' : ''}`).all(LOCAL, ...(source ? [source] : []))
  for (const { id } of rows) changed = (await refresh(id)) || changed
  return changed
}

let timer = null
let notify = null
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

/** Fetches each list when it is due, one at a time, and calls `onChange` when any changed. */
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
  if (!list) throw new Error('That list no longer exists.')
  const kind = kindOf(list)
  if (kind === LOCAL) return { list, account: null, source: null }
  const account = accountOf(list.source)
  if (!kind || !account || !list.writable) throw new Error(`${list.name} cannot be changed from Dispatch.`)
  return { list, account, source: SOURCES[kind] ?? null }
}

const row = (id) => {
  const found = data().prepare('SELECT * FROM tasks WHERE id = ?').get(id)
  if (!found) throw new Error('That task is no longer there.')
  return found
}

/** A day (YYYY-MM-DD), an instant, or null; what is neither is refused. */
function dueOf(due) {
  if (due == null || due === '') return null
  if (typeof due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(due)) return due
  if (typeof due === 'string' && !Number.isNaN(Date.parse(due))) return new Date(due).toISOString()
  throw new Error('That is not a day or a time.')
}

/** An instant, or a refusal for what is not one. */
function instantOf(at) {
  if (typeof at === 'string' && /T/.test(at) && !Number.isNaN(Date.parse(at))) return new Date(at).toISOString()
  throw new Error('That is not a time to remind at.')
}

/** A repeat as Dispatch keeps it, FREQ and INTERVAL of an RRULE, or a refusal for what is not one. */
function ruleOf(rule) {
  const match = String(rule).toUpperCase().match(/^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(?:;INTERVAL=(\d{1,3}))?$/)
  if (!match || match[2] === '0') throw new Error('That is not a way to repeat.')
  return `FREQ=${match[1]}${match[2] && match[2] !== '1' ? `;INTERVAL=${match[2]}` : ''}`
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
const conflict = (error) => (error.status === 412 ? Object.assign(new Error('That task was changed elsewhere meanwhile. Try again now that it has been fetched.'), { status: 412 }) : error)

/**
 * Makes a task in a list from `given` (see fieldsOf, and `mail`, the conversation it is made from); returns it. A step
 * goes in the list of the task it is a step of.
 */
export async function create(listId, given, { mail } = {}) {
  const fields = { done: false, important: false, notes: '', due: null, remind: null, repeat: null, parent: null, ...fieldsOf(given) }
  if (!fields.title) throw new Error('Give the task a name.')
  const parent = fields.parent && row(fields.parent)
  if (parent && parent.parent) throw new Error('A step can’t have steps of its own.')
  const { list, account, source } = writerFor(parent ? parent.list : listId)
  const now = new Date().toISOString()
  let id
  if (source) {
    const remote = await source.create(account, list, { ...fields, parent: parent?.remote ?? null, messageId: mail?.messageId ?? null, subject: mail?.subject ?? null })
    id = taskIdFor(list.id, remote)
    await refresh(list.id)
  } else if (!account) {
    id = randomUUID()
    data()
      .prepare('INSERT INTO tasks (id, list, parent, title, notes, due, important, done, created, remind, repeat) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, list.id, parent?.id ?? null, fields.title, fields.notes, fields.due, fields.important ? 1 : 0, fields.done ? now : null, now, fields.remind, fields.repeat)
  } else {
    const { uid, ics } = newTodo({ ...fields, parent: parent?.uid ?? null, messageId: mail?.messageId ?? null })
    await caldav.put(account, caldav.hrefFor(list.remote, uid), ics)
    id = taskIdFor(list.id, uid)
    await refresh(list.id)
  }
  if (mail?.messageId) link(id, mail)
  log.info('tasks: made', { list: list.id })
  return task(id) ?? { id }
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
  // A repeating task ticked off makes the next one, but in To Do, which makes it itself; the one done repeats no more.
  const repeats = fields.done === true && !before.done && before.repeat && !before.parent && kindOf(listRow(before.list)) !== 'microsoft'
  if (repeats) fields.repeat = null
  const changed = await changeFields(id, before, fields)
  if (!repeats) return changed
  const next = await create(before.list, nextOf(task(id), before.repeat), { mail: task(id)?.mail ?? undefined })
  for (const step of data().prepare('SELECT title FROM tasks WHERE parent = ? ORDER BY created').all(id)) await create(before.list, { title: step.title, parent: next.id })
  log.info('tasks: next made', { list: before.list })
  return { ...task(id), next: next.id }
}

async function changeFields(id, before, fields) {
  if (fields.parent !== undefined && fields.parent !== null) {
    const parent = row(fields.parent)
    if (parent.list !== before.list || parent.parent || parent.id === id) throw new Error('A task can only be a step of a task in its own list.')
    if (data().prepare('SELECT 1 FROM tasks WHERE parent = ?').get(id)) throw new Error('A task with steps can’t be a step itself.')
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
    await source.update(account, list, { remote: before.remote, parent: before.parent ? row(before.parent).remote : null }, patch)
    await refresh(list.id)
    return task(id)
  }
  if (!account) {
    const set = []
    const values = []
    for (const [field, column] of [
      ['title', 'title'],
      ['notes', 'notes'],
      ['due', 'due'],
      ['remind', 'remind'],
      ['repeat', 'repeat'],
      ['parent', 'parent'],
    ]) {
      if (field in fields) (set.push(`${column} = ?`), values.push(fields[field]))
    }
    if ('important' in fields) (set.push('important = ?'), values.push(fields.important ? 1 : 0))
    if ('done' in fields) (set.push('done = ?'), values.push(fields.done ? (before.done ?? new Date().toISOString()) : null))
    if (set.length) data().prepare(`UPDATE tasks SET ${set.join(', ')} WHERE id = ?`).run(...values, id)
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

/** Changes a CalDAV task's resource by `patch` (see todos.js), refusing if it changed elsewhere meanwhile, and fetches the list again. */
async function writeTodo(list, account, before, patch) {
  const resource = data().prepare('SELECT etag, ics FROM resources WHERE list = ? AND href = ?').get(list.id, before.href)
  if (!resource?.ics) throw new Error('That task is no longer there.')
  const ics = changeTodo(resource.ics, before.uid, patch)
  try {
    await caldav.put(account, new URL(before.href, list.remote).href, ics, { etag: resource.etag, create: false })
  } catch (error) {
    await refresh(list.id)
    throw conflict(error)
  }
  await refresh(list.id)
}

// --- Files

const megabytes = (bytes) => `${Math.round(bytes / 100_000) / 10} MB`

/**
 * Adds a file to a task: { filename, contentType, content }, its bytes in base64. This Mac's tasks keep it here, CalDAV's
 * as an ATTACH line, To Do's as a file attachment; Google's and Reminders' keep none, and say so. Returns the task.
 */
export async function attach(id, given) {
  const before = row(id)
  if (before.parent) throw new Error('A step can’t have files.')
  const { list, account, source } = writerFor(before.list)
  if (source && !source.KEEPS.files) throw new Error(`${list.name} keeps no files.`)
  const content = typeof given.content === 'string' ? given.content : ''
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(content)) throw new Error('That file could not be read.')
  const name = String(given.filename ?? '').replace(/[\\/\r\n"]/g, '_').trim() || 'file'
  const type = typeof given.contentType === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(given.contentType) ? given.contentType : 'application/octet-stream'
  const size = Buffer.from(content, 'base64').length
  const most = Math.min(LARGEST, source?.LARGEST ?? LARGEST)
  if (size > most) throw new Error(`${name} is too large for ${list.name}, which takes files up to ${megabytes(most)}.`)
  const file = { name, type, content, size }
  if (source) {
    await source.attach(account, list, { remote: before.remote }, file)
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
  if (!file) throw new Error('That file is no longer there.')
  const { list, account, source } = writerFor(before.list)
  if (source) {
    await source.detach(account, list, { remote: before.remote }, file.remote)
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
  if (before.parent) throw new Error('A step moves with its task.')
  const { list: target, source: into } = writerFor(to)
  const files = data().prepare('SELECT id FROM files WHERE task = ?').all(before.id)
  if (files.length && into && !into.KEEPS.files) throw new Error(`${target.name} keeps no files, and this task has some.`)
  const steps = data().prepare('SELECT * FROM tasks WHERE parent = ?').all(before.id)
  const mailOf = (id) => task(id)?.mail ?? undefined
  const fieldsFrom = (t) => ({ title: t.title, notes: t.notes, due: t.due, remind: t.remind ?? null, important: Boolean(t.important), done: Boolean(t.done) })
  const made = await create(to, fieldsFrom(before), { mail: mailOf(before.id) })
  for (const { id } of files) await attachCopy(made.id, await file(id))
  for (const step of steps) await create(to, { ...fieldsFrom(step), parent: made.id }, { mail: mailOf(step.id) })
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
      await source.remove(account, list, { remote: r.remote, parent: r.parent ? (data().prepare('SELECT remote FROM tasks WHERE id = ?').get(r.parent)?.remote ?? null) : null })
      continue
    }
    if (!account) {
      data().prepare('DELETE FROM links WHERE task = ?').run(r.id)
      data().prepare('DELETE FROM tasks WHERE id = ?').run(r.id)
      continue
    }
    const resource = data().prepare('SELECT etag FROM resources WHERE list = ? AND href = ?').get(list.id, r.href)
    try {
      await caldav.remove(account, new URL(r.href, list.remote).href, { etag: resource?.etag })
    } catch (error) {
      await refresh(list.id)
      throw conflict(error)
    }
  }
  for (const listId of new Set(rows.map((r) => r.list))) if (listRow(listId)?.source !== LOCAL) await refresh(listId)
}

/** Makes again what `remove` deleted, the task and then its steps; returns the task. */
export async function restore(gone) {
  const [first, ...steps] = gone
  const fieldsFrom = (t) => ({ title: t.title, notes: t.notes, due: t.due, remind: t.remind ?? null, important: t.important, done: Boolean(t.done) })
  const made = await create(first.list, { ...fieldsFrom(first), parent: first.parent && task(first.parent) ? first.parent : null }, { mail: first.mail ?? undefined })
  for (const step of steps) await create(made.list, { ...fieldsFrom(step), parent: made.id }, { mail: step.mail ?? undefined })
  for (const f of first.files ?? []) await attach(made.id, f).catch((error) => log.warn('tasks: could not give a file back', { error }))
  return task(made.id)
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

const UNITS = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' }

/** A day or an instant moved on by `count` of `unit`s, here on this Mac: the same time of day, a month's day kept where it can be. */
function later(due, unit, count) {
  const timed = due.length > 10
  const at = timed ? new Date(due) : new Date(`${due}T00:00:00`)
  const day = at.getDate()
  if (unit === 'day') at.setDate(day + count)
  else if (unit === 'week') at.setDate(day + 7 * count)
  else {
    at.setDate(1)
    at.setMonth(at.getMonth() + (unit === 'year' ? 12 * count : count))
    at.setDate(Math.min(day, new Date(at.getFullYear(), at.getMonth() + 1, 0).getDate()))
  }
  return timed ? at.toISOString() : at.toLocaleDateString('sv')
}

/**
 * The day a repeating task is due next: its due day moved on by the rule, again until it is today or later, so one done
 * late doesn't come back overdue. Without a due day, from today.
 */
export function nextDue(due, rule, now = new Date()) {
  const [, freq, interval = '1'] = rule.match(/^FREQ=(\w+)(?:;INTERVAL=(\d+))?/) ?? []
  const unit = UNITS[freq] ?? 'day'
  const today = now.toLocaleDateString('sv')
  let next = later(due ?? today, unit, Number(interval))
  for (let i = 0; (next.length > 10 ? new Date(next).toLocaleDateString('sv') : next) < today && i < 1000; i++) next = later(next, unit, Number(interval))
  return next
}

/** The next of a repeating task: what it says, due next, its reminder moved on as far. */
function nextOf(done, rule) {
  const due = nextDue(done.due, rule)
  const moved = done.due && done.remind ? Date.parse(due.length > 10 ? due : `${due}T00:00:00`) - Date.parse(done.due.length > 10 ? done.due : `${done.due}T00:00:00`) : 0
  return { title: done.title, notes: done.notes, important: done.important, due, repeat: rule, remind: done.remind ? new Date(Date.parse(done.remind) + moved).toISOString() : null }
}
