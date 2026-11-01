// Fetching an account's task lists, and Reminders', and taking what they hold into the copy (see tasks.js).
import { createHash, randomUUID } from 'node:crypto'
import { listAccounts } from '../accounts/accounts.ts'
import * as caldav from '../calendar/caldav.ts'
import { calendarOf, readTodo } from '../calendar/ical.ts'
import * as log from '../log.ts'
import { LOCAL, data, dropList, forget, inTransaction, listRow, waitsFor } from './db.ts'
import { SOURCES, accountOf, kindOf, remindersAccount } from './sources.ts'

export type ListRow = import('./db.ts').ListRow
export type TaskRow = import('./db.ts').TaskRow
export type ResourceRow = import('./db.ts').ResourceRow
export type FoundTask = import('./sources.ts').FoundTask
export type Resource = import('../calendar/copy.ts').Resource

const hash = (text: string) => createHash('sha1').update(text).digest('hex').slice(0, 16)
const listIdFor = (source: string, remote: string) => `${source}:${hash(remote)}`
/**
 * A CalDAV task's ID: the same for as long as it is in its list.
 */
export const taskIdFor = (list: string, uid: string) => `t${hash(`${list}\n${uid}`)}`

/**
 * Keeps a row for each list an account has, and drops those it no longer has; returns whether any came or went.
 */
