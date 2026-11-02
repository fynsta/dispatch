import { needsAccess } from '../accounts/apis.ts'
import { TASKS_SCOPE } from '../accounts/graph.ts'
import { repeatOf } from '../calendar/ical.ts'
import { ruleParts } from '../calendar/rrule.ts'
import { accessToken } from '../accounts/oauth.ts'
import { phrase, t } from '../words.ts'
import { notReached } from '../reach.ts'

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

const GRAPH = 'https://graph.microsoft.com/v1.0'
const TIMEOUT = 30_000
const NO_ACCESS = phrase('Dispatch may not see this account’s tasks yet. Sign in again to allow it; at work or school, your organisation’s admin may have to approve it first.')
const APP = 'Dispatch'
const EXPAND = { $expand: 'checklistItems,linkedResources' }

export type Account = import('./sources.ts').Account
export type ListRow = import('./db.ts').ListRow
export type SourceFields = import('./sources.ts').SourceFields
export type SourceTask = import('./sources.ts').SourceTask
export type FoundTask = import('./sources.ts').FoundTask

/** Which task features a To Do list supports beyond title, notes and done. */
export const KEEPS = { time: false, important: true, steps: true, reminder: true, repeat: true, files: true }

/** Largest file Graph accepts in a single request; larger files need an upload session. */
export const LARGEST = 3_000_000

/** Whether the account is a Microsoft account that shows tasks. */
export const of = (account: { kind: string; tasks?: boolean } | null) => account?.kind === 'microsoft' && account.tasks === true

/** A token for the tasks scope; Microsoft fails with an AADSTS error until the account or its admin has consented. */
async function token(account: Account) {
  return accessToken(account, TASKS_SCOPE).catch((error) => {
    throw /AADSTS\d+/.test(error.message) ? needsAccess('microsoft', NO_ACCESS, 'tasks') : error
  })
}

/** Throws unless Microsoft issues a tasks token; the UI then offers to sign in again. */
export async function checkAccess(account: Account) {
  await token(account)
}

/** Calls Graph at `url` (a path or a link Graph returned), requesting UTC so times are instants. */
async function graph(account: Account, url: string, { method = 'GET', body, params }: { method?: string; body?: any; params?: Record<string, string> } = {}): Promise<any> {
  const target = new URL(url.startsWith('http') ? url : `${GRAPH}/${url}`)
  for (const [key, value] of Object.entries(params ?? {})) target.searchParams.set(key, value)
  const response = await fetch(target, {
    method,
    headers: { authorization: `Bearer ${await token(account)}`, prefer: 'outlook.timezone="UTC"', ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT),
  }).catch(notReached('Microsoft'))
  const answer = response.status === 204 ? {} : await response.json().catch(() => ({}))
  if (response.ok) return answer
  if (method === 'DELETE' && response.status === 404) return {}
  if (response.status === 403 || response.status === 401) throw needsAccess('microsoft', NO_ACCESS, 'tasks')
  throw Object.assign(new Error(answer.error?.message ?? t('{name} answered {status}.', { name: 'Microsoft', status: response.status })), { status: response.status, code: answer.error?.code })
}

/** Collects the items of every page of a listing, plus the delta link the last page gives. */
async function every(account: Account, url: string, params?: Record<string, string>) {
  const items: any[] = []
  let next: string | null = url
  let delta: string | null = null
  let first = true
  while (next) {
    const page = await graph(account, next, { params: first ? params : undefined })
    first = false
    items.push(...(page.value ?? []))
    next = page['@odata.nextLink'] ?? null
    delta = page['@odata.deltaLink'] ?? delta
  }
  return { items, delta }
}

