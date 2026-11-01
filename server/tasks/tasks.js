import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { listAccounts } from '../accounts/accounts.js'
import { dataDir } from '../platform.js'
import * as caldav from '../calendar/caldav.js'
import * as gtasks from './gtasks.js'
import { isDay, repeatOf } from '../calendar/ical.js'
import * as log from '../log.js'
import { openStore } from '../store.js'
import * as mstodo from './mstodo.js'
import * as reminders from './reminders.js'
import { changeTodo, newTodo } from './todos.js'
import { computer } from '../system.js'
import { t } from '../words.js'
import { attach, attachCopy, file } from './files.js'
import { accountOf, refresh, taskIdFor } from './syncing.js'
import { current, deleteLater, making, putLater, reaching, remoteOf, soon, unwaitTask, wait, waitsUnreached } from './waiting.js'
import { dayKey, due, nextOf } from './when.js'
export { due, dueToday, morningDue, nextDue, nextRepeat, remindAt } from './when.js'
export { attach, detach, file } from './files.js'
export { onNotice, refresh, refreshNow, showReminders, start, stop } from './syncing.js'

/*
 * Tasks (see TASKS.md), in tasks.db beside the settings: the list on this Mac, which is Dispatch's own and held nowhere
 * else, so the file is kept, backed up and never made again; and a copy of the task lists of accounts, which comes back
 * from where it came from, kept in step as calendars are: those an IMAP account's host keeps on its CalDAV server (see
 * caldav.js), as iCalendar, and those of Google Tasks (gtasks.js) and Microsoft To Do (mstodo.js), as each task's
 * fields; and on a Mac, Apple's Reminders (reminders.js), once shown, whose lists are an account's of their own, 'reminders'.
 *
 * Google's, Microsoft's and Reminders' are sources of one shape: lists(account), changes(account, list) → { cursor, all | changed,
 * removed }, each task { remote, parent, title, notes, due, important, done, created, messageId, subject, steps? }, and
 * create, update and remove, with KEEPS, what their lists keep beside a title, notes and a tick.
 *
 * What is changed in an account's lists is changed in the copy at once and waits in `waiting`, in order, to be done at its
 * server behind the answer, or once it answers again (see `flush`, and COPY-FIRST.md); meanwhile its lists are not
 * fetched, which would take the changes back. A task made in Google's or Microsoft's, and a file added in To Do, has an
 * ID of its own until then. Reminders answer on this Mac, and are changed there first.
 *
 * A task as the UI has it: { id, list, title, notes, due, important, done, parent, created, mail }. `due` is a day
 * (YYYY-MM-DD) or an ISO instant, or null; `done` when it was done, or null; `parent` the ID of the task it is a step of;
 * `mail` the conversation it was made from, { messageId, accountId, subject, from, address, date }, or null.
 */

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
const MIGRATIONS = {
  // 2: what version 1 took up as it was opened, which a file of it may have some of already.
  2: (db) => {
    db.exec(`${FILES}${WAITING}${POSITIONS}${TYPED}`)
    if (!db.prepare('PRAGMA table_info(tasks)').all().some((c) => c.name === 'assigned')) db.exec(ASSIGNED)
  },
  // 3: the address of whom the mail is from, beside their name.
  3: 'ALTER TABLE links ADD COLUMN address TEXT',
}
/** The most a task can be given in one file, in bytes; a source may take less. */
export const LARGEST = 25_000_000
export const LOCAL = 'local'
/** The source of Reminders' lists, which tasks.js takes as an account's. */
export const REMINDERS = 'reminders'
// Tasks done longer ago than this are not listed, though kept.
const DONE_SHOWN = 30 * 86_400_000

export let db = null

/** Opens tasks.db, in `dir` or the app data folder, with the list on this Mac in it. */
export function open(dir = dataDir()) {
  if (db) return db
  // The Mac's own tasks and the changes waiting for servers are in here, so it is never made again.
  db = openStore(join(dir, 'tasks.db'), { version: VERSION, schema: `${SCHEMA}${FILES}${WAITING}${POSITIONS}${TYPED}${ASSIGNED};`, migrations: MIGRATIONS, newer: t('The tasks were saved by a newer Dispatch.') })
  db.exec('DELETE FROM positions WHERE task NOT IN (SELECT id FROM tasks)')
  db.exec('DELETE FROM typed WHERE task NOT IN (SELECT id FROM tasks)')
  // The first list on this Mac, unless there is another: one that was deleted stays so.
  db.prepare("INSERT INTO lists (id, source, name, writable) SELECT ?, ?, 'On this Mac', 1 WHERE NOT EXISTS (SELECT 1 FROM lists WHERE source = ?)").run(LOCAL, LOCAL, LOCAL)
  return db
}

