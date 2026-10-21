import { createHash, randomBytes } from 'node:crypto'
import { getSecret, listAccounts, oauthClients, saveAccount, setSecret } from './accounts.js'
import { googleServers, microsoftServers } from './discover.js'
import { GRAPH_SEND_SCOPE, MAILBOX_SCOPES } from './graph.js'
import * as log from './log.js'

// Changing Gmail's settings (auto-reply, filters, signatures) takes a scope of its own; reading them, the mail scope does.
export const GMAIL_SETTINGS_SCOPE = 'https://www.googleapis.com/auth/gmail.settings.basic'

const PROVIDERS = {
  google: {
    title: 'Google',
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    // Contacts, read only, are for their pictures (see pictures.js); mail works without them, if someone unticks them.
    scope: 'openid email profile https://mail.google.com/ https://www.googleapis.com/auth/contacts.readonly https://www.googleapis.com/auth/contacts.other.readonly',
    params: { access_type: 'offline', prompt: 'consent' },
    // Mailbox settings are asked for apart, when they are first changed, so signing in for mail never waits on them.
    settings: { scope: GMAIL_SETTINGS_SCOPE, params: { include_granted_scopes: 'true' } },
    // Google's desktop clients redirect to the loopback IP; Microsoft's to http://localhost.
    host: '127.0.0.1',
  },
  microsoft: {
    title: 'Microsoft',
    authorize: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scope: 'openid email profile offline_access https://outlook.office.com/IMAP.AccessAsUser.All',
    // Sending goes through Graph, so mailboxes need no SMTP AUTH. One sign-in consents to both; the refresh token gets a token for each.
    alsoConsent: GRAPH_SEND_SCOPE,
    params: { prompt: 'select_account' },
    settings: { alsoConsent: MAILBOX_SCOPES },
    host: 'localhost',
  },
}

const signIns = new Map() // state → { provider, verifier, redirectUri, status, error, accountId }
const accessTokens = new Map() // account id and scope → { token, expires, scope }
const tokenKey = (account, scope = '') => `${account.id} ${scope}`

function registration(provider) {
  const client = oauthClients()[provider]
  if (!client?.clientId) throw new Error(`${PROVIDERS[provider].title} sign-in is not set up yet; the README says how.`)
  return client
}

/**
 * The provider's sign-in page for this sign-in, which redirects back to this server on `port`. With `settings`, it asks
 * for access to the mailbox's settings as well, besides what the account has already.
 */
export function startSignIn(provider, loginHint, port, { settings = false } = {}) {
  const { authorize, host } = PROVIDERS[provider]
  const extra = (settings && PROVIDERS[provider].settings) || {}
  const scope = [PROVIDERS[provider].scope, extra.scope].filter(Boolean).join(' ')
  const alsoConsent = [PROVIDERS[provider].alsoConsent, extra.alsoConsent].filter(Boolean).join(' ')
  const params = { ...PROVIDERS[provider].params, ...extra.params }
  const state = randomBytes(16).toString('base64url')
  const verifier = randomBytes(32).toString('base64url')
  const redirectUri = `http://${host}:${port}/oauth/callback`
  const url = new URL(authorize)
  url.search = new URLSearchParams({
    client_id: registration(provider).clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: alsoConsent ? `${scope} ${alsoConsent}` : scope,
    state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    ...(loginHint && { login_hint: loginHint }),
    ...params,
  })
  signIns.set(state, { provider, verifier, redirectUri, status: 'waiting' })
  return { state, url: url.toString() }
}

export const signInStatus = (state) => signIns.get(state) ?? { status: 'unknown' }

/** Redeems the code the provider redirected back with and saves the account it signs in to. */
export async function finishSignIn({ state, code, error, error_description }) {
  const signIn = signIns.get(state)
  if (!signIn) throw new Error('This sign-in has expired. Start it again in Dispatch.')
  try {
    // access_denied means nobody approved the access: the person cancelled, or an admin's approval is still pending.
    if (error === 'access_denied') {
      throw new Error(`${PROVIDERS[signIn.provider].title} hasn't given Dispatch access. If you asked your admin to approve Dispatch, sign in again once you get the email saying it's approved.`)
    }
    if (error) throw new Error(error_description || error)
    const tokens = await redeem(signIn.provider, {
      grant_type: 'authorization_code',
      code,
      redirect_uri: signIn.redirectUri,
      code_verifier: signIn.verifier,
    })
    const claims = JSON.parse(Buffer.from(tokens.id_token.split('.')[1], 'base64url'))
    const email = (claims.email ?? claims.preferred_username).toLowerCase()
    const servers = signIn.provider === 'google' ? googleServers() : microsoftServers(email)
    // Signing in again keeps the name the account had, which may have been changed in Dispatch.
    const name = listAccounts().find((a) => a.email === email)?.name || claims.name || ''
    const account = saveAccount({ ...servers, kind: signIn.provider, name, email, username: email })
    setSecret(account.id, tokens.refresh_token)
    accessTokens.set(tokenKey(account), { token: tokens.access_token, expires: Date.now() + tokens.expires_in * 1000, scope: tokens.scope })
    Object.assign(signIn, { status: 'done', accountId: account.id })
    log.info('oauth: signed in', { account: account.id, provider: signIn.provider })
  } catch (e) {
    Object.assign(signIn, { status: 'failed', error: e.message })
    log.warn('oauth: sign-in failed', { provider: signIn.provider, error: e })
    throw e
  }
}

/** An access token for the account's mail servers, or with `scope` for another API its sign-in consented to. */
export async function accessToken(account, scope) {
  const cached = accessTokens.get(tokenKey(account, scope))
  if (cached && cached.expires > Date.now() + 60_000) return cached.token
  const tokens = await redeem(account.kind, { grant_type: 'refresh_token', refresh_token: getSecret(account.id), ...(scope && { scope }) }).catch((error) => {
    log.warn('oauth: could not refresh an access token', { account: account.id, provider: account.kind, for: scope ?? 'mail', error })
    throw error
  })
  // Microsoft rotates refresh tokens; the newest replaces the stored one.
  if (tokens.refresh_token) setSecret(account.id, tokens.refresh_token)
  accessTokens.set(tokenKey(account, scope), { token: tokens.access_token, expires: Date.now() + tokens.expires_in * 1000, scope: tokens.scope })
  log.info('oauth: refreshed an access token', { account: account.id, for: scope ?? 'mail', rotated: Boolean(tokens.refresh_token) })
  return tokens.access_token
}

/** Whether Google has granted the account `scope`, as its latest access token says; Google lists them all with each. */
export async function hasScope(account, scope) {
  await accessToken(account)
  return (accessTokens.get(tokenKey(account))?.scope ?? '').split(' ').includes(scope)
}

async function redeem(provider, grant) {
  const { clientId, clientSecret } = registration(provider)
  const response = await fetch(PROVIDERS[provider].token, {
    method: 'POST',
    body: new URLSearchParams({
      client_id: clientId,
      // Google's desktop clients have a secret that is not secret; Microsoft's public clients have none.
      ...(clientSecret && { client_secret: clientSecret }),
      ...(provider === 'microsoft' && { scope: PROVIDERS.microsoft.scope }),
      ...grant,
    }),
  })
  const tokens = await response.json()
  if (!response.ok) throw new Error(tokens.error_description ?? tokens.error ?? 'The sign-in was refused.')
  return tokens
}
