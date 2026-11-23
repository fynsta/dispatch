import { randomUUID } from 'node:crypto'
import { colorOf, ruleOf } from '../calendar/requested.ts'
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
import { current, making, reaching, remoteOf, unwaitTask, wait } from './waiting.ts'
import { nextOf } from './when.ts'
import type { GoneTask, ListFields, Task, TaskFields, TaskList, TaskMail, TaskUpload } from '../api/tasks.js'
import { phrase } from '../text/i18n.ts'

/*
 * Tasks (see TASKS.md), stored in tasks.db (db.ts) beside the settings. Two kinds of list live there:
 * - Local lists exist only in Dispatch, so the file is backed up and never recreated.
 * - Account lists are a local copy of data that can be fetched again: CalDAV lists on an IMAP account's server
 *   (iCalendar, see davtasks.ts), Google Tasks (gtasks.ts) and Microsoft To Do (mstodo.ts), and on a Mac Apple's
 *   Reminders (reminders.ts), once shown, as an account of kind 'reminders'.
 *
 * They are sources with one shape (Source in sources.ts): lists(account), changes(account, list) → { cursor,
 * all | changed, removed } with tasks { remote, parent, title, notes, due, important, done, created, messageId, subject,
 * steps? }, plus create, update, remove and KEEPS (the features a list supports beyond title, notes and done).
 *
 * A change to an account's list is applied to the local copy at once and queued in `waiting`, in order, to be sent to
 * the server (see `flush` and COPY-FIRST.md). The list isn't fetched while changes are queued, since the fetch would
 * overwrite them. Until then a task created in an account's list, and a file added to one, has a local placeholder ID.
 * Reminders is local to the Mac and changed there directly.
 *
 * A task as the UI has it: { id, list, title, notes, due, important, done, parent, created, mail }. `due` is a day
 * (YYYY-MM-DD), an ISO instant or null; `done` is when it was done or null; `parent` is the ID of the task it is a step
 * of; `mail` is the conversation it was made from, { messageId, accountId, subject, from, address, date }, or null.
 */

/** Validated task fields from a request (see fieldsOf). */
export type Fields = Omit<TaskFields, 'list'>

// --- Lists

/** Creates a local list; returns it. */
export function makeList(given: ListFields = {}) {
  const name = unused(nameOf(given.name))
  const id = `local:${randomUUID()}`
  data().prepare('INSERT INTO lists (id, source, name, color, writable) VALUES (?, ?, ?, ?, 1)').run(id, LOCAL, name, colorOf(given.color))
  log.info('tasks: list made')
  return lists().find((l) => l.id === id) as ReturnType<typeof lists>[number]
}

/**
 * Shows, hides, renames or recolors a list. An account's list is renamed and recolored in Dispatch alone, as a calendar
 * is: an empty name gives back the name its source gives, a null color its source's color.
 */
export function changeList(id: string, given: ListFields) {
  const list = listRow(id)
  if (!list) throw new Error(t('That list no longer exists.'))
  const own = list.source === LOCAL
  if (typeof given.hidden === 'boolean') data().prepare('UPDATE lists SET hidden = ? WHERE id = ?').run(given.hidden ? 1 : 0, id)
  if ('name' in given) {
    if (own) data().prepare('UPDATE lists SET name = ? WHERE id = ?').run(unused(nameOf(given.name), id), id)
    else data().prepare('UPDATE lists SET own_name = ? WHERE id = ?').run(String(given.name ?? '').trim().slice(0, 200) || null, id)
  }
  if ('color' in given) data().prepare(`UPDATE lists SET ${own ? 'color' : 'own_color'} = ? WHERE id = ?`).run(colorOf(given.color), id)
  return lists().find((l) => l.id === id) ?? null
}

/** Deletes a local list and its tasks, except the last local list; returns how many tasks went with it. */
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

/** `name`, unless another list on this Mac than `list` has it already. */
function unused(name: string, list?: string) {
  const other = (data().prepare('SELECT id, name FROM lists WHERE source = ?').all(LOCAL) as Pick<ListRow, 'id' | 'name'>[]).find((l) => l.id !== list && sameName(l.name, name))
  if (other) throw new Error(t('There is already a list named {name}.', { name: other.name }))
  return name
}

/**
 * Reorders the tasks in `ids` among themselves: they swap into the positions they already held, in the given order, so
 * other tasks keep theirs. Tasks never moved first get positions after the rest, in creation order, matching how they display.
 */
