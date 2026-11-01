import { needsAccess } from '../accounts/apis.ts'
import { TASKS_SCOPE } from '../accounts/graph.ts'
import { repeatOf } from '../calendar/ical.ts'
import { ruleParts } from '../calendar/rrule.ts'
import { accessToken } from '../accounts/oauth.ts'
import { phrase, t } from '../words.ts'
import { notReached } from '../reach.ts'

/*
 * The tasks of Microsoft accounts, in Microsoft To Do, through Graph with a token for TASKS_SCOPE of their own, as
 * calendars have (see mscal.js): an account consents to it in a sign-in that asks for it, and at work or school its
 * organisation's admin may have to first. Its lists, but Flagged email, which is the account's flagged mail; their tasks,
 * fetched whole the first time and then by the list's delta link, which says what changed; and each task's checklist,
 * whose items are its steps, with a title and a tick and nothing more. To Do keeps a day without a time, whether a
 * task is important, a time to remind of it, and how it repeats, whose next it makes itself once one is done.
 *
 * A task made from mail keeps the mail as a linked resource of Dispatch's, its Message-ID the resource's external ID, so
 * another Mac finds it too.
 *
 * A task as tasks.js takes it: { remote, parent, title, notes, due, important, done, created, messageId, subject, steps },
 * a step's `remote` its task's ID and its own, joined by a slash.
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

/** What a To Do list keeps of a task beside its title, notes and whether it is done. */
export const KEEPS = { time: false, important: true, steps: true, reminder: true, repeat: true, files: true }

/** The largest file sent as one request, which is what Graph takes of a task's file in one go; larger ones need an upload session. */
export const LARGEST = 3_000_000

/**
 * Whether an account's tasks come from here: a Microsoft account whose tasks are shown.
 */
export const of = (account: { kind: string; tasks?: boolean } | null) => account?.kind === 'microsoft' && account.tasks === true

/**
 * A token for the tasks; Microsoft refuses it, with an AADSTS error, until the account or its admin has consented.
 */
async function token(account: Account) {
  return accessToken(account, TASKS_SCOPE).catch((error) => {
    throw /AADSTS\d+/.test(error.message) ? needsAccess('microsoft', NO_ACCESS, 'tasks') : error
  })
}

/**
 * Throws, for the UI to offer to sign in again, unless Microsoft gives the account a token for its tasks.
 */
export async function checkAccess(account: Account) {
  await token(account)
}

/**
 * Graph at `url`, a path or a link it gave, in UTC, so that times come as instants.
 */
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

/**
 * Every page of a listing, and the delta link its last page gives.
 */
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

/**
 * The account's lists but Flagged email: [{ remote, name, color, writable }].
 */
export async function lists(account: Account): Promise<import('./sources.ts').FoundList[]> {
  const { items } = await every(account, 'me/todo/lists')
  return items.filter((l) => l.wellknownListName !== 'flaggedEmails').map((l) => ({ remote: l.id, name: l.displayName || 'Tasks', color: null, writable: l.isOwner !== false }))
}

/**
 * A time Graph gives, as { dateTime, timeZone } in UTC, as an instant.
 */
const instant = (time: { dateTime?: string } | null | undefined) => (time?.dateTime ? new Date(`${time.dateTime.replace(/Z$/, '').slice(0, 23)}Z`).toISOString() : null)
/**
 * Text from a body, plain or HTML.
 */
const textOf = (body: { content?: string; contentType?: string } | null | undefined) =>
  !body?.content ? '' : body.contentType === 'html' ? body.content.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim() : body.content.trim()

/**
 * A task as tasks.js keeps it, with its checklist as its steps.
 */
function taskOf(t: any) {
  const mail = (t.linkedResources ?? []).find((r: { applicationName?: string; externalId?: string }) => r.applicationName === APP && r.externalId)
  return {
    remote: t.id,
    parent: null,
    title: t.title ?? '',
    notes: textOf(t.body),
    due: t.dueDateTime?.dateTime ? t.dueDateTime.dateTime.slice(0, 10) : null,
    important: t.importance === 'high',
    done: t.status === 'completed' ? (instant(t.completedDateTime) ?? t.lastModifiedDateTime ?? new Date().toISOString()) : null,
    created: t.createdDateTime ?? new Date().toISOString(),
    remind: t.isReminderOn ? instant(t.reminderDateTime) : null,
    repeat: ruleOf(t.recurrence, t.dueDateTime?.dateTime?.slice(0, 10)),
    messageId: mail?.externalId ?? null,
    subject: mail?.displayName ?? null,
    hasFiles: t.hasAttachments === true,
    /** @type {FoundTask[]} */
    steps: (t.checklistItems ?? []).map((item: any) => ({
      remote: `${t.id}/${item.id}`,
      parent: t.id,
      title: item.displayName ?? '',
      notes: '',
      due: null,
      important: false,
      done: item.isChecked ? (item.checkedDateTime ?? new Date().toISOString()) : null,
      created: item.createdDateTime ?? t.createdDateTime ?? new Date().toISOString(),
    })),
  }
}

const tasksOf = (list: ListRow) => `me/todo/lists/${encodeURIComponent((list.remote as string))}/tasks`

