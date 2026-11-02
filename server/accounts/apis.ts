import { randomUUID } from 'node:crypto'
import type { Account } from './accounts.ts'
import { MAILBOX_SCOPES, SHARED_READ_SCOPE } from './graph.ts'
import { accessToken, GMAIL_SETTINGS_SCOPE, hasScope } from './oauth.ts'
import { phrase, t } from '../words.ts'

// Google's and Microsoft's own APIs, for what IMAP has no command for: mailbox settings, Gmail labels and send-as
// addresses, and Gmail sending (over HTTPS rather than SMTP).
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me/'
const GRAPH = 'https://graph.microsoft.com/v1.0/'

/**
 * An error for something the provider hasn't allowed the account; the UI offers to sign in again for `permission`
 * (oauth.ts). Happens for an account added before Dispatch asked for it, or one whose owner or admin left it out.
 */
export const needsAccess =(provider: 'google' | 'microsoft', message: string, permission = 'settings') => Object.assign(new Error(t(message)), { access: provider, permission })

const NO_GMAIL_SETTINGS = phrase('Google hasn’t allowed Dispatch to change this account’s Gmail settings.')
const NO_MAILBOX_SETTINGS = phrase('Microsoft hasn’t allowed Dispatch to see or change this mailbox’s settings.')
const NO_SHARED = phrase('Microsoft hasn’t allowed Dispatch to open shared mailboxes for this account.')

/**
 * Calls the Gmail API at `path` with the account's token; `body` is sent as JSON. Settings changes (`settings: true`)
 * need GMAIL_SETTINGS_SCOPE and fail with `access` set until it is granted. Returns Google's JSON.
 */
