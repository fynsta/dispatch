// Keeping the accounts' task lists in step with their servers, and with Reminders (see tasks.js).
import { createHash, randomUUID } from 'node:crypto'
import { listAccounts } from '../accounts/accounts.js'
import * as caldav from '../calendar/caldav.js'
import { calendarOf, readTodo } from '../calendar/ical.js'
import * as log from '../log.js'
import * as scheduler from '../scheduler.js'
import { during } from '../stalls.js'
import * as reminders from './reminders.js'
import { LOCAL, REMINDERS, SOURCES, data, db, dropList, forget, inTransaction, kindOf, listRow } from './tasks.js'
import { flush, sourcesWaiting, waitsFor } from './waiting.js'

// An account's lists are fetched every five minutes; after failing, twice as long each time, up to a day.
const EVERY = 5 * 60_000
const LONGEST = 24 * 3600_000

const hash = (text) => createHash('sha1').update(text).digest('hex').slice(0, 16)
const listIdFor = (source, remote) => `${source}:${hash(remote)}`
/** A CalDAV task's ID: the same for as long as it is in its list. */
export const taskIdFor = (list, uid) => `t${hash(`${list}\n${uid}`)}`

let remindersShown = false
/** Reminders as an account, which shows its tasks while Settings says so. */
const remindersAccount = () => ({ id: REMINDERS, kind: 'reminders', tasks: remindersShown })
export const accountOf = (source) => (source === REMINDERS ? remindersAccount() : (listAccounts().find((a) => a.id === source) ?? null))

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
  gone.forEach(dropList)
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
export function store(list, { href, etag, ics }) {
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
export function setFiles(task, found) {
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
    const changes = kind === 'caldav' ? await caldav.changes(account, { ...list, etags }) : await SOURCES[kind].changes(account, list)
    // Changed meanwhile, it waits for the fetch done once that change is.
    if (waitsFor(list.source)) return false
    const changed = kind === 'caldav' ? apply(list, changes) : applyTasks(list, changes)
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
/** @type {(text: string, alert?: boolean) => void} */
export let tell = () => {}
/** Tells the windows the copy changed, with `renamed`, { [a task's stand-in ID]: the ID it has now }, once made. */
export const told = (renamed) => notify?.(renamed)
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
  if (!remindersShown || !timer?.running) return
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
  if (timer?.running) return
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
  const marked = () => during('tasks', round)
  marked()
  timer = scheduler.every(60_000, marked)
  watchReminders()
}

export function stop() {
  timer?.stop()
  timer = null
  unwatch?.()
  unwatch = null
}