export async function lists(account: Account): Promise<import('./sources.ts').FoundList[]> {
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
export async function changes(account: Account, list: ListRow): Promise<import('./sources.ts').Changes> {
  if (list.cursor) {
    try {
      const { items, delta } = await every(account, list.cursor)
      const removed: string[] = items.filter((t) => t['@removed']).map((t) => t.id)
      const changed = []
      for (const t of items.filter((i) => !i['@removed'])) {
        const full = await graph(account, `${tasksOf(list)}/${encodeURIComponent(t.id)}`, { params: EXPAND }).catch((error) => (error.status === 404 ? null : Promise.reject(error)))
        if (full) changed.push(await withFiles(account, list, taskOf(full)))
        else removed.push(t.id)
      }
      return { cursor: delta ?? list.cursor, changed, removed }
    } catch (error) {
      const { status, code } = (error as { status?: number, code?: string })
      if (!(status === 400 || status === 404 || status === 410) && !/syncState|resync/i.test(code ?? '')) throw error
    }
  }
  // Walks the delta first so changes made while the tasks are listed appear in the next delta instead of being lost.
  const { delta } = await every(account, `${tasksOf(list)}/delta`)
  const { items } = await every(account, tasksOf(list), { ...EXPAND, $top: '100' })
  const all = []
  for (const t of items) all.push(await withFiles(account, list, taskOf(t)))
  return { cursor: delta, all }
}

/** Adds the task's file list, without bytes; those are fetched when a file is opened. */
async function withFiles(account: Account, list: ListRow, task: ReturnType<typeof taskOf>): Promise<FoundTask> {
  const { hasFiles, ...rest } = task
  return { ...rest, attachments: hasFiles ? await files(account, list, task) : [] }
}

const filesOf = (list: ListRow, remote: string) => `${tasksOf(list)}/${encodeURIComponent(remote)}/attachments`

export async function files(account: Account, list: ListRow, task: SourceTask): Promise<import('./sources.ts').FoundFile[]> {
  const { value = [] } = await graph(account, filesOf(list, task.remote))
  return value.map((f: any) => ({ remote: f.id, name: f.name || 'file', type: f.contentType || 'application/octet-stream', size: f.size ?? 0 }))
}

/** Adds a file (`content` base64) to a task; returns its Graph ID. */
export async function attach(account: Account, list: ListRow, task: SourceTask, file: { name: string; type: string; content: string }): Promise<string> {
  const added = await graph(account, filesOf(list, task.remote), {
    method: 'POST',
    body: { '@odata.type': '#microsoft.graph.taskFileAttachment', name: file.name, contentType: file.type, contentBytes: file.content },
  })
  return added.id
}

export async function detach(account: Account, list: ListRow, task: SourceTask, remote: string) {
  await graph(account, `${filesOf(list, task.remote)}/${encodeURIComponent(remote)}`, { method: 'DELETE' })
}

/** A file's bytes as base64. */
export async function download(account: Account, list: ListRow, task: SourceTask, remote: string): Promise<string> {
  const file = await graph(account, `${filesOf(list, task.remote)}/${encodeURIComponent(remote)}`)
  return file.contentBytes ?? ''
}

const PATTERNS: Record<string, string> = { DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'absoluteMonthly', YEARLY: 'absoluteYearly' }
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

// iCalendar weekdays in DAYS' order; INDEX maps Graph's weekIndex to a BYSETPOS value.
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
const INDEX: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, last: -1 }

/**
 * Converts To Do's recurrence (Graph's recurrencePattern and recurrenceRange) to an RRULE as repeatOf expects, or null
 * when there is none. Covers frequency, interval, weekdays, day of month, nth weekday (relativeMonthly as "BYDAY=1MO"),
 * month, and the end (UNTIL or COUNT). To Do stores a day for every pattern, so a day that matches the due date is
 * omitted: "every week", not "every Friday".
 */
function ruleOf(recurrence: any, due: string | undefined) {
  const pattern = recurrence?.pattern
  const freq: string | undefined = ({ daily: 'DAILY', weekly: 'WEEKLY', absoluteMonthly: 'MONTHLY', relativeMonthly: 'MONTHLY', absoluteYearly: 'YEARLY', relativeYearly: 'YEARLY' } as Record<string, string>)[pattern?.type]
  if (!freq) return null
  const on = due ? new Date(`${due}T00:00:00`) : null
  const parts = [`FREQ=${freq}`]
  if (pattern.interval > 1) parts.push(`INTERVAL=${pattern.interval}`)
  const days: string[] = (pattern.daysOfWeek ?? []).map((d: unknown) => WEEKDAYS[DAYS.indexOf(String(d).toLowerCase())]).filter(Boolean)
  const dueDay = pattern.type === 'absoluteYearly' ? on && on.getMonth() + 1 === pattern.month && on.getDate() === pattern.dayOfMonth : pattern.type === 'absoluteMonthly' && on?.getDate() === pattern.dayOfMonth
  if (pattern.type.endsWith('Yearly') && pattern.month >= 1 && pattern.month <= 12 && !dueDay) parts.push(`BYMONTH=${pattern.month}`)
  if (pattern.type.startsWith('absolute') && pattern.dayOfMonth >= 1 && !dueDay) parts.push(`BYMONTHDAY=${pattern.dayOfMonth}`)
  if (pattern.type === 'weekly' && days.length && !(days.length === 1 && on && WEEKDAYS[on.getDay()] === days[0])) parts.push(`BYDAY=${days.join(',')}`)
  if (pattern.type.startsWith('relative') && days.length) {
    const at = INDEX[pattern.index] ?? 1
    parts.push(...(days.length === 1 ? [`BYDAY=${at}${days[0]}`] : [`BYDAY=${days.join(',')}`, `BYSETPOS=${at}`]))
  }
  // WKST matters only for intervals above 1, where it decides which weeks count.
  const first = WEEKDAYS[DAYS.indexOf(String(pattern.firstDayOfWeek ?? '').toLowerCase())]
  if (pattern.type === 'weekly' && pattern.interval > 1 && first) parts.push(`WKST=${first}`)
  const range = recurrence.range
  if (range?.type === 'numbered' && range.numberOfOccurrences > 0) parts.push(`COUNT=${range.numberOfOccurrences}`)
  if (range?.type === 'endDate' && /^\d{4}-\d{2}-\d{2}$/.test(range.endDate ?? '')) parts.push(`UNTIL=${range.endDate.replaceAll('-', '')}`)
  return repeatOf(parts.join(';'))
}

