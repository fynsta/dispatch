import type { Account } from './accounts.ts'
import { betaOf, GRAPH, graphUser, MAILBOX_SCOPES, notConsented, SHARED_READ_SCOPE } from './graph.ts'
import { accessToken, hasScope } from './oauth.ts'
import { GMAIL_SETTINGS_SCOPE } from './google.ts'
import { fetchFrom, retryAfter } from '../net/reach.ts'
import { t } from '../text/words.ts'
import { refusal } from '../refusal.ts'
import { phrase } from '../text/i18n.ts'

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me/'

export const needsAccess = (provider: 'google' | 'microsoft', message: string, permission = 'settings', accountId?: string) =>
  Object.assign(new Error(t(message)), { access: provider, permission, ...(accountId && { accountId }) })

type Asker = Pick<Account, 'id' | 'kind' | 'via'>

export type Call = { method?: string; params?: Record<string, unknown>; body?: any; headers?: Record<string, string>; absent?: number[] }

export const ifMatch = (etag: string | null | undefined, call: Call = {}): Call => (etag ? { ...call, headers: { ...call.headers, 'if-match': etag } } : call)

export type Refusal = Error & { status: number; code?: string; reasons?: string[] }

export type Bytes = { type: string; data: Buffer }

function request(name: string, url: string, token: string, { method = 'GET', params, headers }: Call, sent?: { type: string; data: string | Buffer }) {
  const target = new URL(url)
  for (const [key, value] of Object.entries(params ?? {})) if (value != null) target.searchParams.set(key, String(value))
  return fetchFrom(name, target.href, { method, headers: { authorization: `Bearer ${token}`, ...(sent && { 'content-type': sent.type }), ...headers }, body: sent?.data as BodyInit | undefined })
}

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

const SCOPE_MISSING = ['ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'insufficientPermissions']

export const lacksScope = (error: unknown) => Boolean((error as Partial<Refusal>).reasons?.some((reason) => SCOPE_MISSING.includes(reason)))

export async function askGoogle(account: Asker, url: string, { name, scope, refused, ...call }: Call & { name: string } & ({ scope: string; refused: () => Error } | { scope?: undefined; refused?: () => Error })): Promise<any> {
  if (scope && !(await hasScope(account, scope))) throw refused()
  const { ok, status, answer, wait } = await answerOf(name, url, await accessToken(account), call)
  if (ok) return answer
  const failed = googleRefusal(name, status, answer, wait)
  throw refused && lacksScope(failed) ? refused() : failed
}

export const googleRefusal = (name: string, status: number, answer: any, wait = 0) =>
  providerRefusal(name, status, answer, { wait, reasons: [...(answer.error?.details ?? []), ...(answer.error?.errors ?? [])].map((detail: { reason?: string }) => detail.reason ?? '') })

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

export const graphToken = (account: Asker, scope?: string, refused?: () => Error) =>
  accessToken(account, scope).catch((error) => {
    throw refused && notConsented(error) ? refused() : error
  })

export async function askGraph(account: Asker, url: string, { scope, refused, forbidden = refused, ...call }: Call & GraphAccess = {}): Promise<any> {
  const { ok, status, answer, wait } = await answerOf('Microsoft', graphUrl(url), await graphToken(account, scope, refused), call)
  if (ok) return answer
  throw graphRefusal(status, answer, forbidden, wait)
}

export async function graphBytes(account: Asker, url: string, { scope, refused, forbidden = refused, bytes, absent = [], ...call }: Omit<Call, 'body'> & GraphAccess & { bytes?: Bytes } = {}): Promise<Bytes | undefined> {
  const response = await request('Microsoft', graphUrl(url), await graphToken(account, scope, refused), call, bytes)
  if (absent.includes(response.status)) return
  if (!response.ok) throw graphRefusal(response.status, await response.json().catch(() => ({})), forbidden, retryAfter(response.headers))
  return { type: response.headers.get('content-type') ?? 'application/octet-stream', data: Buffer.from(await response.arrayBuffer()) }
}

type GraphAccess = { scope?: string; refused?: () => Error; forbidden?: (said?: string) => Error }

const graphUrl = (url: string) => (url.startsWith('http') ? url : `${GRAPH}${url}`)

export const graphRefusal = (status: number, answer: any, forbidden?: (said?: string) => Error, wait = 0) =>
  (status === 401 || status === 403) && forbidden ? forbidden(answer.error?.message) : providerRefusal('Microsoft', status, answer, { code: answer.error?.code, wait })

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

export const asMailbox = (account: Pick<Account, 'via' | 'email'>, path: string) => (account.via && path.startsWith('me/') ? `${graphUser(account.email)}/${path.slice(3)}` : path)

const NO_GMAIL_SETTINGS = phrase('Google hasn’t allowed Dispatch to change this account’s Gmail settings.')
const NO_MAILBOX_SETTINGS = phrase('Microsoft hasn’t allowed Dispatch to see or change this mailbox’s settings.')
const NO_SHARED = phrase('Microsoft hasn’t allowed Dispatch to open shared mailboxes for this account.')

export async function gmail(account: Account, path: string, { settings = false, ...call }: Call & { settings?: boolean } = {}): Promise<any> {
  const refused = () => needsAccess('google', NO_GMAIL_SETTINGS)
  return askGoogle(account, `${GMAIL}${path}`, { ...call, name: 'Gmail', refused, ...(settings && { scope: GMAIL_SETTINGS_SCOPE }) })
}

export async function gmailMessageId(account: Account, path: string): Promise<string | null> {
  const found = await gmail(account, `${path}?format=metadata&metadataHeaders=Message-ID`).catch(() => null)
  const headers: { name: string; value: string }[] = (found?.messages?.at(-1) ?? found)?.payload?.headers ?? []
  return headers.find((h) => h.name.toLowerCase() === 'message-id')?.value ?? null
}

export async function graph(account: Account, path: string, { scope = MAILBOX_SCOPES, beta = false, ...call }: Call & { scope?: string; beta?: boolean } = {}): Promise<any> {
  const shared = Boolean(account.via)
  path = asMailbox(account, path)
  return askGraph(account, beta ? betaOf(path) : path, {
    ...call,
    scope: shared ? SHARED_READ_SCOPE : scope,
    refused: () => (shared ? needsAccess('microsoft', NO_SHARED, 'shared', account.via) : needsAccess('microsoft', NO_MAILBOX_SETTINGS)),
    forbidden: (said) => (shared ? new Error(t('Your organization hasn’t given you access to {address}.', { address: account.email })) : needsAccess('microsoft', said ?? NO_MAILBOX_SETTINGS)),
  })
}
