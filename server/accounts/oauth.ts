import { createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readData, writeData } from '../files.ts'
import { getAccount, listAccounts, saveAccountWithSecret } from './accounts.ts'
import { getSecret, setSecret } from '../secrets.ts'
import { googleServers, isPersonalMicrosoft, microsoftServers } from './discover.ts'
import { CALENDAR_SCOPE, CONTACTS_SCOPE, CONTACTS_WRITE_SCOPE, FILES_SCOPE, GRAPH_SEND_SCOPE, MAIL_WRITE_SCOPE, MAILBOX_SCOPES, GROUP_MEMBERS_SCOPES, PEOPLE_SCOPE, PHOTO_SCOPE, PROFILE_SCOPE, SHARED_CALENDAR_SCOPE, SHARED_READ_SCOPE, SHARED_SEND_SCOPE, TASKS_SCOPE, UPLOAD_SCOPE } from './graph.ts'
import * as log from '../log.ts'
import { t } from '../words.ts'

// Changing Gmail's settings (auto-reply, filters, signatures) takes a scope of its own; reading them, the mail scope does.
// Signing in asks for it with mail, so a new account can change them at once.
export const GMAIL_SETTINGS_SCOPE = 'https://www.googleapis.com/auth/gmail.settings.basic'
// The account's calendars (see gcal.js): which it has, and their events, to read now and to change later. Mail works
// without them, if someone unticks them.
// Adding someone to the contacts, when the user asks (see save-contact.js). It reads them too, so an account that has it
// needs contacts.readonly no more.
export const GOOGLE_CONTACTS_WRITE_SCOPE = 'https://www.googleapis.com/auth/contacts'
// Google Tasks (see gtasks.js).
export const GOOGLE_TASKS_SCOPE = 'https://www.googleapis.com/auth/tasks'
export const GOOGLE_CALENDAR_SCOPES = ['https://www.googleapis.com/auth/calendar.calendarlist.readonly', 'https://www.googleapis.com/auth/calendar.events']
// When guests are busy, as the event editor shows it (see gcal.js `busy`): the times alone, never what fills them.
export const GOOGLE_FREE_BUSY_SCOPE = 'https://www.googleapis.com/auth/calendar.events.freebusy'
// The names of Drive files the user links to, which a link pasted into the composer shows in its place (see doclinks.js):
// their names and the like, never what is in them.
export const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.metadata.readonly'
// Files too large to send, put in Drive and linked to instead (see cloudfiles.js): only the files Dispatch puts there.
export const GOOGLE_UPLOAD_SCOPE = 'https://www.googleapis.com/auth/drive.file'

const GMAIL_SCOPE = 'https://mail.google.com/'

export type Account = import('./accounts.ts').Account
export type Provider = 'google' | 'microsoft'
export type Permission = { id: string; what: string; scopes: string[]; atSignIn?: boolean; admin?: boolean; work?: boolean }
/**
 * A sign-in under way: for whom, with what to redeem its code, what it asked for, and how it went.
 */
export type SignIn = { provider: Provider; loginHint?: string; verifier: string; redirectUri: string; again: boolean; asked: string[]; fallback: boolean; status: Exclude<import('../api/accounts.js').SignIn['status'], 'unknown'>; error?: string; accountId?: string }
/**
 * What a provider's token endpoint answers.
 */
export type Tokens = { access_token: string; refresh_token?: string; id_token: string; expires_in: number; scope?: string; error?: string; error_description?: string }

