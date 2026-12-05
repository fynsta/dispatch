import { createHash, randomUUID } from 'node:crypto'
import { listAccounts } from '../accounts/accounts.ts'
import { applyChanges, fetched, fetchInto, keepRows, listEach, rowId } from '../syncing.ts'
import { LISTS, LOCAL, data, dropList, forget, inTransaction, listRow, waiting, type FileRow, type ListRow, type TaskRow } from './db.ts'
import { accountOf, remindersAccount, sourceOf, type Changes, type FoundFile, type FoundList, type FoundTask } from './sources.ts'

const hash = (text: string) => createHash('sha1').update(text).digest('hex').slice(0, 16)
export const taskIdFor = (list: string, remote: string) => `t${hash(`${list}\n${remote}`)}`

function ensureRows(source: string, found: FoundList[]) {
  const { gone, came } = inTransaction((db) => {
    const kept = keepRows(db, LISTS, source, found)
    for (const list of found) db.prepare('UPDATE lists SET stamp = ? WHERE id = ?').run(list.stamp ?? null, rowId(source, list.remote))
    return kept
  })
  gone.forEach(dropList)
  return gone.length > 0 || came
}

type Account = ReturnType<typeof listAccounts>[number] | ReturnType<typeof remindersAccount>

function listsOf(account: Account) {
  const source = sourceOf(account)?.source
  return source ? () => source.lists(account) : null
}

export async function discover(source?: string) {
  let changed = false
  const accounts = [...listAccounts(), remindersAccount()].filter((a) => !source || a.id === source)
  for (const account of accounts.filter((a) => !listsOf(a)))
    if (data().prepare('SELECT 1 FROM lists WHERE source = ?').get(account.id)) (forget(account.id), (changed = true))
  return (await listEach(LISTS, accounts, listsOf, ensureRows)) || changed
}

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

function applyTasks(list: ListRow, { cursor, all, changed, removed = [], store }: Changes) {
  const idOf = (remote: string) => taskIdFor(list.id, remote)
  return inTransaction((db) => {
    const drop = (id: string) => {
      for (const table of ['links', 'tasks']) data().prepare(`DELETE FROM ${table} WHERE ${table === 'links' ? 'task' : 'id'} IN (SELECT id FROM tasks WHERE id = ? OR parent = ?)`).run(id, id)
    }
    const put = (found: FoundTask) => {
      const id = idOf(found.remote)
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

export async function refresh(id: string) {
  const list = listRow(id)
  const account = list && list.source !== LOCAL ? accountOf(list.source) : null
  const source = sourceOf(account)?.source
  if (!list || !account || !source || waiting.has(list.source)) return false
  return fetchInto(data, LISTS, id, {
    changes: () => source.changes(account, list),
    held: () => waiting.has(list.source),
    apply: (changes) => applyTasks(list, changes),
    removed: async () => (await discover(list.source)) && !listRow(id),
  })
}
