import { gmail, needsAccess } from '../accounts/apis.ts'
import { accessToken, GOOGLE_TASKS_SCOPE, hasScope } from '../accounts/oauth.ts'
import { phrase, t } from '../words.ts'
import { notReached } from '../reach.ts'

/*
 * Google accounts' tasks through the Google Tasks API, using the account's sign-in token once it grants
 * GOOGLE_TASKS_SCOPE. Lists and tasks are synced by asking for tasks changed since the last fetch (the API has no sync
 * token). A step is a task whose `parent` is another task, one level deep. Google stores only a due day, not a time,
 * and has no importance flag, so Dispatch writes just the day and ignores importance.
 *
 * A task created by Gmail's Add to Tasks links to its Gmail thread. The Gmail API (covered by the mail scope) gives the
 * Message-ID of the thread's last message, so the task opens its conversation in Dispatch.
 *
 * A task assigned to the account in Google Docs or Chat is listed with `assigned` set. Deleting it deletes it where it
 * was assigned, and it can neither have steps nor be one, so only its fields are changed.
 *
 * Tasks are returned as { remote, parent, title, notes, due, important, done, created, messageId, subject, assigned }.
 */

const API = 'https://tasks.googleapis.com/tasks/v1'
const TIMEOUT = 30_000
const NO_ACCESS = phrase('Dispatch may not see this account’s tasks yet. Sign in again to allow it.')
// Changes are requested from slightly before the last fetch, so none made during it are missed.
const OVERLAP = 2 * 60_000

export type Account = import('./sources.ts').Account
export type ListRow = import('./db.ts').ListRow
export type SourceFields = import('./sources.ts').SourceFields
export type SourceTask = import('./sources.ts').SourceTask

/** Which task features a Google list supports beyond title, notes and done. */
export const KEEPS = { time: false, important: false, steps: true, reminder: false, repeat: false, files: false }

/** Whether the account is a Google account that shows tasks. */
export const of = (account: { kind: string; tasks?: boolean } | null) => account?.kind === 'google' && account.tasks === true

/** Throws unless the account granted the tasks scope; the UI then offers to sign in again. */
export async function checkAccess(account: Account) {
  if (!(await hasScope(account, GOOGLE_TASKS_SCOPE))) throw needsAccess('google', NO_ACCESS, 'tasks')
}