export async function gmail(account: Account, path: string, { method = 'GET', body, settings = false }: { method?: string; body?: any; settings?: boolean } = {}): Promise<any> {
  if (settings && !(await hasScope(account, GMAIL_SETTINGS_SCOPE))) throw needsAccess('google', NO_GMAIL_SETTINGS)
  const response = await fetch(`${GMAIL}${path}`, {
    method,
    headers: { authorization: `Bearer ${await accessToken(account)}`, ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  })
  if (response.status === 204) return null
  const answer = await response.json().catch(() => ({}))
  if (response.ok) return answer
  if (answer.error?.details?.some((detail: { reason?: string }) => detail.reason ==='ACCESS_TOKEN_SCOPE_INSUFFICIENT')) throw needsAccess('google', NO_GMAIL_SETTINGS)
  throw new Error(answer.error?.message ?? t('{name} answered {status}.', { name: 'Gmail', status: response.status }))
}

/** Gmail's thread ID for the message with Message-ID `id`; null if the account has no such message. */
async function threadOf(account: Account, id: string): Promise<string | null> {
  const q = `rfc822msgid:${id.replace(/^<|>$/g, '')}`
  const { messages } = await gmail(account, `messages?${new URLSearchParams({ q, maxResults: '1', includeSpamTrash: 'true' })}`)
  return messages?.[0]?.threadId ?? null
}

/**
 * Sends `raw` MIME from the Gmail account over HTTPS, which works on networks that block SMTP ports. Gmail reads the
 * recipients (Bcc included) from the headers, strips the Bcc line from delivered copies and files a copy in Sent. A reply
 * (`inReplyTo`) joins the original's conversation, which requires its thread ID. The message is sent as multipart raw
 * MIME, up to Gmail's 35 MB; a JSON body would need base64.
 */
export async function sendGmail(account: Account, raw: Buffer, { inReplyTo }: { inReplyTo?: string } = {}) {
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
  if (response.ok) return
  const answer = await response.json().catch(() => ({}))
  throw new Error(answer.error?.message ?? t('{name} refused the message ({status}).', { name: 'Gmail', status: response.status }))
}

/**
 * Calls Microsoft Graph at `path` with a token for MAILBOX_SCOPES or `scope`; `body` is sent as JSON along with extra
 * `headers`; `beta` uses Graph's beta API for what v1.0 lacks. Until the account (or its admin) has consented to the
 * scopes it fails with `access` set. For a shared mailbox, `me/` means the shared mailbox, requested through the account
 * it was added through with a token for its mail. Returns Graph's JSON.
 */
export async function graph(account: Account, path: string, { method = 'GET', body, headers, scope = MAILBOX_SCOPES, beta = false }: { method?: string; body?: any; headers?: Record<string, string>; scope?: string; beta?: boolean } = {}): Promise<any> {
  const shared = Boolean(account.via)
  const token = await accessToken(account, shared ? SHARED_READ_SCOPE : scope).catch((error: Error) => {
    // AADSTS65001: no one has consented to the scopes yet; others, such as AADSTS90094, mean only an admin can.
    throw /AADSTS\d+/.test(error.message) ? (shared ? needsAccess('microsoft', NO_SHARED, 'shared') : needsAccess('microsoft', NO_MAILBOX_SETTINGS)) : error
  })
  if (shared) path = path.replace(/^me\//, `users/${encodeURIComponent(account.email).replace('%40', '@')}/`)
  const response = await fetch(`${beta ? GRAPH.replace('/v1.0/', '/beta/') : GRAPH}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body && { 'content-type': 'application/json' }), ...headers },
    body: body && JSON.stringify(body),
  })
  if (response.status === 204) return null
  const answer = await response.json().catch(() => ({}))
  if (response.ok) return answer
  // For a shared mailbox, an Exchange refusal comes from the organisation; signing in again can't change it.
  if (response.status === 403 && shared) throw new Error(t('Your organisation hasn’t given you access to {address}.', { address: account.email }))
  if (response.status === 403) throw needsAccess('microsoft', answer.error?.message ?? NO_MAILBOX_SETTINGS)
  throw new Error(answer.error?.message ?? t('{name} answered {status}.', { name: 'Microsoft', status: response.status }))
}

/** The account's messages with Message-ID `messageId`, in `folder` (a Graph ID or well-known name such as `junkemail`) or anywhere, with the fields in `select`; other `options` go to graph(). */
export async function graphMessages(account: Account, messageId: string, { folder, select = 'id', ...options }: { folder?: string; select?: string } & Parameters<typeof graph>[2] = {}) {
  const filter = `internetMessageId eq '${`<${messageId.replace(/^<|>$/g, '')}>`.replace(/'/g, "''")}'`
  const found = await graph(account, `me/${folder ? `mailFolders/${folder}/` : ''}messages?$filter=${encodeURIComponent(filter)}&$select=${select}`, options)
  return found?.value ?? []
}

const FOLDERS_TTL = 10 * 60_000
// Graph's names for the folders Exchange creates in every mailbox; they can't be deleted or renamed, and IMAP lists them
// under their localized names.
const BUILT_IN = ['inbox', 'drafts', 'sentitems', 'deleteditems', 'junkemail', 'archive', 'outbox', 'conversationhistory', 'syncissues', 'conflicts', 'localfailures', 'serverfailures']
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
    let next = `${path}?$top=250&$select=id,displayName,childFolderCount`
    while (next) {
      const page = await graph(account, next.replace('https://graph.microsoft.com/v1.0/', ''))
      for (const mailFolder of page.value ?? []) {
        // Outlook's IMAP names the inbox INBOX, and its subfolders either under INBOX or under the inbox's own name.
        const own = mailFolder.id === inbox.id ? ['INBOX'] : parentPaths.map((parent) => (parent ? `${parent}/${mailFolder.displayName}` : mailFolder.displayName))
        own.forEach((path) => byPath.set(path.toLowerCase(), mailFolder.id))
        byId.set(mailFolder.id, own[0])
        if (mailFolder.childFolderCount) await walk(`me/mailFolders/${mailFolder.id}/childFolders`, mailFolder.id === inbox.id ? ['INBOX', mailFolder.displayName] : own)
      }
      next = page['@odata.nextLink']
    }
  }
  await walk('me/mailFolders', [''])
  // Outlook's built-in folders by ID; a mailbox may lack some.
  const builtIn: Map<string, string> = new Map()
  await Promise.all(
    BUILT_IN.map(async (name) => {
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
