import { randomUUID } from 'node:crypto'
import { colorOf, givenName, ruleOf } from '../calendar/requested.ts'
import * as log from '../log.ts'
import { isDay, isTime } from '../text/dates.ts'
import { sameName } from '../text/fold.ts'
import { computer } from '../text/system.ts'
import { t } from '../text/words.ts'
import { LOCAL, data, deleteRow, dropList, inTransaction, listRow, row, type FileRow, type ListRow, type PositionRow, type TaskRow } from './db.ts'
import { refresh, taskIdFor } from './fetching.ts'
import { attach, attachCopy, file, type Opened } from './files.ts'
import { lists, task } from './reading.ts'
import { kindOf, listSource, writerFor } from './sources.ts'
import { tooLong } from './limits.ts'
import { asKept } from './due.ts'
import { current, making, reaching, remade, remoteOf, told, unwaitTask, wait } from './waiting.ts'
import { nextOf } from './when.ts'
import type { GoneTask, TaskListChange, Task, TaskChange, TaskList, TaskMail, TaskUpload } from '../api/tasks.ts'
import { phrase } from '../text/i18n.ts'

export type Fields = Omit<TaskChange, 'list'>

export function makeList(given: TaskListChange = {}) {
  const name = unused(nameOf(given.name))
  const id = `local:${randomUUID()}`
  data().prepare('INSERT INTO lists (id, source, name, color, writable) VALUES (?, ?, ?, ?, 1)').run(id, LOCAL, name, colorOf(given.color))
  log.info('tasks: list made')
  told()
  return lists().find((l) => l.id === id) as ReturnType<typeof lists>[number]
}

export function changeList(id: string, given: TaskListChange) {
  const list = listRow(id)
  if (!list) throw new Error(t('That list no longer exists.'))
  const own = list.source === LOCAL
  if (typeof given.hidden === 'boolean') data().prepare('UPDATE lists SET hidden = ? WHERE id = ?').run(given.hidden ? 1 : 0, id)
  if ('name' in given) {
    if (own) data().prepare('UPDATE lists SET name = ? WHERE id = ?').run(unused(nameOf(given.name), id), id)
    else data().prepare('UPDATE lists SET own_name = ? WHERE id = ?').run(givenName(given.name) || null, id)
  }
  if ('color' in given) data().prepare(`UPDATE lists SET ${own ? 'color' : 'own_color'} = ? WHERE id = ?`).run(colorOf(given.color), id)
  told()
  return lists().find((l) => l.id === id) ?? null
}

export function deleteList(id: string) {
  const list = listRow(id)
  if (!list) throw new Error(t('That list no longer exists.'))
  if (list.source !== LOCAL) throw new Error(t('Delete {list} in the app it comes from.', { list: list.name }))
  if ((data().prepare('SELECT count(*) AS n FROM lists WHERE source = ?').get(LOCAL) as { n: number }).n < 2) throw new Error(computer(t('The last list on this Mac can’t be deleted.')))
  const { n } = (data().prepare('SELECT count(*) AS n FROM tasks WHERE list = ? AND parent IS NULL').get(id) as { n: number })
  dropList(id)
  log.info('tasks: list deleted', { tasks: n })
  told()
  return n
}

function nameOf(name: unknown) {
  const named = givenName(name)
  if (!named) throw new Error(t('Give the list a name.'))
  return named
}

function unused(name: string, list?: string) {
  const other = (data().prepare('SELECT id, name FROM lists WHERE source = ?').all(LOCAL) as Pick<ListRow, 'id' | 'name'>[]).find((l) => l.id !== list && sameName(l.name, name))
  if (other) throw new Error(t('There is already a list named {name}.', { name: other.name }))
  return name
}

