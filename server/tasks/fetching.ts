// Fetches task lists (accounts' and Reminders') and merges what they hold into the local copy.
import { createHash, randomUUID } from 'node:crypto'
import { listAccounts } from '../accounts/accounts.ts'
import * as caldav from '../calendar/caldav.ts'
import { calendarOf, readTodo } from '../calendar/ical.ts'
import { applyChanges, fetched, fetchInto, keepRows, listEach } from '../syncing.ts'
import { LISTS, LOCAL, data, dropList, forget, inTransaction, listRow, waitsFor } from './db.ts'
import { SOURCES, accountOf, kindOf, remindersAccount } from './sources.ts'

export type ListRow = import('./db.ts').ListRow
export type TaskRow = import('./db.ts').TaskRow
export type ResourceRow = import('./db.ts').ResourceRow
export type FoundTask = import('./sources.ts').FoundTask
export type Resource = import('../calendar/copy.ts').Resource

const hash = (text: string) => createHash('sha1').update(text).digest('hex').slice(0, 16)
const listIdFor = (source: string, remote: string) => `${source}:${hash(remote)}`
/** A CalDAV task's local ID, stable while the task stays in its list. */
export const taskIdFor = (list: string, uid: string) => `t${hash(`${list}\n${uid}`)}`

/** Upserts a row per list the account has and drops the rest; returns whether any list was added or removed. */
function ensureRows(source: string, found: import('./sources.ts').FoundList[]) {
  const { gone, came } = inTransaction((db) => keepRows(db, LISTS, source, found, (list) => listIdFor(source, list.remote)))
  gone.forEach(dropList)
  return gone.length > 0 || came
}

type Account = ReturnType<typeof listAccounts>[number] | ReturnType<typeof remindersAccount>

/** Returns how to list an account's task lists, or null when it shows no tasks. */
const listsOf = (account: Account) =>
  account.kind === 'password' ? (caldav.of(account) ? () => caldav.taskLists(account) : null) : SOURCES[account.kind]?.of(account) ? () => SOURCES[account.kind].lists(account) : null

/**
 * Asks each account that shows tasks (or only `source`) for its task lists; returns whether any were added or removed.
 * An account that no longer shows tasks loses its lists.
 */
export async function discover(source?: string) {
  let changed = false
  const accounts = [...listAccounts(), remindersAccount()].filter((a) => !source || a.id === source)
  for (const account of accounts.filter((a) => !listsOf(a)))
    if (data().prepare('SELECT 1 FROM lists WHERE source = ?').get(account.id)) (forget(account.id), (changed = true))
  return (await listEach(LISTS, accounts, listsOf, ensureRows)) || changed
}

/** Removes a list's resource at `href` from the local copy, with its tasks. */
export function unstore(list: Pick<ListRow, 'id'>, href: string) {
  data().prepare('DELETE FROM links WHERE task IN (SELECT id FROM tasks WHERE list = ? AND href = ?)').run(list.id, href)
  data().prepare('DELETE FROM tasks WHERE list = ? AND href = ?').run(list.id, href)
  data().prepare('DELETE FROM resources WHERE list = ? AND href = ?').run(list.id, href)
}

/** Applies a CalDAV sync result to a list: resources, their tasks and the new sync cursor. */
function apply(list: ListRow, { cursor, ...changes }: import('../calendar/caldav.ts').Changes) {
  return inTransaction((db) => {
    const changed = applyChanges(changes, {
      had: (db.prepare('SELECT href FROM resources WHERE list = ?').all(list.id) as Pick<ResourceRow, 'href'>[]).map((r) => r.href),
      keys: (resource) => [resource.href],
      drop: (href) => unstore(list, href),
      keep: (resource) => store(list, resource),
    })
    fetched(db, LISTS, list.id, { set: { cursor: cursor ?? null } })
    return changed
  })
}

/** Stores a CalDAV resource and replaces the tasks it held before with the ones it holds now. */
export function store(list: Pick<ListRow, 'id'>, { href, etag, ics }: Resource) {
  const read = calendarOf(ics)
  const todos = (read?.todos ?? []).map((t) => readTodo(t, read?.zones)).filter((t) => t.uid && !t.cancelled)
  data().prepare('INSERT OR REPLACE INTO resources (list, href, etag, ics) VALUES (?, ?, ?, ?)').run(list.id, href, etag ?? null, todos.length ? ics : null)
  const kept = new Set(todos.map((t) => taskIdFor(list.id, t.uid)))
  // A task without a creation time keeps the time it was first seen, which orders tasks never moved by hand.
  const firstSeen: Map<string, string> = new Map()
  for (const { id, created } of (data().prepare('SELECT id, created FROM tasks WHERE list = ? AND href = ?').all(list.id, href) as Pick<TaskRow, 'id' | 'created'>[])) {
    firstSeen.set(id, created)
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
      todo.created ?? firstSeen.get(id) ?? new Date().toISOString(),
      todo.remind,
      todo.repeat,
    )
    setFiles(id, todo.attachments.map((attachment) => ({ ...attachment, remote: attachment.id })))
    // The source mail's Message-ID as the server stores it; no other details are known locally.
    if (todo.messageId) data().prepare('INSERT OR IGNORE INTO links (task, message_id) VALUES (?, ?)').run(id, todo.messageId)
  }
}