function ensureRows(source: string, found: import('./sources.ts').FoundList[]) {
  const before = new Set((data().prepare('SELECT id FROM lists WHERE source = ?').all(source) as Pick<ListRow, 'id'>[]).map((l) => l.id))
  const ids = new Set(found.map((l) => listIdFor(source, l.remote)))
  inTransaction(() => {
    for (const list of found) {
      data().prepare(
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
export async function discover(source?: string) {
  let changed = false
  for (const account of [...listAccounts(), remindersAccount()].filter((a) => !source || a.id === source)) {
    const from = account.kind === 'password' ? (caldav.of(account) ? () => caldav.taskLists(account) : null) : SOURCES[account.kind]?.of(account) ? () => SOURCES[account.kind].lists(account) : null
    if (!from) {
      if (data().prepare('SELECT 1 FROM lists WHERE source = ?').get(account.id)) (forget(account.id), (changed = true))
      continue
    }
    try {
      changed = ensureRows(account.id, await from()) || changed
    } catch (error) {
      log.failing(`tasks ${account.id}`, 'tasks: could not list an account’s task lists', { account: account.id, error })
    }
  }
  return changed
}

/**
 * Takes what the server says changed into a list: its resources, their tasks, and its cursor for next time.
 */
function apply(list: ListRow, { cursor, all, changed = [], removed = [] }: import('../calendar/caldav.ts').Changes) {
  inTransaction(() => {
    if (all) {
      const hrefs = new Set(all.map((r) => r.href))
      for (const { href } of (data().prepare('SELECT href FROM resources WHERE list = ?').all(list.id) as Pick<ResourceRow, 'href'>[])) if (!hrefs.has(href)) removed.push(href)
    }
    for (const href of removed) {
      data().prepare('DELETE FROM links WHERE task IN (SELECT id FROM tasks WHERE list = ? AND href = ?)').run(list.id, href)
      data().prepare('DELETE FROM tasks WHERE list = ? AND href = ?').run(list.id, href)
      data().prepare('DELETE FROM resources WHERE list = ? AND href = ?').run(list.id, href)
    }
    for (const resource of [...(all ?? []), ...changed]) store(list, resource)
    data().prepare('UPDATE lists SET cursor = ?, checked = ?, failures = 0, error = NULL WHERE id = ?').run(cursor ?? null, new Date().toISOString(), list.id)
  })
  return Boolean(all || changed.length || removed.length)
}

/**
 * Keeps a resource and the tasks in it, which take the place of those it had.
 */
export function store(list: Pick<ListRow, 'id'>, { href, etag, ics }: Resource) {
  const read = calendarOf(ics)
  const todos = (read?.todos ?? []).map((t) => readTodo(t, read?.zones)).filter((t) => t.uid && !t.cancelled)
  data().prepare('INSERT OR REPLACE INTO resources (list, href, etag, ics) VALUES (?, ?, ?, ?)').run(list.id, href, etag ?? null, todos.length ? ics : null)
  const kept = new Set(todos.map((t) => taskIdFor(list.id, t.uid)))
  // A task that says not when it was made keeps when it was first seen, so that those never put in order keep theirs.
  const seen: Map<string, string> = new Map()
  for (const { id, created } of (data().prepare('SELECT id, created FROM tasks WHERE list = ? AND href = ?').all(list.id, href) as Pick<TaskRow, 'id' | 'created'>[])) {
    seen.set(id, created)
    if (!kept.has(id)) data().prepare('DELETE FROM links WHERE task = ?').run(id)
  }
  data().prepare('DELETE FROM tasks WHERE list = ? AND href = ?').run(list.id, href)
  for (const todo of todos) {
    const id = taskIdFor(list.id, todo.uid)
    data().prepare('INSERT OR REPLACE INTO tasks (id, list, href, uid, parent, title, notes, due, important, done, created, remind, repeat) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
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
    if (todo.messageId) data().prepare('INSERT OR IGNORE INTO links (task, message_id) VALUES (?, ?)').run(id, todo.messageId)
  }
}

/**
 * Takes the files a source says a task has in the place of those it had: [{ remote, name, type, size, content? }], `content` base64.
 */
export function setFiles(task: string, found: import('./sources.ts').FoundFile[]) {
  data().prepare('DELETE FROM files WHERE task = ?').run(task)
  for (const f of found) {
    data().prepare('INSERT OR REPLACE INTO files (id, task, remote, name, type, size, content) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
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
function applyTasks(list: ListRow, { cursor, all, changed = [], removed = [] }: import('./sources.ts').Changes) {
  const idOf = (remote: string) => taskIdFor(list.id, remote)
  inTransaction(() => {
    const drop = (id: string) => {
      for (const table of ['links', 'tasks']) data().prepare(`DELETE FROM ${table} WHERE ${table === 'links' ? 'task' : 'id'} IN (SELECT id FROM tasks WHERE id = ? OR parent = ?)`).run(id, id)
    }
    const given = [...(all ?? []), ...changed]
    if (all) {
      const kept = new Set(given.flatMap((t) => [t.remote, ...(t.steps ?? []).map((s) => s.remote)]).map(idOf))
      for (const { id } of (data().prepare('SELECT id FROM tasks WHERE list = ?').all(list.id) as Pick<TaskRow, 'id'>[])) if (!kept.has(id)) drop(id)
    }
    for (const remote of removed) drop(idOf(remote))
    const put = (t: FoundTask) => {
      const id = idOf(t.remote)
      // Where it stands among tasks never put in order is by when it was first seen: Google says only when a task last changed.
      const first = (data().prepare('SELECT created FROM tasks WHERE id = ?').get(id) as Pick<TaskRow, 'created'> | undefined)?.created
      data().prepare('INSERT OR REPLACE INTO tasks (id, list, remote, parent, title, notes, due, important, done, created, remind, repeat, assigned) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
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
      if (t.messageId) data().prepare('INSERT OR IGNORE INTO links (task, message_id, subject) VALUES (?, ?, ?)').run(id, t.messageId, t.subject ?? null)
      if (t.attachments) setFiles(id, t.attachments)
      if (!t.steps) return
      const steps = new Set(t.steps.map((s) => idOf(s.remote)))
      for (const { id: step } of (data().prepare('SELECT id FROM tasks WHERE parent = ?').all(id) as Pick<TaskRow, 'id'>[])) if (!steps.has(step)) drop(step)
      t.steps.forEach(put)
    }
    given.forEach(put)
    data().prepare('UPDATE lists SET cursor = ?, checked = ?, failures = 0, error = NULL WHERE id = ?').run(cursor ?? null, new Date().toISOString(), list.id)
  })
  return Boolean(all || changed.length || removed.length)
}

/**
 * Fetches what changed in one of an account's lists; returns whether anything did.
 */
export async function refresh(id: string) {
  const list = listRow(id)
  const kind = list && kindOf(list)
  const account = kind && kind !== LOCAL && accountOf(list.source)
  // What waits for the account would be taken back by what its server has now.
  if (!list || !account || waitsFor(list.source)) return false
  const key = `tasks ${id}`
  try {
    const etags = Object.fromEntries((data().prepare('SELECT href, etag FROM resources WHERE list = ?').all(id) as Pick<ResourceRow, 'href' | 'etag'>[]).map((r) => [r.href, r.etag]))
    const changes = kind === 'caldav' ? await caldav.changes((account as import('./sources.ts').Account), ({ ...list, etags } as import('../calendar/caldav.ts').Synced)) : await SOURCES[kind].changes(account, list)
    // Changed meanwhile, it waits for the fetch done once that change is.
    if (waitsFor(list.source)) return false
    const changed = kind === 'caldav' ? apply(list, (changes as import('../calendar/caldav.ts').Changes)) : applyTasks(list, (changes as import('./sources.ts').Changes))
    if (log.recovered(key)) log.info('tasks: working again', { list: id })
    return changed
  } catch (error) {
    const { status, message } = (error as Error & { status?: number })
    // Access withdrawn says so on the list; a list deleted at the account's host goes once the account says which it has.
    if ((status === 404 || status === 410) &&(await discover(list.source)) && !listRow(id)) return true
    data().prepare('UPDATE lists SET checked = ?, failures = failures + 1, error = ? WHERE id = ?').run(new Date().toISOString(), message, id)
    log.failing(key, 'tasks: could not fetch', { list: id, error })
    return false
  }
}
