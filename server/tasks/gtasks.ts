import { askGoogle, gmail, googlePages, needsAccess } from '../accounts/apis.ts'
import type { Call } from '../accounts/apis.ts'
import { GOOGLE_TASKS_SCOPE, hasScope } from '../accounts/oauth.ts'
import type { Changes, FoundList, FoundTask, SourceFields, SourceTask } from './sources.ts'
import type { ListRow } from './db.ts'
import { phrase } from '../text/i18n.ts'
import type { CalendarAccount } from '../calendar/caldav.ts'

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
const NO_ACCESS = phrase('Dispatch may not see this account’s tasks yet. Sign in again to allow it.')
// Changes are requested from slightly before the last fetch, so none made during it are missed.
const OVERLAP = 2 * 60_000

/** Which task features a Google list supports beyond title, notes and done. */
export const KEEPS = { time: false, important: false, steps: true, reminder: false, repeat: false, files: false }

/** Whether the account is a Google account that shows tasks. */
export const of = (account: { kind: string; tasks?: boolean } | null) => account?.kind === 'google' && account.tasks === true

/** Throws unless the account granted the tasks scope; the UI then offers to sign in again. */
export async function checkAccess(account: CalendarAccount) {
  if (!(await hasScope(account, GOOGLE_TASKS_SCOPE))) throw needsAccess('google', NO_ACCESS, 'tasks')
}

const google = (account: CalendarAccount, path: string, params: Record<string, unknown> = {}, call: Call = {}): Promise<any> =>
  askGoogle(account, `${API}/${path}`, { ...call, params, name: 'Google Tasks', refused: () => needsAccess('google', NO_ACCESS, 'tasks') })

/** Collects the items of every page of a listing. */
const every = async (account: CalendarAccount, path: string, params: Record<string, unknown>) => (await googlePages((pageToken) => google(account, path, { ...params, pageToken }))).items

export async function lists(account: CalendarAccount): Promise<FoundList[]> {
  return (await every(account, 'users/@me/lists', { maxResults: 100 })).map((l) => ({ remote: l.id, name: l.title || 'Tasks', color: null, writable: true, stamp: l.etag ?? null }))
}

const threads: Map<string, string | null> = new Map()

/** The Message-ID of the last message in the Gmail thread a task link points to; null when it can't be fetched. */
async function messageIdOf(account: CalendarAccount, link: string) {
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

/**
 * Fetches what changed in a list since its cursor: the last fetch time minus OVERLAP, and the list's stamp then. The
 * first fetch returns every task, including completed and cleared ones; later fetches return changed tasks and the IDs
 * of deleted ones. Google leaves a task's `updated` as it was when it moves, but changes its list's stamp, so the open
 * tasks are read whole again, for where they are, once the stamp has changed.
 */
export async function changes(account: CalendarAccount, list: ListRow): Promise<Changes> {
  const path = `lists/${encodeURIComponent(list.remote as string)}/tasks`
  // Tasks assigned in Docs or Chat are omitted unless showAssigned is set.
  const params = { maxResults: 100, showAssigned: true }
  const cursor = `${new Date(Date.now() - OVERLAP).toISOString()} ${list.stamp ?? ''}`
  const found = (items: any[]) => Promise.all(items.filter((t) => !t.deleted).map((t) => taskOf(account, t)))
  if (!list.cursor) return { cursor, all: await found(await every(account, path, { ...params, showCompleted: true, showHidden: true })) }
  const [since, stamp] = list.cursor.split(' ')
  const changed = await every(account, path, { ...params, showCompleted: true, showHidden: true, showDeleted: true, updatedMin: since })
  const moved = stamp === (list.stamp ?? '') ? [] : await every(account, path, { ...params, showCompleted: false })
  return { cursor, changed: await found([...new Map([...moved, ...changed].map((t) => [t.id, t])).values()]), removed: changed.filter((t) => t.deleted).map((t) => t.id) }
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
export async function create(account: CalendarAccount, list: ListRow, fields: SourceFields): Promise<string> {
  const made = await google(account, `lists/${encodeURIComponent((list.remote as string))}/tasks`, { parent: fields.parent ?? undefined }, { method: 'POST', body: bodyOf({ title: '', ...fields }) })
  return made.id
}

/** Updates a task; a `parent` in the patch (a Google task ID, or null) moves it under that task or to the top level. */
export async function update(account: CalendarAccount, list: ListRow, task: SourceTask, patch: SourceFields) {
  const path = `lists/${encodeURIComponent((list.remote as string))}/tasks/${encodeURIComponent(task.remote)}`
  const body = bodyOf(patch)
  if (Object.keys(body).length) await google(account, path, {}, { method: 'PATCH', body })
  if ('parent' in patch) await google(account, `${path}/move`, { parent: patch.parent ?? undefined }, { method: 'POST' })
}

export async function remove(account: CalendarAccount, list: ListRow, task: SourceTask) {
  await google(account, `lists/${encodeURIComponent((list.remote as string))}/tasks/${encodeURIComponent(task.remote)}`, {}, { method: 'DELETE' })
}