export function order(given: string[]) {
  if (!Array.isArray(given) || !given.length) throw new Error(t('There is nothing to put in order.'))
  const ids = given.map((id) => current(String(id)))
  inTransaction(() => {
    let last = (data().prepare('SELECT max(position) AS last FROM positions').get() as { last: number | null }).last ?? 0
    for (const { id } of (data().prepare('SELECT id FROM tasks WHERE id NOT IN (SELECT task FROM positions) ORDER BY created, rowid').all() as Pick<TaskRow, 'id'>[])) {
      data().prepare('INSERT INTO positions (task, position) VALUES (?, ?)').run(id, ++last)
    }
    const places = (ids.map((id) => (data().prepare('SELECT position FROM positions WHERE task = ?').get(id) as Pick<PositionRow, 'position'> | undefined)?.position) as number[])
    if (places.some((p) => p === undefined)) throw new Error(t('That task is no longer there.'))
    places.sort((a, b) => a - b).forEach((place, i) => data().prepare('UPDATE positions SET position = ? WHERE task = ?').run(place, ids[i]))
  })
  log.info('tasks: put in order', { tasks: ids.length })
  told()
}

function dueOf(due: unknown) {
  if (due == null || due === '') return null
  const dated = typeof due === 'string' && /^\d{4}-\d{2}-\d{2}/.test(due)
  if (dated && !isDay(due.slice(0, 10))) throw new Error(t('That is not a day or a time.'))
  if (typeof due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(due)) return due
  if (isTime(due)) return new Date(due).toISOString()
  throw new Error(t('That is not a day or a time.'))
}

function instantOf(at: unknown) {
  if (isTime(at) && /T/.test(at)) return new Date(at).toISOString()
  throw new Error(t('That is not a time to remind at.'))
}

function fieldsOf(given: TaskChange) {
  const fields: Fields = {}
  if (typeof given.title === 'string') fields.title = given.title.trim()
  if (typeof given.notes === 'string') fields.notes = given.notes.trim()
  if ('due' in given) fields.due = dueOf(given.due)
  if ('remind' in given) fields.remind = given.remind == null || given.remind === '' ? null : instantOf(given.remind)
  if ('repeat' in given) fields.repeat = ruleOf(given.repeat)
  if (typeof given.important === 'boolean') fields.important = given.important
  if (typeof given.done === 'boolean') fields.done = given.done
  if ('parent' in given) fields.parent = given.parent ? current(String(given.parent)) : null
  return fields
}

export async function create(...args: Parameters<typeof make>) {
  return task(await make(...args))
}

async function make(listId: string, given: TaskChange, { mail }: { mail?: Partial<TaskMail> } = {}) {
  const fields = ({ done: false, important: false, notes: '', due: null, remind: null, repeat: null, parent: null, ...fieldsOf(given) } as Required<Fields>)
  if (!fields.title) throw new Error(t('Give the task a name.'))
  const parent = fields.parent ? row(fields.parent) : null
  if (parent && parent.parent) throw new Error(t('A step can’t have steps of its own.'))
  if (parent?.assigned) throw new Error(t('A task assigned to you in Docs or Chat can’t have steps.'))
  const { list, account, source } = keeping(parent ? parent.list : listId, fields)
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
  } else {
    id = randomUUID()
    insertRow(id, list.id, parent?.id ?? null, fields)
  }
  if (mail?.messageId) link(id, mail)
  log.info('tasks: made', { list: list.id })
  told()
  return id
}

