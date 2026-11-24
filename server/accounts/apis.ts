import type { Account } from './accounts.ts'
import { betaOf, GRAPH, graphUser, MAILBOX_SCOPES, notConsented, SHARED_READ_SCOPE } from './graph.ts'
import { accessToken, hasScope } from './oauth.ts'
import { GMAIL_SETTINGS_SCOPE } from './google.ts'
import { fetchFrom, retryAfter } from '../net/reach.ts'
import { t } from '../text/words.ts'
import { refusal } from '../refusal.ts'
import { phrase } from '../text/i18n.ts'

// Every request to Google's and Microsoft's own APIs.
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me/'

/**
 * An error for something the provider hasn't allowed the account; the UI offers to sign in again for `permission`
 * (oauth.ts). Happens for an account added before Dispatch asked for it, or one whose owner or admin left it out.
 */
export const needsAccess = (provider: 'google' | 'microsoft', message: string, permission = 'settings', accountId?: string) =>
  Object.assign(new Error(t(message)), { access: provider, permission, ...(accountId && { accountId }) })

type Asker = Pick<Account, 'id' | 'kind' | 'via'>

/**
 * A request to Google or Graph: `params` are added to the URL, null ones skipped; `body` is sent as JSON; statuses in
 * `absent` return undefined, meaning nothing is there.
 */
export type Call = { method?: string; params?: Record<string, unknown>; body?: any; headers?: Record<string, string>; absent?: number[] }

/** The call that changes something only if its ETag is still `etag`; any call when there is none. */
export const ifMatch = (etag: string | null | undefined, call: Call = {}): Call => (etag ? { ...call, headers: { ...call.headers, 'if-match': etag } } : call)

/** A refusal from Google or Graph: its `status`, Graph's error `code`, and Google's `reasons`. */
export type Refusal = Error & { status: number; code?: string; reasons?: string[] }

/** Bytes sent or answered, such as a picture. */
export type Bytes = { type: string; data: Buffer }

function request(name: string, url: string, token: string, { method = 'GET', params, headers }: Call, sent?: { type: string; data: string | Buffer }) {
  const target = new URL(url)
  for (const [key, value] of Object.entries(params ?? {})) if (value != null) target.searchParams.set(key, String(value))
  return fetchFrom(name, target.href, { method, headers: { authorization: `Bearer ${token}`, ...(sent && { 'content-type': sent.type }), ...headers }, body: sent?.data as BodyInit | undefined })
}

/** Requests `url` with `token` and reads the JSON answer. A DELETE of something already gone (404, 410) counts as done. */
async function answerOf(name: string, url: string, token: string, call: Call) {
  const { method = 'GET', body, absent = [] } = call
  const response = await request(name, url, token, call, body && { type: 'application/json', data: JSON.stringify(body) })
  const { status } = response
  const wait = retryAfter(response.headers)
  if (absent.includes(status)) return { ok: true, status, answer: undefined, wait }
  const answer = status === 202 || status === 204 ? {} : await response.json().catch(() => ({}))
  if (method === 'DELETE' && (status === 404 || status === 410)) return { ok: true, status, answer: {}, wait }
  return { ok: response.ok, status, answer, wait }
}

const providerRefusal = (name: string, status: number, answer: any, more: { code?: string; reasons?: string[]; wait: number }): Refusal =>
  refusal(status, answer.error?.message ?? t('{name} answered {status}.', { name, status }), more)

