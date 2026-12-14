import { listAccounts } from '../accounts/accounts.ts'
import { LOCAL, data, type FileRow, type ListRow, type TaskRow } from './db.ts'
import { REMINDERS, SOURCES, kindOf } from './sources.ts'
import { current, waitsUnreached } from './waiting.ts'
import * as cached from '../mail/cacheReading.ts'
import { displayName } from '../text/addresses.ts'
import { inNameOrder } from '../text/fold.ts'
import { matchesTask } from '../query.ts'
import { Task, TaskList, type TaskFile, type TaskMail } from '../api/tasks.ts'
import { DONE_SHOWN } from './due.ts'
const ALL = { time: true, important: true, steps: true, reminder: true, repeat: true, files: true }

type TaskRead =TaskRow & { message_id: string | null; account: string | null; subject: string | null; sender: string | null; date: string | null; address: string | null; position: number | null }

export function lists(): TaskList[] {
  const accounts = listAccounts()
  const order = (source: string) => (source === REMINDERS ? accounts.length + 1 : source === LOCAL ? accounts.length : accounts.findIndex((a: { id: string }) => a.id === source))
  return (data().prepare('SELECT id, source, coalesce(own_name, name) AS name, coalesce(own_color, color) AS color, writable, hidden, error FROM lists').all() as Pick<ListRow, 'id' | 'source' | 'name' | 'color' | 'writable' | 'hidden' | 'error'>[])
    .flatMap((l) => {
      const kind = kindOf(l)
      if (!kind) return []
      return [
        new TaskList({
          id: l.id,
          source: l.source,
          kind,
          name: l.name,
          color: l.color ?? null,
          writable: Boolean(l.writable),
          hidden: Boolean(l.hidden),
          keeps: kind === LOCAL ? ALL : SOURCES[kind].KEEPS,
          error: l.error ?? null,
          waiting: waitsUnreached(l.source),
        }),
      ]
    })
    .sort((a, b) => order(a.source) - order(b.source) || Number(b.id === LOCAL) - Number(a.id === LOCAL) || inNameOrder(a.name, b.name))
}

export const firstList = () => lists().find((l) => l.isLocal())!.id

const shape = (row: TaskRead, files: TaskFile[] = []) => new Task({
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
  mail: row.message_id ? mailOf({ messageId: row.message_id, accountId: row.account ?? null, subject: row.subject ?? null, from: row.sender ?? null, address: row.address ?? null, date: row.date ?? null }) : null,
})

function mailOf(mail: TaskMail): TaskMail {
  if (mail.subject && mail.address) return mail
  const found = cached.withMessageIdAnywhere(mail.messageId)
  return found ? { ...mail, accountId: found.accountId, subject: found.subject, from: displayName(found.from ?? {}) || null, address: found.from?.address ?? null, date: found.date } : mail
}

const fileShape = (f: Pick<FileRow, 'id' | 'name' | 'type' | 'size'>): TaskFile => ({ id: f.id, name: f.name, type: f.type, size: f.size, ...(f.id.startsWith('w') && { adding: true }) })

const SELECT = 'SELECT t.*, k.message_id, k.account, k.subject, k.sender, k.date, k.address, p.position FROM tasks t LEFT JOIN links k ON k.task = t.id LEFT JOIN positions p ON p.task = t.id'

export function all(now = Date.now()) {
  const shown = new Set(lists().filter((l) => !l.hidden).map((l) => l.id))
  const files: Map<string, TaskFile[]> = new Map()
  for (const f of (data().prepare('SELECT id, task, name, type, size FROM files ORDER BY rowid').all() as Pick<FileRow, 'id' | 'task' | 'name' | 'type' | 'size'>[])) files.set(f.task, [...(files.get(f.task) ?? []), fileShape(f)])
  return (data().prepare(`${SELECT} WHERE t.done IS NULL OR t.done >= ? ORDER BY t.created, t.rowid`).all(new Date(now - DONE_SHOWN).toISOString()) as TaskRead[])
    .filter((t) => shown.has(t.list))
    .map((t) => shape(t, files.get(t.id)))
}

export function search(query: string, now = new Date(), { except = [] }: { except?: string[] } = {}) {
  const shown = new Map(lists().filter((l) => !except.includes(l.source)).map((l) => [l.id, l.name]))
  const leftOut = (t: Task) => !shown.has(t.list) || except.includes(t.mail?.accountId ?? '')
  return all(now.getTime()).filter((t) => !leftOut(t) && matchesTask(query, { ...t, list: shown.get(t.list) }, now))
}

export const mailWithTasks =() => [...new Set(all().flatMap((t) => (!t.done && t.mail ? [t.mail.messageId] : [])))]

export function task(id: string) {
  id = current(id)
  const row = (data().prepare(`${SELECT} WHERE t.id = ?`).get(id) as TaskRead | undefined)
  return row ? shape(row, filesOf(id)) : null
}

const filesOf = (id: string) => (data().prepare('SELECT id, name, type, size FROM files WHERE task = ? ORDER BY rowid').all(id) as Pick<FileRow, 'id' | 'name' | 'type' | 'size'>[]).map(fileShape)
