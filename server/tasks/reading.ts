// The task lists and their tasks as the windows have them (see tasks.js).
import { listAccounts } from '../accounts/accounts.ts'
import { LOCAL, data } from './db.ts'
import { REMINDERS, SOURCES, kindOf } from './sources.ts'
import { current, waitsUnreached } from './waiting.ts'

// Tasks done longer ago than this are not listed, though kept.
const DONE_SHOWN = 30 * 86_400_000
// What a list keeps beside a title, notes and a tick: a time on its day, whether a task is important, steps, and a reminder.
const ALL = { time: true, important: true, steps: true, reminder: true, repeat: true, files: true }

export type TaskList = import('../api/tasks.js').TaskList
export type TaskFile = import('../api/tasks.js').TaskFile
export type ListRow = import('./db.ts').ListRow
export type FileRow = import('./db.ts').FileRow
/**
 * A task as it is read, with the conversation it came from (see `links`) and its place, where it has them.
 */
export type TaskRead = import('./db.ts').TaskRow & { message_id: string | null; account: string | null; subject: string | null; sender: string | null; date: string | null; address: string | null; position: number | null }

/**
 * The task lists: { id, source, kind, name, color, writable, hidden, keeps, error, waiting }, the accounts' by name, then
 * those on this Mac, the first of them first. `source` is 'local' or the account's ID; `keeps` what the list keeps beside
 * a title, notes and a tick; `waiting` whether changes wait for its server.
 */
export function lists(): TaskList[] {
  const accounts = listAccounts()
  // Reminders' after the accounts', and the one on this Mac last.
  const order = (source: string) => (source === LOCAL ? accounts.length + 1 : source === REMINDERS ? accounts.length : accounts.findIndex((a: { id: string }) => a.id === source))
  return (data().prepare('SELECT id, source, name, color, writable, hidden, error FROM lists').all() as Pick<ListRow, 'id' | 'source' | 'name' | 'color' | 'writable' | 'hidden' | 'error'>[])
    .flatMap((l) => {
      const kind = kindOf(l)
      if (!kind) return []
      return [
        {
          id: l.id,
          source: l.source,
          kind,
          name: l.name,
          color: l.color ?? null,
          writable: Boolean(l.writable),
          hidden: Boolean(l.hidden),
          keeps: SOURCES[kind]?.KEEPS ?? ALL,
          error: l.error ?? null,
          waiting: waitsUnreached(l.source),
        },
      ]
    })
    .sort((a, b) => order(a.source) - order(b.source) || Number(b.id === LOCAL) - Number(a.id === LOCAL) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}

/** The list a task goes in when none is named: the first on this Mac. */
export const firstList = () => lists().find((l) => l.source === LOCAL)?.id ?? null

const shape = (row: TaskRead, files: TaskFile[] = []): import('../api/tasks.js').Task => ({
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
const fileShape = (f: Pick<FileRow, 'id' | 'name' | 'type' | 'size'>): TaskFile => ({ id: f.id, name: f.name, type: f.type, size: f.size, ...(f.id.startsWith('w') && { adding: true }) })

const SELECT = 'SELECT t.*, k.message_id, k.account, k.subject, k.sender, k.date, k.address, p.position FROM tasks t LEFT JOIN links k ON k.task = t.id LEFT JOIN positions p ON p.task = t.id'

/** Every task not done, and those done in the last month, in the lists shown. */
export function all(now = Date.now()) {
  const shown = new Set(lists().filter((l) => !l.hidden).map((l) => l.id))
  const files: Map<string, TaskFile[]> = new Map()
  for (const f of (data().prepare('SELECT id, task, name, type, size FROM files ORDER BY rowid').all() as Pick<FileRow, 'id' | 'task' | 'name' | 'type' | 'size'>[])) files.set(f.task, [...(files.get(f.task) ?? []), fileShape(f)])
  return (data().prepare(`${SELECT} WHERE t.done IS NULL OR t.done >= ? ORDER BY t.created, t.rowid`).all(new Date(now - DONE_SHOWN).toISOString()) as TaskRead[])
    .filter((t) => shown.has(t.list))
    .map((t) => shape(t, files.get(t.id)))
}

/** The Message-IDs of the mail open tasks were made from, in the lists shown, as has:task finds it. */
export const mailWithTasks = () => [...new Set(all().flatMap((t) => (!t.done && t.mail ? [t.mail.messageId] : [])))]

/**
 * One task by its ID; null once it has gone.
 */
export function task(id: string) {
  id = current(id)
  const row = (data().prepare(`${SELECT} WHERE t.id = ?`).get(id) as TaskRead | undefined)
  return row ? shape(row, filesOf(id)) : null
}

const filesOf = (id: string) => (data().prepare('SELECT id, name, type, size FROM files WHERE task = ? ORDER BY rowid').all(id) as Pick<FileRow, 'id' | 'name' | 'type' | 'size'>[]).map(fileShape)