// Google's reasons for a token that lacks the scope a request needs.
const SCOPE_MISSING = ['ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'insufficientPermissions']

/** Whether Google refused a request because the account hasn't granted a scope. */
export const lacksScope = (error: unknown) => Boolean((error as Partial<Refusal>).reasons?.some((reason) => SCOPE_MISSING.includes(reason)))

/**
 * Calls one of Google's APIs at `url` with the account's token and returns its JSON; `name` names the API in errors.
 * Throws `refused()` until the account has granted what the request needs: before asking, when `scope` is given and not
 * granted, and when Google says the token lacks a scope.
 */
export async function askGoogle(account: Asker, url: string, { name, scope, refused, ...call }: Call & { name: string } & ({ scope: string; refused: () => Error } | { scope?: undefined; refused?: () => Error })): Promise<any> {
  if (scope && !(await hasScope(account, scope))) throw refused()
  const { ok, status, answer, wait } = await answerOf(name, url, await accessToken(account), call)
  if (ok) return answer
  const failed = googleRefusal(name, status, answer, wait)
  throw refused && lacksScope(failed) ? refused() : failed
}

/** The error for Google's refusal `answer`, with its `reasons` and the `wait` it asked for; for a request askGoogle can't make, such as an upload. */
export const googleRefusal = (name: string, status: number, answer: any, wait = 0) =>
  providerRefusal(name, status, answer, { wait, reasons: [...(answer.error?.details ?? []), ...(answer.error?.errors ?? [])].map((detail: { reason?: string }) => detail.reason ?? '') })

/** All pages of a Google listing, each fetched with `page(pageToken)`: their `field` items, and the sync token the last page returns. */
export async function googlePages(page: (pageToken: string | undefined) => Promise<any>, field = 'items') {
  const items: any[] = []
  let pageToken: string | undefined
  let syncToken: string | null = null
  do {
    const answer = await page(pageToken)
    items.push(...(answer[field] ?? []))
    pageToken = answer.nextPageToken
    syncToken = answer.nextSyncToken ?? syncToken
  } while (pageToken)
  return { items, syncToken }
}

/** A token for Graph's `scope`. Until the account or its admin has consented, Microsoft refuses it; that throws `refused()` when given. */
export const graphToken = (account: Asker, scope?: string, refused?: () => Error) =>
  accessToken(account, scope).catch((error) => {
    throw refused && notConsented(error) ? refused() : error
  })

/**
 * Calls Graph at `url` (a path, or a link Graph returned) with a token for `scope` and returns its JSON. Throws `refused()`
 * until the account has consented to the scope, and on a 401 or 403 throws `forbidden` with Graph's message (`refused()`
 * unless given).
 */
export async function askGraph(account: Asker, url: string, { scope, refused, forbidden = refused, ...call }: Call & GraphAccess = {}): Promise<any> {
  const { ok, status, answer, wait } = await answerOf('Microsoft', graphUrl(url), await graphToken(account, scope, refused), call)
  if (ok) return answer
  throw graphRefusal(status, answer, forbidden, wait)
}

/**
 * Asks Graph at `url` as askGraph does, sending `bytes` as the body when given, and returns the answer's bytes, such as a
 * picture; undefined for a status in `absent`.
 */
export async function graphBytes(account: Asker, url: string, { scope, refused, forbidden = refused, bytes, absent = [], ...call }: Omit<Call, 'body'> & GraphAccess & { bytes?: Bytes } = {}): Promise<Bytes | undefined> {
  const response = await request('Microsoft', graphUrl(url), await graphToken(account, scope, refused), call, bytes)
  if (absent.includes(response.status)) return
  if (!response.ok) throw graphRefusal(response.status, await response.json().catch(() => ({})), forbidden, retryAfter(response.headers))
  return { type: response.headers.get('content-type') ?? 'application/octet-stream', data: Buffer.from(await response.arrayBuffer()) }
}

/** The token Graph is asked with, and the errors for an account that hasn't allowed it (see askGraph). */
type GraphAccess = { scope?: string; refused?: () => Error; forbidden?: (said?: string) => Error }

const graphUrl = (url: string) => (url.startsWith('http') ? url : `${GRAPH}${url}`)

/** The error for Graph's refusal `answer`, with the `wait` it asked for: `forbidden` with Graph's message for a 401 or 403 when given. */
export const graphRefusal = (status: number, answer: any, forbidden?: (said?: string) => Error, wait = 0) =>
  (status === 401 || status === 403) && forbidden ? forbidden(answer.error?.message) : providerRefusal('Microsoft', status, answer, { code: answer.error?.code, wait })

/** All pages of a Graph listing from `first`, each fetched with `page(url)`, up to `most` pages: their items, and the delta link the last page returns. */
export async function graphPages(page: (url: string) => Promise<any>, first: string, most = Infinity) {
  const items: any[] = []
  let deltaLink: string | null = null
  let next: string | undefined = first
  for (let pages = 0; next && pages < most; pages++) {
    const answer = await page(next)
    items.push(...(answer.value ?? []))
    next = answer['@odata.nextLink']
    deltaLink = answer['@odata.deltaLink'] ?? deltaLink
  }
  return { items, deltaLink }
}

/** Graph's `path` for the account: for a shared mailbox, its own `users/<address>/` in place of the member's `me/`. */
export const asMailbox = (account: Pick<Account, 'via' | 'email'>, path: string) => (account.via && path.startsWith('me/') ? `${graphUser(account.email)}/${path.slice(3)}` : path)

const NO_GMAIL_SETTINGS = phrase('Google hasn’t allowed Dispatch to change this account’s Gmail settings.')
const NO_MAILBOX_SETTINGS = phrase('Microsoft hasn’t allowed Dispatch to see or change this mailbox’s settings.')
const NO_SHARED = phrase('Microsoft hasn’t allowed Dispatch to open shared mailboxes for this account.')

/**
 * Calls the Gmail API at `path` with the account's token; `body` is sent as JSON. Settings changes (`settings: true`)
 * need GMAIL_SETTINGS_SCOPE and fail with `access` set until it is granted. Returns Google's JSON.
 */
export async function gmail(account: Account, path: string, { settings = false, ...call }: Call & { settings?: boolean } = {}): Promise<any> {
  const refused = () => needsAccess('google', NO_GMAIL_SETTINGS)
  return askGoogle(account, `${GMAIL}${path}`, { ...call, name: 'Gmail', refused, ...(settings && { scope: GMAIL_SETTINGS_SCOPE }) })
}

/** The Message-ID of the Gmail message at `path` (`messages/…`), or of a thread's last one (`threads/…`); null if it can't be read. */
export async function gmailMessageId(account: Account, path: string): Promise<string | null> {
  const found = await gmail(account, `${path}?format=metadata&metadataHeaders=Message-ID`).catch(() => null)
  const headers: { name: string; value: string }[] = (found?.messages?.at(-1) ?? found)?.payload?.headers ?? []
  return headers.find((h) => h.name.toLowerCase() === 'message-id')?.value ?? null
}

/**
 * Calls Microsoft Graph at `path` with a token for MAILBOX_SCOPES or `scope`; `body` is sent as JSON along with extra
 * `headers`; `beta` uses Graph's beta API for what v1.0 lacks. Until the account (or its admin) has consented to the
 * scopes it fails with `access` set. For a shared mailbox, `me/` means the shared mailbox, requested through the account
 * it was added through with a token for its mail. Returns Graph's JSON.
 */
export async function graph(account: Account, path: string, { scope = MAILBOX_SCOPES, beta = false, ...call }: Call & { scope?: string; beta?: boolean } = {}): Promise<any> {
  const shared = Boolean(account.via)
  path = asMailbox(account, path)
  return askGraph(account, beta ? betaOf(path) : path, {
    ...call,
    scope: shared ? SHARED_READ_SCOPE : scope,
    refused: () => (shared ? needsAccess('microsoft', NO_SHARED, 'shared', account.via) : needsAccess('microsoft', NO_MAILBOX_SETTINGS)),
    // For a shared mailbox, an Exchange refusal comes from the organisation; signing in again can't change it.
    forbidden: (said) => (shared ? new Error(t('Your organisation hasn’t given you access to {address}.', { address: account.email })) : needsAccess('microsoft', said ?? NO_MAILBOX_SETTINGS)),
  })
}
