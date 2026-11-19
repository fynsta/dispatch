import { askGraph, graphPages, graphToken, needsAccess } from '../accounts/apis.ts'
import type { Call } from '../accounts/apis.ts'
import { TASKS_SCOPE } from '../accounts/graph.ts'
import { repeatOf } from '../calendar/ical.ts'
import { recurrenceOf, ruleFrom } from '../calendar/graphRepeats.ts'
import type { Changes, FoundFile, FoundList, FoundTask, SourceFields, SourceTask } from './sources.ts'
import type { ListRow } from './db.ts'
import { phrase } from '../text/i18n.ts'
import type { CalendarAccount } from '../calendar/caldav.ts'

/*
 * Microsoft To Do tasks through Graph, using a separate token for TASKS_SCOPE (like calendars, see mscal.ts). The
 * account consents in a sign-in that asks for it; at work or school an organisation admin may have to approve first.
 * Lists exclude Flagged email (the account's flagged mail). Tasks are fetched whole the first time, then by the list's
 * delta link. Checklist items are the task's steps and carry only a title and a checked state. To Do stores a due day
 * without a time, importance, a reminder time and a recurrence (it creates the next occurrence itself when one is done).
 *
 * A task made from mail stores the mail as a linked resource named Dispatch, with the Message-ID as its external ID, so
 * other devices find it too.
 *
 * Tasks are returned as { remote, parent, title, notes, due, important, done, created, messageId, subject, steps }.
 * A step's `remote` is its task's ID and its own ID joined by a slash.
 */

const NO_ACCESS = phrase('Dispatch may not see this account’s tasks yet. Sign in again to allow it; at work or school, your organisation’s admin may have to approve it first.')
const APP = 'Dispatch'
const EXPAND = { $expand: 'checklistItems,linkedResources' }

/** Which task features a To Do list supports beyond title, notes and done. */
export const KEEPS = { time: false, important: true, steps: true, reminder: true, repeat: true, files: true }

/** Largest file Graph accepts in a single request; larger files need an upload session. */
export const LARGEST = 3_000_000

/** Whether the account is a Microsoft account that shows tasks. */
export const of = (account: { kind: string; tasks?: boolean } | null) => account?.kind === 'microsoft' && account.tasks === true

const refused = () => needsAccess('microsoft', NO_ACCESS, 'tasks')

/** Throws unless Microsoft issues a tasks token; the UI then offers to sign in again. */
export async function checkAccess(account: CalendarAccount) {
  await graphToken(account, TASKS_SCOPE, refused)
}

/** Calls Graph at `url` (a path or a link Graph returned), requesting UTC so times are instants. */
const graph = (account: CalendarAccount, url: string, call: Call = {}): Promise<any> =>
  askGraph(account, url, { ...call, scope: TASKS_SCOPE, refused, headers: { prefer: 'outlook.timezone="UTC"' } })

/** Collects the items of every page of a listing (`params` on the first), plus the delta link the last page gives. */
const every = (account: CalendarAccount, url: string, params?: Record<string, string>) => graphPages((next) => graph(account, next), params ? `${url}?${new URLSearchParams(params)}` : url)

export async function lists(account: CalendarAccount): Promise<FoundList[]> {
  const { items } = await every(account, 'me/todo/lists')
  return items.filter((l) => l.wellknownListName !== 'flaggedEmails').map((l) => ({ remote: l.id, name: l.displayName || 'Tasks', color: null, writable: l.isOwner !== false }))
}

/** Converts Graph's { dateTime, timeZone } (requested in UTC) to an ISO instant. */
const instant = (time: { dateTime?: string } | null | undefined) => (time?.dateTime ? new Date(`${time.dateTime.replace(/Z$/, '').slice(0, 23)}Z`).toISOString() : null)
/** Plain text of a Graph body, which is plain or HTML. */
const textOf = (body: { content?: string; contentType?: string } | null | undefined) =>
  !body?.content ? '' : body.contentType === 'html' ? body.content.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim() : body.content.trim()

