import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readData, writeData } from '../files.ts'
import { getAccount, listAccounts, saveAccountWithSecret, type Account } from './accounts.ts'
import { getSecret, setSecret } from '../secrets.ts'
import { handOver } from '../link.ts'
import { googleServers, isPersonalMicrosoft, microsoftServers } from './discover.ts'
import { CALENDAR_SCOPE, CONTACTS_SCOPE, CONTACTS_WRITE_SCOPE, FILES_SCOPE, GRAPH_SEND_SCOPE, MAIL_WRITE_SCOPE, MAILBOX_SCOPES, GROUP_MEMBERS_SCOPES, notConsented, PEOPLE_SCOPE, PHOTO_SCOPE, PROFILE_SCOPE, SHARED_CALENDAR_SCOPE, SHARED_READ_SCOPE, SHARED_SEND_SCOPE, TASKS_SCOPE, UPLOAD_SCOPE } from './graph.ts'
import * as log from '../log.ts'
import { t } from '../text/words.ts'
import type { Permission as ApiPermission, SignIn as ApiSignIn } from '../api/accounts.js'

// Changing Gmail's settings (auto-reply, filters, signatures) needs its own scope; reading them needs only the mail scope.
// Signing in requests it together with mail so a new account can change them at once.
export const GMAIL_SETTINGS_SCOPE = 'https://www.googleapis.com/auth/gmail.settings.basic'
// Adding someone to contacts, on user request (save-contact.ts). It also reads contacts, so an account that has it
// doesn't need contacts.readonly.
export const GOOGLE_CONTACTS_WRITE_SCOPE = 'https://www.googleapis.com/auth/contacts'
// Google Tasks (gtasks.ts).
export const GOOGLE_TASKS_SCOPE = 'https://www.googleapis.com/auth/tasks'
// The account's calendar list and events (gcal.ts), read now and changed later. Mail works without them if they are unticked.
export const GOOGLE_CALENDAR_SCOPES = ['https://www.googleapis.com/auth/calendar.calendarlist.readonly', 'https://www.googleapis.com/auth/calendar.events']
// Guests' busy times for the event editor (gcal.ts `busy`): times only, never what fills them.
export const GOOGLE_FREE_BUSY_SCOPE = 'https://www.googleapis.com/auth/calendar.events.freebusy'
// Names (and similar metadata, never content) of Drive files a link pasted into the composer points to (doclinks.ts).
export const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.metadata.readonly'
// Files too large to send are uploaded to Drive and linked instead (cloudfiles.ts); covers only files Dispatch creates.
export const GOOGLE_UPLOAD_SCOPE = 'https://www.googleapis.com/auth/drive.file'

const GMAIL_SCOPE = 'https://mail.google.com/'

export type Provider = 'google' | 'microsoft'
export type Permission = { id: string; what: string; scopes: string[]; atSignIn?: boolean; admin?: boolean; work?: boolean }
/** A sign-in in progress: the login hint, the PKCE verifier to redeem its code, what it asked for, and its outcome. */
export type SignIn = { provider: Provider; loginHint?: string; verifier: string; redirectUri: string; again: boolean; asked: string[]; fallback: boolean; status: Exclude<ApiSignIn['status'], 'unknown'>; error?: string; accountId?: string }
/** A provider's token endpoint response. */
export type Tokens = { access_token: string; refresh_token?: string; id_token: string; expires_in: number; scope?: string; error?: string; error_description?: string }

