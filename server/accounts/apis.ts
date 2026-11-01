import { randomUUID } from 'node:crypto'
import type { Account } from './accounts.ts'
import { MAILBOX_SCOPES, SHARED_READ_SCOPE } from './graph.ts'
import { accessToken, GMAIL_SETTINGS_SCOPE, hasScope } from './oauth.ts'
import { phrase, t } from '../words.ts'

// Google's and Microsoft's own APIs, for what IMAP has no command for: the mailbox's settings, Gmail's labels and send-as
// addresses, and Gmail's sending, over HTTPS rather than SMTP.
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me/'
const GRAPH = 'https://graph.microsoft.com/v1.0/'

/**
 * An error for what the provider hasn't allowed the account, which the UI answers by offering to sign in again for
 * `permission` (see oauth.js): an account added before Dispatch asked for it, or one whose owner or admin left it out.
 */
export const needsAccess =(provider: 'google' | 'microsoft', message: string, permission = 'settings') => Object.assign(new Error(t(message)), { access: provider, permission })

const NO_GMAIL_SETTINGS = phrase('Google hasn’t allowed Dispatch to change this account’s Gmail settings.')
const NO_MAILBOX_SETTINGS = phrase('Microsoft hasn’t allowed Dispatch to see or change this mailbox’s settings.')
const NO_SHARED = phrase('Microsoft hasn’t allowed Dispatch to open shared mailboxes for this account.')

/**
 * Asks the Gmail API for `path`, with the token the account signed in with; `body` goes as JSON. Changes to settings
 * (`settings: true`) need the account to have allowed GMAIL_SETTINGS_SCOPE, and fail with `access` set until it has.
 * Answers Google's JSON as it comes.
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
  if (answer.error?.details?.some((d: { reason?: string }) => d.reason ==='ACCESS_TOKEN_SCOPE_INSUFFICIENT')) throw needsAccess('google', NO_GMAIL_SETTINGS)
  throw new Error(answer.error?.message ?? t('{name} answered {status}.', { name: 'Gmail', status: response.status }))
}

/**
 * Gmail's thread ID of the message with the Message-ID `id`, or null where the account has no such message.
 */
async function threadOf(account: Account, id: string): Promise<string | null> {
  const q = `rfc822msgid:${id.replace(/^<|>$/g, '')}`
  const { messages } = await gmail(account, `messages?${new URLSearchParams({ q, maxResults: '1', includeSpamTrash: 'true' })}`)
  return messages?.[0]?.threadId ?? null
}

/**
 * Sends `raw` MIME from the Gmail account over HTTPS, which networks that close SMTP's ports still let through. Gmail
 * takes the recipients, Bcc included, from its headers, leaves the Bcc line out of what they get and files a copy in
 * Sent. A reply goes in with the conversation of the message it answers, `inReplyTo`, which Gmail's API needs that
 * conversation's thread ID for. The message goes as it is, up to Gmail's 35 MB, where JSON would take it in base64.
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
 * Asks Microsoft Graph for `path`, with a token for MAILBOX_SCOPES or `scope`; `body` goes as JSON, with more `headers`;
 * `beta` asks Graph's beta version, for what v1.0 lacks. Until the account has consented
 * to those scopes, or its admin has, it fails with `access` set. A shared mailbox's `me/` is the shared mailbox, asked
 * for through the account it was added through, with a token for its mail. Answers Graph's JSON as it comes.
 */
export async function graph(account: Account, path: string, { method = 'GET', body, headers, scope = MAILBOX_SCOPES, beta = false }: { method?: string; body?: any; headers?: Record<string, string>; scope?: string; beta?: boolean } = {}): Promise<any> {
  const shared = Boolean(account.via)
  const token = await accessToken(account, shared ? SHARED_READ_SCOPE : scope).catch((error: Error) => {
    // AADSTS65001: nobody has consented to the scopes yet; others, such as AADSTS90094, that only an admin may.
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
  // For a shared mailbox, Exchange refusing is the organisation's doing, which signing in again can't change.
  if (response.status === 403 && shared) throw new Error(t('Your organisation hasn’t given you access to {address}.', { address: account.email }))
  if (response.status === 403) throw needsAccess('microsoft', answer.error?.message ?? NO_MAILBOX_SETTINGS)
  throw new Error(answer.error?.message ?? t('{name} answered {status}.', { name: 'Microsoft', status: response.status }))
}

/**
 * The account's messages with the Message-ID `messageId`, in the folder `folder` (a Graph ID or well-known name such as
 * `junkemail`) or in any, with the fields `select`; more `options` go to graph().
 */
export async function graphMessages(account: Account, messageId: string, { folder, select = 'id', ...options }: { folder?: string; select?: string } & Parameters<typeof graph>[2] = {}) {
  const filter = `internetMessageId eq '${`<${messageId.replace(/^<|>$/g, '')}>`.replace(/'/g, "''")}'`
  const found = await graph(account, `me/${folder ? `mailFolders/${folder}/` : ''}messages?$filter=${encodeURIComponent(filter)}&$select=${select}`, options)
  return found?.value ?? []
}

const FOLDERS_TTL = 10 * 60_000
// Graph's names for the folders Exchange makes in every mailbox, which no one can delete or rename, and that IMAP lists
// under the names they got in the mailbox's language.
const BUILT_IN = ['inbox', 'drafts', 'sentitems', 'deleteditems', 'junkemail', 'archive', 'outbox', 'conversationhistory', 'syncissues', 'conflicts', 'localfailures', 'serverfailures']
export type GraphFolders = { byPath: Map<string, string>; byId: Map<string, string>; builtIn: Map<string, string>; archive: string | null; at: number }
const graphFolderCache: Map<string, GraphFolders> = new Map() // account id → { byPath, byId, at }

/**
 * Graph's folder IDs by the folder paths IMAP gives the folders, and the other way round, and which are Outlook's own
 * (`builtIn`, ID → Graph's name for it). Graph lists only mail folders,
 * where Outlook's IMAP also lists the mailbox's calendars, contacts, tasks and notes. `fresh` asks again rather than
 * answering from the last ten minutes.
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
      for (const f of page.value ?? []) {
        // Outlook's IMAP names the inbox INBOX, and the folders in it after it or after its own name.
        const own = f.id === inbox.id ? ['INBOX'] : parentPaths.map((p) => (p ? `${p}/${f.displayName}` : f.displayName))
        own.forEach((p) => byPath.set(p.toLowerCase(), f.id))
        byId.set(f.id, own[0])
        if (f.childFolderCount) await walk(`me/mailFolders/${f.id}/childFolders`, f.id === inbox.id ? ['INBOX', f.displayName] : own)
      }
      next = page['@odata.nextLink']
    }
  }
  await walk('me/mailFolders', [''])
  // Outlook's own folders, by their IDs; a mailbox may not have each.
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

/**
 * Forgets an account's folders as Graph listed them, as after they changed.
 */
export const forgetGraphFolders = (accountId: string) => graphFolderCache.delete(accountId)
