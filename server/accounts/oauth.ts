import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readData, writeData } from '../files.ts'
import { getAccount, listAccounts, saveAccountWithSecret, type Account } from './accounts.ts'
import { getSecret, setSecret } from '../secrets.ts'
import { onForget } from '../forget.ts'
import { handOver } from '../link.ts'
import { googleServers, isPersonalMicrosoft, microsoftServers } from './discover.ts'
import { CALENDAR_SCOPE, CONTACTS_SCOPE, CONTACTS_WRITE_SCOPE, FILES_SCOPE, GRAPH_SEND_SCOPE, MAIL_WRITE_SCOPE, MAILBOX_SCOPES, GROUP_MEMBERS_SCOPES, notConsented, PEOPLE_SCOPE, PHOTO_SCOPE, PROFILE_SCOPE, SHARED_CALENDAR_SCOPE, SHARED_READ_SCOPE, SHARED_SEND_SCOPE, TASKS_SCOPE, UPLOAD_SCOPE } from './graph.ts'
import * as log from '../log.ts'
import { expiring } from '../expiring.ts'
import { t } from '../text/words.ts'
import { phrase } from '../text/i18n.ts'
import { fetchFrom } from '../net/reach.ts'
import { refusal } from '../refusal.ts'
import type { Permission as ApiPermission, SignIn as ApiSignIn } from '../api/accounts.ts'
import { GMAIL_SCOPE, GMAIL_SETTINGS_SCOPE, GOOGLE_CALENDAR_SCOPES, GOOGLE_CONTACTS_READ_SCOPE, GOOGLE_CONTACTS_WRITE_SCOPE, GOOGLE_DRIVE_SCOPE, GOOGLE_FREE_BUSY_SCOPE, GOOGLE_TASKS_SCOPE, GOOGLE_UPLOAD_SCOPE } from './google.ts'
import { MINUTE_MS, SECOND_MS } from '../text/dates.ts'

export type Provider = 'google' | 'microsoft'
export type Permission = { id: string; what: string; scopes: string[]; atSignIn?: boolean; admin?: boolean; work?: boolean }
export type SignIn = { provider: Provider; loginHint?: string; verifier: string; redirectUri: string; again: boolean; asked: string[]; fallback: boolean; status: Exclude<ApiSignIn['status'], 'unknown'>; error?: string; accountId?: string }
export type Tokens = { access_token: string; refresh_token?: string; id_token: string; expires_in: number; scope?: string; error?: string; error_description?: string }

