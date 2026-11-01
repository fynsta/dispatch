import { randomUUID } from 'node:crypto'
import * as caldav from '../calendar/caldav.ts'
import { isDay, repeatOf } from '../calendar/ical.ts'
import * as log from '../log.ts'
import { newTodo } from './todos.ts'
import { computer } from '../system.ts'
import { t } from '../words.ts'
import { LOCAL, data, deleteRow, dropList, inTransaction, listRow, row } from './db.ts'
import { refresh, taskIdFor } from './fetching.ts'
import { attach, attachCopy, file } from './files.ts'
import { lists, task } from './reading.ts'
import { kindOf, writerFor } from './sources.ts'
import { current, deleteLater, making, putLater, reaching, remoteOf, soon, unwaitTask, wait, writeTodo } from './waiting.ts'
import { dayKey, nextOf } from './when.ts'
export { close, data, forget, open } from './db.ts'
export { refresh } from './fetching.ts'
export { LARGEST, attach, detach, file } from './files.ts'
export { all, firstList, lists, mailWithTasks, task } from './reading.ts'
export { REMINDERS } from './sources.ts'
export { refreshNow, showReminders, start, stop } from './syncing.ts'
export { onNotice } from './waiting.ts'
export { due, dueToday, morningDue, nextDue, nextRepeat, remindAt } from './when.ts'

/*
 * Tasks (see TASKS.md), in tasks.db (db.js) beside the settings: the list on this Mac, which is Dispatch's own and held nowhere
 * else, so the file is kept, backed up and never made again; and a copy of the task lists of accounts, which comes back
 * from where it came from, kept in step as calendars are: those an IMAP account's host keeps on its CalDAV server (see
 * caldav.js), as iCalendar, and those of Google Tasks (gtasks.js) and Microsoft To Do (mstodo.js), as each task's
 * fields; and on a Mac, Apple's Reminders (reminders.ts), once shown, whose lists are an account's of their own, 'reminders'.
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

type Task = import('../api/tasks.js').Task
type TaskFields = import('../api/tasks.js').TaskFields
type ListFields = import('../api/tasks.js').ListFields
type TaskRow = import('./db.ts').TaskRow
/** What a task is given, read and checked (see fieldsOf). */
export type Fields = Omit<TaskFields, 'list'>

// --- Lists

/**
 * Makes another list on this Mac; returns it.
 */
export function makeList(given: ListFields = {}) {
  const name = nameOf(given.name)
  const id = `local:${randomUUID()}`
  data().prepare('INSERT INTO lists (id, source, name, color, writable) VALUES (?, ?, ?, ?, 1)').run(id, LOCAL, name, colorOf(given.color))
  log.info('tasks: list made')
  return lists().find((l) => l.id === id) as ReturnType<typeof lists>[number]
}

/**
 * Shows or hides a list in the views, in Dispatch alone; and one on this Mac takes another name or color.
 */
export function changeList(id: string, given: ListFields) {
  const list = listRow(id)
  if (!list) throw new Error(t('That list no longer exists.'))
  if (typeof given.hidden === 'boolean') data().prepare('UPDATE lists SET hidden = ? WHERE id = ?').run(given.hidden ? 1 : 0, id)
  if (('name' in given || 'color' in given) && list.source !== LOCAL) throw new Error(t('{list} is named where it is kept.', { list: list.name }))
  if ('name' in given) data().prepare('UPDATE lists SET name = ? WHERE id = ?').run(nameOf(given.name), id)
  if ('color' in given) data().prepare('UPDATE lists SET color = ? WHERE id = ?').run(colorOf(given.color), id)
  return lists().find((l) => l.id === id) ?? null
}

/**
 * Deletes a list on this Mac and the tasks in it, but the last; returns how many tasks went with it.
 */
export function deleteList(id: string) {
  const list = listRow(id)
  if (!list) throw new Error(t('That list no longer exists.'))
  if (list.source !== LOCAL) throw new Error(t('{list} is deleted where it is kept.', { list: list.name }))
  if ((data().prepare('SELECT count(*) AS n FROM lists WHERE source = ?').get(LOCAL) as { n: number }).n < 2) throw new Error(computer(t('The last list on this Mac can’t be deleted.')))
  const { n } = (data().prepare('SELECT count(*) AS n FROM tasks WHERE list = ? AND parent IS NULL').get(id) as { n: number })
  dropList(id)
  log.info('tasks: list deleted', { tasks: n })
  return n
}

