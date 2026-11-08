import { randomUUID } from 'node:crypto'
import type { Account } from './accounts.ts'
import { betaOf, GRAPH, graphUser, MAILBOX_SCOPES, notConsented, SHARED_READ_SCOPE } from './graph.ts'
import { OUTLOOK_ROLES } from '../mail/foldernames.ts'
import { accessToken, GMAIL_SETTINGS_SCOPE, hasScope } from './oauth.ts'
import { notReached } from '../net/reach.ts'
import { t } from '../text/words.ts'
import { phrase } from '../text/i18n.ts'

// Google's and Microsoft's own APIs: every request to them, and for mail what IMAP has no command for: mailbox settings,
// Gmail labels and send-as addresses, and Gmail sending (over HTTPS rather than SMTP).
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me/'
const TIMEOUT = 30_000

/**
 * An error for something the provider hasn't allowed the account; the UI offers to sign in again for `permission`
 * (oauth.ts). Happens for an account added before Dispatch asked for it, or one whose owner or admin left it out.
 */
export const needsAccess =(provider: 'google' | 'microsoft', message: string, permission = 'settings') => Object.assign(new Error(t(message)), { access: provider, permission })

type Asker = Pick<Account, 'id' | 'kind' | 'via'>

/**
 * A request to Google or Graph: `params` are added to the URL, null ones skipped; `body` is sent as JSON; statuses in
 * `absent` return undefined, meaning nothing is there.
 */
export type Call = { method?: string; params?: Record<string, unknown>; body?: any; headers?: Record<string, string>; absent?: number[] }

/** A refusal from Google or Graph: its `status`, Graph's error `code`, and Google's `reasons`. */
export type Refusal = Error & { status: number; code?: string; reasons?: string[] }

/** Bytes sent or answered, such as a picture. */
export type Bytes = { type: string; data: Buffer }

/** Requests `url` with `token`, giving up after 30 seconds, sending `sent` as the body. */
function request(name: string, url: string, token: string, { method = 'GET', params, headers }: Call, sent?: { type: string; data: string | Buffer }) {
  const target = new URL(url)
  for (const [key, value] of Object.entries(params ?? {})) if (value != null) target.searchParams.set(key, String(value))
  return fetch(target.href, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(sent && { 'content-type': sent.type }), ...headers },
    body: sent?.data as BodyInit | undefined,
    signal: AbortSignal.timeout(TIMEOUT),
  }).catch(notReached(name))
}

/** Requests `url` with `token` and reads the JSON answer. A DELETE of something already gone (404, 410) counts as done. */
async function answerOf(name: string, url: string, token: string, call: Call) {
  const { method = 'GET', body, absent = [] } = call
  const response = await request(name, url, token, call, body && { type: 'application/json', data: JSON.stringify(body) })
  const { status } = response
  if (absent.includes(status)) return { ok: true, status, answer: undefined }
  const answer = status === 202 || status === 204 ? {} : await response.json().catch(() => ({}))
  if (method === 'DELETE' && (status === 404 || status === 410)) return { ok: true, status, answer: {} }
  return { ok: response.ok, status, answer }
}

const refusal = (name: string, status: number, answer: any, more: { code?: string; reasons?: string[] }): Refusal =>
  Object.assign(new Error(answer.error?.message ?? t('{name} answered {status}.', { name, status })), { status, ...more })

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
  const { ok, status, answer } = await answerOf(name, url, await accessToken(account), call)
  if (ok) return answer
  const failed = refusal(name, status, answer, { reasons: [...(answer.error?.details ?? []), ...(answer.error?.errors ?? [])].map((detail: { reason?: string }) => detail.reason ?? '') })
  throw refused && lacksScope(failed) ? refused() : failed
}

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
  const { ok, status, answer } = await answerOf('Microsoft', graphUrl(url), await graphToken(account, scope, refused), call)
  if (ok) return answer
  throw graphRefusal(status, answer, forbidden)
}

/**
 * Asks Graph at `url` as askGraph does, sending `bytes` as the body when given, and returns the answer's bytes, such as a
 * picture; undefined for a status in `absent`.
 */
export async function graphBytes(account: Asker, url: string, { scope, refused, forbidden = refused, bytes, absent = [], ...call }: Omit<Call, 'body'> & GraphAccess & { bytes?: Bytes } = {}): Promise<Bytes | undefined> {
  const response = await request('Microsoft', graphUrl(url), await graphToken(account, scope, refused), call, bytes)
  if (absent.includes(response.status)) return
  if (!response.ok) throw graphRefusal(response.status, await response.json().catch(() => ({})), forbidden)
  return { type: response.headers.get('content-type') ?? 'application/octet-stream', data: Buffer.from(await response.arrayBuffer()) }
}

/** The token Graph is asked with, and the errors for an account that hasn't allowed it (see askGraph). */
type GraphAccess = { scope?: string; refused?: () => Error; forbidden?: (said?: string) => Error }

const graphUrl = (url: string) => (url.startsWith('http') ? url : `${GRAPH}${url}`)

const graphRefusal = (status: number, answer: any, forbidden?: (said?: string) => Error) =>
  (status === 401 || status === 403) && forbidden ? forbidden(answer.error?.message) : refusal('Microsoft', status, answer, { code: answer.error?.code })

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

/** Gmail's thread ID for the message with Message-ID `id`; null if the account has no such message. */
async function threadOf(account: Account, id: string): Promise<string | null> {
  const q = `rfc822msgid:${id.replace(/^<|>$/g, '')}`
  const { messages } = await gmail(account, `messages?${new URLSearchParams({ q, maxResults: '1', includeSpamTrash: 'true' })}`)
  return messages?.[0]?.threadId ?? null
}