function insertRow(id: string, list: string, parent: string | null, fields: Required<Fields>) {
  const now = new Date().toISOString()
  data()
    .prepare('INSERT INTO tasks (id, list, parent, title, notes, due, important, done, created, remind, repeat) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, list, parent, fields.title, fields.notes, fields.due, fields.important ? 1 : 0, fields.done ? now : null, now, fields.remind, fields.repeat)
}

function link(id: string, { messageId, accountId, subject, from, address, date }: Partial<TaskMail>) {
  data()
    .prepare('INSERT OR REPLACE INTO links (task, message_id, account, subject, sender, date, address) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, String(messageId), accountId ?? null, subject ?? null, from ?? null, date ?? null, address ?? null)
}

export async function change(id: string, given: TaskChange) {
  const changed = await changeTask(current(id), given)
  told()
  return changed
}

async function changeTask(id: string, given: TaskChange) {
  const before = row(id)
  if (given.list && given.list !== before.list) return move(before, String(given.list))
  const fields = fieldsOf(given)
  const repeats = fields.done === true && !before.done && before.repeat && !before.parent && !listSource((listRow(before.list) as ListRow))?.repeatsItself
  const following = repeats && nextOf((task(id) as Task), before.repeat as string)
  if (following) fields.repeat = null
  const changed = await changeFields(id, before, fields)
  if (!following) return changed
  const next = await make(before.list, following, { mail: task(id)?.mail ?? undefined })
  const { typed } = following
  if (typed.due || typed.remind) data().prepare('INSERT OR REPLACE INTO typed (task, due, remind) VALUES (?, ?, ?)').run(next, typed.due, typed.remind)
  for (const step of (data().prepare('SELECT title FROM tasks WHERE parent = ? ORDER BY created').all(id) as Pick<TaskRow, 'title'>[])) await make(before.list, { title: step.title, parent: next })
  log.info('tasks: next made', { list: before.list })
  return task(id)?.with({ next })
}

async function changeFields(id: string, before: TaskRow, fields: Fields) {
  if (fields.parent !== undefined && fields.parent !== null) {
    const parent = row(fields.parent)
    if (parent.list !== before.list || parent.parent || parent.id === id) throw new Error(t('A task can only be a step of a task in its own list.'))
    if (data().prepare('SELECT 1 FROM tasks WHERE parent = ?').get(id)) throw new Error(t('A task with steps can’t be a step itself.'))
    if (before.assigned) throw new Error(t('A task assigned to you in Docs or Chat can’t be a step.'))
    if (parent.assigned) throw new Error(t('A task assigned to you in Docs or Chat can’t have steps.'))
  }
  const { list, account, source } = keeping(before.list, fields)
  if (source) {
    if ('parent' in fields && fields.parent !== before.parent && source.reparents === false) return remake(before, fields)
    const patch = { ...fields }
    if ('parent' in fields) patch.parent = fields.parent ? row(fields.parent).remote : null
    if (fields.done && before.done) delete patch.done
    if (patch.repeat && !('due' in patch)) patch.due = before.due
    await reaching(
      list,
      async () => {
        await source.update(account, list, { remote: (before.remote as string), parent: before.parent ? remoteOf(before.parent) : null }, patch)
        await refresh(list.id)
      },
      () => {
        setRow(id, before, fields)
        wait(list, { kind: 'update', task: id, was: before.parent, title: before.title, patch: { ...patch, ...('parent' in fields && { parent: fields.parent }) } })
      },
    )
    return task(id)
  }
  setRow(id, before, fields)
  log.info('tasks: changed', { list: list.id })
  return task(id)
}

function keeping(id: string, fields: Fields) {
  const writer = writerFor(id)
  const refused = tooLong(kindOf(writer.list), fields)
  if (refused) throw new Error(t(refused.text, refused.values))
  if (writer.source) Object.assign(fields, asKept(fields, writer.source.KEEPS))
  return writer
}

function setRow(id: string, before: Pick<TaskRow, 'done'>, fields: Fields) {
  const set = []
  const values: (string | number | null)[] = []
  for (const field of (['title', 'notes', 'due', 'remind', 'repeat', 'parent'] as const)) if (field in fields) (set.push(`${field} = ?`), values.push((fields[field] as string | null)))
  if ('important' in fields) (set.push('important = ?'), values.push(fields.important ? 1 : 0))
  if ('done' in fields) (set.push('done = ?'), values.push(fields.done ? (before.done ?? new Date().toISOString()) : null))
  if (set.length) data().prepare(`UPDATE tasks SET ${set.join(', ')} WHERE id = ?`).run(...values, id)
}

async function remake(before: TaskRow, fields: Fields) {
  const was = (task(before.id) as Task)
  const made = await make(before.list, { title: was.title, notes: was.notes, due: was.due, remind: was.remind, important: was.important, done: Boolean(was.done), ...fields }, { mail: was.mail ?? undefined })
  await removeRows([before])
  remade(before.id, made)
  return task(made)
}

const NOT_KEPT: { keeps: keyof TaskList['keeps']; has: (task: Task) => boolean; text: string }[] = [
  { keeps: 'files', has: (task) => task.attachments.length > 0, text: phrase('{list} keeps no files, and this task has some.') },
  { keeps: 'important', has: (task) => task.important, text: phrase('{list} keeps no stars, and this task has one.') },
  { keeps: 'reminder', has: (task) => Boolean(task.remind), text: phrase('{list} keeps no reminders, and this task has one.') },
  { keeps: 'repeat', has: (task) => Boolean(task.repeat), text: phrase('{list} keeps no repeats, and this task has one.') },
]

async function move(before: TaskRow, to: string) {
  if (before.parent) throw new Error(t('A step moves with its task.'))
  if (before.assigned) throw new Error(t('A task assigned to you in Docs or Chat stays in its list.'))
  const { list: target, source: into } = writerFor(to)
  const was = task(before.id) as Task
  const lost = into && NOT_KEPT.find((what) => !into.KEEPS[what.keeps] && what.has(was))
  if (lost) throw new Error(t(lost.text, { list: target.name }))
  const files = (data().prepare('SELECT id FROM files WHERE task = ?').all(before.id) as Pick<FileRow, 'id'>[])
  const steps = (data().prepare('SELECT * FROM tasks WHERE parent = ?').all(before.id) as TaskRow[])
  const made = await makeAgain(to, was, null)
  for (const { id } of files) await attachCopy(made, (await file(id) as Opened))
  for (const step of steps) await makeAgain(to, task(step.id) as Task, made)
  await removeRows([...steps, before])
  log.info('tasks: moved', { from: before.list, to })
  return task(made)
}

export async function remove(id: string) {
  id = current(id)
  const before = row(id)
  if (before.assigned) throw new Error(t('A task assigned to you in Docs or Chat can only be deleted there. Tick it off instead.'))
  const steps = (data().prepare('SELECT * FROM tasks WHERE parent = ?').all(id) as TaskRow[])
  const gone: GoneTask[] = []
  for (const item of [before, ...steps]) {
    const files: TaskUpload[] = []
    for (const { id: fileId } of (data().prepare('SELECT id FROM files WHERE task = ?').all(item.id) as Pick<FileRow, 'id'>[])) {
      const opened = await file(fileId).catch(() => null)
      if (opened) files.push({ filename: opened.name, contentType: opened.type, content: opened.content.toString('base64') })
    }
    gone.push({ ...(task(item.id) as Task), ...(files.length && { files }) })
  }
  await removeRows([...steps, before])
  log.info('tasks: deleted', { list: before.list })
  told()
  return gone
}

async function removeRows(rows: TaskRow[]) {
  for (const item of rows) {
    const { list, account, source } = writerFor(item.list)
    if (source) {
      const parent = item.parent ? remoteOf(item.parent) : null
      if (!item.remote) {
        unwaitTask(item.id)
        deleteRow(item.id)
        if (making(list.source, item.id)) await reaching(list, null, () => wait(list, { kind: 'remove', task: item.id, remote: null, parent, title: item.title }))
        continue
      }
      await reaching(
        list,
        () => source.remove(account, list, { remote: (item.remote as string), parent }),
        () => (unwaitTask(item.id), deleteRow(item.id), wait(list, { kind: 'remove', task: item.id, remote: item.remote, parent, title: item.title })),
      )
      continue
    }
    deleteRow(item.id)
  }
  for (const listId of new Set(rows.map((item) => item.list))) if (listRow(listId)?.source !== LOCAL) await refresh(listId)
}

async function makeAgain(list: string, item: GoneTask, parent: string | null) {
  const { title, notes, due, remind, repeat, important, done } = item
  const made = await make(list, { title, notes, due, remind, repeat, important, done: Boolean(done), parent }, { mail: item.mail ?? undefined })
  if (item.position != null) data().prepare('INSERT OR REPLACE INTO positions (task, position) VALUES (?, ?)').run(made, item.position)
  data().prepare('UPDATE tasks SET created = COALESCE(?, created), done = COALESCE(?, done) WHERE id = ?').run(item.created ?? null, done ?? null, made)
  remade(item.id, made)
  return made
}

export async function restore(gone: GoneTask[]) {
  const [first, ...steps] = gone
  const parent = first.parent && current(first.parent)
  const made = await makeAgain(first.list, first, parent && task(parent) ? parent : null)
  for (const step of steps) await makeAgain(first.list, step, made)
  for (const upload of first.files ?? []) await attach(made, upload).catch((error) => log.warn('tasks: could not give a file back', { error }))
  told()
  return task(made)
}