export function order(ids: string[]) {
  if (!Array.isArray(ids) || !ids.length) throw new Error(t('There is nothing to put in order.'))
  inTransaction(() => {
    let last = (data().prepare('SELECT max(position) AS last FROM positions').get() as { last: number | null }).last ?? 0
    for (const { id } of (data().prepare('SELECT id FROM tasks WHERE id NOT IN (SELECT task FROM positions) ORDER BY created, rowid').all() as Pick<TaskRow, 'id'>[])) {
      data().prepare('INSERT INTO positions (task, position) VALUES (?, ?)').run(id, ++last)
    }
    const places = (ids.map((id) => (data().prepare('SELECT position FROM positions WHERE task = ?').get(String(id)) as Pick<PositionRow, 'position'> | undefined)?.position) as number[])
    if (places.some((p) => p === undefined)) throw new Error(t('That task is no longer there.'))
    places.sort((a, b) => a - b).forEach((place, i) => data().prepare('UPDATE positions SET position = ? WHERE task = ?').run(place, String(ids[i])))
  })
  log.info('tasks: put in order', { tasks: ids.length })
}

// --- Writing

/** A day (YYYY-MM-DD), an ISO instant or null; throws for anything else. */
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

/** Validates the task fields a request gives; fields it omits stay absent. */
function fieldsOf(given: TaskFields) {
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

/** Creates a task from `given` (see fieldsOf), optionally linked to the `mail` it came from; returns it. A step goes in its parent's list. */
export async function create(listId: string, given: TaskFields, { mail }: { mail?: Partial<TaskMail> } = {}): Promise<Task | { id: string }> {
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
  return task(id) ?? { id }
}

/** Inserts a task row locally: a local task, or an account's task until the server has it. */
function insertRow(id: string, list: string, parent: string | null, fields: Required<Fields>) {
  const now = new Date().toISOString()
  data()
    .prepare('INSERT INTO tasks (id, list, parent, title, notes, due, important, done, created, remind, repeat) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, list, parent, fields.title, fields.notes, fields.due, fields.important ? 1 : 0, fields.done ? now : null, now, fields.remind, fields.repeat)
}

/** Stores the conversation a task came from, with the details the task displays. */
function link(id: string, { messageId, accountId, subject, from, address, date }: Partial<TaskMail>) {
  data()
    .prepare('INSERT OR REPLACE INTO links (task, message_id, account, subject, sender, date, address) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, String(messageId), accountId ?? null, subject ?? null, from ?? null, date ?? null, address ?? null)
}

/** Updates a task's fields (see fieldsOf); a `list` moves it and its steps to that list under a new ID. Returns the updated task. */
export async function change(id: string, given: TaskFields) {
  id = current(id)
  const before = row(id)
  if (given.list && given.list !== before.list) return move(before, String(given.list))
  const fields = fieldsOf(given)
  // Ticking off a repeating task creates the next one here, except where its source does it itself and once the rule has
  // run out (UNTIL or COUNT). The completed task then stops repeating.
  const repeats = fields.done === true && !before.done && before.repeat && !before.parent && !listSource((listRow(before.list) as ListRow))?.repeatsItself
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
  const { list, account, source } = keeping(before.list, fields)
  if (source) {
    // A source that can't reparent a task recreates it under the new parent.
    if ('parent' in fields && fields.parent !== before.parent && source.reparents === false) return remake(before, fields)
    const patch = { ...fields }
    if ('parent' in fields) patch.parent = fields.parent ? row(fields.parent).remote : null
    if (fields.done && before.done) delete patch.done
    // To Do repeats from the due day, so the rule is sent together with it.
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

/** The list `id` with its writer (writerFor), once it can keep the title and notes in `fields`; leaves in `fields` what its source keeps of them (asKept). */
function keeping(id: string, fields: Fields) {
  const writer = writerFor(id)
  const refused = tooLong(kindOf(writer.list), fields)
  if (refused) throw new Error(t(refused.text, refused.values))
  if (writer.source) Object.assign(fields, asKept(fields, writer.source.KEEPS))
  return writer
}

/** Writes the given fields to the local task row. */
function setRow(id: string, before: Pick<TaskRow, 'done'>, fields: Fields) {
  const set = []
  const values: (string | number | null)[] = []
  for (const field of (['title', 'notes', 'due', 'remind', 'repeat', 'parent'] as const)) if (field in fields) (set.push(`${field} = ?`), values.push((fields[field] as string | null)))
  if ('important' in fields) (set.push('important = ?'), values.push(fields.important ? 1 : 0))
  if ('done' in fields) (set.push('done = ?'), values.push(fields.done ? (before.done ?? new Date().toISOString()) : null))
  if (set.length) data().prepare(`UPDATE tasks SET ${set.join(', ')} WHERE id = ?`).run(...values, id)
}

/** Recreates a task in its own list with `fields` (for a changed parent), then deletes the original. */
async function remake(before: TaskRow, fields: Fields) {
  const was = (task(before.id) as Task)
  const made = await create(before.list, { title: was.title, notes: was.notes, due: was.due, remind: was.remind, important: was.important, done: Boolean(was.done), ...fields }, { mail: was.mail ?? undefined })
  await removeRows([before])
  return made
}

/** Moves a task and its steps to another list by creating them there and deleting them here. */
// What a task can have that a list may keep none of, so moving it there would lose it. Steps aren't lost: where a list
// keeps none, each becomes a task of its own, as a step made there does.
const NOT_KEPT: { keeps: keyof TaskList['keeps']; has: (task: Task) => boolean; text: string }[] = [
  { keeps: 'files', has: (task) => task.attachments.length > 0, text: phrase('{list} keeps no files, and this task has some.') },
  { keeps: 'important', has: (task) => task.important, text: phrase('{list} keeps no stars, and this task has one.') },
  { keeps: 'reminder', has: (task) => Boolean(task.remind), text: phrase('{list} keeps no reminders, and this task has one.') },
  { keeps: 'repeat', has: (task) => Boolean(task.repeat), text: phrase('{list} keeps no repeats, and this task has one.') },
]

async function move(before: TaskRow, to: string) {
  if (before.parent) throw new Error(t('A step moves with its task.'))
  // Recreating it elsewhere would delete it where it was assigned.
  if (before.assigned) throw new Error(t('A task assigned to you in Docs or Chat stays in its list.'))
  const { list: target, source: into } = writerFor(to)
  const was = task(before.id) as Task
  const lost = into && NOT_KEPT.find((what) => !into.KEEPS[what.keeps] && what.has(was))
  if (lost) throw new Error(t(lost.text, { list: target.name }))
  const files = (data().prepare('SELECT id FROM files WHERE task = ?').all(before.id) as Pick<FileRow, 'id'>[])
  const steps = (data().prepare('SELECT * FROM tasks WHERE parent = ?').all(before.id) as TaskRow[])
  const made = await makeAgain(to, was, null)
  for (const { id } of files) await attachCopy(made.id, (await file(id) as Opened))
  for (const step of steps) await makeAgain(to, task(step.id) as Task, made.id)
  await removeRows([...steps, before])
  log.info('tasks: moved', { from: before.list, to })
  return task(made.id)
}

/**
 * Deletes a task and its steps; returns them (the task first) in the form `restore` takes. Deleting a step alone returns just that step.
 */
export async function remove(id: string) {
  id = current(id)
  const before = row(id)
  // Google also deletes it where it was assigned, which Undo can't restore.
  if (before.assigned) throw new Error(t('A task assigned to you in Docs or Chat is deleted where it was assigned. Tick it off instead.'))
  const steps = (data().prepare('SELECT * FROM tasks WHERE parent = ?').all(id) as TaskRow[])
  // Files are returned too, for `restore`; a file that can't be fetched is lost.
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
  return gone
}

async function removeRows(rows: TaskRow[]) {
  for (const item of rows) {
    const { list, account, source } = writerFor(item.list)
    if (source) {
      const parent = item.parent ? remoteOf(item.parent) : null
      // A task the server never had needs no remote delete: its queued create and update are dropped. One whose create is
      // in flight is deleted once the create finishes.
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

/**
 * Makes `item` again in `list`, under `parent`, where it was: given back after a delete, or moved to another list. It keeps
 * its position, and when it was made and done, by which tasks never put in order go.
 */
async function makeAgain(list: string, item: Task, parent: string | null) {
  const { title, notes, due, remind, repeat, important, done } = item
  const made = await create(list, { title, notes, due, remind, repeat, important, done: Boolean(done), parent }, { mail: item.mail ?? undefined })
  if (item.position != null) data().prepare('INSERT OR REPLACE INTO positions (task, position) VALUES (?, ?)').run(made.id, item.position)
  data().prepare('UPDATE tasks SET created = COALESCE(?, created), done = COALESCE(?, done) WHERE id = ?').run(item.created ?? null, done ?? null, made.id)
  return made
}

/** Recreates what `remove` deleted, the task and then its steps; returns the task. */
export async function restore(gone: GoneTask[]) {
  const [first, ...steps] = gone
  const made = await makeAgain(first.list, first, first.parent && task(first.parent) ? first.parent : null)
  for (const step of steps) await makeAgain(first.list, step, made.id)
  for (const upload of first.files ?? []) await attach(made.id, upload).catch((error) => log.warn('tasks: could not give a file back', { error }))
  return task(made.id)
}
