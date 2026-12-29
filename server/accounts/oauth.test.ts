import { createHash } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData, userData } from '../../test/platform.ts'
import { getSecret, hasSecret, setSecret } from '../secrets.ts'
import { listAccounts, removeAccount, saveAccount } from './accounts.ts'
import { GRAPH_SEND_SCOPE } from './graph.ts'
import { accessToken, finishSignIn, hasScope, pastedCallback, permissions, signInStatus, startSignIn } from './oauth.ts'
import { GOOGLE_CALENDAR_SCOPES, GOOGLE_CONTACTS_WRITE_SCOPE } from './google.ts'

const MICROSOFT_SCOPE = 'openid email profile offline_access https://outlook.office.com/IMAP.AccessAsUser.All'
const SETTINGS = 'https://www.googleapis.com/auth/gmail.settings.basic'
const CONTACTS = 'https://www.googleapis.com/auth/contacts.readonly https://www.googleapis.com/auth/contacts.other.readonly'
const GRANTED = `openid https://www.googleapis.com/auth/userinfo.email https://mail.google.com/ ${SETTINGS} ${CONTACTS}`
const idToken = (claims) => `header.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature`

let replies
let requests
const fetch = vi.fn(async (url, init) => {
  requests.push({ url, body: Object.fromEntries(init.body) })
  const { status = 200, body } = replies.shift()
  return { ok: status < 400, status, json: async () => body }
})
const reply = (body, status = 200) => replies.push({ status, body })

function register(clients = { google: { clientId: 'google-id', clientSecret: 'google-secret' }, microsoft: { clientId: 'microsoft-id' } }) {
  writeFileSync(join(userData, 'oauth.json'), JSON.stringify(clients))
}

const paramsOf = (url) => Object.fromEntries(new URL(url).searchParams)

beforeEach(() => {
  replies = []
  requests = []
  register()
  vi.stubGlobal('fetch', fetch)
})

afterEach(() => {
  resetData()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  fetch.mockReset()
})

describe('startSignIn', () => {
  it('needs the app registered with the provider', () => {
    resetData()
    expect(() => startSignIn('google', '', 4517)).toThrow('Google sign-in isn’t set up in this copy of Dispatch.')
    register({ google: { clientId: 'g' } })
    expect(() => startSignIn('microsoft', '', 4517)).toThrow('Microsoft sign-in isn’t set up in this copy of Dispatch.')
  })

  it('opens Google’s sign-in', () => {
    const { state, url } = startSignIn('google', 'me@gmail.com', 4517)
    expect(url.startsWith('https://accounts.google.com/o/oauth2/v2/auth?')).toBe(true)
    expect(paramsOf(url)).toEqual({
      client_id: 'google-id',
      response_type: 'code',
      redirect_uri: 'http://127.0.0.1:4517/oauth/callback',
      scope:
        'openid email profile https://mail.google.com/ https://www.googleapis.com/auth/gmail.settings.basic https://www.googleapis.com/auth/contacts.readonly https://www.googleapis.com/auth/contacts.other.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.events.freebusy https://www.googleapis.com/auth/contacts https://www.googleapis.com/auth/tasks https://www.googleapis.com/auth/drive.metadata.readonly https://www.googleapis.com/auth/drive.file',
      state,
      code_challenge: expect.stringMatching(/^[\w-]{43}$/),
      code_challenge_method: 'S256',
      login_hint: 'me@gmail.com',
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
    })
  })

  it('asks again for mail and what an account lacks', () => {
    expect(paramsOf(startSignIn('google', 'me@gmail.com', 4517, ['settings']).url).scope).toBe(`openid email profile https://mail.google.com/ ${SETTINGS}`)
    expect(paramsOf(startSignIn('microsoft', 'me@work.org', 4517, ['pictures', 'send']).url).scope).toBe(
      `${MICROSOFT_SCOPE} ${GRAPH_SEND_SCOPE} https://graph.microsoft.com/ProfilePhoto.Read.All`,
    )
  })

  it('opens Microsoft’s sign-in', () => {
    const { url } = startSignIn('microsoft', 'me@company.com', 5000)
    expect(url.startsWith('https://login.microsoftonline.com/common/oauth2/v2.0/authorize?')).toBe(true)
    const params = paramsOf(url)
    expect(params.redirect_uri).toBe('http://localhost:5000/oauth/callback')
    expect(params.scope).toBe(`${MICROSOFT_SCOPE} ${GRAPH_SEND_SCOPE} https://graph.microsoft.com/MailboxSettings.ReadWrite https://graph.microsoft.com/Mail.ReadBasic https://graph.microsoft.com/Mail.ReadWrite https://graph.microsoft.com/Files.Read.All https://graph.microsoft.com/Files.ReadWrite`)
    expect(params.prompt).toBe('select_account')
    expect(params.login_hint).toBe('me@company.com')
    expect(params.client_id).toBe('microsoft-id')
  })

  it('leaves out the login hint without an address', () => {
    expect(paramsOf(startSignIn('google', '', 4517).url)).not.toHaveProperty('login_hint')
  })

  it('asks Microsoft for the calendars only when they are shown', () => {
    expect(paramsOf(startSignIn('microsoft', '', 4517).url).scope).not.toContain('Calendars')
    expect(paramsOf(startSignIn('microsoft', '', 4517, ['calendars']).url).scope).toMatch(/ https:\/\/graph\.microsoft\.com\/Calendars\.ReadWrite$/)
  })

  it('makes a new state for every sign-in', () => {
    expect(startSignIn('google', '', 4517).state).not.toBe(startSignIn('google', '', 4517).state)
  })
})