export const PROVIDERS = {
  google: {
    title: 'Google',
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    scope: `openid email profile ${GMAIL_SCOPE}`,
    params: { access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true' },
    // Google's desktop clients redirect to the loopback IP; Microsoft's to http://localhost.
    host: '127.0.0.1',
  },
  microsoft: {
    title: 'Microsoft',
    authorize: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    scope: 'openid email profile offline_access https://outlook.office.com/IMAP.AccessAsUser.All',
    params: { prompt: 'select_account' },
    host: 'localhost',
  },
}

export const PERMISSIONS: Record<Provider, Permission[]> = {
  google: [
    { id: 'settings', what: phrase('Change the auto-reply, filters and signatures'), scopes: [GMAIL_SETTINGS_SCOPE], atSignIn: true },
    {
      id: 'contacts',
      what: phrase('Show your contacts’ pictures and who they are'),
      scopes: [GOOGLE_CONTACTS_READ_SCOPE, 'https://www.googleapis.com/auth/contacts.other.readonly'],
      atSignIn: true,
    },
    { id: 'calendars', what: phrase('Show your calendars'), scopes: GOOGLE_CALENDAR_SCOPES, atSignIn: true },
    { id: 'free-busy', what: phrase('Show when guests are free'), scopes: [GOOGLE_FREE_BUSY_SCOPE], atSignIn: true },
    { id: 'save-contacts', what: phrase('Save people to your contacts'), scopes: [GOOGLE_CONTACTS_WRITE_SCOPE], atSignIn: true },
    { id: 'tasks', what: phrase('Show and change your tasks'), scopes: [GOOGLE_TASKS_SCOPE], atSignIn: true },
    { id: 'files', what: phrase('Show the names of Drive files you link to'), scopes: [GOOGLE_DRIVE_SCOPE], atSignIn: true },
    { id: 'uploads', what: phrase('Send files too large for mail as links to your Drive'), scopes: [GOOGLE_UPLOAD_SCOPE], atSignIn: true },
  ],
  microsoft: [
    { id: 'send', what: phrase('Send mail'), scopes: [GRAPH_SEND_SCOPE], atSignIn: true },
    { id: 'settings', what: phrase('Change the auto-reply and filters'), scopes: MAILBOX_SCOPES.split(' '), atSignIn: true },
    { id: 'labels', what: phrase('Label mail and report junk to Microsoft'), scopes: [MAIL_WRITE_SCOPE], atSignIn: true },
    { id: 'pictures', what: phrase('Show colleagues’ pictures'), scopes: [PHOTO_SCOPE], admin: true },
    { id: 'profiles', what: phrase('Show colleagues’ titles and departments'), scopes: [PROFILE_SCOPE], admin: true },
    { id: 'contacts', what: phrase('Show your contacts in People and who they are'), scopes: [CONTACTS_SCOPE] },
    { id: 'calendars', what: phrase('Show your calendars'), scopes: [CALENDAR_SCOPE] },
    { id: 'shared', what: phrase('Open shared mailboxes and send from them'), scopes: [SHARED_READ_SCOPE, SHARED_SEND_SCOPE], work: true },
    { id: 'shared-calendars', what: phrase('Show shared mailboxes’ calendars'), scopes: [SHARED_CALENDAR_SCOPE], work: true },
    { id: 'groups', what: phrase('Suggest your organization’s groups'), scopes: [PEOPLE_SCOPE], work: true },
    { id: 'group-members', what: phrase('Show who is in your organization’s groups'), scopes: GROUP_MEMBERS_SCOPES, admin: true, work: true },
    { id: 'save-contacts', what: phrase('Save people to your contacts'), scopes: [CONTACTS_SCOPE, CONTACTS_WRITE_SCOPE] },
    { id: 'tasks', what: phrase('Show and change your tasks'), scopes: [TASKS_SCOPE] },
    { id: 'files', what: phrase('Show the names of OneDrive and SharePoint files you link to'), scopes: [FILES_SCOPE], atSignIn: true },
    { id: 'uploads', what: phrase('Send files too large for mail as links to your OneDrive'), scopes: [UPLOAD_SCOPE], atSignIn: true },
  ],
}

const scopesOf = (provider: Provider, ids: string[]) => PERMISSIONS[provider].filter((permission) => ids.includes(permission.id)).flatMap((permission) => permission.scopes)

const signIns: Map<string, SignIn> = new Map()
const tokensByScope = () => expiring<string, Tokens>((tokens) => tokens.expires_in * SECOND_MS - MINUTE_MS)
const accessTokens: Map<string, ReturnType<typeof tokensByScope>> = new Map()
const keptToken = (account: Pick<Account, 'id'>, scope = '') => accessTokens.get(account.id)?.get(scope)
function keepToken(account: Pick<Account, 'id'>, scope = '', tokens: Tokens) {
  const kept = accessTokens.get(account.id) ?? tokensByScope()
  kept.set(scope, tokens)
  accessTokens.set(account.id, kept)
}
onForget((id) => accessTokens.delete(id))
const refreshing: Map<string, Promise<string>> = new Map()

export type OauthClients = Partial<Record<Provider, { clientId?: string; clientSecret?: string }>>

export const oauthClients = (): OauthClients => readData('oauth.json', null) ?? bundledOauthClients()

handOver('oauth', () => (listAccounts().some((account) => account.kind !== 'password') ? { clients: oauthClients() } : null))
export const saveOauthClients = (clients: OauthClients) => writeData('oauth.json', clients)

function bundledOauthClients(): OauthClients {
  if (!process.resourcesPath) return {}
  try {
    return JSON.parse(readFileSync(join(process.resourcesPath, 'oauth.json'), 'utf8'))
  } catch {
    return {}
  }
}

function registration(provider: Provider) {
  const client = oauthClients()[provider]
  if (!client?.clientId) throw new Error(t('{provider} sign-in isn’t set up in this copy of Dispatch.', { provider: PROVIDERS[provider].title }))
  return { ...client, clientId: client.clientId }
}

export function startSignIn(provider: Provider, loginHint: string | undefined, port: number, ask?: string[]) {
  const state = randomBytes(16).toString('base64url')
  const signIn: SignIn = {
    provider,
    loginHint,
    verifier: randomBytes(32).toString('base64url'),
    redirectUri: `http://${PROVIDERS[provider].host}:${port}/oauth/callback`,
    again: Boolean(ask),
    asked: ask ?? PERMISSIONS[provider].filter((permission) => permission.atSignIn).map((permission) => permission.id),
    // If an admin approved mail but not everything else, Microsoft refuses the whole request.
    fallback: provider === 'microsoft' && !ask,
    status: 'waiting',
  }
  signIns.set(state, signIn)
  return { state, url: signInUrl(state, signIn) }
}

function signInUrl(state: string, { provider, loginHint, verifier, redirectUri, asked }: SignIn) {
  const { authorize, scope, params } = PROVIDERS[provider]
  const url = new URL(authorize)
  url.search = new URLSearchParams({
    client_id: registration(provider).clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: [scope, ...scopesOf(provider, asked)].join(' '),
    state,
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
    code_challenge_method: 'S256',
    ...(loginHint && { login_hint: loginHint }),
    ...params,
  }).toString()
  return url.toString()
}

export const signInStatus = (state: string): SignIn | { status: 'unknown'; error?: undefined; accountId?: undefined } => signIns.get(state) ?? { status: 'unknown' }

const expired = () => refusal(400, t('This sign-in has expired. Start it again in Dispatch.'))

export type Callback = { state: string; code?: string; error?: string; error_description?: string }

export function pastedCallback(state: string, address: string): Callback {
  const signIn = signIns.get(state)
  if (!signIn) throw expired()
  const pasted = URL.parse(address.trim())
  if (!pasted || pasted.origin + pasted.pathname !== signIn.redirectUri) throw refusal(400, t('Paste the whole address of the page that doesn’t load, starting with http://.'))
  if (pasted.searchParams.get('state') !== state) throw refusal(400, t('That address is from another sign-in. Paste the one from the tab that just opened.'))
  return { ...Object.fromEntries(pasted.searchParams), state }
}

export async function finishSignIn({ state, code, error, error_description }: Callback): Promise<{ next?: string }> {
  const signIn = signIns.get(state)
  if (!signIn) throw expired()
  if (signIn.status === 'done') return {}
  if (error && signIn.fallback) {
    log.info('oauth: refused with everything asked for, asking for mail alone', { provider: signIn.provider, error })
    Object.assign(signIn, { asked: [], fallback: false })
    return { next: signInUrl(state, signIn) }
  }
  try {
    if (error === 'access_denied') {
      throw new Error(
        signIn.again
          ? t('{provider} hasn’t allowed it. At work or school, your organization’s admin may have to approve it first.', { provider: PROVIDERS[signIn.provider].title })
          : t('{provider} hasn’t given Dispatch access. If you asked your admin to approve it, sign in again once they have.', { provider: PROVIDERS[signIn.provider].title }),
      )
    }
    if (error) throw new Error(error_description || error)
    const tokens = await redeem(signIn.provider, {
      grant_type: 'authorization_code',
      code: (code as string),
      redirect_uri: signIn.redirectUri,
      code_verifier: signIn.verifier,
    })
    if (signIn.provider === 'google' && !(tokens.scope ?? '').split(' ').includes(GMAIL_SCOPE)) {
      throw new Error(t('Google hasn’t given Dispatch access to your mail. Sign in again and allow it to read, compose and send your email.'))
    }
    const claims = JSON.parse(Buffer.from(tokens.id_token.split('.')[1], 'base64url').toString())
    const email = (claims.email ?? claims.preferred_username).toLowerCase()
    const existing = listAccounts().find((account) => account.email === email)
    if (existing && existing.kind !== 'password' && existing.kind !== signIn.provider) {
      throw new Error(t('This address is already added with {provider}. Remove that account first.', { provider: PROVIDERS[existing.kind].title }))
    }
    const servers = signIn.provider === 'google' ? googleServers() : microsoftServers(email)
    const name = existing?.name || claims.name || ''
    const account = saveAccountWithSecret({ ...servers, kind: signIn.provider, name, email, username: email }, tokens.refresh_token)
    keepToken(account, undefined, tokens)
    Object.assign(signIn, { status: 'done', accountId: account.id })
    log.info('oauth: signed in', { account: account.id, provider: signIn.provider, asked: signIn.asked.join(' '), granted: tokens.scope })
    return {}
  } catch (failure) {
    Object.assign(signIn, { status: 'failed', error: (failure as Error).message })
    log.warn('oauth: sign-in failed', { provider: signIn.provider, error: failure })
    throw failure
  }
}

export async function accessToken(account: Pick<Account, 'id' | 'kind' | 'via'>, scope?: string): Promise<string> {
  if (account.via) return accessToken(getAccount(account.via), scope)
  const kept = keptToken(account, scope)
  if (kept) return kept.access_token
  const key = `${account.id} ${scope ?? ''}`
  if (!refreshing.has(key)) refreshing.set(key, refresh(account, scope).finally(() => refreshing.delete(key)))
  return (refreshing.get(key) as Promise<string>)
}

async function refresh(account: Pick<Account, 'id' | 'kind'>, scope?: string) {
  const tokens = await redeem((account.kind as Provider), { grant_type: 'refresh_token', refresh_token: getSecret(account.id), ...(scope && { scope }) }).catch((error) => {
    log.warn('oauth: could not refresh an access token', { account: account.id, provider: account.kind, for: scope ?? 'mail', error })
    throw error
  })
  const stillAdded = getAccount(account.id)
  // Microsoft rotates refresh tokens.
  if (tokens.refresh_token) setSecret(stillAdded.id, tokens.refresh_token)
  keepToken(stillAdded, scope, tokens)
  log.info('oauth: refreshed an access token', { account: account.id, for: scope ?? 'mail', rotated: Boolean(tokens.refresh_token) })
  return tokens.access_token
}

const GRANTS: Record<string, string> = { [GOOGLE_CONTACTS_READ_SCOPE]: GOOGLE_CONTACTS_WRITE_SCOPE }

export async function hasScope(account: Pick<Account, 'id' | 'kind' | 'via'>, scope: string) {
  await accessToken(account)
  const granted = (keptToken(account)?.scope ?? '').split(' ')
  return granted.includes(scope) || granted.includes(GRANTS[scope])
}

export async function mayUse(account: Pick<Account, 'id' | 'kind' | 'via'>, scopes: string[]) {
  try {
    await accessToken(account, scopes.join(' '))
    return true
  } catch (error) {
    if (notConsented(error)) return false
    throw error
  }
}

export async function permissions(account: Account): Promise<ApiPermission[]> {
  const personal = account.kind === 'microsoft' && isPersonalMicrosoft(account.email)
  const all = (account.kind === 'password' ? [] : PERMISSIONS[account.kind]).filter((permission) => !(personal && (permission.admin || permission.work)))
  if (account.kind === 'google') await accessToken(account)
  const granted = await Promise.all(
    all.map(async (permission) => (account.kind === 'google' ? (await Promise.all(permission.scopes.map((scope) => hasScope(account, scope)))).every(Boolean) : mayUse(account, permission.scopes))),
  )
  return all.map(({ id, what, scopes, admin = false }, index) => ({ id, what: t(what), scopes, admin, granted: granted[index] }))
}

async function redeem(provider: Provider, grant: Record<string, string>): Promise<Tokens> {
  const { clientId, clientSecret } = registration(provider)
  const { title, token } = PROVIDERS[provider]
  const response = await fetchFrom(title, token, {
    method: 'POST',
    body: new URLSearchParams({
      client_id: clientId,
      // Google's desktop clients have a client secret that isn't actually secret; Microsoft's public clients have none.
      ...(clientSecret && { client_secret: clientSecret }),
      ...(provider === 'microsoft' && { scope: PROVIDERS.microsoft.scope }),
      ...grant,
    }),
  })
  const tokens = await response.json().catch(() => ({}))
  if (response.ok) return tokens
  const said = tokens.error_description ?? tokens.error ?? t('The sign-in was refused.')
  if (grant.grant_type === 'refresh_token' && tokens.error === 'invalid_grant' && !notConsented(new Error(said))) throw signedOut(provider)
  throw refusal(response.status, said)
}

const signedOut = (provider: Provider) =>
  Object.assign(new Error(t('{provider} has signed Dispatch out of this account. Sign in again.', { provider: PROVIDERS[provider].title })), { access: provider, permission: 'mail' })