function nameOf(name: unknown) {
  const named = typeof name === 'string' ? name.trim() : ''
  if (!named) throw new Error(t('Give the list a name.'))
  return named.slice(0, 200)
}

/**
 * A list's color as #rrggbb, or null for its account's or the accent.
 */
function colorOf(color: unknown) {
  if (color == null || color === '') return null
  if (typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)) return color.toLowerCase()
  throw new Error(t('That is not a color.'))
}

/**
 * Puts tasks in the order `ids` gives, among themselves: they take the places they had, in that order, so that the rest
 * keep theirs. Every task gets a place first, those never moved after the others as they were made, which is how they show.
 */
export function order(ids: string[]) {
  if (!Array.isArray(ids) || !ids.length) throw new Error(t('There is nothing to put in order.'))
  inTransaction(() => {
    let last = (data().prepare('SELECT max(position) AS last FROM positions').get() as { last: number | null }).last ?? 0
    for (const { id } of (data().prepare('SELECT id FROM tasks WHERE id NOT IN (SELECT task FROM positions) ORDER BY created, rowid').all() as Pick<TaskRow, 'id'>[])) {
      data().prepare('INSERT INTO positions (task, position) VALUES (?, ?)').run(id, ++last)
    }
    const places = (ids.map((id) => (data().prepare('SELECT position FROM positions WHERE task = ?').get(String(id)) as Pick<import('./db.ts').PositionRow, 'position'> | undefined)?.position) as number[])
    if (places.some((p) => p === undefined)) throw new Error(t('That task is no longer there.'))
    places.sort((a, b) => a - b).forEach((place, i) => data().prepare('UPDATE positions SET position = ? WHERE task = ?').run(place, String(ids[i])))
  })
  log.info('tasks: put in order', { tasks: ids.length })
}

// --- Writing

/**
 * A day (YYYY-MM-DD), an instant, or null; what is neither is refused.
 */
function dueOf(due: unknown) {
  if (due == null || due === '') return null
  const dated = typeof due === 'string' && /^\d{4}-\d{2}-\d{2}/.test(due)
  if (dated && !isDay(due.slice(0, 10))) throw new Error(t('That is not a day or a time.'))
  if (typeof due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(due)) return due
  if (typeof due === 'string' && !Number.isNaN(Date.parse(due))) return new Date(due).toISOString()
  throw new Error(t('That is not a day or a time.'))
}

/**
 * An instant, or a refusal for what is not one.
 */
function instantOf(at: unknown) {
  if (typeof at === 'string' && /T/.test(at) && !Number.isNaN(Date.parse(at))) return new Date(at).toISOString()
  throw new Error(t('That is not a time to remind at.'))
}

/**
 * A repeat as Dispatch keeps it, an RRULE (see repeatOf), or a refusal for what is not one.
 */
function ruleOf(rule: unknown) {
  const kept = repeatOf(String(rule))
  if (!kept) throw new Error(t('That is not a way to repeat.'))
  return kept
}

/**
 * What a request may give a task, read and checked: only the fields it gives.
 */
function fieldsOf(given: TaskFields) {
  const fields: Fields = {}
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
 */
export async function create(listId: string, given: TaskFields, { mail }: { mail?: Partial<import('../api/tasks.js').TaskMail> } = {}): Promise<Task | { id: string }> {
  const fields = ({ done: false, important: false, notes: '', due: null, remind: null, repeat: null, parent: null, ...fieldsOf(given) } as Required<Fields>)
  if (!fields.title) throw new Error(t('Give the task a name.'))
  const parent = fields.parent ? row(fields.parent) : null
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
    putLater(list, new URL(caldav.hrefFor((list.remote as string), uid)).pathname, ics, { create: true, title: fields.title })
    soon(list.source)
    id = taskIdFor(list.id, uid)
  }
  if (mail?.messageId) link(id, mail)
  log.info('tasks: made', { list: list.id })
  return task(id) ?? { id }
}

/**
 * A task kept here, as it is made: on this Mac, or in an account's list until it is there too.
 */