describe('signInStatus', () => {
  it('knows nothing of a state it did not make', () => {
    expect(signInStatus('nope')).toEqual({ status: 'unknown' })
  })

  it('waits until the provider comes back', () => {
    const { state } = startSignIn('google', '', 4517)
    expect(signInStatus(state).status).toBe('waiting')
  })
})

describe('pastedCallback', () => {
  it('reads what the provider came back with from the address pasted', () => {
    const { state } = startSignIn('google', '', 4517)
    expect(pastedCallback(state, ` http://127.0.0.1:4517/oauth/callback?state=${state}&code=the-code&scope=openid `)).toMatchObject({ state, code: 'the-code' })
    expect(pastedCallback(state, `http://127.0.0.1:4517/oauth/callback?state=${state}&error=access_denied&error_description=Not%20allowed`)).toMatchObject({ state, error: 'access_denied', error_description: 'Not allowed' })
  })

  it('refuses a sign-in this server did not start', () => {
    expect(() => pastedCallback('nope', 'http://127.0.0.1:4517/oauth/callback?state=nope&code=c')).toThrow(expect.objectContaining({ status: 400, message: 'This sign-in has expired. Start it again in Dispatch.' }))
  })

  it('refuses an address that is not the page the sign-in ends on', () => {
    const { state, url } = startSignIn('microsoft', '', 4517)
    for (const address of ['', 'the-code', url, `http://localhost:4517/?state=${state}&code=c`, `https://evil.example/oauth/callback?state=${state}&code=c`, `http://127.0.0.1:4517/oauth/callback?state=${state}&code=c`]) {
      expect(() => pastedCallback(state, address), address).toThrow(expect.objectContaining({ status: 400, message: 'Paste the whole address of the page that doesn’t load, starting with http://.' }))
    }
  })

  it('refuses the address another sign-in ended on', () => {
    const { state } = startSignIn('google', '', 4517)
    const other = startSignIn('google', '', 4517)
    expect(() => pastedCallback(state, `http://127.0.0.1:4517/oauth/callback?state=${other.state}&code=c`)).toThrow(expect.objectContaining({ status: 400, message: 'That address is from another sign-in. Paste the one from the tab that just opened.' }))
    expect(signInStatus(other.state).status).toBe('waiting')
  })

  it('goes by the sign-in asked for when the address names a second', () => {
    const { state } = startSignIn('google', '', 4517)
    const other = startSignIn('google', '', 4517)
    expect(pastedCallback(state, `http://127.0.0.1:4517/oauth/callback?state=${state}&code=c&state=${other.state}`).state).toBe(state)
  })
})