/**
 * What changed in a list since its cursor, a delta link: all of it the first time, or when Graph no longer knows the
 * link, with a delta link from walking the delta once; then each task the link says changed, fetched with its checklist.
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
  // The delta link first, so that what changes while the tasks are listed comes again from it, rather than not at all.
  const { delta } = await every(account, `${tasksOf(list)}/delta`)
  const { items } = await every(account, tasksOf(list), { ...EXPAND, $top: '100' })
  const all = []
  for (const t of items) all.push(await withFiles(account, list, taskOf(t)))
  return { cursor: delta, all }
}

/**
 * A task with the files it has, listed without their bytes; fetched when one is opened.
 */
async function withFiles(account: Account, list: ListRow, task: ReturnType<typeof taskOf>): Promise<FoundTask> {
  const { hasFiles, ...rest } = task
  return { ...rest, attachments: hasFiles ? await files(account, list, task) : [] }
}

const filesOf = (list: ListRow, remote: string) => `${tasksOf(list)}/${encodeURIComponent(remote)}/attachments`

/**
 * The files of a task: [{ remote, name, type, size }].
 */
export async function files(account: Account, list: ListRow, task: SourceTask): Promise<import('./sources.ts').FoundFile[]> {
  const { value = [] } = await graph(account, filesOf(list, task.remote))
  return value.map((f: any) => ({ remote: f.id, name: f.name || 'file', type: f.contentType || 'application/octet-stream', size: f.size ?? 0 }))
}

/**
 * Adds a file to a task: { name, type, content } with its bytes in base64; returns its ID there.
 */
export async function attach(account: Account, list: ListRow, task: SourceTask, file: { name: string; type: string; content: string }): Promise<string> {
  const added = await graph(account, filesOf(list, task.remote), {
    method: 'POST',
    body: { '@odata.type': '#microsoft.graph.taskFileAttachment', name: file.name, contentType: file.type, contentBytes: file.content },
  })
  return added.id
}

/**
 * Takes a file away from a task.
 */
export async function detach(account: Account, list: ListRow, task: SourceTask, remote: string) {
  await graph(account, `${filesOf(list, task.remote)}/${encodeURIComponent(remote)}`, { method: 'DELETE' })
}

/**
 * A file's bytes, in base64.
 */
export async function download(account: Account, list: ListRow, task: SourceTask, remote: string): Promise<string> {
  const file = await graph(account, `${filesOf(list, task.remote)}/${encodeURIComponent(remote)}`)
  return file.contentBytes ?? ''
}

const PATTERNS: Record<string, string> = { DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'absoluteMonthly', YEARLY: 'absoluteYearly' }
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

// iCalendar's weekdays in DAYS' order; and Graph's weekIndex as BYSETPOS counts.
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
const INDEX: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, last: -1 }

/**
 * To Do's recurrence (Graph's recurrencePattern and recurrenceRange) as an RRULE, as repeatOf keeps one: how often, the
 * weekdays of a weekly one, the day of the month, or the first to fourth or last of some weekdays (relativeMonthly, as
 * "BYDAY=1MO"), the month of a yearly one, and its end, a day (UNTIL) or a number of times (COUNT). Null for none.
 * The one day the task is due on anyway, as To Do keeps every pattern, is left to it: every week, not every Friday.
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
  // The first day of the week only tells which weeks count, as every other week does.
  const first = WEEKDAYS[DAYS.indexOf(String(pattern.firstDayOfWeek ?? '').toLowerCase())]
  if (pattern.type === 'weekly' && pattern.interval > 1 && first) parts.push(`WKST=${first}`)
  const range = recurrence.range
  if (range?.type === 'numbered' && range.numberOfOccurrences > 0) parts.push(`COUNT=${range.numberOfOccurrences}`)
  if (range?.type === 'endDate' && /^\d{4}-\d{2}-\d{2}$/.test(range.endDate ?? '')) parts.push(`UNTIL=${range.endDate.replaceAll('-', '')}`)
  return repeatOf(parts.join(';'))
}

/**
 * A rule as To Do's recurrence, its days and its end as the rule has them, or else from the day the task is due, or today:
 * the weekday, the month's day and the month it falls on. What To Do has no pattern for (every weekday, as a daily rule
 * gives it) is the weekly pattern that repeats as it, and the last day of a month the last of any day of the week.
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
    // An UNTIL at a time in UTC ends on the day it is here.
    const end = until[4]?.endsWith('Z') ? new Date(`${until[1]}-${until[2]}-${until[3]}T${until[4].slice(1, 3)}:${until[4].slice(3, 5)}:${until[4].slice(5, 7)}Z`).toLocaleDateString('sv') : `${until[1]}-${until[2]}-${until[3]}`
    Object.assign(range, { type: 'endDate', endDate: end })
  }
  return { pattern, range }
}

/**
 * Graph's fields for what a task is given.
 */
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

/**
 * Makes a task, or with `fields.parent` (a task's ID in Graph) a checklist item of it; returns its ID as tasks.js keeps it.
 */
export async function create(account: Account, list: ListRow, fields: SourceFields): Promise<string> {
  if (fields.parent) {
    const item = await graph(account, stepPath(list, fields.parent), { method: 'POST', body: { displayName: fields.title ?? '', isChecked: Boolean(fields.done) } })
    return `${fields.parent}/${item.id}`
  }
  const body = bodyOf({ title: '', ...fields })
  if (fields.messageId) body.linkedResources = [{ applicationName: APP, displayName: fields.subject || fields.title || 'Mail', externalId: fields.messageId }]
  return (await graph(account, tasksOf(list), { method: 'POST', body })).id
}

/** To Do makes a task a checklist item of another only by making it again there: tasks.js does that. */
export const reparents = false

/**
 * Changes a task, or a step's title and tick.
 */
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