async function google(account: Account, path: string, params: Record<string, unknown> = {}, { method = 'GET', body }: { method?: string; body?: any } = {}): Promise<any> {
  const url = new URL(`${API}/${path}`)
  for (const [key, value] of Object.entries(params)) if (value != null) url.searchParams.set(key, String(value))
  const response = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${await accessToken(account)}`, ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT),
  }).catch(notReached('Google Tasks'))
  const answer = response.status === 204 ? {} : await response.json().catch(() => ({}))
  if (response.ok) return answer
  // Deleting a task that is already gone (twice, or with its parent) counts as success.
  if (method === 'DELETE' && [404, 410].includes(response.status)) return {}
  const reasons: string[] = [...(answer.error?.details ?? []), ...(answer.error?.errors ?? [])].map((d) => d.reason)
  if (response.status === 403 && reasons.some((r) => r ==='ACCESS_TOKEN_SCOPE_INSUFFICIENT' || r === 'insufficientPermissions')) throw needsAccess('google', NO_ACCESS, 'tasks')
  throw Object.assign(new Error(answer.error?.message ?? t('{name} answered {status}.', { name: 'Google Tasks', status: response.status })), { status: response.status })
}

/** Collects the items of every page of a listing. */
async function every(account: Account, path: string, params: Record<string, unknown>) {
  const items: any[] = []
  let pageToken: string | undefined
  do {
    const page = await google(account, path, { ...params, pageToken })
    items.push(...(page.items ?? []))
    pageToken = page.nextPageToken
  } while (pageToken)
  return items
}

export async function lists(account: Account): Promise<import('./sources.ts').FoundList[]> {
  return (await every(account, 'users/@me/lists', { maxResults: 100 })).map((l) => ({ remote: l.id, name: l.title || 'Tasks', color: null, writable: true }))
}

const threads: Map<string, string | null> = new Map()

/** The Message-ID of the last message in the Gmail thread a task link points to; null when it can't be fetched. */
async function messageIdOf(account: Account, link: string) {
  const thread = String(link).match(/[#/]([0-9a-f]{12,})(?:[?#]|$)/i)?.[1]
  if (!thread) return null
  const key = `${account.id} ${thread}`
  if (!threads.has(key)) {
    const found = await gmail(account, `threads/${thread}?format=metadata&metadataHeaders=Message-ID`).catch(() => null)
    const headers: { name: string; value: string }[] = found?.messages?.at(-1)?.payload?.headers ?? []
    threads.set(key, headers.find((h) => h.name.toLowerCase() === 'message-id')?.value ?? null)
  }
  return threads.get(key) ?? null
}

/** Converts a Google task to a FoundTask. */
async function taskOf(account: Account, task: any): Promise<import('./sources.ts').FoundTask> {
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

/**
 * Fetches what changed in a list since its cursor (the last fetch time minus OVERLAP). The first fetch returns every
 * task, including completed and cleared ones; later fetches return changed tasks and the IDs of deleted ones.
 */
export async function changes(account: Account, list: ListRow): Promise<import('./sources.ts').Changes> {
  const now = Date.now()
  const path = `lists/${encodeURIComponent(list.remote as string)}/tasks`
  // Tasks assigned in Docs or Chat are omitted unless showAssigned is set.
  const params = { maxResults: 100, showCompleted: true, showHidden: true, showAssigned: true }
  const cursor = new Date(now - OVERLAP).toISOString()
  if (!list.cursor) return { cursor, all: await Promise.all((await every(account, path, params)).filter((t) => !t.deleted).map((t) => taskOf(account, t))) }
  const items = await every(account, path, { ...params, showDeleted: true, updatedMin: list.cursor })
  return {
    cursor,
    changed: await Promise.all(items.filter((t) => !t.deleted).map((t) => taskOf(account, t))),
    removed: items.filter((t) => t.deleted).map((t) => t.id),
  }
}

/** A due value as Google takes it: the day at midnight UTC, dropping any time. */
function dueOf(due: string | null | undefined) {
  if (!due) return null
  const day = due.length === 10 ? due : new Date(due).toLocaleDateString('sv')
  return `${day}T00:00:00.000Z`
}

function bodyOf(fields: SourceFields) {
  const body: Record<string, unknown> = {}
  if (typeof fields.title === 'string') body.title = fields.title
  if (typeof fields.notes === 'string') body.notes = fields.notes
  if ('due' in fields) body.due = dueOf(fields.due)
  if (typeof fields.done === 'boolean') Object.assign(body, fields.done ? { status: 'completed' } : { status: 'needsAction', completed: null })
  return body
}

/** Creates a task, or a step of `fields.parent` (a Google task ID) when given; returns its ID. Mail links are not sent to Google. */
export async function create(account: Account, list: ListRow, fields: SourceFields): Promise<string> {
  const made = await google(account, `lists/${encodeURIComponent((list.remote as string))}/tasks`, { parent: fields.parent ?? undefined }, { method: 'POST', body: bodyOf({ title: '', ...fields }) })
  return made.id
}

/** Updates a task; a `parent` in the patch (a Google task ID, or null) moves it under that task or to the top level. */
export async function update(account: Account, list: ListRow, task: SourceTask, patch: SourceFields) {
  const path = `lists/${encodeURIComponent((list.remote as string))}/tasks/${encodeURIComponent(task.remote)}`
  const body = bodyOf(patch)
  if (Object.keys(body).length) await google(account, path, {}, { method: 'PATCH', body })
  if ('parent' in patch) await google(account, `${path}/move`, { parent: patch.parent ?? undefined }, { method: 'POST' })
}

export async function remove(account: Account, list: ListRow, task: SourceTask) {
  await google(account, `lists/${encodeURIComponent((list.remote as string))}/tasks/${encodeURIComponent(task.remote)}`, {}, { method: 'DELETE' })
}