export function close() {
  db?.close()
  db = null
}

export const data = () => db ?? open()

export const listRow = (id) => data().prepare('SELECT * FROM lists WHERE id = ?').get(id)

export function inTransaction(work) {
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

// Google's, Microsoft's and Reminders' sources, by the kind of account.
export const SOURCES = { google: gtasks, microsoft: mstodo, reminders }
// What a list keeps beside a title, notes and a tick: a time on its day, whether a task is important, steps, and a reminder.
const ALL = { time: true, important: true, steps: true, reminder: true, repeat: true, files: true }

// --- Lists and tasks

/**
 * Where a list's tasks come from: 'local', 'caldav', 'google', 'microsoft' or 'reminders'; null for an account that no
 * longer shows them.
 */
export function kindOf(list) {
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
      waiting: waitsUnreached(l.source),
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
  dropList(id)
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
  mail: row.message_id ? { messageId: row.message_id, accountId: row.account ?? null, subject: row.subject ?? null, from: row.sender ?? null, address: row.address ?? null, date: row.date ?? null } : null,
})

// A file waiting to be added at its list's server has a stand-in ID, `w…` (see attach), as no other has.
const fileShape = (f) => ({ id: f.id, name: f.name, type: f.type, size: f.size, ...(f.id.startsWith('w') && { adding: true }) })

const SELECT = 'SELECT t.*, k.message_id, k.account, k.subject, k.sender, k.date, k.address, p.position FROM tasks t LEFT JOIN links k ON k.task = t.id LEFT JOIN positions p ON p.task = t.id'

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
  id = current(id)
  const row = data().prepare(`${SELECT} WHERE t.id = ?`).get(id)
  return row ? shape(row, filesOf(id)) : null
}

const filesOf = (id) => data().prepare('SELECT id, name, type, size FROM files WHERE task = ? ORDER BY rowid').all(id).map(fileShape)

/** Forgets the lists of an account that is removed, or whose calendars are no longer shown. */
export function forget(accountId) {
  for (const { id } of data().prepare('SELECT id FROM lists WHERE source = ?').all(accountId)) dropList(id)
  data().prepare('DELETE FROM waiting WHERE source = ?').run(accountId)
}

/** Forgets a list and its tasks here. */
export function dropList(id) {
  inTransaction(() => {
    for (const table of ['links', 'positions']) db.prepare(`DELETE FROM ${table} WHERE task IN (SELECT id FROM tasks WHERE list = ?)`).run(id)
    for (const table of ['tasks', 'resources']) db.prepare(`DELETE FROM ${table} WHERE list = ?`).run(id)
    db.prepare('DELETE FROM lists WHERE id = ?').run(id)
  })
}

// --- Writing

/**
 * A list that tasks can be written to, with the account it is in and the source that writes it (null for this Mac's and
 * CalDAV's, which are written here); throws for one that can't be.
 */
export function writerFor(id) {
  const list = listRow(id)
  if (!list) throw new Error(t('That list no longer exists.'))
  const kind = kindOf(list)
  if (kind === LOCAL) return { list, account: null, source: null }
  const account = accountOf(list.source)
  if (!kind || !account || !list.writable) throw new Error(t('{name} cannot be changed from Dispatch.', { name: list.name }))
  return { list, account, source: SOURCES[kind] ?? null }
}