describe('finishSignIn', () => {
  it('redeems the code and saves the Google account', async () => {
    const { state, url } = startSignIn('google', '', 4517)
    reply({ scope: GRANTED, id_token: idToken({ email: 'Me@Gmail.com', name: 'Me Myself' }), refresh_token: 'refresh-1', access_token: 'access-1', expires_in: 3600 })
    await finishSignIn({ state, code: 'the-code' })

    expect(fetch.mock.calls[0][0]).toBe('https://oauth2.googleapis.com/token')
    const [{ body }] = requests
    expect(body).toEqual({
      client_id: 'google-id',
      client_secret: 'google-secret',
      grant_type: 'authorization_code',
      code: 'the-code',
      redirect_uri: 'http://127.0.0.1:4517/oauth/callback',
      code_verifier: expect.any(String),
    })
    expect(createHash('sha256').update(body.code_verifier).digest('base64url')).toBe(paramsOf(url).code_challenge)

    const [account] = listAccounts()
    expect(account).toMatchObject({
      kind: 'google',
      name: 'Me Myself',
      email: 'me@gmail.com',
      username: 'me@gmail.com',
      imap: { host: 'imap.gmail.com', port: 993 },
      smtp: { host: 'smtp.gmail.com', port: 465 },
    })
    expect(getSecret(account.id)).toBe('refresh-1')
    expect(signInStatus(state)).toMatchObject({ status: 'done', accountId: account.id })
  })

  it('keeps what was set in Dispatch when the account signs in again', async () => {
    const first = startSignIn('google', '', 4517)
    reply({ scope: GRANTED, id_token: idToken({ email: 'me@gmail.com', name: 'Me Myself' }), refresh_token: 'r1', access_token: 'a', expires_in: 3600 })
    await finishSignIn({ state: first.state, code: 'c' })
    const [account] = listAccounts()
    saveAccount({ ...account, name: 'Me', label: 'Personal', color: 160 })

    const again = startSignIn('google', '', 4517)
    reply({ scope: GRANTED, id_token: idToken({ email: 'me@gmail.com', name: 'Me Myself' }), refresh_token: 'r2', access_token: 'a', expires_in: 3600 })
    await finishSignIn({ state: again.state, code: 'c' })
    expect(listAccounts()).toEqual([expect.objectContaining({ id: account.id, name: 'Me', label: 'Personal', color: 160 })])
    expect(getSecret(account.id)).toBe('r2')
  })

  it('does not redeem the code again when its page is reloaded', async () => {
    const { state } = startSignIn('google', '', 4517)
    reply({ scope: GRANTED, id_token: idToken({ email: 'me@gmail.com' }), refresh_token: 'r', access_token: 'a', expires_in: 3600 })
    await finishSignIn({ state, code: 'c' })
    await expect(finishSignIn({ state, code: 'c' })).resolves.toEqual({})
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(signInStatus(state)).toMatchObject({ status: 'done', accountId: listAccounts()[0].id })
  })

  it('keeps the access token so the first connection needs no refresh', async () => {
    const { state } = startSignIn('google', '', 4517)
    reply({ scope: GRANTED, id_token: idToken({ email: 'me@gmail.com' }), refresh_token: 'r', access_token: 'fresh', expires_in: 3600 })
    await finishSignIn({ state, code: 'c' })
    expect(await accessToken(listAccounts()[0])).toBe('fresh')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('saves a personal Microsoft account', async () => {
    const { state } = startSignIn('microsoft', '', 4517)
    reply({ scope: GRANTED, id_token: idToken({ preferred_username: 'Me@Outlook.com' }), refresh_token: 'r', access_token: 'a', expires_in: 3600 })
    await finishSignIn({ state, code: 'c' })
    expect(fetch.mock.calls[0][0]).toBe('https://login.microsoftonline.com/common/oauth2/v2.0/token')
    expect(requests[0].body).not.toHaveProperty('client_secret')
    expect(requests[0].body.scope).toBe(MICROSOFT_SCOPE)
    expect(listAccounts()[0]).toMatchObject({ kind: 'microsoft', name: '', email: 'me@outlook.com', smtp: { host: 'smtp-mail.outlook.com', port: 587 } })
  })

  it('saves a work Microsoft account with Microsoft 365’s servers', async () => {
    const { state } = startSignIn('microsoft', '', 4517)
    reply({ scope: GRANTED, id_token: idToken({ email: 'me@company.com', name: 'Me' }), refresh_token: 'r', access_token: 'a', expires_in: 3600 })
    await finishSignIn({ state, code: 'c' })
    expect(listAccounts()[0]).toMatchObject({ imap: { host: 'outlook.office365.com', port: 993 }, smtp: { host: 'smtp.office365.com', port: 587 } })
  })

  it('asks Microsoft for mail alone when it refuses the rest', async () => {
    const { state, url } = startSignIn('microsoft', 'me@work.org', 4517)
    const { next } = await finishSignIn({ state, error: 'access_denied', error_description: 'AADSTS65004: User declined to consent to access the app.' })
    expect(paramsOf(next)).toEqual({ ...paramsOf(url), scope: MICROSOFT_SCOPE })
    expect(signInStatus(state).status).toBe('waiting')
    expect(fetch).not.toHaveBeenCalled()

    reply({ id_token: idToken({ email: 'me@work.org' }), refresh_token: 'r', access_token: 'a', expires_in: 3600 })
    expect(await finishSignIn({ state, code: 'c' })).toEqual({})
    expect(requests[0].body.code_verifier).toEqual(expect.any(String))
    expect(listAccounts()).toEqual([expect.objectContaining({ email: 'me@work.org' })])
  })

  it('says plainly that no access was given', async () => {
    const { state } = startSignIn('microsoft', '', 4517)
    await finishSignIn({ state, error: 'access_denied' })
    const plain = 'Microsoft hasn’t given Dispatch access. If you asked your admin to approve it, sign in again once they have.'
    await expect(finishSignIn({ state, error: 'access_denied', error_description: 'AADSTS65004: User declined to consent to access the app.' })).rejects.toThrow(plain)
    expect(signInStatus(state)).toMatchObject({ status: 'failed', error: plain })
    expect(fetch).not.toHaveBeenCalled()
    expect(listAccounts()).toEqual([])

    const google = startSignIn('google', '', 4517)
    await expect(finishSignIn({ state: google.state, error: 'access_denied' })).rejects.toThrow('Google hasn’t given Dispatch access.')
  })

  it('says what a refused sign-in for more meant', async () => {
    const { state } = startSignIn('microsoft', 'me@work.org', 4517, ['settings'])
    await expect(finishSignIn({ state, error: 'access_denied' })).rejects.toThrow(
      'Microsoft hasn’t allowed it. At work or school, your organization’s admin may have to approve it first.',
    )
  })

  it('refuses a Google account whose mail was unticked', async () => {
    const { state } = startSignIn('google', '', 4517)
    reply({ scope: `openid ${SETTINGS}`, id_token: idToken({ email: 'me@gmail.com' }), refresh_token: 'r', access_token: 'a', expires_in: 3600 })
    await expect(finishSignIn({ state, code: 'c' })).rejects.toThrow('Google hasn’t given Dispatch access to your mail.')
    expect(listAccounts()).toEqual([])
  })

  it.each([
    ['google', 'microsoft', 'Google'],
    ['microsoft', 'google', 'Microsoft'],
  ])('keeps a %s account when its address signs in with %s', async (kind, provider, title) => {
    const kept = saveAccount({ kind, name: 'Me', email: 'me@company.example', username: 'me@company.example', imap: {}, smtp: {} })
    setSecret(kept.id, 'refresh-1')
    const { state } = startSignIn(provider, '', 4517)
    reply({ scope: GRANTED, id_token: idToken({ email: 'me@company.example' }), refresh_token: 'refresh-2', access_token: 'a', expires_in: 3600 })
    const error = `This address is already added with ${title}. Remove that account first.`
    await expect(finishSignIn({ state, code: 'c' })).rejects.toThrow(error)
    expect(signInStatus(state)).toMatchObject({ status: 'failed', error })
    expect(listAccounts()).toEqual([expect.objectContaining({ id: kept.id, kind })])
    expect(getSecret(kept.id)).toBe('refresh-1')
  })

  it('turns an account with a password into one signed in', async () => {
    const { id } = saveAccount({ kind: 'password', name: 'Me', email: 'me@company.example', username: 'me@company.example', imap: {}, smtp: {} })
    const { state } = startSignIn('microsoft', '', 4517)
    reply({ id_token: idToken({ email: 'me@company.example' }), refresh_token: 'r', access_token: 'a', expires_in: 3600 })
    await finishSignIn({ state, code: 'c' })
    expect(listAccounts()).toEqual([expect.objectContaining({ id, kind: 'microsoft' })])
  })

  it('fails with the provider’s reason for other errors', async () => {
    const { state } = startSignIn('google', '', 4517)
    await expect(finishSignIn({ state, error: 'invalid_scope', error_description: 'Some requested scopes were invalid.' })).rejects.toThrow('Some requested scopes were invalid.')
    expect(signInStatus(state)).toMatchObject({ status: 'failed', error: 'Some requested scopes were invalid.' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('fails with the error code when there is no description', async () => {
    const { state } = startSignIn('google', '', 4517)
    await expect(finishSignIn({ state, error: 'server_error' })).rejects.toThrow('server_error')
  })

  it('fails when the code is refused', async () => {
    const { state } = startSignIn('google', '', 4517)
    reply({ error: 'invalid_grant', error_description: 'Bad code.' }, 400)
    await expect(finishSignIn({ state, code: 'c' })).rejects.toThrow('Bad code.')
    expect(signInStatus(state)).toMatchObject({ status: 'failed', error: 'Bad code.' })

    const second = startSignIn('google', '', 4517)
    reply({ error: 'invalid_grant' }, 400)
    await expect(finishSignIn({ state: second.state, code: 'c' })).rejects.toThrow('invalid_grant')

    const third = startSignIn('google', '', 4517)
    reply({}, 500)
    await expect(finishSignIn({ state: third.state, code: 'c' })).rejects.toThrow('The sign-in was refused.')
  })

  it('does not know a sign-in it did not start', async () => {
    await expect(finishSignIn({ state: 'made-up', code: 'c' })).rejects.toThrow('This sign-in has expired. Start it again in Dispatch.')
  })
})

describe('accessToken', () => {
  let n = 0
  function account(kind = 'google') {
    n += 1
    const saved = saveAccount({ kind, name: '', email: `user${n}@example.com`, username: `user${n}@example.com`, imap: {}, smtp: {} })
    setSecret(saved.id, 'refresh-1')
    return saved
  }

  it('redeems the stored refresh token only when the access token is about to expire', async () => {
    vi.useFakeTimers({ now: new Date('2026-10-21T10:00:00Z'), toFake: ['Date'] })
    const a = account()
    reply({ access_token: 'one', expires_in: 3600 })
    expect(await accessToken(a)).toBe('one')
    expect(requests[0].body).toEqual({ client_id: 'google-id', client_secret: 'google-secret', grant_type: 'refresh_token', refresh_token: 'refresh-1' })

    vi.setSystemTime(new Date('2026-10-21T10:58:00Z'))
    expect(await accessToken(a)).toBe('one')
    expect(fetch).toHaveBeenCalledTimes(1)

    vi.setSystemTime(new Date('2026-10-21T10:59:30Z'))
    reply({ access_token: 'two', expires_in: 3600 })
    expect(await accessToken(a)).toBe('two')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('says the provider can’t be reached while offline', async () => {
    fetch.mockImplementationOnce(async () => Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } })))
    await expect(accessToken(account())).rejects.toMatchObject({ message: 'Couldn’t reach Google.', unreachable: true })
  })

  it('asks to sign in again once the provider signed Dispatch out', async () => {
    reply({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, 400)
    await expect(accessToken(account())).rejects.toMatchObject({ access: 'google', permission: 'mail' })
    reply({ error: 'invalid_grant', error_description: 'AADSTS700082: The refresh token has expired due to inactivity.' }, 400)
    await expect(accessToken(account('microsoft'), 'https://graph.microsoft.com/Calendars.ReadWrite')).rejects.toMatchObject({ access: 'microsoft', permission: 'mail' })
    reply({ error: 'invalid_grant', error_description: 'AADSTS65001: The user or administrator has not consented.' }, 400)
    await expect(accessToken(account('microsoft'), 'https://graph.microsoft.com/Calendars.ReadWrite')).rejects.not.toHaveProperty('access')
  })

  it('knows the scopes Google granted from its token', async () => {
    const a = account()
    reply({ access_token: 'one', expires_in: 3600, scope: 'https://mail.google.com/ openid' })
    expect(await hasScope(a, 'https://mail.google.com/')).toBe(true)
    expect(await hasScope(a, 'https://www.googleapis.com/auth/gmail.settings.basic')).toBe(false)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('gets a shared mailbox’s tokens through the account it was added through', async () => {
    const parent = account('microsoft')
    const shared = saveAccount({ kind: 'microsoft', via: parent.id, name: 'Info', email: 'info@example.com', username: 'info@example.com', imap: {}, smtp: {} })
    reply({ access_token: 'theirs', refresh_token: 'refresh-2', expires_in: 3600 })
    expect(await accessToken(shared, 'https://graph.microsoft.com/Mail.Send.Shared')).toBe('theirs')
    expect(requests[0].body).toMatchObject({ refresh_token: 'refresh-1', scope: 'https://graph.microsoft.com/Mail.Send.Shared' })
    expect(getSecret(parent.id)).toBe('refresh-2')
    expect(() => getSecret(shared.id)).toThrow('No password or sign-in')
    expect(await accessToken(parent, 'https://graph.microsoft.com/Mail.Send.Shared')).toBe('theirs')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('stores a rotated refresh token in place of the old one', async () => {
    const a = account('microsoft')
    reply({ access_token: 'one', refresh_token: 'refresh-2', expires_in: 3600 })
    await accessToken(a)
    expect(getSecret(a.id)).toBe('refresh-2')
  })

  it('refreshes once for everything that asks at the same time', async () => {
    const a = account('microsoft')
    reply({ access_token: 'one', refresh_token: 'refresh-2', expires_in: 3600 })
    expect(await Promise.all([accessToken(a), accessToken(a), accessToken(a)])).toEqual(['one', 'one', 'one'])
    expect(fetch).toHaveBeenCalledTimes(1)
    const scoped = account('microsoft')
    reply({ error: 'temporarily_unavailable' }, 503)
    await expect(Promise.all([accessToken(scoped, GRAPH_SEND_SCOPE), accessToken(scoped, GRAPH_SEND_SCOPE)])).rejects.toThrow('temporarily_unavailable')
    reply({ access_token: 'graph', expires_in: 3600 })
    expect(await accessToken(scoped, GRAPH_SEND_SCOPE)).toBe('graph')
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('keeps the refresh token when none comes back', async () => {
    const a = account()
    reply({ access_token: 'one', expires_in: 3600 })
    await accessToken(a)
    expect(getSecret(a.id)).toBe('refresh-1')
  })

  it('keeps a token per scope', async () => {
    const a = account('microsoft')
    reply({ access_token: 'imap', expires_in: 3600 })
    reply({ access_token: 'graph', expires_in: 3600 })
    expect(await accessToken(a)).toBe('imap')
    expect(await accessToken(a, GRAPH_SEND_SCOPE)).toBe('graph')
    expect(requests[0].body.scope).toBe(MICROSOFT_SCOPE)
    expect(requests[1].body.scope).toBe(GRAPH_SEND_SCOPE)
    expect(await accessToken(a)).toBe('imap')
    expect(await accessToken(a, GRAPH_SEND_SCOPE)).toBe('graph')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('keeps tokens apart per account', async () => {
    const [a, b] = [account(), account()]
    reply({ access_token: 'for-a', expires_in: 3600 })
    reply({ access_token: 'for-b', expires_in: 3600 })
    expect(await accessToken(a)).toBe('for-a')
    expect(await accessToken(b)).toBe('for-b')
  })

  it('keeps no refresh token for an account removed while it refreshed', async () => {
    const a = account('microsoft')
    fetch.mockImplementationOnce(async () => {
      await removeAccount(a.id)
      return { ok: true, status: 200, json: async () => ({ access_token: 'one', refresh_token: 'refresh-2', expires_in: 3600 }) }
    })
    await expect(accessToken(a)).rejects.toMatchObject({ code: 'NO_ACCOUNT' })
    expect(hasSecret(a.id)).toBe(false)
  })

  it('forgets a removed account’s access tokens', async () => {
    const a = account('microsoft')
    reply({ access_token: 'imap', expires_in: 3600 })
    reply({ access_token: 'graph', expires_in: 3600 })
    await accessToken(a)
    await accessToken(a, GRAPH_SEND_SCOPE)
    await removeAccount(a.id)
    await expect(accessToken(a)).rejects.toThrow('No password or sign-in')
    await expect(accessToken(a, GRAPH_SEND_SCOPE)).rejects.toThrow('No password or sign-in')
  })

  it('fails without a stored refresh token', async () => {
    const a = saveAccount({ kind: 'google', name: '', email: 'nosecret@example.com', username: '', imap: {}, smtp: {} })
    await expect(accessToken(a)).rejects.toThrow('No password or sign-in is saved for this account.')
  })
})

describe('permissions', () => {
  const add = (kind) => {
    const saved = saveAccount({ kind, name: '', email: `${kind}@example.com`, username: '', imap: {}, smtp: {} })
    setSecret(saved.id, 'refresh')
    return saved
  }

  it('has none for an account with a password', async () => {
    expect(await permissions(add('password'))).toEqual([])
  })

  it('knows what Google granted', async () => {
    reply({ access_token: 'a', expires_in: 3600, scope: `https://mail.google.com/ ${SETTINGS} https://www.googleapis.com/auth/contacts.readonly` })
    expect(await permissions(add('google'))).toEqual([
      { id: 'settings', what: 'Change the auto-reply, filters and signatures', scopes: [SETTINGS], admin: false, granted: true },
      { id: 'contacts', what: 'Show your contacts’ pictures and who they are', scopes: CONTACTS.split(' '), admin: false, granted: false },
      { id: 'calendars', what: 'Show your calendars', scopes: GOOGLE_CALENDAR_SCOPES, admin: false, granted: false },
      { id: 'free-busy', what: 'Show when guests are free', scopes: ['https://www.googleapis.com/auth/calendar.events.freebusy'], admin: false, granted: false },
      { id: 'save-contacts', what: 'Save people to your contacts', scopes: [GOOGLE_CONTACTS_WRITE_SCOPE], admin: false, granted: false },
      { id: 'tasks', what: 'Show and change your tasks', scopes: ['https://www.googleapis.com/auth/tasks'], admin: false, granted: false },
      { id: 'files', what: 'Show the names of Drive files you link to', scopes: ['https://www.googleapis.com/auth/drive.metadata.readonly'], admin: false, granted: false },
      { id: 'uploads', what: 'Send files too large for mail as links to your Drive', scopes: ['https://www.googleapis.com/auth/drive.file'], admin: false, granted: false },
    ])
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('counts Google’s contacts scope as reading them too', async () => {
    reply({ access_token: 'a', expires_in: 3600, scope: `https://mail.google.com/ ${GOOGLE_CONTACTS_WRITE_SCOPE} https://www.googleapis.com/auth/contacts.other.readonly` })
    const granted = Object.fromEntries((await permissions(add('google'))).map((p) => [p.id, p.granted]))
    expect(granted).toEqual({ settings: false, contacts: true, calendars: false, 'free-busy': false, 'save-contacts': true, tasks: false, files: false, uploads: false })
  })

  it('asks Google for saving to contacts at sign-in, Microsoft only when asked', () => {
    const scopesOf = (url) => new URL(url).searchParams.get('scope').split(' ')
    expect(scopesOf(startSignIn('google', '', 4000).url)).toContain(GOOGLE_CONTACTS_WRITE_SCOPE)
    expect(scopesOf(startSignIn('microsoft', '', 4000).url)).not.toContain('https://graph.microsoft.com/Contacts.ReadWrite')
    expect(scopesOf(startSignIn('google', '', 4000, ['save-contacts']).url)).toContain(GOOGLE_CONTACTS_WRITE_SCOPE)
    expect(scopesOf(startSignIn('microsoft', '', 4000, ['save-contacts']).url)).toEqual(
      expect.arrayContaining(['https://graph.microsoft.com/Contacts.Read', 'https://graph.microsoft.com/Contacts.ReadWrite']),
    )
  })

  it('asks Microsoft for a token for each scope', async () => {
    const account = add('microsoft')
    fetch.mockImplementation(async (url, init) => {
      const { scope } = Object.fromEntries(init.body)
      if (scope === GRAPH_SEND_SCOPE) return { ok: true, status: 200, json: async () => ({ access_token: 'send', expires_in: 3600 }) }
      return { ok: false, status: 400, json: async () => ({ error: 'invalid_grant', error_description: 'AADSTS65001: The user or administrator has not consented.' }) }
    })
    expect(await permissions(account)).toEqual([
      { id: 'send', what: 'Send mail', scopes: [GRAPH_SEND_SCOPE], admin: false, granted: true },
      {
        id: 'settings',
        what: 'Change the auto-reply and filters',
        scopes: ['https://graph.microsoft.com/MailboxSettings.ReadWrite', 'https://graph.microsoft.com/Mail.ReadBasic'],
        admin: false,
        granted: false,
      },
      { id: 'labels', what: 'Label mail and report junk to Microsoft', scopes: ['https://graph.microsoft.com/Mail.ReadWrite'], admin: false, granted: false },
      { id: 'pictures', what: 'Show colleagues’ pictures', scopes: ['https://graph.microsoft.com/ProfilePhoto.Read.All'], admin: true, granted: false },
      { id: 'profiles', what: 'Show colleagues’ titles and departments', scopes: ['https://graph.microsoft.com/User.Read.All'], admin: true, granted: false },
      { id: 'contacts', what: 'Show your contacts in People and who they are', scopes: ['https://graph.microsoft.com/Contacts.Read'], admin: false, granted: false },
      { id: 'calendars', what: 'Show your calendars', scopes: ['https://graph.microsoft.com/Calendars.ReadWrite'], admin: false, granted: false },
      {
        id: 'shared',
        what: 'Open shared mailboxes and send from them',
        scopes: ['https://graph.microsoft.com/Mail.Read.Shared', 'https://graph.microsoft.com/Mail.Send.Shared'],
        admin: false,
        granted: false,
      },
      { id: 'shared-calendars', what: 'Show shared mailboxes’ calendars', scopes: ['https://graph.microsoft.com/Calendars.ReadWrite.Shared'], admin: false, granted: false },
      { id: 'groups', what: 'Suggest your organization’s groups', scopes: ['https://graph.microsoft.com/People.Read'], admin: false, granted: false },
      {
        id: 'group-members',
        what: 'Show who is in your organization’s groups',
        scopes: ['https://graph.microsoft.com/GroupMember.Read.All', 'https://graph.microsoft.com/User.ReadBasic.All'],
        admin: true,
        granted: false,
      },
      {
        id: 'save-contacts',
        what: 'Save people to your contacts',
        scopes: ['https://graph.microsoft.com/Contacts.Read', 'https://graph.microsoft.com/Contacts.ReadWrite'],
        admin: false,
        granted: false,
      },
      { id: 'tasks', what: 'Show and change your tasks', scopes: ['https://graph.microsoft.com/Tasks.ReadWrite'], admin: false, granted: false },
      { id: 'files', what: 'Show the names of OneDrive and SharePoint files you link to', scopes: ['https://graph.microsoft.com/Files.Read.All'], admin: false, granted: false },
      { id: 'uploads', what: 'Send files too large for mail as links to your OneDrive', scopes: ['https://graph.microsoft.com/Files.ReadWrite'], admin: false, granted: false },
    ])
    expect((await permissions({ ...account, email: 'me@outlook.com' })).map((p) => p.id)).toEqual(['send', 'settings', 'labels', 'contacts', 'calendars', 'save-contacts', 'tasks', 'files', 'uploads'])
    fetch.mockImplementation(async () => ({ ok: false, status: 503, json: async () => ({ error: 'temporarily_unavailable' }) }))
    await expect(permissions(add('microsoft'))).rejects.toThrow('temporarily_unavailable')
  })
})