/** Converts a Graph task to a FoundTask whose steps are its checklist items. */
function taskOf(task: any) {
  const mail = (task.linkedResources ?? []).find((r: { applicationName?: string; externalId?: string }) => r.applicationName === APP && r.externalId)
  return {
    remote: task.id,
    parent: null,
    title: task.title ?? '',
    notes: textOf(task.body),
    due: task.dueDateTime?.dateTime ? task.dueDateTime.dateTime.slice(0, 10) : null,
    important: task.importance === 'high',
    done: task.status === 'completed' ? (instant(task.completedDateTime) ?? task.lastModifiedDateTime ?? new Date().toISOString()) : null,
    created: task.createdDateTime ?? new Date().toISOString(),
    remind: task.isReminderOn ? instant(task.reminderDateTime) : null,
    repeat: ruleOf(task.recurrence, task.dueDateTime?.dateTime?.slice(0, 10)),
    messageId: mail?.externalId ?? null,
    subject: mail?.displayName ?? null,
    hasFiles: task.hasAttachments === true,
    steps: (task.checklistItems ?? []).map((item: any) => ({
      remote: `${task.id}/${item.id}`,
      parent: task.id,
      title: item.displayName ?? '',
      notes: '',
      due: null,
      important: false,
      done: item.isChecked ? (item.checkedDateTime ?? new Date().toISOString()) : null,
      created: item.createdDateTime ?? task.createdDateTime ?? new Date().toISOString(),
    })),
  }
}

const tasksOf = (list: ListRow) => `me/todo/lists/${encodeURIComponent((list.remote as string))}/tasks`

/**
 * Fetches what changed in a list since its cursor (a delta link). Returns every task, with a fresh delta link, on the
 * first fetch or when Graph no longer recognises the link; otherwise each task the delta lists, fetched with its checklist.
 */
export async function changes(account: CalendarAccount, list: ListRow): Promise<Changes> {
  if (list.cursor) {
    try {
      const { items, deltaLink } = await every(account, list.cursor)
      const removed: string[] = items.filter((t) => t['@removed']).map((t) => t.id)
      const changed = []
      for (const t of items.filter((i) => !i['@removed'])) {
        const full = await graph(account, `${tasksOf(list)}/${encodeURIComponent(t.id)}`, { params: EXPAND }).catch((error) => (error.status === 404 ? null : Promise.reject(error)))
        if (full) changed.push(await withFiles(account, list, taskOf(full)))
        else removed.push(t.id)
      }
      return { cursor: deltaLink ?? list.cursor, changed, removed }
    } catch (error) {
      const { status, code } = (error as { status?: number, code?: string })
      if (!(status === 400 || status === 404 || status === 410) && !/syncState|resync/i.test(code ?? '')) throw error
    }
  }
  // Walks the delta first so changes made while the tasks are listed appear in the next delta instead of being lost.
  const { deltaLink } = await every(account, `${tasksOf(list)}/delta`)
  const { items } = await every(account, tasksOf(list), { ...EXPAND, $top: '100' })
  const all = []
  for (const t of items) all.push(await withFiles(account, list, taskOf(t)))
  return { cursor: deltaLink, all }
}

/** Adds the task's file list, without bytes; those are fetched when a file is opened. */
async function withFiles(account: CalendarAccount, list: ListRow, task: ReturnType<typeof taskOf>): Promise<FoundTask> {
  const { hasFiles, ...rest } = task
  return { ...rest, attachments: hasFiles ? await files(account, list, task) : [] }
}

const filesOf = (list: ListRow, remote: string) => `${tasksOf(list)}/${encodeURIComponent(remote)}/attachments`

export async function files(account: CalendarAccount, list: ListRow, task: SourceTask): Promise<FoundFile[]> {
  const { value = [] } = await graph(account, filesOf(list, task.remote))
  return value.map((f: any) => ({ remote: f.id, name: f.name || 'file', type: f.contentType || 'application/octet-stream', size: f.size ?? 0 }))
}

/** Adds a file (`content` base64) to a task; returns its Graph ID. */
export async function attach(account: CalendarAccount, list: ListRow, task: SourceTask, file: { name: string; type: string; content: string }): Promise<string> {
  const added = await graph(account, filesOf(list, task.remote), {
    method: 'POST',
    body: { '@odata.type': '#microsoft.graph.taskFileAttachment', name: file.name, contentType: file.type, contentBytes: file.content },
  })
  return added.id
}

