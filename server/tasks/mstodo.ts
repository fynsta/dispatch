import { askGraph, graphPages, graphToken, needsAccess } from '../accounts/apis.ts'
import type { Call } from '../accounts/apis.ts'
import { fromGraph, TASKS_SCOPE, toGraph } from '../accounts/graph.ts'
import { repeatOf } from '../calendar/rrule.ts'
import { recurrenceOf, ruleFrom } from '../calendar/graphRepeats.ts'
import type { Changes, FoundFile, FoundList, FoundTask, SourceFields, SourceTask } from './sources.ts'
import type { ListRow } from './db.ts'
import { dueDayKey } from './due.ts'
import { phrase } from '../text/i18n.ts'
import { dayKey } from '../text/dates.ts'
import { htmlToText } from '../text/html.ts'
import type { CalendarAccount } from '../calendar/caldav.ts'

const NO_ACCESS = phrase('Dispatch may not see this account’s tasks yet. Sign in again to allow it; at work or school, your organisation’s admin may have to approve it first.')
const APP = 'Dispatch'
const EXPAND = { $expand: 'checklistItems,linkedResources' }

export const KEEPS = { time: false, important: true, steps: true, reminder: true, repeat: true, files: true }

export const LARGEST = 3_000_000

export const of = (account: { kind: string; tasks?: boolean } | null) => account?.kind === 'microsoft' && account.tasks === true

const refused = () => needsAccess('microsoft', NO_ACCESS, 'tasks')

export async function checkAccess(account: CalendarAccount) {
  await graphToken(account, TASKS_SCOPE, refused)
}

const graph = (account: CalendarAccount, url: string, call: Call = {}): Promise<any> =>
  askGraph(account, url, { ...call, scope: TASKS_SCOPE, refused, headers: { prefer: 'outlook.timezone="UTC"' } })

const every = (account: CalendarAccount, url: string, params?: Record<string, string>) => graphPages((next) => graph(account, next), params ? `${url}?${new URLSearchParams(params)}` : url)

export async function lists(account: CalendarAccount): Promise<FoundList[]> {
  const { items } = await every(account, 'me/todo/lists')
  return items.filter((l) => l.wellknownListName !== 'flaggedEmails').map((l) => ({ remote: l.id, name: l.displayName || 'Tasks', color: null, writable: l.isOwner !== false }))
}

const textOf = (body: { content?: string; contentType?: string } | null | undefined) => (body?.contentType === 'html' ? htmlToText(body.content) : (body?.content ?? '')).trim()

function taskOf(task: any) {
  const mail = (task.linkedResources ?? []).find((r: { applicationName?: string; externalId?: string }) => r.applicationName === APP && r.externalId)
  return {
    remote: task.id,
    parent: null,
    title: task.title ?? '',
    notes: textOf(task.body),
    due: task.dueDateTime?.dateTime ? task.dueDateTime.dateTime.slice(0, 10) : null,
    important: task.importance === 'high',
    done: task.status === 'completed' ? (fromGraph(task.completedDateTime) ?? task.lastModifiedDateTime ?? new Date().toISOString()) : null,
    created: task.createdDateTime ?? new Date().toISOString(),
    remind: task.isReminderOn ? fromGraph(task.reminderDateTime) : null,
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

async function withFiles(account: CalendarAccount, list: ListRow, task: ReturnType<typeof taskOf>): Promise<FoundTask> {
  const { hasFiles, ...rest } = task
  return { ...rest, attachments: hasFiles ? await files(account, list, task) : [] }
}

const filesOf = (list: ListRow, remote: string) => `${tasksOf(list)}/${encodeURIComponent(remote)}/attachments`

export async function files(account: CalendarAccount, list: ListRow, task: SourceTask): Promise<FoundFile[]> {
  const { value = [] } = await graph(account, filesOf(list, task.remote))
  return value.map((f: any) => ({ remote: f.id, name: f.name || 'file', type: f.contentType || 'application/octet-stream', size: f.size ?? 0 }))
}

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

export async function download(account: CalendarAccount, list: ListRow, task: SourceTask, remote: string): Promise<string> {
  const file = await graph(account, `${filesOf(list, task.remote)}/${encodeURIComponent(remote)}`)
  return file.contentBytes ?? ''
}

const ruleOf = (recurrence: any, due: string | undefined) => repeatOf(recurrence && ruleFrom({ ...recurrence, range: { ...recurrence.range, startDate: due } }))

const recurrenceFor = (rule: string, due: string | null | undefined) => recurrenceOf(rule, due ? dueDayKey(due) : dayKey(new Date()), null)

function bodyOf(fields: SourceFields) {
  const body: Record<string, unknown> = {}
  if (typeof fields.title === 'string') body.title = fields.title
  if (typeof fields.notes === 'string') body.body = { content: fields.notes, contentType: 'text' }
  if ('due' in fields) body.dueDateTime = fields.due ? { dateTime: `${dueDayKey(fields.due)}T00:00:00.0000000`, timeZone: 'UTC' } : null
  if (typeof fields.important === 'boolean') body.importance = fields.important ? 'high' : 'normal'
  if (typeof fields.done === 'boolean') body.status = fields.done ? 'completed' : 'notStarted'
  if ('repeat' in fields) body.recurrence = fields.repeat ? recurrenceFor(fields.repeat, fields.due) : null
  if ('remind' in fields) Object.assign(body, fields.remind ? { isReminderOn: true, reminderDateTime: toGraph(fields.remind) } : { isReminderOn: false })
  return body
}

const stepPath = (list: ListRow, remote: string) => {
  const [task, item] = remote.split('/')
  return `${tasksOf(list)}/${encodeURIComponent(task)}/checklistItems${item ? `/${encodeURIComponent(item)}` : ''}`
}

export async function create(account: CalendarAccount, list: ListRow, fields: SourceFields): Promise<string> {
  if (fields.parent) {
    const item = await graph(account, stepPath(list, fields.parent), { method: 'POST', body: { displayName: fields.title ?? '', isChecked: Boolean(fields.done) } })
    return `${fields.parent}/${item.id}`
  }
  const body = bodyOf({ title: '', ...fields })
  if (fields.messageId) body.linkedResources = [{ applicationName: APP, displayName: fields.subject || fields.title || 'Mail', externalId: fields.messageId }]
  return (await graph(account, tasksOf(list), { method: 'POST', body })).id
}

export const reparents = false

export const repeatsItself = true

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