/** Replaces a task's files with the ones the source reports; `content` is base64 when present. */
export function setFiles(task: string, found: import('./sources.ts').FoundFile[]) {
  data().prepare('DELETE FROM files WHERE task = ?').run(task)
  for (const file of found) {
    data().prepare('INSERT OR REPLACE INTO files (id, task, remote, name, type, size, content) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      `f${hash(`${task}\n${file.remote ?? randomUUID()}`)}`,
      task,
      file.remote ?? null,
      file.name,
      file.type,
      file.size,
      file.content ? Buffer.from(file.content, 'base64') : null,
    )
  }
}

/** Applies a Google or Microsoft sync result to a list, replacing each task and, where given, its steps. */
function applyTasks(list: ListRow, { cursor, all, changed, removed = [] }: import('./sources.ts').Changes) {
  const idOf = (remote: string) => taskIdFor(list.id, remote)
  return inTransaction((db) => {
    const drop = (id: string) => {
      for (const table of ['links', 'tasks']) data().prepare(`DELETE FROM ${table} WHERE ${table === 'links' ? 'task' : 'id'} IN (SELECT id FROM tasks WHERE id = ? OR parent = ?)`).run(id, id)
    }
    const put = (found: FoundTask) => {
      const id = idOf(found.remote)
      // Tasks never moved by hand are ordered by first-seen time because Google reports only the last-changed time.
      const first = (data().prepare('SELECT created FROM tasks WHERE id = ?').get(id) as Pick<TaskRow, 'created'> | undefined)?.created
      data().prepare('INSERT OR REPLACE INTO tasks (id, list, remote, parent, title, notes, due, important, done, created, remind, repeat, assigned) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        id,
        list.id,
        found.remote,
        found.parent ? idOf(found.parent) : null,
        found.title,
        found.notes ?? '',
        found.due ?? null,
        found.important ? 1 : 0,
        found.done ?? null,
        first ?? found.created ?? new Date().toISOString(),
        found.remind ?? null,
        found.repeat ?? null,
        found.assigned ? 1 : 0,
      )
      if (found.messageId) data().prepare('INSERT OR IGNORE INTO links (task, message_id, subject) VALUES (?, ?, ?)').run(id, found.messageId, found.subject ?? null)
      if (found.attachments) setFiles(id, found.attachments)
      if (!found.steps) return
      const steps = new Set(found.steps.map((s) => idOf(s.remote)))
      for (const { id: step } of (data().prepare('SELECT id FROM tasks WHERE parent = ?').all(id) as Pick<TaskRow, 'id'>[])) if (!steps.has(step)) drop(step)
      found.steps.forEach(put)
    }
    const changes = applyChanges({ all, changed, removed: removed.map(idOf) }, {
      had: (db.prepare('SELECT id FROM tasks WHERE list = ?').all(list.id) as Pick<TaskRow, 'id'>[]).map((t) => t.id),
      keys: (t) => [t.remote, ...(t.steps ?? []).map((s) => s.remote)].map(idOf),
      drop,
      keep: put,
    })
    fetched(db, LISTS, list.id, { set: { cursor: cursor ?? null } })
    return changes
  })
}

/** Fetches what changed in one of an account's lists; returns whether anything did. */
export async function refresh(id: string) {
  const list = listRow(id)
  const kind = list && kindOf(list)
  const account = kind && kind !== LOCAL && accountOf(list.source)
  // Skips lists with queued changes, which the server's current state would overwrite.
  if (!list || !account || waitsFor(list.source)) return false
  const etags = () => Object.fromEntries((data().prepare('SELECT href, etag FROM resources WHERE list = ?').all(id) as Pick<ResourceRow, 'href' | 'etag'>[]).map((r) => [r.href, r.etag]))
  return fetchInto(data, LISTS, id, {
    changes: (): Promise<import('../calendar/caldav.ts').Changes | import('./sources.ts').Changes> =>
      kind === 'caldav' ? caldav.changes((account as import('./sources.ts').Account), ({ ...list, etags: etags() } as import('../calendar/caldav.ts').Synced)) : SOURCES[kind].changes(account, list),
    // A change was queued during the fetch; skip applying and fetch again after it is sent.
    held: () => waitsFor(list.source),
    apply: (changes) => (kind === 'caldav' ? apply(list, (changes as import('../calendar/caldav.ts').Changes)) : applyTasks(list, (changes as import('./sources.ts').Changes))),
    // On 404/410 the list may have been deleted remotely: rediscover, and drop it if it is gone. Otherwise record the error on the list.
    gone: async () => (await discover(list.source)) && !listRow(id),
  })
}
