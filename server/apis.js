import { MAILBOX_SCOPES } from './graph.js'
import { accessToken, GMAIL_SETTINGS_SCOPE, hasScope } from './oauth.js'

// Google's and Microsoft's own APIs, for what IMAP has no command for: the mailbox's settings, Gmail's labels and send-as addresses.
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me/'
const GRAPH = 'https://graph.microsoft.com/v1.0/'

/**
 * An error for what the provider hasn't allowed the account, which the UI answers by offering to sign in again for
 * `permission` (see oauth.js): an account added before Dispatch asked for it, or one whose owner or admin left it out.
 */
export const needsAccess = (provider, message, permission = 'settings') => Object.assign(new Error(message), { access: provider, permission })

const NO_GMAIL_SETTINGS = 'Google hasn’t allowed Dispatch to change this account’s Gmail settings.'
const NO_MAILBOX_SETTINGS = 'Microsoft hasn’t allowed Dispatch to see or change this mailbox’s settings.'

/**
 * Asks the Gmail API for `path`, with the token the account signed in with; `body` goes as JSON. Changes to settings
 * (`settings: true`) need the account to have allowed GMAIL_SETTINGS_SCOPE, and fail with `access` set until it has.
 */
export async function gmail(account, path, { method = 'GET', body, settings = false } = {}) {
  if (settings && !(await hasScope(account, GMAIL_SETTINGS_SCOPE))) throw needsAccess('google', NO_GMAIL_SETTINGS)
  const response = await fetch(`${GMAIL}${path}`, {
    method,
    headers: { authorization: `Bearer ${await accessToken(account)}`, ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  })
  if (response.status === 204) return null
  const answer = await response.json().catch(() => ({}))
  if (response.ok) return answer
  if (answer.error?.details?.some((d) => d.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT')) throw needsAccess('google', NO_GMAIL_SETTINGS)
  throw new Error(answer.error?.message ?? `Gmail answered ${response.status}.`)
}

/**
 * Asks Microsoft Graph for `path`, with a token for MAILBOX_SCOPES; `body` goes as JSON. Until the account has consented
 * to those scopes, or its admin has, it fails with `access` set.
 */
export async function graph(account, path, { method = 'GET', body } = {}) {
  const token = await accessToken(account, MAILBOX_SCOPES).catch((error) => {
    // AADSTS65001: nobody has consented to the scopes yet; others, such as AADSTS90094, that only an admin may.
    throw /AADSTS\d+/.test(error.message) ? needsAccess('microsoft', NO_MAILBOX_SETTINGS) : error
  })
  const response = await fetch(`${GRAPH}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  })
  if (response.status === 204) return null
  const answer = await response.json().catch(() => ({}))
  if (response.ok) return answer
  if (response.status === 403) throw needsAccess('microsoft', answer.error?.message ?? NO_MAILBOX_SETTINGS)
  throw new Error(answer.error?.message ?? `Microsoft answered ${response.status}.`)
}