export async function detach(account: CalendarAccount, list: ListRow, task: SourceTask, remote: string) {
  await graph(account, `${filesOf(list, task.remote)}/${encodeURIComponent(remote)}`, { method: 'DELETE' })
}

/** A file's bytes as base64. */
export async function download(account: CalendarAccount, list: ListRow, task: SourceTask, remote: string): Promise<string> {
  const file = await graph(account, `${filesOf(list, task.remote)}/${encodeURIComponent(remote)}`)
  return file.contentBytes ?? ''
}

/**
 * To Do's recurrence as an RRULE as repeatOf expects, or null when there is none. To Do stores a day for every
 * pattern, so a day that matches the due date is omitted: "every week", not "every Friday".
 */
const ruleOf = (recurrence: any, due: string | undefined) => repeatOf(recurrence && ruleFrom({ ...recurrence, range: { ...recurrence.range, startDate: due } }))

/** A rule as To Do's recurrence, from the due day, or today. */
const recurrenceFor = (rule: string, due: string | null | undefined) => recurrenceOf(rule, due?.length === 10 ? due : new Date(due ?? Date.now()).toLocaleDateString('sv'), null)

function bodyOf(fields: SourceFields) {
  const body: Record<string, unknown> = {}
  if (typeof fields.title === 'string') body.title = fields.title
  if (typeof fields.notes === 'string') body.body = { content: fields.notes, contentType: 'text' }
  if ('due' in fields) body.dueDateTime = fields.due ? { dateTime: `${fields.due.length === 10 ? fields.due : new Date(fields.due).toLocaleDateString('sv')}T00:00:00.0000000`, timeZone: 'UTC' } : null
  if (typeof fields.important === 'boolean') body.importance = fields.important ? 'high' : 'normal'
  if (typeof fields.done === 'boolean') body.status = fields.done ? 'completed' : 'notStarted'
  if ('repeat' in fields) body.recurrence = fields.repeat ? recurrenceFor(fields.repeat, fields.due) : null
  if ('remind' in fields) Object.assign(body, fields.remind ? { isReminderOn: true, reminderDateTime: { dateTime: new Date(fields.remind).toISOString().replace('Z', ''), timeZone: 'UTC' } } : { isReminderOn: false })
  return body
}

const stepPath = (list: ListRow, remote: string) => {
  const [task, item] = remote.split('/')
  return `${tasksOf(list)}/${encodeURIComponent(task)}/checklistItems${item ? `/${encodeURIComponent(item)}` : ''}`
}

/** Creates a task, or a checklist item when `fields.parent` (a Graph task ID) is given; returns its remote ID. */
export async function create(account: CalendarAccount, list: ListRow, fields: SourceFields): Promise<string> {
  if (fields.parent) {
    const item = await graph(account, stepPath(list, fields.parent), { method: 'POST', body: { displayName: fields.title ?? '', isChecked: Boolean(fields.done) } })
    return `${fields.parent}/${item.id}`
  }
  const body = bodyOf({ title: '', ...fields })
  if (fields.messageId) body.linkedResources = [{ applicationName: APP, displayName: fields.subject || fields.title || 'Mail', externalId: fields.messageId }]
  return (await graph(account, tasksOf(list), { method: 'POST', body })).id
}

/** To Do can't move a task under another; tasks.ts recreates it there instead. */
export const reparents = false

export const repeatsItself = true

/** Updates a task, or a step's title and checked state. */
export async function update(account: CalendarAccount, list: ListRow, task: SourceTask, patch: SourceFields) {
  if (task.parent) {
    const body: { displayName?: string; isChecked?: boolean } = {}
    if (typeof patch.title === 'string') body.displayName = patch.title
    if (typeof patch.done === 'boolean') body.isChecked = patch.done
    if (Object.keys(body).length) await graph(account, stepPath(list, task.remote), { method: 'PATCH', body })
    return
  }
  const body = bodyOf(patch)
  if (Object.keys(body).length) await graph(account, `${tasksOf(list)}/${encodeURIComponent(task.remote)}`, { method: 'PATCH', body })
}

export async function remove(account: CalendarAccount, list: ListRow, task: SourceTask) {
  await graph(account, task.parent ? stepPath(list, task.remote) : `${tasksOf(list)}/${encodeURIComponent(task.remote)}`, { method: 'DELETE' })
}