const PROVIDERS = {
  google: {
    title: 'Google',
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    // Mail, which every account needs; optional features are in PERMISSIONS.
    scope: `openid email profile ${GMAIL_SCOPE}`,
    // include_granted_scopes keeps earlier grants when signing in again requests others.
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

/**
 * What an account may do besides reading mail, each with the scopes it needs. Signing in requests those marked
 * `atSignIn`; an account works without any of them: a feature missing its permission says so when used, and the account's
 * settings list what is missing and ask again. Google requests them all on one consent page where each can be unticked;
 * at work or school, Microsoft grants what the organisation's admin approved. `admin`: only an admin can allow it, so
 * sign-in leaves it out, lest the approval needed for mail wait on it (pictures.ts). Microsoft's calendars are left out
 * of sign-in for the same reason, though people may allow them where their organisation permits.
 */
export const PERMISSIONS: Record<Provider, Permission[]> = {
  google: [
    { id: 'settings', what: 'Change the auto-reply, filters and signatures', scopes: [GMAIL_SETTINGS_SCOPE], atSignIn: true },
    // Read-only contacts, for pictures and identifying people (pictures.ts).
    {
      id: 'contacts',
      what: 'Show your contacts’ pictures and who they are',
      scopes: ['https://www.googleapis.com/auth/contacts.readonly', 'https://www.googleapis.com/auth/contacts.other.readonly'],
      atSignIn: true,
    },
    { id: 'calendars', what: 'Show your calendars', scopes: GOOGLE_CALENDAR_SCOPES, atSignIn: true },
    { id: 'free-busy', what: 'Show when guests are free', scopes: [GOOGLE_FREE_BUSY_SCOPE], atSignIn: true },
    { id: 'save-contacts', what: 'Save people to your contacts', scopes: [GOOGLE_CONTACTS_WRITE_SCOPE], atSignIn: true },
    { id: 'tasks', what: 'Show and change your tasks', scopes: [GOOGLE_TASKS_SCOPE], atSignIn: true },
    { id: 'files', what: 'Show the names of Drive files you link to', scopes: [GOOGLE_DRIVE_SCOPE], atSignIn: true },
    { id: 'uploads', what: 'Send files too large for mail as links to your Drive', scopes: [GOOGLE_UPLOAD_SCOPE], atSignIn: true },
  ],
  microsoft: [
    // Sending, the auto-reply and inbox rules go through Graph, so mailboxes need no SMTP AUTH. The refresh token yields a
    // token for each scope.
    { id: 'send', what: 'Send mail', scopes: [GRAPH_SEND_SCOPE], atSignIn: true },
    { id: 'settings', what: 'Change the auto-reply and filters', scopes: MAILBOX_SCOPES.split(' '), atSignIn: true },
    { id: 'report', what: 'Report junk to Microsoft', scopes: [MAIL_WRITE_SCOPE], atSignIn: true },
    { id: 'pictures', what: 'Show colleagues’ pictures', scopes: [PHOTO_SCOPE], admin: true },
    { id: 'profiles', what: 'Show colleagues’ titles and departments', scopes: [PROFILE_SCOPE], admin: true },
    { id: 'contacts', what: 'Show your contacts in People and who they are', scopes: [CONTACTS_SCOPE] },
    { id: 'calendars', what: 'Show your calendars', scopes: [CALENDAR_SCOPE] },
    // Shared mailboxes (reading their folders and sending from them), requested when the first is added; `work`: only
    // organisations have them.
    { id: 'shared', what: 'Open shared mailboxes and send from them', scopes: [SHARED_READ_SCOPE, SHARED_SEND_SCOPE], work: true },
    { id: 'shared-calendars', what: 'Show shared mailboxes’ calendars', scopes: [SHARED_CALENDAR_SCOPE], work: true },
    // Groups and distribution lists, suggested as recipients; only organisations have them.
    { id: 'groups', what: 'Suggest your organisation’s groups', scopes: [PEOPLE_SCOPE], work: true },
    { id: 'group-members', what: 'Show who is in your organisation’s groups', scopes: GROUP_MEMBERS_SCOPES, admin: true, work: true },
    // Includes Contacts.Read (used to read Outlook contacts) because Microsoft grants each scope separately.
    { id: 'save-contacts', what: 'Save people to your contacts', scopes: [CONTACTS_SCOPE, CONTACTS_WRITE_SCOPE] },
    { id: 'tasks', what: 'Show and change your tasks', scopes: [TASKS_SCOPE] },
    // Requested at sign-in like Google's; where an organisation allows mail but not this, sign-in falls back to mail only.
    { id: 'files', what: 'Show the names of OneDrive and SharePoint files you link to', scopes: [FILES_SCOPE], atSignIn: true },
    { id: 'uploads', what: 'Send files too large for mail as links to your OneDrive', scopes: [UPLOAD_SCOPE], atSignIn: true },
  ],
}

const scopesOf = (provider: Provider, ids: string[]) => PERMISSIONS[provider].filter((permission) => ids.includes(permission.id)).flatMap((permission) => permission.scopes)

const signIns: Map<string, SignIn> = new Map() // OAuth state → the sign-in in progress
const accessTokens: Map<string, { token: string; expires: number; scope?: string }> = new Map() // tokenKey (account id and scope) → access token
const tokenKey = (account: Pick<Account, 'id'>, scope: string = '') => `${account.id} ${scope}`
const refreshing: Map<string, Promise<string>> = new Map() // token key → the access token being refreshed

export type OauthClients = Partial<Record<Provider, { clientId?: string; clientSecret?: string }>>

// OAuth client registrations, once per installation: { google: { clientId, clientSecret }, microsoft: { clientId } }.
// A build made to send to someone (`npm run package:share`) bundles oauth.json in its Resources so it can sign in with
// Google and Microsoft without anyone placing the file; a file in the app data takes precedence.
export const oauthClients = (): OauthClients => readData('oauth.json', null) ?? bundledOauthClients()

// The linked Dispatch server signs in to Google and Microsoft with the same clients.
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
  if (!client?.clientId) throw new Error(t('{provider} sign-in is not set up yet; the README says how.', { provider: PROVIDERS[provider].title }))
  return { ...client, clientId: client.clientId }
}

/**
 * Starts a sign-in and returns the provider's sign-in page URL, which redirects back to this server on `port`. It requests
 * mail plus the PERMISSIONS marked `atSignIn`, or with `ask` (a list of permission IDs) mail plus those, to grant what an
 * account lacks.
 */
export function startSignIn(provider: Provider, loginHint: string | undefined, port: number, ask?: string[]) {
  const state = randomBytes(16).toString('base64url')
  const signIn: SignIn = {
    provider,
    loginHint,
    verifier: randomBytes(32).toString('base64url'),
    redirectUri: `http://${PROVIDERS[provider].host}:${port}/oauth/callback`,
    again: Boolean(ask),
    asked: ask ?? PERMISSIONS[provider].filter((permission) => permission.atSignIn).map((permission) => permission.id),
    // If an organisation's admin approved mail but not everything else, Microsoft refuses the whole request; a new
    // account then asks for mail alone, and whatever else the admin approved comes with it.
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

/**
 * Redeems the code the provider redirected back with and saves the account. Resolves to `{ next }`, a sign-in page to
 * continue to, when Microsoft refused what a new account asked for and it retries with mail alone.
 */
export async function finishSignIn({ state, code, error, error_description }: { state: string; code?: string; error?: string; error_description?: string }): Promise<{ next?: string }> {
  const signIn = signIns.get(state)
  if (!signIn) throw new Error(t('This sign-in has expired. Start it again in Dispatch.'))
  // The final page was reloaded; the code is spent and the account already saved.
  if (signIn.status === 'done') return {}
  if (error && signIn.fallback) {
    log.info('oauth: refused with everything asked for, asking for mail alone', { provider: signIn.provider, error })
    Object.assign(signIn, { asked: [], fallback: false })
    return { next: signInUrl(state, signIn) }
  }
  try {
    // access_denied: nobody approved the access (the user cancelled, or an admin's approval is pending).
    if (error === 'access_denied') {
      throw new Error(
        signIn.again
          ? t('{provider} hasn’t allowed it. At work or school, your organisation’s admin may have to approve it first.', { provider: PROVIDERS[signIn.provider].title })
          : t('{provider} hasn’t given Dispatch access. If you asked your admin to approve Dispatch, sign in again once you get the email saying it’s approved.', { provider: PROVIDERS[signIn.provider].title }),
      )
    }
    if (error) throw new Error(error_description || error)
    const tokens = await redeem(signIn.provider, {
      grant_type: 'authorization_code',
      // No error means the provider sent a code.
      code: (code as string),
      redirect_uri: signIn.redirectUri,
      code_verifier: signIn.verifier,
    })
    // Google lets people untick the mail scope too, but without it there is no account.
    if (signIn.provider === 'google' && !(tokens.scope ?? '').split(' ').includes(GMAIL_SCOPE)) {
      throw new Error(t('Google hasn’t given Dispatch access to your mail, which it needs. Sign in again and allow Dispatch to read, compose and send your email.'))
    }
    const claims = JSON.parse(Buffer.from(tokens.id_token.split('.')[1], 'base64url').toString())
    const email = (claims.email ?? claims.preferred_username).toLowerCase()
    const servers = signIn.provider === 'google' ? googleServers() : microsoftServers(email)
    // Signing in again keeps the account's existing name, which may have been changed in Dispatch.
    const name = listAccounts().find((existing: Account) => existing.email === email)?.name || claims.name || ''
    const account = saveAccountWithSecret({ ...servers, kind: signIn.provider, name, email, username: email }, tokens.refresh_token)
    accessTokens.set(tokenKey(account), { token: tokens.access_token, expires: Date.now() + tokens.expires_in * 1000, scope: tokens.scope })
    Object.assign(signIn, { status: 'done', accountId: account.id })
    // Log what the provider granted, so a permission it left out can be told apart from one the account's settings checked wrongly.
    log.info('oauth: signed in', { account: account.id, provider: signIn.provider, asked: signIn.asked.join(' '), granted: tokens.scope })
    return {}
  } catch (failure) {
    Object.assign(signIn, { status: 'failed', error: (failure as Error).message })
    log.warn('oauth: sign-in failed', { provider: signIn.provider, error: failure })
    throw failure
  }
}

/** An access token for the account's mail servers, or with `scope` for another API its sign-in consented to. */
export async function accessToken(account: Pick<Account, 'id' | 'kind' | 'via'>, scope?: string): Promise<string> {
  // A shared mailbox has no sign-in of its own; the account it was added through supplies the tokens.
  if (account.via) return accessToken(getAccount(account.via), scope)
  const key = tokenKey(account, scope)
  const cached = accessTokens.get(key)
  if (cached && cached.expires > Date.now() + 60_000) return cached.token
  // Sync, calendars and contacts ask at once; share one refresh so a rotated refresh token is stored once.
  if (!refreshing.has(key)) refreshing.set(key, refresh(account, scope).finally(() => refreshing.delete(key)))
  return (refreshing.get(key) as Promise<string>)
}

/** A new access token for `tokenKey(account, scope)`, from the stored refresh token. */
async function refresh(account: Pick<Account, 'id' | 'kind'>, scope?: string) {
  const tokens = await redeem((account.kind as Provider), { grant_type: 'refresh_token', refresh_token: getSecret(account.id), ...(scope && { scope }) }).catch((error) => {
    log.warn('oauth: could not refresh an access token', { account: account.id, provider: account.kind, for: scope ?? 'mail', error })
    throw error
  })
  // Microsoft rotates refresh tokens; the newest replaces the stored one.
  if (tokens.refresh_token) setSecret(account.id, tokens.refresh_token)
  accessTokens.set(tokenKey(account, scope), { token: tokens.access_token, expires: Date.now() + tokens.expires_in * 1000, scope: tokens.scope })
  log.info('oauth: refreshed an access token', { account: account.id, for: scope ?? 'mail', rotated: Boolean(tokens.refresh_token) })
  return tokens.access_token
}

// Google scopes implied by another: the contacts write scope includes reading.
const GRANTS: Record<string, string> = { 'https://www.googleapis.com/auth/contacts.readonly': GOOGLE_CONTACTS_WRITE_SCOPE }

/** Whether Google has granted the account `scope`, according to its latest access token (Google lists all granted scopes with each). */
export async function hasScope(account: Pick<Account, 'id' | 'kind' | 'via'>, scope: string) {
  await accessToken(account)
  const granted = (accessTokens.get(tokenKey(account))?.scope ?? '').split(' ')
  return granted.includes(scope) || granted.includes(GRANTS[scope])
}

/** Whether the account can get a token for `scopes`; until they are allowed Microsoft refuses with an AADSTS error. */
export async function mayUse(account: Pick<Account, 'id' | 'kind' | 'via'>, scopes: string[]) {
  try {
    await accessToken(account, scopes.join(' '))
    return true
  } catch (error) {
    if (notConsented(error)) return false
    throw error
  }
}

/**
 * The account's PERMISSIONS as [{ id, what, scopes, granted, admin }] with what the provider currently grants. Empty for a
 * password account; a personal Microsoft account omits admin-only and organisation-only permissions.
 */
export async function permissions(account: Account): Promise<ApiPermission[]> {
  const personal = account.kind === 'microsoft' && isPersonalMicrosoft(account.email)
  const all = (account.kind === 'password' ? [] : PERMISSIONS[account.kind]).filter((permission) => !(personal && (permission.admin || permission.work)))
  // Google lists every granted scope with the single token, which the checks share.
  if (account.kind === 'google') await accessToken(account)
  const granted = await Promise.all(
    all.map(async (permission) => (account.kind === 'google' ? (await Promise.all(permission.scopes.map((scope) => hasScope(account, scope)))).every(Boolean) : mayUse(account, permission.scopes))),
  )
  return all.map(({ id, what, scopes, admin = false }, index) => ({ id, what, scopes, admin, granted: granted[index] }))
}

async function redeem(provider: Provider, grant: Record<string, string>): Promise<Tokens> {
  const { clientId, clientSecret } = registration(provider)
  const response = await fetch(PROVIDERS[provider].token, {
    method: 'POST',
    body: new URLSearchParams({
      client_id: clientId,
      // Google's desktop clients have a client secret that isn't actually secret; Microsoft's public clients have none.
      ...(clientSecret && { client_secret: clientSecret }),
      ...(provider === 'microsoft' && { scope: PROVIDERS.microsoft.scope }),
      ...grant,
    }),
  })
  const tokens = await response.json()
  if (!response.ok) throw new Error(tokens.error_description ?? tokens.error ?? t('The sign-in was refused.'))
  return tokens
}