/**
 * Converts an RRULE to To Do's recurrence. Days and end come from the rule, falling back to the due day (or today) for
 * the weekday, day of month and month. Rules To Do has no pattern for map to an equivalent: a daily rule with BYDAY
 * becomes weekly, and the last day of a month becomes "last" of any weekday.
 */
function recurrenceOf(rule: string, due: string | null | undefined) {
  const parts = ruleParts(rule)
  const freq = parts.FREQ
  const day = due ? (due.length === 10 ? new Date(`${due}T00:00:00`) : new Date(due)) : new Date()
  const byday = ((parts.BYDAY ?? '').split(',').map((d) => d.match(/^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/)).filter(Boolean) as RegExpMatchArray[])
  const days = byday.map((m) => DAYS[WEEKDAYS.indexOf(m[2])])
  const position = Number(byday.find((m) => m[1])?.[1] ?? parts.BYSETPOS ?? NaN)
  const index = Object.keys(INDEX).find((name) => INDEX[name] === position)
  const monthDay = Number(parts.BYMONTHDAY ?? NaN)
  const pattern: { type: string; interval: number; daysOfWeek?: string[]; index?: string; dayOfMonth?: number; month?: number; firstDayOfWeek?: string } = { type: PATTERNS[freq], interval: Number(parts.INTERVAL ?? 1) }
  if (freq === 'DAILY' && days.length) pattern.type = 'weekly'
  if (pattern.type === 'weekly') pattern.daysOfWeek = days.length ? days : [DAYS[day.getDay()]]
  if (freq === 'MONTHLY' || freq === 'YEARLY') {
    const relative = index && days.length ? { index, daysOfWeek: days } : monthDay === -1 ? { index: 'last', daysOfWeek: DAYS } : null
    if (relative) Object.assign(pattern, { type: freq === 'MONTHLY' ? 'relativeMonthly' : 'relativeYearly' }, relative)
    else pattern.dayOfMonth = monthDay >= 1 && monthDay <= 31 ? monthDay : day.getDate()
  }
  if (freq === 'YEARLY') pattern.month = /^\d+$/.test(parts.BYMONTH ?? '') ? Number(parts.BYMONTH) : day.getMonth() + 1
  if (parts.WKST && WEEKDAYS.includes(parts.WKST)) pattern.firstDayOfWeek = DAYS[WEEKDAYS.indexOf(parts.WKST)]
  const range = { type: 'noEnd', startDate: day.toLocaleDateString('sv') }
  const until = parts.UNTIL?.match(/^(\d{4})(\d{2})(\d{2})(T\d{6}Z?)?$/)
  if (parts.COUNT) Object.assign(range, { type: 'numbered', numberOfOccurrences: Number(parts.COUNT) })
  else if (until) {
    // A UTC UNTIL time ends on the local day it falls on.
    const end = until[4]?.endsWith('Z') ? new Date(`${until[1]}-${until[2]}-${until[3]}T${until[4].slice(1, 3)}:${until[4].slice(3, 5)}:${until[4].slice(5, 7)}Z`).toLocaleDateString('sv') : `${until[1]}-${until[2]}-${until[3]}`
    Object.assign(range, { type: 'endDate', endDate: end })
  }
  return { pattern, range }
}

function bodyOf(fields: SourceFields) {
  const body: Record<string, unknown> = {}
  if (typeof fields.title === 'string') body.title = fields.title
  if (typeof fields.notes === 'string') body.body = { content: fields.notes, contentType: 'text' }
  if ('due' in fields) body.dueDateTime = fields.due ? { dateTime: `${fields.due.length === 10 ? fields.due : new Date(fields.due).toLocaleDateString('sv')}T00:00:00.0000000`, timeZone: 'UTC' } : null
  if (typeof fields.important === 'boolean') body.importance = fields.important ? 'high' : 'normal'
  if (typeof fields.done === 'boolean') body.status = fields.done ? 'completed' : 'notStarted'
  if ('repeat' in fields) body.recurrence = fields.repeat ? recurrenceOf(fields.repeat, fields.due) : null
  if ('remind' in fields) Object.assign(body, fields.remind ? { isReminderOn: true, reminderDateTime: { dateTime: new Date(fields.remind).toISOString().replace('Z', ''), timeZone: 'UTC' } } : { isReminderOn: false })
  return body
}

const stepPath = (list: ListRow, remote: string) => {
  const [task, item] = remote.split('/')
  return `${tasksOf(list)}/${encodeURIComponent(task)}/checklistItems${item ? `/${encodeURIComponent(item)}` : ''}`
}

/** Creates a task, or a checklist item when `fields.parent` (a Graph task ID) is given; returns its remote ID. */
export async function create(account: Account, list: ListRow, fields: SourceFields): Promise<string> {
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

/** Updates a task, or a step's title and checked state. */
export async function update(account: Account, list: ListRow, task: SourceTask, patch: SourceFields) {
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

export async function remove(account: Account, list: ListRow, task: SourceTask) {
  await graph(account, task.parent ? stepPath(list, task.remote) : `${tasksOf(list)}/${encodeURIComponent(task.remote)}`, { method: 'DELETE' })
}
