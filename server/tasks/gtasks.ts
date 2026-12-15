import { askGoogle, gmailMessageId, googlePages, needsAccess } from '../accounts/apis.ts'
import type { Call } from '../accounts/apis.ts'
import { hasScope } from '../accounts/oauth.ts'
import { GOOGLE_TASKS_SCOPE } from '../accounts/google.ts'
import type { Changes, FoundList, FoundTask, SourceFields, SourceTask } from './sources.ts'
import type { ListRow } from './db.ts'
import { dueDayKey } from './due.ts'
import { phrase } from '../text/i18n.ts'
import type { CalendarAccount } from '../calendar/caldav.ts'
import { MINUTE_MS } from '../text/dates.ts'

const API = 'https://tasks.googleapis.com/tasks/v1'
const NO_ACCESS = phrase('Sign in again to let Dispatch see this account’s tasks.')
const REFETCH_MARGIN = 2 * MINUTE_MS

export const KEEPS = { time: false, important: false, steps: true, reminder: false, repeat: false, files: false }

export const of = (account: { kind: string; tasks?: boolean } | null) => account?.kind === 'google' && account.tasks === true

export async function checkAccess(account: CalendarAccount) {
  if (!(await hasScope(account, GOOGLE_TASKS_SCOPE))) throw needsAccess('google', NO_ACCESS, 'tasks')
}

const google = (account: CalendarAccount, path: string, params: Record<string, unknown> = {}, call: Call = {}): Promise<any> =>
  askGoogle(account, `${API}/${path}`, { ...call, params, name: 'Google Tasks', refused: () => needsAccess('google', NO_ACCESS, 'tasks') })

const every = async (account: CalendarAccount, path: string, params: Record<string, unknown>) => (await googlePages((pageToken) => google(account, path, { ...params, pageToken }))).items

export async function lists(account: CalendarAccount): Promise<FoundList[]> {
  return (await every(account, 'users/@me/lists', { maxResults: 100 })).map((l) => ({ remote: l.id, name: l.title || 'Tasks', color: null, writable: true, stamp: l.etag ?? null }))
}

const threads: Map<string, string | null> = new Map()

async function messageIdOf(account: CalendarAccount, link: string) {
  const thread = String(link).match(/[#/]([0-9a-f]{12,})(?:[?#]|$)/i)?.[1]
  if (!thread) return null
  const key = `${account.id} ${thread}`
  if (!threads.has(key)) threads.set(key, await gmailMessageId(account, `threads/${thread}`))
  return threads.get(key) ?? null
}

async function taskOf(account: CalendarAccount, task: any): Promise<FoundTask> {
  const mail = (task.links ?? []).find((l: { type: string }) => l.type === 'email')
  return {
    remote: task.id,
    parent: task.parent ?? null,
    title: task.title ?? '',
    notes: task.notes ?? '',
    due: task.due ? task.due.slice(0, 10) : null,
    important: false,
    done: task.status === 'completed' ? (task.completed ?? task.updated ?? new Date().toISOString()) : null,
    created: task.updated ?? new Date().toISOString(),
    messageId: mail ? await messageIdOf(account, mail.link) : null,
    subject: mail?.description ?? null,
    assigned: Boolean(task.assignmentInfo),
  }
}

export async function changes(account: CalendarAccount, list: ListRow): Promise<Changes> {
  const path = `lists/${encodeURIComponent(list.remote as string)}/tasks`
  const params = { maxResults: 100, showAssigned: true }
  const cursor = `${new Date(Date.now() - REFETCH_MARGIN).toISOString()} ${list.stamp ?? ''}`
  const found = (items: any[]) => Promise.all(items.filter((t) => !t.deleted).map((t) => taskOf(account, t)))
  if (!list.cursor) return { cursor, all: await found(await every(account, path, { ...params, showCompleted: true, showHidden: true })) }
  const [since, stamp] = list.cursor.split(' ')
  const changed = await every(account, path, { ...params, showCompleted: true, showHidden: true, showDeleted: true, updatedMin: since })
  // Google leaves a task's `updated` as it was when it moves, but changes its list's stamp.
  const moved = stamp === (list.stamp ?? '') ? [] : await every(account, path, { ...params, showCompleted: false })
  return { cursor, changed: await found([...new Map([...moved, ...changed].map((t) => [t.id, t])).values()]), removed: changed.filter((t) => t.deleted).map((t) => t.id) }
}

const dueOf = (due: string | null | undefined) => (due ? `${dueDayKey(due)}T00:00:00.000Z` : null)

function bodyOf(fields: SourceFields) {
  const body: Record<string, unknown> = {}
  if (typeof fields.title === 'string') body.title = fields.title
  if (typeof fields.notes === 'string') body.notes = fields.notes
  if ('due' in fields) body.due = dueOf(fields.due)
  if (typeof fields.done === 'boolean') Object.assign(body, fields.done ? { status: 'completed' } : { status: 'needsAction', completed: null })
  return body
}

export async function create(account: CalendarAccount, list: ListRow, fields: SourceFields): Promise<string> {
  const made = await google(account, `lists/${encodeURIComponent((list.remote as string))}/tasks`, { parent: fields.parent ?? undefined }, { method: 'POST', body: bodyOf({ title: '', ...fields }) })
  return made.id
}

export async function update(account: CalendarAccount, list: ListRow, task: SourceTask, patch: SourceFields) {
  const path = `lists/${encodeURIComponent((list.remote as string))}/tasks/${encodeURIComponent(task.remote)}`
  const body = bodyOf(patch)
  if (Object.keys(body).length) await google(account, path, {}, { method: 'PATCH', body })
  if ('parent' in patch) await google(account, `${path}/move`, { parent: patch.parent ?? undefined }, { method: 'POST' })
}

export async function remove(account: CalendarAccount, list: ListRow, task: SourceTask) {
  await google(account, `lists/${encodeURIComponent((list.remote as string))}/tasks/${encodeURIComponent(task.remote)}`, {}, { method: 'DELETE' })
}
