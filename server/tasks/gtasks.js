import { gmail, needsAccess } from '../accounts/apis.js'
import { accessToken, GOOGLE_TASKS_SCOPE, hasScope } from '../accounts/oauth.js'
import { phrase, t } from '../words.js'
import { notReached } from '../mail/reach.js'

/*
 * The tasks of Google accounts, through the Google Tasks API with the token the account signed in with, once it allows
 * GOOGLE_TASKS_SCOPE: its lists, and their tasks, kept up to date by asking for those changed since the last time (the
 * API has no sync token). A task of Google's is a step of another by its `parent`, one level deep. Google keeps a day
 * without a time, and nothing that says a task is important, so Dispatch writes only the day and leaves that out.
 *
 * A task Gmail's Add to Tasks made links to its thread in Gmail; Dispatch asks the Gmail API, which the mail scope
 * covers, for the Message-ID of the thread's last message, so the task opens its conversation in Dispatch.
 *
 * A task assigned to the account in Google Docs or Chat is listed too, and `assigned`: deleting it deletes it where it
 * was assigned, and it can neither have steps nor be one, so tasks.js changes no more of it than its fields.
 *
 * A task as tasks.js takes it: { remote, parent, title, notes, due, important, done, created, messageId, subject, assigned }.
 */

const API = 'https://tasks.googleapis.com/tasks/v1'
const TIMEOUT = 30_000
const NO_ACCESS = phrase('Dispatch may not see this account’s tasks yet. Sign in again to allow it.')
// Changes are asked for since a little before the last time, so none made while it was asked are missed.
const OVERLAP = 2 * 60_000

/** What a Google list keeps of a task beside its title, notes and whether it is done. */
export const KEEPS = { time: false, important: false, steps: true, reminder: false, repeat: false, files: false }

/** Whether an account's tasks come from here: a Google account whose tasks are shown. */
export const of = (account) => account?.kind === 'google' && account.tasks === true

/** Throws, for the UI to offer to sign in again, unless the account has allowed Dispatch its tasks. */
export async function checkAccess(account) {
  if (!(await hasScope(account, GOOGLE_TASKS_SCOPE))) throw needsAccess('google', NO_ACCESS, 'tasks')
}

/**
 * @param account
 * @param {string} path
 * @param {Record<string, unknown>} [params]
 * @param {{ method?: string, body?: any }} [options]
 */
async function google(account, path, params = {}, { method = 'GET', body } = {}) {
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
  // A task deleted twice, or with the task it was a step of, is gone, as asked.
  if (method === 'DELETE' && [404, 410].includes(response.status)) return {}
  const reasons = [...(answer.error?.details ?? []), ...(answer.error?.errors ?? [])].map((d) => d.reason)
  if (response.status === 403 && reasons.some((r) => r === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' || r === 'insufficientPermissions')) throw needsAccess('google', NO_ACCESS, 'tasks')
  throw Object.assign(new Error(answer.error?.message ?? t('{name} answered {status}.', { name: 'Google Tasks', status: response.status })), { status: response.status })
}

/** Every page of a listing. */
async function every(account, path, params) {
  const items = []
  let pageToken
  do {
    const page = await google(account, path, { ...params, pageToken })
    items.push(...(page.items ?? []))
    pageToken = page.nextPageToken
  } while (pageToken)
  return items
}

/** The account's lists: [{ remote, name, color, writable }]. */
export async function lists(account) {
  return (await every(account, 'users/@me/lists', { maxResults: 100 })).map((l) => ({ remote: l.id, name: l.title || 'Tasks', color: null, writable: true }))
}

const threads = new Map()

/** The Message-ID of the last message of a Gmail thread, by its ID, as a link of Gmail's names it; null if it can't be had. */
async function messageIdOf(account, link) {
  const thread = String(link).match(/[#/]([0-9a-f]{12,})(?:[?#]|$)/i)?.[1]
  if (!thread) return null
  const key = `${account.id} ${thread}`
  if (!threads.has(key)) {
    const found = await gmail(account, `threads/${thread}?format=metadata&metadataHeaders=Message-ID`).catch(() => null)
    const headers = found?.messages?.at(-1)?.payload?.headers ?? []
    threads.set(key, headers.find((h) => h.name.toLowerCase() === 'message-id')?.value ?? null)
  }
  return threads.get(key)
}

/** A task as tasks.js keeps it, from Google's. */
async function taskOf(account, t) {
  const mail = (t.links ?? []).find((l) => l.type === 'email')
  return {
    remote: t.id,
    parent: t.parent ?? null,
    title: t.title ?? '',
    notes: t.notes ?? '',
    due: t.due ? t.due.slice(0, 10) : null,
    important: false,
    done: t.status === 'completed' ? (t.completed ?? t.updated ?? new Date().toISOString()) : null,
    created: t.updated ?? new Date().toISOString(),
    messageId: mail ? await messageIdOf(account, mail.link) : null,
    subject: mail?.description ?? null,
    assigned: Boolean(t.assignmentInfo),
  }
}

/**
 * What changed in a list since its cursor, the time it was last asked less a little: all of it the first time, done and
 * cleared ones too; then those changed since, deleted ones among them.
 */
export async function changes(account, list) {
  const now = Date.now()
  const path = `lists/${encodeURIComponent(list.remote)}/tasks`
  // Those assigned to the account in Docs or Chat are left out unless asked for.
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

/** A due day as Google takes it: the day, at midnight UTC, whatever time it was given. */
function dueOf(due) {
  if (!due) return null
  const day = due.length === 10 ? due : new Date(due).toLocaleDateString('sv')
  return `${day}T00:00:00.000Z`
}

/** Google's fields for what a task is given. */
function bodyOf(fields) {
  const body = {}
  if (typeof fields.title === 'string') body.title = fields.title
  if (typeof fields.notes === 'string') body.notes = fields.notes
  if ('due' in fields) body.due = dueOf(fields.due)
  if (typeof fields.done === 'boolean') Object.assign(body, fields.done ? { status: 'completed' } : { status: 'needsAction', completed: null })
  return body
}

/** Makes a task, a step of `fields.parent` (its ID in Google) if given; returns its ID. Mail is linked on this Mac alone. */
export async function create(account, list, fields) {
  const made = await google(account, `lists/${encodeURIComponent(list.remote)}/tasks`, { parent: fields.parent ?? undefined }, { method: 'POST', body: bodyOf({ title: '', ...fields }) })
  return made.id
}

/** Changes a task; a new `parent` (an ID in Google, or null) moves it under that task, or out from under its own. */
export async function update(account, list, task, patch) {
  const path = `lists/${encodeURIComponent(list.remote)}/tasks/${encodeURIComponent(task.remote)}`
  const body = bodyOf(patch)
  if (Object.keys(body).length) await google(account, path, {}, { method: 'PATCH', body })
  if ('parent' in patch) await google(account, `${path}/move`, { parent: patch.parent ?? undefined }, { method: 'POST' })
}

export async function remove(account, list, task) {
  await google(account, `lists/${encodeURIComponent(list.remote)}/tasks/${encodeURIComponent(task.remote)}`, {}, { method: 'DELETE' })
}
