// Fetches task lists (accounts' and Reminders') and merges what they hold into the local copy.
import { createHash, randomUUID } from 'node:crypto'
import { listAccounts } from '../accounts/accounts.ts'
import { applyChanges, fetched, fetchInto, keepRows, listEach } from '../syncing.ts'
import { LISTS, LOCAL, data, dropList, forget, inTransaction, listRow, waiting, type FileRow, type ListRow, type TaskRow } from './db.ts'
import { accountOf, remindersAccount, sourceOf, type Changes, type FoundFile, type FoundList, type FoundTask } from './sources.ts'

const hash = (text: string) => createHash('sha1').update(text).digest('hex').slice(0, 16)
const listIdFor = (source: string, remote: string) => `${source}:${hash(remote)}`
/** A task's local ID from its remote ID, stable while the task stays in its list. */
export const taskIdFor = (list: string, remote: string) => `t${hash(`${list}\n${remote}`)}`

/** Upserts a row per list the account has and drops the rest; returns whether any list was added or removed. */
function ensureRows(source: string, found: FoundList[]) {
  const { gone, came } = inTransaction((db) => {
    const kept = keepRows(db, LISTS, source, found, (list) => listIdFor(source, list.remote))
    for (const list of found) db.prepare('UPDATE lists SET stamp = ? WHERE id = ?').run(list.stamp ?? null, listIdFor(source, list.remote))
    return kept
  })
  gone.forEach(dropList)
  return gone.length > 0 || came
}

type Account = ReturnType<typeof listAccounts>[number] | ReturnType<typeof remindersAccount>

/** Returns how to list an account's task lists, or null when it shows no tasks. */
function listsOf(account: Account) {
  const source = sourceOf(account)?.source
  return source ? () => source.lists(account) : null
}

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

/**
 * Replaces a task's files with the ones the source reports, but for `queued`, files still waiting to be sent to it;
 * `content` is base64 when present, else what was fetched of the same file before.
 */
export function setFiles(task: string, found: FoundFile[], queued: string[] = []) {
  const kept = new Map((data().prepare('SELECT id, content FROM files WHERE task = ? AND content IS NOT NULL').all(task) as Pick<FileRow, 'id' | 'content'>[]).map((f) => [f.id, f.content]))
  data().prepare('DELETE FROM files WHERE task = ? AND id NOT IN (SELECT value FROM json_each(?))').run(task, JSON.stringify(queued))
  for (const file of found) {
    const id = `f${hash(`${task}\n${file.remote ?? randomUUID()}`)}`
    data().prepare('INSERT OR REPLACE INTO files (id, task, remote, name, type, size, content) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      id,
      task,
      file.remote ?? null,
      file.name,
      file.type,
      file.size,
      file.content ? Buffer.from(file.content, 'base64') : (kept.get(id) ?? null),
    )
  }
}

/** Applies a source's sync result to a list, replacing each task and, where given, its steps. */
function applyTasks(list: ListRow, { cursor, all, changed, removed = [], store }: Changes) {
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
    store?.()
    fetched(db, LISTS, list.id, { set: { cursor: cursor ?? null } })
    return changes
  })
}

/** Fetches what changed in one of an account's lists; returns whether anything did. */
export async function refresh(id: string) {
  const list = listRow(id)
  const account = list && list.source !== LOCAL ? accountOf(list.source) : null
  const source = sourceOf(account)?.source
  // Skips lists with queued changes, which the server's current state would overwrite.
  if (!list || !account || !source || waiting.has(list.source)) return false
  return fetchInto(data, LISTS, id, {
    changes: () => source.changes(account, list),
    // A change was queued during the fetch; skip applying and fetch again after it is sent.
    held: () => waiting.has(list.source),
    apply: (changes) => applyTasks(list, changes),
    // On 404/410 the list may have been deleted remotely: rediscover, and drop it if it is gone. Otherwise record the error on the list.
    gone: async () => (await discover(list.source)) && !listRow(id),
  })
}