function insertRow(id: string, list: string, parent: string | null, fields: Required<Fields>) {
  const now = new Date().toISOString()
  data()
    .prepare('INSERT INTO tasks (id, list, parent, title, notes, due, important, done, created, remind, repeat) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, list, parent, fields.title, fields.notes, fields.due, fields.important ? 1 : 0, fields.done ? now : null, now, fields.remind, fields.repeat)
}

/**
 * Keeps the conversation a task came from, with what the task shows of it.
 */
function link(id: string, { messageId, accountId, subject, from, address, date }: Partial<import('../api/tasks.js').TaskMail>) {
  data()
    .prepare('INSERT OR REPLACE INTO links (task, message_id, account, subject, sender, date, address) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, String(messageId), accountId ?? null, subject ?? null, from ?? null, date ?? null, address ?? null)
}

/**
 * Changes a task: its fields (see fieldsOf), and with `list` moves it, and its steps, to another list, where it has
 * another ID. Returns it as it is now.
 */
export async function change(id: string, given: TaskFields) {
  id = current(id)
  const before = row(id)
  if (given.list && given.list !== before.list) return move(before, String(given.list))
  const fields = fieldsOf(given)
  // A repeating task ticked off makes the next one, but in To Do, which makes it itself, and none once its rule has run
  // out, by its UNTIL or COUNT; the one done repeats no more.
  const repeats = fields.done === true && !before.done && before.repeat && !before.parent && kindOf((listRow(before.list) as import('./db.ts').ListRow)) !== 'microsoft'
  const following = repeats && nextOf((task(id) as Task), before.repeat as string)
  if (following) fields.repeat = null
  const changed = await changeFields(id, before, fields)
  if (!following) return changed
  const next = await create(before.list, following, { mail: task(id)?.mail ?? undefined })
  const { typed } = following
  if (typed.due || typed.remind) data().prepare('INSERT OR REPLACE INTO typed (task, due, remind) VALUES (?, ?, ?)').run(next.id, typed.due, typed.remind)
  for (const step of (data().prepare('SELECT title FROM tasks WHERE parent = ? ORDER BY created').all(id) as Pick<TaskRow, 'title'>[])) await create(before.list, { title: step.title, parent: next.id })
  log.info('tasks: next made', { list: before.list })
  return { ...task(id), next: next.id }
}

async function changeFields(id: string, before: TaskRow, fields: Fields) {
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
        await source.update(account, list, { remote: (before.remote as string), parent: before.parent ? remoteOf(before.parent) : null }, patch)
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

/**
 * Fields as a source's list will keep them, for the copy: the day alone of a time it keeps none of, as Google's.
 */
const asKept = <F extends Fields>(source: import('./sources.ts').Source, fields: F): F => (!source.KEEPS.time && fields.due && fields.due.length > 10 ? { ...fields, due: dayKey(new Date(fields.due)) } : fields)

/**
 * Changes the fields of a task kept here (see fieldsOf), as they are given.
 */
function setRow(id: string, before: Pick<TaskRow, 'done'>, fields: Fields) {
  const set = []
  const values: (string | number | null)[] = []
  for (const field of (['title', 'notes', 'due', 'remind', 'repeat', 'parent'] as const)) if (field in fields) (set.push(`${field} = ?`), values.push((fields[field] as string | null)))
  if ('important' in fields) (set.push('important = ?'), values.push(fields.important ? 1 : 0))
  if ('done' in fields) (set.push('done = ?'), values.push(fields.done ? (before.done ?? new Date().toISOString()) : null))
  if (set.length) data().prepare(`UPDATE tasks SET ${set.join(', ')} WHERE id = ?`).run(...values, id)
}

/**
 * A task made again with `fields` in its own list, as a step of another or one no longer, and deleted where it was.
 */
async function remake(before: TaskRow, fields: Fields) {
  const was = (task(before.id) as Task)
  const made = await create(before.list, { title: was.title, notes: was.notes, due: was.due, remind: was.remind, important: was.important, done: Boolean(was.done), ...fields }, { mail: was.mail ?? undefined })
  await removeRows([before])
  return made
}

/**
 * Moves a task and its steps to another list: made there, then deleted here.
 */
async function move(before: TaskRow, to: string) {
  if (before.parent) throw new Error(t('A step moves with its task.'))
  // Made again elsewhere, it would be deleted where it was assigned.
  if (before.assigned) throw new Error(t('A task assigned to you in Docs or Chat stays in its list.'))
  const { list: target, source: into } = writerFor(to)
  const files = (data().prepare('SELECT id FROM files WHERE task = ?').all(before.id) as Pick<import('./db.ts').FileRow, 'id'>[])
  if (files.length && into && !into.KEEPS.files) throw new Error(t('{list} keeps no files, and this task has some.', { list: target.name }))
  const steps = (data().prepare('SELECT * FROM tasks WHERE parent = ?').all(before.id) as TaskRow[])
  const mailOf = (id: string) => task(id)?.mail ?? undefined
  const fieldsFrom = (t: TaskRow) => ({ title: t.title, notes: t.notes, due: t.due, remind: t.remind ?? null, important: Boolean(t.important), done: Boolean(t.done) })
  const made = await create(to, { ...fieldsFrom(before), repeat: before.repeat ?? null }, { mail: mailOf(before.id) })
  for (const { id } of files) await attachCopy(made.id, (await file(id) as import('./files.ts').Opened))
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
export async function remove(id: string) {
  id = current(id)
  const before = row(id)
  // Google would delete it where it was assigned as well, which Undo can't give back.
  if (before.assigned) throw new Error(t('A task assigned to you in Docs or Chat is deleted where it was assigned. Tick it off instead.'))
  const steps = (data().prepare('SELECT * FROM tasks WHERE parent = ?').all(id) as TaskRow[])
  // Its files go with it in what is returned, for `restore` to give back; one that can't be fetched is lost.
  const gone: import('../api/tasks.js').GoneTask[] = []
  for (const r of [before, ...steps]) {
    const files: import('../api/tasks.js').TaskUpload[] = []
    for (const { id: fileId } of (data().prepare('SELECT id FROM files WHERE task = ?').all(r.id) as Pick<import('./db.ts').FileRow, 'id'>[])) {
      const f = await file(fileId).catch(() => null)
      if (f) files.push({ filename: f.name, contentType: f.type, content: f.content.toString('base64') })
    }
    gone.push({ ...(task(r.id) as Task), ...(files.length && { files }) })
  }
  await removeRows([...steps, before])
  log.info('tasks: deleted', { list: before.list })
  return gone
}

async function removeRows(rows: TaskRow[]) {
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
        () => source.remove(account, list, { remote: (r.remote as string), parent }),
        () => (unwaitTask(r.id), deleteRow(r.id), wait(list, { kind: 'remove', task: r.id, remote: r.remote, parent, title: r.title })),
      )
      continue
    }
    if (!account) {
      deleteRow(r.id)
      continue
    }
    const href = (r.href as string)
    const resource = (data().prepare('SELECT etag FROM resources WHERE list = ? AND href = ?').get(list.id, href) as Pick<import('./db.ts').ResourceRow, 'etag'> | undefined)
    deleteLater(list, href, resource?.etag ?? null, r.title)
    soon(list.source)
  }
  for (const listId of new Set(rows.map((r) => r.list))) if (listRow(listId)?.source !== LOCAL) await refresh(listId)
}

/**
 * Gives a task made again the place the one it replaces had in the order the user gave, if it had one.
 */
function placeAt(id: string, position: number | null | undefined) {
  if (position != null) data().prepare('INSERT OR REPLACE INTO positions (task, position) VALUES (?, ?)').run(id, position)
}

/**
 * Makes again what `remove` deleted, the task and then its steps; returns the task.
 */
export async function restore(gone: import('../api/tasks.js').GoneTask[]) {
  const [first, ...steps] = gone
  const fieldsFrom = (t: Task) => ({ title: t.title, notes: t.notes, due: t.due, remind: t.remind ?? null, repeat: t.repeat ?? null, important: t.important, done: Boolean(t.done) })
  const made = await create(first.list, { ...fieldsFrom(first), parent: first.parent && task(first.parent) ? first.parent : null }, { mail: first.mail ?? undefined })
  placeAt(made.id, first.position)
  for (const step of steps) placeAt((await create(first.list, { ...fieldsFrom(step), parent: made.id }, { mail: step.mail ?? undefined })).id, step.position)
  for (const f of first.files ?? []) await attach(made.id, f).catch((error) => log.warn('tasks: could not give a file back', { error }))
  return task(made.id)
}