/** The Message-ID of the account's Gmail message `id`; undefined if it can't be read. */
async function messageIdOf(account: Account, id: string): Promise<string | undefined> {
  const found = await gmail(account, `messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Message-ID`).catch(() => null)
  return found?.payload?.headers?.find((header: { name: string }) => header.name.toLowerCase() === 'message-id')?.value
}

/**
 * Sends `raw` MIME from the Gmail account over HTTPS, which works on networks that block SMTP ports. Gmail reads the
 * recipients (Bcc included) from the headers, strips the Bcc line from delivered copies and files a copy in Sent. A reply
 * (`inReplyTo`) joins the original's conversation, which requires its thread ID. The message is sent as multipart raw
 * MIME, up to Gmail's 35 MB; a JSON body would need base64. Gmail replaces the message's Message-ID with one of its
 * own, which this resolves to, or to undefined when it can't be read.
 */
export async function sendGmail(account: Account, raw: Buffer, { inReplyTo }: { inReplyTo?: string } = {}): Promise<string | undefined> {
  const threadId = inReplyTo ? await threadOf(account, inReplyTo).catch(() => null) : null
  const boundary = `dispatch-${randomUUID()}`
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(threadId ? { threadId } : {})}\r\n--${boundary}\r\nContent-Type: message/rfc822\r\n\r\n`),
    raw,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  const response = await fetch(`${GMAIL.replace('/gmail/', '/upload/gmail/')}messages/send?uploadType=multipart`, {
    method: 'POST',
    headers: { authorization: `Bearer ${await accessToken(account)}`, 'content-type': `multipart/related; boundary=${boundary}` },
    body,
  })
  const answer = await response.json().catch(() => ({}))
  if (response.ok) return answer.id ? messageIdOf(account, answer.id) : undefined
  throw new Error(answer.error?.message ?? t('{name} refused the message ({status}).', { name: 'Gmail', status: response.status }))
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
    refused: () => (shared ? needsAccess('microsoft', NO_SHARED, 'shared') : needsAccess('microsoft', NO_MAILBOX_SETTINGS)),
    // For a shared mailbox, an Exchange refusal comes from the organisation; signing in again can't change it.
    forbidden: (said) => (shared ? new Error(t('Your organisation hasn’t given you access to {address}.', { address: account.email })) : needsAccess('microsoft', said ?? NO_MAILBOX_SETTINGS)),
  })
}

/** The account's messages with Message-ID `messageId`, in `folder` (a Graph ID or well-known name such as `junkemail`) or anywhere, with the fields in `select`; other `options` go to graph(). */
export async function graphMessages(account: Account, messageId: string, { folder, select = 'id', ...options }: { folder?: string; select?: string } & Parameters<typeof graph>[2] = {}) {
  const filter = `internetMessageId eq '${`<${messageId.replace(/^<|>$/g, '')}>`.replace(/'/g, "''")}'`
  const found = await graph(account, `me/${folder ? `mailFolders/${folder}/` : ''}messages?$filter=${encodeURIComponent(filter)}&$select=${select}`, options)
  return found?.value ?? []
}

const FOLDERS_TTL = 10 * 60_000
export type GraphFolders = { byPath: Map<string, string>; byId: Map<string, string>; builtIn: Map<string, string>; archive: string | null; at: number }
const graphFolderCache: Map<string, GraphFolders> = new Map() // account id → { byPath, byId, at }

/**
 * Graph folder IDs by IMAP folder path, and the reverse, plus Outlook's built-in folders (`builtIn`: ID to Graph's
 * name). Graph lists only mail folders, whereas Outlook's IMAP also lists the mailbox's calendars, contacts, tasks and
 * notes. `fresh` bypasses the ten-minute cache.
 */
export async function graphFolders(account: Account, { fresh = false } = {}): Promise<GraphFolders> {
  const known = graphFolderCache.get(account.id)
  if (!fresh && known && known.at > Date.now() - FOLDERS_TTL) return known
  const byPath: Map<string, string> = new Map()
  const byId: Map<string, string> = new Map()
  const inbox = await graph(account, 'me/mailFolders/inbox?$select=id')
  const walk = async (path: string, parentPaths: string[]): Promise<void> => {
    const { items } = await graphPages((url) => graph(account, url), `${path}?$top=250&$select=id,displayName,childFolderCount`)
    for (const mailFolder of items) {
      // Outlook's IMAP names the inbox INBOX, and its subfolders either under INBOX or under the inbox's own name.
      const own = mailFolder.id === inbox.id ? ['INBOX'] : parentPaths.map((parent) => (parent ? `${parent}/${mailFolder.displayName}` : mailFolder.displayName))
      own.forEach((path) => byPath.set(path.toLowerCase(), mailFolder.id))
      byId.set(mailFolder.id, own[0])
      if (mailFolder.childFolderCount) await walk(`me/mailFolders/${mailFolder.id}/childFolders`, mailFolder.id === inbox.id ? ['INBOX', mailFolder.displayName] : own)
    }
  }
  await walk('me/mailFolders', [''])
  // Outlook's built-in folders by ID; a mailbox may lack some.
  const builtIn: Map<string, string> = new Map()
  await Promise.all(
    Object.keys(OUTLOOK_ROLES).map(async (name) => {
      const folder = await graph(account, `me/mailFolders/${name}?$select=id`).catch(() => null)
      if (folder) builtIn.set(folder.id, name)
    }),
  )
  const archive = [...builtIn].find(([, name]) => name === 'archive')?.[0] ?? null
  const found = { byPath, byId, builtIn, archive, at: Date.now() }
  graphFolderCache.set(account.id, found)
  return found
}

/** Drops the cached Graph folder listing, e.g. after folders changed. */
export const forgetGraphFolders = (accountId: string) => graphFolderCache.delete(accountId)