export const row = (id) => {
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

/**
 * Makes a task in a list from `given` (see fieldsOf, and `mail`, the conversation it is made from); returns it. A step
 * goes in the list of the task it is a step of.
 * @param {string} listId
 * @param given
 * @param {{ mail?: Partial<import('../api/tasks.js').TaskMail> }} [options]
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
        insertRow(made, list.id, parent?.id ?? null, asKept(source, fields))
        wait(list, { kind: 'create', task: made, title: fields.title, fields: rest, parent: parent?.id ?? null, mail: mail?.messageId ? { messageId: mail.messageId, subject: mail.subject ?? null } : null })
        return made
      },
    )
  } else if (!account) {
    id = randomUUID()
    insertRow(id, list.id, parent?.id ?? null, fields)
  } else {
    const { uid, ics } = newTodo({ ...fields, parent: parent?.uid ?? null, messageId: mail?.messageId ?? null })
    putLater(list, new URL(caldav.hrefFor(list.remote, uid)).pathname, ics, { create: true, title: fields.title })
    soon(list.source)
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

/**
 * Keeps the conversation a task came from, with what the task shows of it.
 * @param {string} id
 * @param {Partial<import('../api/tasks.js').TaskMail>} mail
 */
function link(id, { messageId, accountId, subject, from, address, date }) {
  data()
    .prepare('INSERT OR REPLACE INTO links (task, message_id, account, subject, sender, date, address) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, String(messageId), accountId ?? null, subject ?? null, from ?? null, date ?? null, address ?? null)
}

/**
 * Changes a task: its fields (see fieldsOf), and with `list` moves it, and its steps, to another list, where it has
 * another ID. Returns it as it is now.
 */
export async function change(id, given) {
  id = current(id)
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
        setRow(id, before, asKept(source, fields))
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
    writeTodo(list, before, patch)
  }
  log.info('tasks: changed', { list: list.id })
  return task(id)
}

/** Changes the fields of a task kept here (see fieldsOf), as they are given. */
/** Fields as a source's list will keep them, for the copy: the day alone of a time it keeps none of, as Google's. */
const asKept = (source, fields) => (!source.KEEPS.time && fields.due?.length > 10 ? { ...fields, due: dayKey(new Date(fields.due)) } : fields)

function setRow(id, before, fields) {
  const set = []
  const values = []
  for (const field of ['title', 'notes', 'due', 'remind', 'repeat', 'parent']) if (field in fields) (set.push(`${field} = ?`), values.push(fields[field]))
  if ('important' in fields) (set.push('important = ?'), values.push(fields.important ? 1 : 0))
  if ('done' in fields) (set.push('done = ?'), values.push(fields.done ? (before.done ?? new Date().toISOString()) : null))
  if (set.length) data().prepare(`UPDATE tasks SET ${set.join(', ')} WHERE id = ?`).run(...values, id)
}

/**
 * Changes a CalDAV task's resource by `patch` (see todos.js) in the copy, and at the server behind, which refuses it if
 * it changed elsewhere meanwhile.
 */
export function writeTodo(list, before, patch) {
  const resource = data().prepare('SELECT etag, ics FROM resources WHERE list = ? AND href = ?').get(list.id, before.href)
  if (!resource?.ics) throw new Error(t('That task is no longer there.'))
  putLater(list, before.href, changeTodo(resource.ics, before.uid, patch), { etag: resource.etag, title: before.title })
  soon(list.source)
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
  id = current(id)
  const before = row(id)
  // Google would delete it where it was assigned as well, which Undo can't give back.
  if (before.assigned) throw new Error(t('A task assigned to you in Docs or Chat is deleted where it was assigned. Tick it off instead.'))
  const steps = data().prepare('SELECT * FROM tasks WHERE parent = ?').all(id)
  // Its files go with it in what is returned, for `restore` to give back; one that can't be fetched is lost.
  /** @type {import('../api/tasks.js').GoneTask[]} */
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
      // One not made at its server yet was never there: what waits to make and change it goes with it. One being made
      // just now is deleted once it is.
      if (!r.remote) {
        unwaitTask(r.id)
        deleteRow(r.id)
        if (making(list.source, r.id)) await reaching(list, null, () => wait(list, { kind: 'remove', task: r.id, remote: null, parent, title: r.title }))
        continue
      }
      await reaching(
        list,
        () => source.remove(account, list, { remote: r.remote, parent }),
        () => (unwaitTask(r.id), deleteRow(r.id), wait(list, { kind: 'remove', task: r.id, remote: r.remote, parent, title: r.title })),
      )
      continue
    }
    if (!account) {
      deleteRow(r.id)
      continue
    }
    const resource = data().prepare('SELECT etag FROM resources WHERE list = ? AND href = ?').get(list.id, r.href)
    deleteLater(list, r.href, resource?.etag ?? null, r.title)
    soon(list.source)
  }
  for (const listId of new Set(rows.map((r) => r.list))) if (listRow(listId)?.source !== LOCAL) await refresh(listId)
}

export function deleteRow(id) {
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
  for (const step of steps) placeAt((await create(first.list, { ...fieldsFrom(step), parent: made.id }, { mail: step.mail ?? undefined })).id, step.position)
  for (const f of first.files ?? []) await attach(made.id, f).catch((error) => log.warn('tasks: could not give a file back', { error }))
  return task(made.id)
}