const PROVIDERS = {
  google: {
    title: 'Google',
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    // Mail, which an account can't do without; what else it may do is in PERMISSIONS.
    scope: `openid email profile ${GMAIL_SCOPE}`,
    // Granted scopes stay granted when signing in again asks for others.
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
 * What an account may do besides reading its mail, each with the scopes it takes. Signing in asks for those `atSignIn`,
 * and an account works without any of them: what lacks one says so when used, and the account's settings list what is
 * missing and ask for it again. Google asks for all of them at once, on one consent page, where people may untick each;
 * at work or school, Microsoft's are what the organisation's admin approved. `admin`: only an admin may allow it, so signing in leaves it out, lest the approval
 * that mail needs wait on it (see pictures.js). Microsoft's calendars are left out of signing in for the same reason, though
 * people may allow them where their organisation lets them.
 */
export const PERMISSIONS: Record<Provider, Permission[]> = {
  google: [
    { id: 'settings', what: 'Change the auto-reply, filters and signatures', scopes: [GMAIL_SETTINGS_SCOPE], atSignIn: true },
    // Contacts, read only, are for their pictures and who they are (see pictures.js).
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
    // Sending goes through Graph, so mailboxes need no SMTP AUTH, and so do the auto-reply and inbox rules. The refresh
    // token gets a token for each.
    { id: 'send', what: 'Send mail', scopes: [GRAPH_SEND_SCOPE], atSignIn: true },
    { id: 'settings', what: 'Change the auto-reply and filters', scopes: MAILBOX_SCOPES.split(' '), atSignIn: true },
    { id: 'report', what: 'Report junk to Microsoft', scopes: [MAIL_WRITE_SCOPE], atSignIn: true },
    { id: 'pictures', what: 'Show colleagues’ pictures', scopes: [PHOTO_SCOPE], admin: true },
    { id: 'profiles', what: 'Show colleagues’ titles and departments', scopes: [PROFILE_SCOPE], admin: true },
    { id: 'contacts', what: 'Show your contacts in People and who they are', scopes: [CONTACTS_SCOPE] },
    { id: 'calendars', what: 'Show your calendars', scopes: [CALENDAR_SCOPE] },
    // Shared mailboxes, their folders read and mail sent from them, asked for when the first is added; `work`: only an
    // organisation has them.
    { id: 'shared', what: 'Open shared mailboxes and send from them', scopes: [SHARED_READ_SCOPE, SHARED_SEND_SCOPE], work: true },
    { id: 'shared-calendars', what: 'Show shared mailboxes’ calendars', scopes: [SHARED_CALENDAR_SCOPE], work: true },
    // Groups and distribution lists to write to, suggested as recipients; only an organisation has them.
    { id: 'groups', what: 'Suggest your organisation’s groups', scopes: [PEOPLE_SCOPE], work: true },
    { id: 'group-members', what: 'Show who is in your organisation’s groups', scopes: GROUP_MEMBERS_SCOPES, admin: true, work: true },
    // With Contacts.Read, which Outlook contacts are read with: Microsoft grants each scope apart.
    { id: 'save-contacts', what: 'Save people to your contacts', scopes: [CONTACTS_SCOPE, CONTACTS_WRITE_SCOPE] },
    { id: 'tasks', what: 'Show and change your tasks', scopes: [TASKS_SCOPE] },
    // Asked for at sign-in, as Google's is; where an organisation allows mail but not this, signing in falls back to mail.
    { id: 'files', what: 'Show the names of OneDrive and SharePoint files you link to', scopes: [FILES_SCOPE], atSignIn: true },
    { id: 'uploads', what: 'Send files too large for mail as links to your OneDrive', scopes: [UPLOAD_SCOPE], atSignIn: true },
  ],
}

const scopesOf = (provider: Provider, ids: string[]) => PERMISSIONS[provider].filter((p) => ids.includes(p.id)).flatMap((p) => p.scopes)

const signIns: Map<string, SignIn> = new Map() // state → { provider, loginHint, verifier, redirectUri, again, asked, fallback, status, error, accountId }
const accessTokens: Map<string, { token: string; expires: number; scope?: string }> = new Map() // account id and scope → { token, expires, scope }
const tokenKey = (account: Pick<Account, 'id'>, scope: string = '') => `${account.id} ${scope}`
const refreshing: Map<string, Promise<string>> = new Map() // token key → Promise of the access token being refreshed

export type OauthClients = Partial<Record<Provider, { clientId?: string; clientSecret?: string }>>

// OAuth client registrations, one-time per installation: { google: { clientId, clientSecret }, microsoft: { clientId } }.
// A copy built to send to someone (`npm run package:share`) carries oauth.json in its Resources, so it signs in with
// Google and Microsoft without anyone putting the file in place; one in the app data still comes first.
export const oauthClients = (): OauthClients => readData('oauth.json', null) ?? bundledOauthClients()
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
 * The provider's sign-in page for this sign-in, which redirects back to this server on `port`. It asks for mail and the
 * PERMISSIONS asked for at sign-in, or with `ask`, a list of their IDs, for mail and those: to allow what an account lacks.
 */
export function startSignIn(provider: Provider, loginHint: string | undefined, port: number, ask?: string[]) {
  const state = randomBytes(16).toString('base64url')
  const signIn: SignIn = {
    provider,
    loginHint,
    verifier: randomBytes(32).toString('base64url'),
    redirectUri: `http://${PROVIDERS[provider].host}:${port}/oauth/callback`,
    again: Boolean(ask),
    asked: ask ?? PERMISSIONS[provider].filter((p) => p.atSignIn).map((p) => p.id),
    // Where an organisation's admin approved mail but not all of the rest, Microsoft refuses the whole request; a new
    // account then asks for mail alone, and what else the admin approved comes with it.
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
 * Redeems the code the provider redirected back with and saves the account it signs in to. Resolves to `{ next }`, a
 * sign-in page to go on to, where Microsoft refused what a new account asked for and it asks for mail alone.
 */
export async function finishSignIn({ state, code, error, error_description }: { state: string; code?: string; error?: string; error_description?: string }): Promise<{ next?: string }> {
  const signIn = signIns.get(state)
  if (!signIn) throw new Error(t('This sign-in has expired. Start it again in Dispatch.'))
  // The page it ends on, loaded again: the code is spent, and the account is saved.
  if (signIn.status === 'done') return {}
  if (error && signIn.fallback) {
    log.info('oauth: refused with everything asked for, asking for mail alone', { provider: signIn.provider, error })
    Object.assign(signIn, { asked: [], fallback: false })
    return { next: signInUrl(state, signIn) }
  }
  try {
    // access_denied means nobody approved the access: the person cancelled, or an admin's approval is still pending.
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
      // Without an error, the provider sent a code.
      code: (code as string),
      redirect_uri: signIn.redirectUri,
      code_verifier: signIn.verifier,
    })
    // Google lets people untick mail too, without which there is no account.
    if (signIn.provider === 'google' && !(tokens.scope ?? '').split(' ').includes(GMAIL_SCOPE)) {
      throw new Error(t('Google hasn’t given Dispatch access to your mail, which it needs. Sign in again and allow Dispatch to read, compose and send your email.'))
    }
    const claims = JSON.parse(Buffer.from(tokens.id_token.split('.')[1], 'base64url').toString())
    const email = (claims.email ?? claims.preferred_username).toLowerCase()
    const servers = signIn.provider === 'google' ? googleServers() : microsoftServers(email)
    // Signing in again keeps the name the account had, which may have been changed in Dispatch.
    const name = listAccounts().find((a: Account) => a.email === email)?.name || claims.name || ''
    const account = saveAccountWithSecret({ ...servers, kind: signIn.provider, name, email, username: email }, tokens.refresh_token)
    accessTokens.set(tokenKey(account), { token: tokens.access_token, expires: Date.now() + tokens.expires_in * 1000, scope: tokens.scope })
    Object.assign(signIn, { status: 'done', accountId: account.id })
    // What the provider granted, which the account's settings check, so a permission it left out can be told from one checked wrongly.
    log.info('oauth: signed in', { account: account.id, provider: signIn.provider, asked: signIn.asked.join(' '), granted: tokens.scope })
    return {}
  } catch (e) {
    Object.assign(signIn, { status: 'failed', error: (e as Error).message })
    log.warn('oauth: sign-in failed', { provider: signIn.provider, error: e })
    throw e
  }
}

/**
 * An access token for the account's mail servers, or with `scope` for another API its sign-in consented to.
 */
export async function accessToken(account: Pick<Account, 'id' | 'kind' | 'via'>, scope?: string): Promise<string> {
  // A shared mailbox has no sign-in of its own: the account it was added through gets its tokens.
  if (account.via) return accessToken(getAccount(account.via), scope)
  const key = tokenKey(account, scope)
  const cached = accessTokens.get(key)
  if (cached && cached.expires > Date.now() + 60_000) return cached.token
  // Sync, calendars and contacts ask at once: one refresh for all, so a rotated refresh token is stored once.
  if (!refreshing.has(key)) refreshing.set(key, refresh(account, scope).finally(() => refreshing.delete(key)))
  return (refreshing.get(key) as Promise<string>)
}

/**
 * A new access token for `tokenKey(account, scope)`, from the stored refresh token.
 */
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

// Google scopes that grant another: reading the contacts comes with changing them.
const GRANTS: Record<string, string> = { 'https://www.googleapis.com/auth/contacts.readonly': GOOGLE_CONTACTS_WRITE_SCOPE }

/**
 * Whether Google has granted the account `scope`, as its latest access token says; Google lists them all with each.
 */
export async function hasScope(account: Pick<Account, 'id' | 'kind' | 'via'>, scope: string) {
  await accessToken(account)
  const granted = (accessTokens.get(tokenKey(account))?.scope ?? '').split(' ')
  return granted.includes(scope) || granted.includes(GRANTS[scope])
}

/**
 * Whether the account may get a token for `scopes`: Microsoft refuses one with an AADSTS error until they are allowed.
 */
export async function mayUse(account: Pick<Account, 'id' | 'kind' | 'via'>, scopes: string[]) {
  try {
    await accessToken(account, scopes.join(' '))
    return true
  } catch (error) {
    if (/AADSTS\d+/.test((error as Error).message)) return false
    throw error
  }
}

/**
 * The account's PERMISSIONS: [{ id, what, scopes, granted, admin }], as the provider grants them now; none for a password account,
 * and none an admin allows or only an organisation has for a personal Microsoft account.
 */
export async function permissions(account: Account): Promise<import('../api/accounts.js').Permission[]> {
  const personal = account.kind === 'microsoft' && isPersonalMicrosoft(account.email)
  const all = (account.kind === 'password' ? [] : PERMISSIONS[account.kind]).filter((p) => !(personal && (p.admin || p.work)))
  // Google lists every scope with the one token, which the checks then share.
  if (account.kind === 'google') await accessToken(account)
  const granted = await Promise.all(
    all.map(async (p) => (account.kind === 'google' ? (await Promise.all(p.scopes.map((s) => hasScope(account, s)))).every(Boolean) : mayUse(account, p.scopes))),
  )
  return all.map(({ id, what, scopes, admin = false }, i) => ({ id, what, scopes, admin, granted: granted[i] }))
}

async function redeem(provider: Provider, grant: Record<string, string>): Promise<Tokens> {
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
  if (!response.ok) throw new Error(tokens.error_description ?? tokens.error ?? t('The sign-in was refused.'))
  return tokens
}
