import { token, base, port, shortcutsKey, api, events, withHost, account, summary, staticDir, server, broadcast, tell, close, settled, draftAt, taskAction, mailAction, hasDoneFolder, makeDoneFolder, scheduleEvents, sendHeld } from '../test/backend.ts'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, basename } from 'node:path'
import { describe, expect, it, vi, afterAll, beforeAll, beforeEach, afterEach } from 'vitest'
import { dataFile } from '../test/platform.ts'
import { getSecret, setSecret } from './secrets.ts'
import { listAccounts, saveAccount } from './accounts/accounts.ts'
import { arrived } from './accounts/adding.ts'
import { settings, storedSetting } from './settings.ts'
import { readData } from './files.ts'
import { DEFAULT_SETTINGS } from './api/settings.ts'
import { AI_OFF } from './api/ai.ts'
import { saveAddressBooks } from './contacts/addressbooks.ts'
import { jobs, saveJobs } from './mail/schedule.ts'
import { muted, saveMuted } from './mail/mute.ts'
import { startServer } from './index.ts'
import * as cache from './mail/cache.ts'
import * as cached from './mail/cacheReading.ts'
import { request, Server, createServer } from 'node:http'
import { simpleParser } from 'mailparser'
import { startAiStub } from '../test/ai-stub.ts'
import * as booking from './calendar/booking.ts'
import * as calendars from './calendar/calendars.ts'
import * as tasks from './tasks/tasks.ts'
import { remindersFile } from '../test/fake-reminders.ts'
import { translateFile } from '../test/fake-translate.ts'
import { mapsLink } from './calendar/places.ts'
import * as keptHere from './mail/kept.ts'
import { mocks } from '../test/backend-mocks.ts'
import * as copy from './calendar/copy.ts'
import * as calendarReading from './calendar/reading.ts'
import * as sources from './calendar/sources.ts'
import * as caldav from './calendar/caldav.ts'
import { rowId } from './syncing.ts'
import { standIn } from '../test/stand-in.ts'
import * as db from './tasks/db.ts'
import * as store from './feeds/store.ts'
import { FEEDS } from './mail/listed.ts'
import { privacyPane } from './system/privacy.ts'

const { mail, smtp, oauth, pictures, saved, identities, caller, schedule, calendarAccess } = mocks

describe('Shortcuts', () => {
  const ask = async (path, key = shortcutsKey, method = 'GET') => {
    const response = await fetch(`${base}/api/shortcuts/${path}`, { method, headers: { 'x-dispatch-shortcuts': key } })
    return { status: response.status, body: await response.json().catch(() => null) }
  }
  const found = (uid, date, fields = {}) => ({
    ...summary('me@example.com', uid, date),
    messageId: `<m${uid}@example.com>`,
    from: { name: 'Anna', address: 'anna@example.com' },
    to: [{ name: '', address: 'me@example.com' }],
    subject: `Message ${uid}`,
    snippet: 'Hello',
    seen: false,
    starred: false,
    ...fields,
  })

  it('reads with its own key and never changes anything', async () => {
    account('me@example.com')
    expect((await ask('accounts', 'wrong')).status).toBe(401)
    expect((await ask('accounts')).body).toEqual({ accounts: [{ id: 'me@example.com', name: 'me@example.com' }] })
    expect((await fetch(`${base}/api/settings`, { headers: { 'x-dispatch-shortcuts': shortcutsKey } })).status).toBe(401)
    expect((await fetch(`${base}/api/accounts`, { headers: { 'x-dispatch-shortcuts': shortcutsKey } })).status).toBe(401)
    expect((await ask('find?q=hi', shortcutsKey, 'POST')).status).toBe(401)
    expect((await ask('message?id=me@example.com:INBOX:1')).status).toBe(401)
    expect((await fetch(`${base}/api/cli/message?id=me@example.com:INBOX:1`, { headers: { 'x-dispatch-shortcuts': shortcutsKey } })).status).toBe(401)
  })

  it('counts what is unread', async () => {
    account('me@example.com')
    account('work@example.com', { name: 'Work' })
    mail.unread.mockImplementation(async (a) => (a.email === 'me@example.com' ? 3 : 4))
    expect((await ask('unread')).body).toEqual({ unread: 7 })
    expect((await ask('unread?account=Work')).body).toEqual({ unread: 4 })
    expect((await ask('unread?account=nobody@example.com')).body.error).toBe('Dispatch has no account named nobody@example.com.')
  })

  it('finds the newest messages a search finds', async () => {
    account('me@example.com')
    mail.search.mockResolvedValue([found(1, '2026-10-20T10:00:00.000Z'), found(2, '2026-10-22T10:00:00.000Z', { seen: true }), found(3, '2026-10-21T10:00:00.000Z', { messageId: null })])
    const { body } = await ask('find?q=from%3Aanna&limit=5')
    expect(mail.search).toHaveBeenCalledWith(expect.objectContaining({ email: 'me@example.com' }), 'INBOX', 'from:anna', [], 5)
    expect(body.messages.map((m) => m.subject)).toEqual(['Message 2', 'Message 1'])
    expect(body.messages[0]).toEqual({
      id: 'me@example.com:INBOX:2',
      link: 'dispatch://message?id=%3Cm2%40example.com%3E&account=me%40example.com',
      subject: 'Message 2',
      from: 'Anna',
      address: 'anna@example.com',
      to: ['me@example.com'],
      date: '2026-10-22T10:00:00.000Z',
      preview: 'Hello',
      unread: false,
      starred: false,
      account: 'me@example.com',
      messageId: '<m2@example.com>',
    })
    expect((await ask('find?q=from%3Aanna&limit=1')).body.messages).toHaveLength(1)
    expect((await ask('find?q=')).status).toBe(400)
  })
})

describe('who may ask', () => {
  it('offers the running version’s source without an API token', async () => {
    vi.stubEnv('DISPATCH_SOURCE_URL', 'https://example.org/dispatch/source.tar.gz')
    try {
      const result = await fetch(`${base}/source`, { redirect: 'manual' })
      expect(result.status).toBe(302)
      expect(result.headers.get('location')).toBe('https://example.org/dispatch/source.tar.gz')
    } finally { vi.unstubAllEnvs() }
  })
  it('refuses requests that do not name this machine as host', async () => {
    expect(await withHost('/', 'evil.example:80')).toBe(403)
    expect(await withHost('/api/accounts', 'evil.example')).toBe(403)
    expect(await withHost('/api/accounts', '127.0.0.1.evil.example:80')).toBe(403)
    expect(await withHost('/oauth/callback?state=s', 'evil.example:80')).toBe(403)
    expect(oauth.finishSignIn).not.toHaveBeenCalled()
  })

  it('answers requests to localhost or 127.0.0.1', async () => {
    expect(await withHost('/api/settings', `localhost:${port}`)).toBe(200)
    expect(await withHost('/api/settings', `127.0.0.1:${port}`)).toBe(200)
  })

  it('answers the API only with the token in the header, never in the address', async () => {
    expect((await fetch(`${base}/api/settings`)).status).toBe(401)
    expect(await (await fetch(`${base}/api/settings`)).json()).toEqual({ error: 'Not authorized.' })
    expect((await fetch(`${base}/api/settings`, { headers: { 'x-dispatch-token': 'wrong' } })).status).toBe(401)
    expect((await fetch(`${base}/api/settings`, { headers: { 'x-dispatch-token': token.slice(0, -1) } })).status).toBe(401)
    expect((await fetch(`${base}/api/settings`, { headers: { 'x-dispatch-token': token } })).status).toBe(200)
    expect((await fetch(`${base}/api/settings?token=${token}`)).status).toBe(401)
  })

  it('lets what the page fetches by address go with the cookie, which only reads', async () => {
    expect((await fetch(`${base}/api/session`, { method: 'POST' })).headers.get('set-cookie')).toBe(null)
    const session = await fetch(`${base}/api/session`, { method: 'POST', headers: { 'x-dispatch-token': token } })
    const set = session.headers.get('set-cookie')
    expect(set).toBe(`dispatch-${port}=${token}; Path=/api; HttpOnly; SameSite=Strict`)
    const cookie = set.split(';')[0]
    expect((await fetch(`${base}/api/settings`, { headers: { cookie } })).status).toBe(200)
    expect((await fetch(`${base}/api/folders`, { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: '{}' })).status).toBe(401)
    expect((await fetch(`${base}/api/settings`, { headers: { cookie: `dispatch-${port}=wrong` } })).status).toBe(401)
    expect((await fetch(`${base}/api/settings`, { headers: { cookie: `dispatch-1=${token}` } })).status).toBe(401)
    expect((await fetch(`${base}/api/session`, { method: 'POST', headers: { cookie } })).status).toBe(401)
  })

  it('takes a megabyte of JSON from most routes', async () => {
    const post = (path) =>
      fetch(`${base}/api/${path}`, { method: 'POST', headers: { 'x-dispatch-token': token, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'x'.repeat(2_000_000) }) })
    expect((await post('folders')).status).toBe(413)
    expect((await post('templates')).status).not.toBe(413)
    expect((await post('tasks/any/files')).status).not.toBe(413)
  })

  it('does not start with an empty token', async () => {
    await expect(startServer({ port: 0, token: '' })).rejects.toThrow('token')
    await expect(startServer({ port: 0, token: '  ' })).rejects.toThrow('token')
  })

  it('lets mail dragged out to the Finder be fetched once', async () => {
    const { id } = account('files@example.com')
    mail.sources.mockImplementation(async function* () {
      yield { source: Buffer.from('Subject: Grüße\r\n\r\nHello\r\n'), internalDate: new Date('2026-01-05T09:04:03Z'), flags: new Set(['\\Seen']) }
    })
    mail.original.mockResolvedValue(Buffer.from('Subject: Grüße\r\n\r\nHello\r\n'))
    const items = [{ accountId: id, folder: 'INBOX', uid: 7 }]
    await api('mbox', { selection: 'dragged-one', items })
    const eml = await fetch(`${base}/api/eml?selection=dragged-one`)
    expect(eml.status).toBe(200)
    expect(mail.original).toHaveBeenLastCalledWith(expect.objectContaining({ id }), 'INBOX', 7)
    expect(eml.headers.get('content-disposition')).toBe(`attachment; filename="Gr??e.eml"; filename*=UTF-8''Gr%C3%BC%C3%9Fe.eml`)
    expect(eml.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
    expect(await eml.text()).toBe('Subject: Grüße\r\n\r\nHello\r\n')
    expect((await fetch(`${base}/api/eml?selection=dragged-one`)).status).toBe(401)
    await api('mbox', { selection: 'dragged-two', items })
    const mbox = await fetch(`${base}/api/mbox?selection=dragged-two&name=Inbox`)
    expect(mbox.headers.get('x-content-type-options')).toBe('nosniff')
    expect(await mbox.text()).toBe('From MAILER-DAEMON Mon Jan  5 09:04:03 2026\nStatus: RO\nSubject: Grüße\n\nHello\n\n')
    expect((await fetch(`${base}/api/mbox?selection=dragged-two&name=Inbox`)).status).toBe(401)
    await api('mbox', { selection: 'dragged-three', items })
    expect((await fetch(`${base}/api/eml?account=${id}&folder=INBOX&uid=8&selection=dragged-three`)).status).toBe(200)
    expect(mail.original).toHaveBeenLastCalledWith(expect.objectContaining({ id }), 'INBOX', 7)
    await api('mbox', { selection: 'dragged-four', items })
    expect((await fetch(`${base}/api/settings?selection=dragged-four`)).status).toBe(401)
    expect((await fetch(`${base}/api/eml?account=${id}&folder=INBOX&uid=7`)).status).toBe(401)
  })

  it('saves a message as .eml as it came', async () => {
    const { id } = account('offline@example.com')
    const original = Buffer.from('Subject: =?UTF-8?Q?[Buchungsbest=C3=A4tigung]_Harbour_Lane?=\r\nDKIM-Signature: v=1; d=trip.com\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\n\r\nBooking 42\r\n--b--\r\n')
    mail.original.mockResolvedValueOnce(original)
    const eml = await fetch(`${base}/api/eml?account=${id}&folder=INBOX&uid=7`, { headers: { 'x-dispatch-token': token } })
    expect(eml.status).toBe(200)
    expect(eml.headers.get('content-disposition')).toContain(`filename*=UTF-8''%5BBuchungsbest%C3%A4tigung%5D%20Harbour%20Lane.eml`)
    expect(Buffer.from(await eml.arrayBuffer()).equals(original)).toBe(true)
    mail.original.mockRejectedValueOnce(Object.assign(new Error('getaddrinfo ENOTFOUND imap.example.com'), { code: 'ENOTFOUND' }))
    const gone = await fetch(`${base}/api/eml?account=${id}&folder=INBOX&uid=10`, { headers: { 'x-dispatch-token': token } })
    expect([gone.status, (await gone.json()).error]).toEqual([500, 'getaddrinfo ENOTFOUND imap.example.com'])
  })

  it('saves as mbox more messages than an address can name, with the token or without', async () => {
    const { id } = account('many@example.com')
    mail.sources.mockImplementation(async function* (_account, _folder, uids) {
      for (const uid of uids) yield { source: Buffer.from(`Subject: ${uid}\r\n\r\nHi\r\n`), internalDate: new Date('2026-01-05T09:04:03Z'), flags: new Set() }
    })
    const items = Array.from({ length: 150 }, (_, i) => ({ accountId: id, folder: 'INBOX', uid: i + 1 }))
    for (const headers of [{ 'x-dispatch-token': token }, {}]) {
      expect((await api('mbox', { selection: 's1', items })).status).toBe(200)
      const mbox = await fetch(`${base}/api/mbox?selection=s1&name=Chosen`, { headers })
      expect(mbox.status).toBe(200)
      expect(mbox.headers.get('content-disposition')).toBe('attachment; filename=Chosen.mbox')
      expect((await mbox.text()).match(/^From MAILER-DAEMON /gm)).toHaveLength(150)
    }
    expect(mail.sources).toHaveBeenLastCalledWith(expect.objectContaining({ id }), 'INBOX', items.map((i) => i.uid))
    expect((await fetch(`${base}/api/mbox?selection=other&name=Chosen`, { headers: { 'x-dispatch-token': token } })).status).toBe(404)
  })

  it('serves the UI without the token, under a policy that runs only its own scripts', async () => {
    const response = await fetch(`${base}/`)
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('<title>Dispatch</title>')
    expect(response.headers.get('content-security-policy')).toBe(
      "default-src 'self'; script-src 'self'; img-src * data: blob:; media-src * data: blob:; style-src * 'unsafe-inline'; font-src * data:; frame-src 'self'; connect-src 'self' blob:; frame-ancestors 'self'",
    )
  })

  it('serves the UI with its types fixed and no referrer', async () => {
    const { headers } = await fetch(`${base}/`)
    expect(headers.get('x-content-type-options')).toBe('nosniff')
    expect(headers.get('referrer-policy')).toBe('no-referrer')
    expect(headers.get('strict-transport-security')).toBeNull()
  })

  it('answers an unknown error as JSON', async () => {
    const { status, body } = await api('conversation', { accountId: 'missing', folder: 'INBOX', threadId: null })
    expect(status).toBe(500)
    expect(body).toEqual({ error: 'That account no longer exists.' })
  })

  it('answers with the status an error carries', async () => {
    const { status, body } = await api('shortcuts/unread?account=nobody')
    expect(status).toBe(404)
    expect(body).toEqual({ error: 'Dispatch has no account named nobody.' })
  })

  it('refuses a body of the wrong shape with a 400', async () => {
    const wrong = [
      ['discover', {}],
      ['discover', { email: 5 }],
      ['accounts', { email: ['a@b.c'] }],
      ['oauth', {}],
      ['oauth', { provider: 'toString' }],
      ['mute', {}],
      ['restore', {}],
      ['bounce/invitation', {}],
      ['refresh', { accountId: 'feeds', folder: { a: 1 } }],
      ['feeds/open', {}],
      ['calendars/refresh', { id: { a: 1 } }],
    ]
    for (const [path, sent] of wrong) {
      const { status, body } = await api(path, sent)
      expect([path, status]).toEqual([path, 400])
      expect(body).toEqual({ error: 'That isn’t something Dispatch can use.' })
    }
  })
})

describe('sign-in', () => {
  it('finishes a sign-in the browser comes back with', async () => {
    const response = await fetch(`${base}/oauth/callback?state=s1&code=c1`)
    expect(response.status).toBe(200)
    const page = await response.text()
    expect(page).toContain('<h1>You are signed in</h1>')
    expect(page).toContain('Close this tab and go back to Dispatch.')
    expect(page).not.toContain('Not everything')
    expect(oauth.finishSignIn).toHaveBeenCalledWith({ state: 's1', code: 'c1' })
  })

  it('tells the window of the account signed in', async () => {
    oauth.signInStatus.mockReturnValue({ status: 'done', accountId: 'a1' })
    const stream = await events()
    await fetch(`${base}/oauth/callback?state=s1&code=c1`)
    let event
    do event = await stream.next()
    while (event.type === 'settings')
    expect(event).toEqual({ type: 'accounts' })
    stream.close()
  })

  it('hands on the reason the provider gives for a refusal', async () => {
    await fetch(`${base}/oauth/callback?state=s1&error=invalid_scope&error_description=Not%20allowed`)
    expect(oauth.finishSignIn).toHaveBeenCalledWith({ state: 's1', error: 'invalid_scope', error_description: 'Not allowed' })
  })

  it('looks up the pictures of an account that signs in again', async () => {
    oauth.signInStatus.mockReturnValue({ status: 'done', accountId: 'a1' })
    expect((await fetch(`${base}/oauth/callback?state=s1&code=c1`)).status).toBe(200)
    expect(oauth.signInStatus).toHaveBeenCalledWith('s1')
    expect(saved.forget).toHaveBeenCalledWith('a1')
  })

  it('goes on to the sign-in page the provider is asked again on', async () => {
    oauth.finishSignIn.mockResolvedValue({ next: 'https://login.example.com/again' })
    const response = await fetch(`${base}/oauth/callback?state=s1&error=access_denied`, { redirect: 'manual' })
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('https://login.example.com/again')
    expect(saved.forget).not.toHaveBeenCalled()
  })

  it('says when the provider left something out', async () => {
    saveAccount({ id: 'a1', kind: 'microsoft', name: '', email: 'me@work.org', username: 'me@work.org', imap: {}, smtp: {} })
    oauth.signInStatus.mockReturnValue({ status: 'done', accountId: 'a1' })
    const page = async () => (await fetch(`${base}/oauth/callback?state=s1&code=c1`)).text()
    oauth.permissions.mockResolvedValue([
      { id: 'send', what: 'Send mail', granted: true, admin: false },
      { id: 'pictures', what: 'Show colleagues’ pictures', granted: false, admin: true },
    ])
    expect(await page()).not.toContain('Not everything')

    oauth.permissions.mockResolvedValue([{ id: 'calendars', what: 'Show your calendars', granted: false, admin: false }])
    expect(await page()).not.toContain('Not everything')

    oauth.permissions.mockResolvedValue([{ id: 'settings', what: 'Change the auto-reply and filters', granted: false, admin: false }])
    const without = await page()
    expect(without).toContain('Not everything was allowed.')
    expect(without).toContain('<span>Change the auto-reply and filters</span>')
  })

  it('asks only about what signing in again asked for', async () => {
    saveAccount({ id: 'a1', kind: 'google', name: '', email: 'me@gmail.com', username: 'me@gmail.com', imap: {}, smtp: {} })
    oauth.permissions.mockResolvedValue([
      { id: 'settings', what: 'Change the auto-reply, filters and signatures', granted: false, admin: false },
      { id: 'calendars', what: 'Show your calendars', granted: true, admin: false },
      { id: 'save-contacts', what: 'Save people to your contacts', granted: true, admin: false },
    ])
    oauth.signInStatus.mockReturnValue({ status: 'done', accountId: 'a1', again: true, asked: ['calendars', 'save-contacts'] })
    expect(await (await fetch(`${base}/oauth/callback?state=s1&code=c1`)).text()).not.toContain('Not everything')

    oauth.signInStatus.mockReturnValue({ status: 'done', accountId: 'a1', again: true, asked: ['settings', 'calendars'] })
    const page = await (await fetch(`${base}/oauth/callback?state=s1&code=c1`)).text()
    expect(page).toContain('<span>Change the auto-reply, filters and signatures</span>')
    expect(page).not.toContain('Show your calendars')
  })

  it('lists what the provider allows an account', async () => {
    saveAccount({ id: 'a1', kind: 'google', name: '', email: 'me@gmail.com', username: 'me@gmail.com', imap: {}, smtp: {} })
    oauth.permissions.mockResolvedValue([{ id: 'settings', what: 'Change the auto-reply, filters and signatures', granted: false, admin: false }])
    expect((await api('accounts/a1/permissions')).body).toEqual([{ id: 'settings', what: 'Change the auto-reply, filters and signatures', granted: false, admin: false }])
    expect(oauth.permissions).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1' }))
  })

  it('shows why a sign-in failed, as text', async () => {
    oauth.finishSignIn.mockRejectedValue(new Error('<script>alert(1)</script> refused'))
    const response = await fetch(`${base}/oauth/callback?state=s1&error=access_denied`)
    expect(response.status).toBe(400)
    const page = await response.text()
    expect(page).toContain('&lt;script&gt;alert(1)&lt;/script&gt; refused')
    expect(page).not.toContain('<script>')
  })

  it('starts a sign-in in the browser, coming back to this port', async () => {
    const { body } = await api('oauth', { provider: 'google', email: 'me@gmail.com' })
    expect(oauth.startSignIn).toHaveBeenCalledWith('google', 'me@gmail.com', port, undefined)
    expect(caller.openExternal).toHaveBeenCalledWith('https://accounts.example.com/sign-in')
    expect(body).toEqual({ state: 'state-1', url: 'https://accounts.example.com/sign-in', opened: true })
  })

  it('signs in again for what an account lacks', async () => {
    await api('oauth', { provider: 'microsoft', email: 'me@work.org', ask: ['send', 'settings'] })
    expect(oauth.startSignIn).toHaveBeenCalledWith('microsoft', 'me@work.org', port, ['send', 'settings'])
  })

  it('finishes a sign-in from the address its page ended on', async () => {
    oauth.signInStatus.mockReturnValue({ status: 'done', accountId: 'a1' })
    const address = 'http://127.0.0.1:4517/oauth/callback?state=s1&code=c1'
    const { status, body } = await api('oauth/s1/callback', { address })
    expect([status, body]).toEqual([200, {}])
    expect(oauth.pastedCallback).toHaveBeenCalledWith('s1', address)
    expect(oauth.finishSignIn).toHaveBeenCalledWith({ state: 's1', code: 'c1' })
    expect(saved.forget).toHaveBeenCalledWith('a1')
  })

  it('answers with the sign-in page the provider is asked again on', async () => {
    oauth.finishSignIn.mockResolvedValue({ next: 'https://login.example.com/again' })
    expect((await api('oauth/s1/callback', { address: 'http://localhost:4517/oauth/callback?state=s1&error=access_denied' })).body).toEqual({ next: 'https://login.example.com/again' })
    expect(saved.forget).not.toHaveBeenCalled()
  })

  it('takes no pasted address without the server’s token', async () => {
    const response = await fetch(`${base}/api/oauth/s1/callback`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address: 'http://127.0.0.1:4517/oauth/callback?state=s1&code=c1' }) })
    expect(response.status).toBe(401)
    expect(oauth.finishSignIn).not.toHaveBeenCalled()
  })

  it('says how a sign-in stands, and nothing else about it', async () => {
    oauth.signInStatus.mockReturnValue({ status: 'done', accountId: 'a1', verifier: 'private', redirectUri: 'http://x' })
    expect((await api('oauth/state-1')).body).toEqual({ status: 'done', accountId: 'a1' })
    expect(oauth.signInStatus).toHaveBeenCalledWith('state-1')
  })
})

describe('accounts', () => {
  it('lists accounts without their servers', async () => {
    const one = account('one@example.com', { name: 'One' })
    const two = account('two@example.com')
    const { body } = await api('accounts')
    expect(body).toEqual([
      { id: one.id, kind: 'password', name: 'One', email: 'one@example.com', calendar: null, smime: null, pgp: null },
      { id: two.id, kind: 'password', name: '', email: 'two@example.com', calendar: null, smime: null, pgp: null },
    ])
  })

  it('watches every account once one arrives', async () => {
    const one = account('one@example.com')
    const two = account('two@example.com')
    await arrived(two.id)
    expect(mail.watch.mock.calls.map(([a]) => a.id)).toEqual([one.id, two.id])
  })

  it('looks up how an address signs in', async () => {
    mocks.discover.discover.mockResolvedValue({ kind: 'google' })
    expect((await api('discover', { email: 'me@gmail.com' })).body).toEqual({ kind: 'google' })
    expect(mocks.discover.discover).toHaveBeenCalledWith('me@gmail.com')
  })

  it('adds an account once IMAP and then SMTP accept the password', async () => {
    const fields = { email: '  Me@Example.COM ', name: 'Me', username: '', imap: { host: 'imap.example.com', port: 993 }, smtp: { host: 'smtp.example.com', port: 465 } }
    const { status, body } = await api('accounts', { ...fields, kind: 'google', password: 'hunter2' })
    expect(status).toBe(200)
    expect(body).toEqual({ id: expect.any(String), kind: 'password', name: 'Me', email: 'me@example.com', calendar: null, smime: null, pgp: null })
    expect(listAccounts()).toMatchObject([{ ...fields, email: 'me@example.com', kind: 'password', id: body.id }])
    expect(mail.watch.mock.calls.map(([a]) => a.id)).toEqual([body.id])
    expect(getSecret(body.id)).toBe('hunter2')
    expect(JSON.stringify(dataFile('secrets.json'))).not.toContain('hunter2')
    expect(JSON.stringify(dataFile('accounts.json'))).not.toContain('hunter2')
    const checked = { ...fields, email: 'me@example.com', kind: 'password' }
    expect(mail.verify).toHaveBeenCalledWith(checked, 'hunter2')
    expect(smtp.verify).toHaveBeenCalledWith(checked, 'hunter2')
    expect(mail.verify.mock.invocationCallOrder[0]).toBeLessThan(smtp.verify.mock.invocationCallOrder[0])
    expect(mail.forget).toHaveBeenCalledWith(body.id)
    expect(saved.forget).toHaveBeenCalledWith(body.id)
  })

  it('adds an account beside the others', async () => {
    const one = account('one@example.com', { name: 'One' })
    const { body } = await api('accounts', { id: one.id, email: 'two@example.com', name: '', username: '', password: 'pw', imap: { host: 'imap.example.com', port: 993 }, smtp: { host: 'smtp.example.com', port: 465 } })
    expect(body.id).not.toBe(one.id)
    expect(listAccounts().map((a) => a.email)).toEqual(['one@example.com', 'two@example.com'])
  })

  it('adds nothing when the password is refused', async () => {
    mail.verify.mockRejectedValue(Object.assign(new Error('Command failed'), { authenticationFailed: true }))
    const { status, body } = await api('accounts', { email: 'me@example.com', name: '', username: '', password: 'wrong', imap: { host: 'imap.example.com', port: 993 }, smtp: { host: 'smtp.example.com', port: 465 } })
    expect(status).toBe(400)
    expect(body).toEqual({ error: expect.stringMatching(/^imap\.example\.com did not accept the password for me@example\.com\./), servers: false })
    expect(smtp.verify).not.toHaveBeenCalled()
    expect(listAccounts()).toEqual([])
    expect(dataFile('secrets.json')).toBeUndefined()
  })

  it('says why in the language Settings → General picks', async () => {
    mail.verify.mockRejectedValue(Object.assign(new Error('Command failed'), { authenticationFailed: true }))
    await api('settings', { language: 'de' })
    const { body } = await api('accounts', { email: 'me@gmx.de', name: '', username: '', password: 'wrong', imap: { host: 'imap.gmx.net', port: 993 }, smtp: { host: 'mail.gmx.net', port: 587 } })
    await api('settings', { language: 'en' })
    expect(body.error).toMatch(/^imap\.gmx\.net hat das Passwort für me@gmx\.de nicht angenommen\. Stelle sicher, dass IMAP/)
  })

  it('adds nothing when the SMTP server does not answer', async () => {
    smtp.verify.mockRejectedValue(Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT' }))
    const { status, body } = await api('accounts', { email: 'me@example.com', name: '', username: '', password: 'pass', imap: { host: 'imap.example.com', port: 993 }, smtp: { host: 'smtp.example.com', port: 465 } })
    expect(status).toBe(400)
    expect(body).toEqual({ error: 'smtp.example.com did not answer on port 465. Check the SMTP server and port under Server settings, or try again in a moment.', servers: true })
    expect(listAccounts()).toEqual([])
  })

  it('changes what is set for an account in Dispatch', async () => {
    const one = account('one@example.com', { name: 'One' })
    const { status, body } = await api(`accounts/${one.id}`, { label: 'Work', color: 35, pictogram: 'rocket', name: 'One Person', email: 'evil@example.com' }, 'PATCH')
    expect(status).toBe(200)
    expect(body).toEqual({ id: one.id, kind: 'password', name: 'One Person', email: 'one@example.com', label: 'Work', color: 35, pictogram: 'rocket', calendar: null, smime: null, pgp: null })
    expect((await api('accounts')).body).toEqual([body])
    expect(listAccounts()[0].imap).toEqual(one.imap)
  })

  it('cannot change an account that is gone', async () => {
    const { status, body } = await api('accounts/missing', { label: 'Work' }, 'PATCH')
    expect(status).toBe(500)
    expect(body).toEqual({ error: 'That account no longer exists.' })
  })

  it('removes an account and its secret', async () => {
    const one = account('one@example.com')
    const two = account('two@example.com')
    setSecret(one.id, 'one')
    expect((await api(`accounts/${one.id}`, undefined, 'DELETE')).body).toEqual({})
    expect(mail.forget).toHaveBeenCalledWith(one.id)
    expect(listAccounts()).toEqual([two])
    expect(() => getSecret(one.id)).toThrow()
  })

  it('removes an account at once, and its mail once connections close', async () => {
    const one = account('one@example.com')
    cache.put(one.id, 'INBOX', [{ uid: 1, messageId: '<1@x>', parents: [], threadId: null, from: { name: '', address: 'a@x.de' }, to: [], cc: [], bcc: [], subject: 'Hi', date: '2026-10-25T10:00:00.000Z', seen: true, starred: false, draft: false, bulk: false, attachment: false, snippet: 'Hi' }])
    let closed
    mail.forget.mockReturnValueOnce(new Promise((resolve) => (closed = resolve)))
    const stream = await events()
    expect((await api(`accounts/${one.id}`, undefined, 'DELETE')).body).toEqual({})
    let event
    do event = await stream.next()
    while (event.type === 'settings')
    expect(event).toEqual({ type: 'accounts' })
    stream.close()
    expect(listAccounts()).toEqual([])
    expect(cached.keptAccounts()).toEqual([one.id])
    closed()
    await vi.waitFor(() => expect(cached.keptAccounts()).toEqual([]))
  })
})

describe('identities', () => {
  it('lists what each account can send from, by account', async () => {
    const one = account('one@example.com')
    const two = account('two@example.com')
    identities.identities.mockImplementation(async (a) => [{ name: '', email: a.email, source: 'account' }])
    expect((await api('identities')).body).toEqual({
      [one.id]: [{ name: '', email: 'one@example.com', source: 'account' }],
      [two.id]: [{ name: '', email: 'two@example.com', source: 'account' }],
    })
  })
})

describe('folders and messages', () => {
  it('lists each account’s folders beside the error of one that fails', async () => {
    const one = account('one@example.com')
    const two = account('two@example.com')
    mail.listFolders.mockImplementation(async (a) => {
      if (a.id === two.id) throw new Error('Login failed')
      return [{ path: 'INBOX', name: 'INBOX', role: 'inbox' }]
    })
    expect((await api('folders')).body).toEqual([
      { accountId: one.id, folders: [{ path: 'INBOX', name: 'INBOX', role: 'inbox' }] },
      { accountId: two.id, email: 'two@example.com', error: 'Login failed' },
    ])
  })

  it('merges every inbox, newest first', async () => {
    const one = account('one@example.com')
    const two = account('two@example.com')
    mail.page.mockImplementation(async (a) =>
      a.id === one.id
        ? { messages: [summary(one.id, 5, '2026-10-02T10:00:00.000Z'), summary(one.id, 6, '2026-10-04T10:00:00.000Z')], next: 3 }
        : { messages: [summary(two.id, 1, '2026-09-01T10:00:00.000Z', '2026-10-05T10:00:00.000Z'), summary(two.id, 9, '2026-10-02T10:00:00.000Z')], next: null },
    )
    const { body } = await api('messages')
    expect(body.messages.map((m) => m.id)).toEqual([`${two.id}:INBOX:1`, `${one.id}:INBOX:6`, `${two.id}:INBOX:9`, `${one.id}:INBOX:5`])
    expect(body.cursor).toEqual({ [one.id]: 3 })
    expect(body.errors).toEqual([])
    expect(mail.page.mock.calls.map(([a, path, end]) => [a.id, path, end])).toEqual([
      [one.id, 'INBOX', undefined],
      [two.id, 'INBOX', undefined],
    ])
  })

  it('leaves out what the user snoozed for themselves until it wakes', async () => {
    const one = account('one@example.com')
    mail.page.mockImplementation(async () => ({ messages: [summary(one.id, 5, '2026-10-02T10:00:00.000Z'), summary(one.id, 6, '2026-10-04T10:00:00.000Z')], next: null }))
    mocks.schedule.snoozedHere.mockReturnValue((m) => m.uid === 6)
    expect((await api('messages')).body.messages.map((m) => m.uid)).toEqual([5])
    mail.search.mockResolvedValue([summary(one.id, 6, '2026-10-04T10:00:00.000Z')])
    expect((await api('messages?q=lunch')).body.messages.map((m) => m.uid)).toEqual([6])
    const { body } = await api('restore', { moves: [{ accountId: one.id, from: 'INBOX', to: 'INBOX', messages: [{ was: 6, uid: 6, messageId: null }], here: 'here-1' }] })
    expect(body.restored).toEqual([{ accountId: one.id, folder: 'INBOX', was: 6, uid: 6 }])
    expect(mail.restore).not.toHaveBeenCalled()
  })

  it('leaves out snoozed mail from all a view has but not from a search', async () => {
    const one = account('one@example.com')
    mail.page.mockImplementation(async () => ({ messages: [summary(one.id, 5, '2026-10-02T10:00:00.000Z'), summary(one.id, 6, '2026-10-04T10:00:00.000Z')], next: null }))
    mocks.schedule.snoozedHere.mockReturnValue((m) => m.uid === 6)
    expect((await api('every')).body.messages.map((m) => m.uid)).toEqual([5])
    mail.search.mockResolvedValue([summary(one.id, 6, '2026-10-04T10:00:00.000Z')])
    expect((await api('every?q=lunch')).body.messages.map((m) => m.uid)).toEqual([6])
  })

  it('shows one account’s folder', async () => {
    const one = account('one@example.com')
    account('two@example.com')
    await api(`messages?account=${one.id}&folder=Archive`)
    expect(mail.page.mock.calls.map(([a, path]) => [a.id, path])).toEqual([[one.id, 'Archive']])
  })

  it('shows one account’s Starred and Snoozed where it has no such folder', async () => {
    const one = account('one@example.com')
    account('two@example.com')
    mail.search.mockResolvedValue([summary(one.id, 4, '2026-10-01T00:00:00.000Z')])
    const starred = await api(`messages?account=${one.id}&role=starred`)
    expect(starred.status).toBe(200)
    expect(mail.search.mock.calls.map(([a, path, q]) => [a.id, path, q])).toEqual([[one.id, 'INBOX', 'is:starred']])
    expect(starred.body.messages.map((m) => m.id)).toEqual([`${one.id}:INBOX:4`])
    await api(`messages?account=${one.id}&role=starred&q=lunch`)
    expect(mail.search.mock.calls.at(-1)[2]).toBe('lunch is:starred')
    const snoozed = await api(`messages?account=${one.id}&role=snoozed`)
    expect(snoozed.status).toBe(200)
    expect(snoozed.body.messages).toEqual([])
    expect(mail.page).not.toHaveBeenCalled()
  })

  it('shows one account’s folder with a role, where it has one', async () => {
    const one = account('one@example.com')
    mail.folderFor.mockImplementation(async (a, role) => ({ starred: '[Gmail]/Starred', trash: 'Trash' })[role] ?? null)
    await api(`messages?account=${one.id}&role=starred`)
    expect(mail.page.mock.calls.map(([a, path]) => [a.id, path])).toEqual([[one.id, '[Gmail]/Starred']])
    expect(mail.search).not.toHaveBeenCalled()
  })

  it('shows every account’s Starred together', async () => {
    const gmail = account('me@gmail.com', { kind: 'google' })
    const other = account('two@example.com')
    mail.folderFor.mockImplementation(async (a, role) => (a.id === gmail.id && role === 'starred' ? '[Gmail]/Starred' : null))
    mail.search.mockResolvedValue([summary(other.id, 4, '2026-10-01T00:00:00.000Z')])
    const starred = await api('messages?role=starred')
    expect(mail.page.mock.calls.map(([a, path]) => [a.id, path])).toEqual([[gmail.id, '[Gmail]/Starred']])
    expect(mail.search.mock.calls.map(([a, path, q]) => [a.id, path, q])).toEqual([[other.id, 'INBOX', 'is:starred']])
    expect(starred.body.messages.map((m) => m.id)).toContain(`${other.id}:INBOX:4`)
  })

  it('shows Gmail’s archived mail in All accounts’ Done', async () => {
    const gmail = account('me@gmail.com', { kind: 'google' })
    const other = account('two@example.com')
    mail.folderFor.mockImplementation(async (a, role) => (a.id === other.id && role === 'archive' ? 'Archive' : null))
    mail.search.mockResolvedValue([summary(gmail.id, 4, '2026-10-01T00:00:00.000Z')])
    mail.page.mockResolvedValue({ messages: [summary(other.id, 5, '2026-10-02T00:00:00.000Z')], next: null })
    const done = await api('messages?role=archive')
    expect(done.body.messages.map((m) => m.accountId)).toEqual([other.id, gmail.id])
    expect(mail.search.mock.calls.map(([a, path, q]) => [a.id, path, q])).toEqual([[gmail.id, 'INBOX', 'in:done']])
    expect(mail.page.mock.calls.map(([a, path]) => [a.id, path])).toEqual([[other.id, 'Archive']])
    const gmails = () => mail.search.mock.calls.filter(([a]) => a.id === gmail.id).map(([, path, q]) => [path, q])
    await api('messages?role=archive&q=lunch')
    expect(gmails().at(-1)).toEqual(['INBOX', 'lunch in:done'])
    await api('every?role=archive')
    expect(gmails().at(-1)).toEqual(['INBOX', 'in:done'])
  })

  it('loads the next page only for the accounts the cursor names', async () => {
    account('one@example.com')
    const two = account('two@example.com')
    mail.page.mockResolvedValue({ messages: [], next: null })
    const { body } = await api(`messages?cursor=${encodeURIComponent(JSON.stringify({ [two.id]: 40 }))}`)
    expect(mail.page.mock.calls.map(([a, path, end]) => [a.id, path, end])).toEqual([[two.id, 'INBOX', 40]])
    expect(body.cursor).toBeNull()
  })

  it('searches every account, with no further pages', async () => {
    const one = account('one@example.com')
    const two = account('two@example.com')
    mail.search.mockImplementation(async (a) => [summary(a.id, 1, a.id === one.id ? '2026-10-01T00:00:00.000Z' : '2026-10-02T00:00:00.000Z')])
    const { body } = await api('messages?q=lunch')
    expect(mail.search.mock.calls.map(([a, path, q]) => [a.id, path, q])).toEqual([
      [one.id, 'INBOX', 'lunch'],
      [two.id, 'INBOX', 'lunch'],
    ])
    expect(mail.page).not.toHaveBeenCalled()
    expect(body.messages.map((m) => m.accountId)).toEqual([two.id, one.id])
    expect(body.cursor).toBeNull()
  })

  it('hands over every message of a view, page after page', async () => {
    const one = account('one@example.com')
    const two = account('two@example.com')
    mail.page.mockImplementation(async (a, path, end) =>
      a.id === two.id
        ? { messages: [summary(two.id, 1, '2026-10-03T10:00:00.000Z')], next: null }
        : end == null
          ? { messages: [summary(one.id, 6, '2026-10-04T10:00:00.000Z')], next: 5 }
          : { messages: [summary(one.id, 5, '2026-10-02T10:00:00.000Z')], next: null },
    )
    const { body } = await api('every')
    expect(body.messages.map((m) => m.id)).toEqual([`${one.id}:INBOX:6`, `${two.id}:INBOX:1`, `${one.id}:INBOX:5`])
    expect(body.more).toBeUndefined()
    expect(mail.page.mock.calls.map(([a, path, end, , size]) => [a.id, path, end, size])).toEqual([
      [one.id, 'INBOX', undefined, 10000],
      [two.id, 'INBOX', undefined, 10000],
      [one.id, 'INBOX', 5, 10000],
    ])
  })

  it('hands over all a search finds, not the first fifty', async () => {
    const one = account('one@example.com')
    mail.search.mockImplementation(async (a, path, q, own, most) => Array.from({ length: Math.min(most ?? 50, 120) }, (_, i) => summary(a.id, i + 1, '2026-10-01T00:00:00.000Z')))
    expect((await api('messages?q=lunch')).body.messages).toHaveLength(50)
    const { body } = await api(`every?account=${one.id}&q=lunch`)
    expect(body.messages).toHaveLength(120)
    expect(mail.search.mock.calls.at(-1).slice(2)).toEqual(['lunch', [], 10000])
  })

  it('lists a split of the inbox as its search there', async () => {
    const one = account('one@example.com')
    const two = account('two@example.com')
    await api('settings', { searches: [{ id: 's1', name: 'Team', query: 'from:team.example', split: true, account: one.id }] })
    mail.search.mockResolvedValue([])
    mail.page.mockResolvedValue({ messages: [], next: null })
    await api('messages?split=s1')
    expect(mail.search.mock.calls.map(([a, path, q]) => [a.id, path, q])).toEqual([[one.id, 'INBOX', 'from:team.example in:inbox']])
    await api('messages')
    expect(mail.page.mock.calls.map(([a]) => a.id)).toEqual([one.id, two.id])
  })

  it('lists a split by has:task as search finds it', async () => {
    const one = account('one@example.com')
    db.close()
    await api('tasks', { list: 'local', title: 'Reply', mail: { messageId: '<q4@acme.de>', accountId: one.id, subject: 'Q4', from: 'Anna', date: '2026-10-20T14:42:00.000Z' } })
    await api('settings', { searches: [{ id: 's1', name: 'Tasks', query: 'has:task', split: true }] })
    mail.search.mockResolvedValue([])
    await api('messages?split=s1')
    expect(mail.search.mock.calls.map(([a, path, q]) => [a.id, path, q])).toEqual([[one.id, 'INBOX', 'rfc822msgid:q4@acme.de in:inbox']])
  })

  it('lists an account’s error and still shows the others’ mail', async () => {
    const one = account('one@example.com')
    const two = account('two@example.com')
    mail.page.mockImplementation(async (a) => {
      if (a.id === one.id) throw new Error('Connection lost')
      return { messages: [summary(two.id, 1, '2026-10-01T00:00:00.000Z')], next: null }
    })
    const { body } = await api('messages')
    expect(body.messages).toHaveLength(1)
    expect(body.errors).toEqual([{ accountId: one.id, email: 'one@example.com', error: 'Connection lost' }])
  })

  it('says when the account asked for is gone', async () => {
    const { status, body } = await api('messages?account=missing')
    expect(status).toBe(500)
    expect(body.error).toBe('That account no longer exists.')
  })

  it('says no conversation’s size without the copy on this Mac, rather than ask the server', async () => {
    const one = account('one@example.com')
    cache.close()
    expect((await api('sizes', { conversations: [{ key: 'k', accountId: one.id, folder: 'INBOX', threadId: null, ids: ['<1@x>'] }] })).body).toEqual({ sizes: {} })
    expect(mail.conversation).not.toHaveBeenCalled()
  })

  it('looks up a conversation by its IDs or thread', async () => {
    const one = account('one@example.com')
    mail.conversation.mockResolvedValue([summary(one.id, 1, '2026-10-01T00:00:00.000Z')])
    const { body } = await api('conversation', { accountId: one.id, folder: 'INBOX', threadId: 'T1' })
    expect(body).toHaveLength(1)
    expect(mail.conversation).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', { threadId: 'T1', ids: [] })
    await api('conversation', { accountId: one.id, folder: 'INBOX', threadId: null, ids: ['<1@x>'] })
    expect(mail.conversation).toHaveBeenLastCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', { threadId: null, ids: ['<1@x>'] })
  })
})

describe('folders of the user’s own', () => {
  const gmailOf = (email) => account(email, { kind: 'google', imap: { host: 'imap.gmail.com', port: 993 } })

  const folder = (path) => ({ path, name: path.split('/').at(-1), role: null, parent: path.split('/').slice(0, -1).join('/') || null })

  it('makes one in a folder, at once, and at the server behind', async () => {
    const one = account('one@example.com')
    mail.listFolders.mockResolvedValue([folder('Clients')])
    const stream = await events()
    expect((await api('folders', { accountId: one.id, name: 'Acme', parent: 'Clients' })).body).toEqual({ path: 'Clients/Acme' })
    let event
    do event = await stream.next()
    while (event.type !== 'folders')
    expect(event).toEqual({ type: 'folders', accountId: one.id })
    stream.close()
    await settled()
    expect(mail.makeFolderOnServer).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'Clients/Acme', null)
  })

  it('renames one, and the sidebar keeps its place', async () => {
    const one = gmailOf('one@gmail.com')
    await api('settings', { sidebar: { folders: { [one.id]: ['Work', 'Work/Projects', 'Receipts'] } } })
    mail.renamedFolder.mockReturnValue({ path: 'Job', name: 'Job', parent: null, moved: [{ from: 'Work', to: 'Job' }, { from: 'Work/Projects', to: 'Job/Projects' }] })
    expect((await api('folders/rename', { accountId: one.id, path: 'Work', name: 'Job' })).body).toMatchObject({ path: 'Job' })
    expect(mail.renamedFolder).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), expect.anything(), 'Work', { name: 'Job', parent: undefined })
    expect(settings().sidebar.folders[one.id]).toEqual(['Job', 'Job/Projects', 'Receipts'])
    await settled()
    expect(mail.renameFolderOnServer).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'Work', 'Job')
  })

  it('clears Trash, counting it first, and nothing but Trash', async () => {
    const one = gmailOf('one@gmail.com')
    mail.folderSize.mockResolvedValue({ folders: 1, messages: 3 })
    expect((await api(`folders/size?account=${one.id}&path=Trash`)).body).toEqual({ folders: 1, messages: 3 })
    expect(mail.folderSize).toHaveBeenLastCalledWith(expect.objectContaining({ id: one.id }), 'Trash')
    expect((await api('folders/empty', { accountId: one.id, path: 'Trash' })).status).toBe(200)
    const refused = await api('folders/empty', { accountId: one.id, path: 'INBOX' })
    expect(refused.body.error).toBe('Only Trash can be cleared.')
    await settled()
    expect(mail.deleteForGood).toHaveBeenCalledTimes(1)
    expect(mail.deleteForGood).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'Trash', [])
  })

  it('clears Trash after what waits for the account before it', async () => {
    const one = gmailOf('one@gmail.com')
    const reach = await import('./net/reach.ts')
    reach.wentDown(one.id)
    await api('flag', { items: [{ accountId: one.id, folder: 'Trash', uid: 5 }], flag: 'seen', value: true })
    expect(mail.setFlag).not.toHaveBeenCalled()
    expect((await api('folders/empty', { accountId: one.id, path: 'Trash' })).status).toBe(200)
    await settled()
    expect(mail.setFlag).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'Trash', [5], '\\Seen', true)
    expect(mail.setFlag.mock.invocationCallOrder[0]).toBeLessThan(mail.deleteForGood.mock.invocationCallOrder[0])
  })

  it('says what deleting one takes, deletes it, and says why it would not', async () => {
    const one = gmailOf('one@gmail.com')
    mail.folderSize.mockResolvedValue({ folders: 2, messages: 12 })
    expect((await api(`folders/size?account=${one.id}&path=Work`)).body).toEqual({ folders: 2, messages: 12 })
    expect(mail.folderSize).toHaveBeenLastCalledWith(expect.objectContaining({ id: one.id }), 'Work')
    mail.foldersToDelete.mockReturnValue(['Work/Projects', 'Work'])
    expect((await api('folders/delete', { accountId: one.id, path: 'Work' })).body).toEqual({ deleted: ['Work/Projects', 'Work'] })
    mail.foldersToDelete.mockImplementation(() => {
      throw new Error('Trash is one of the folders mail goes to by itself, so it stays as it is.')
    })
    const refused = await api('folders/delete', { accountId: one.id, path: 'Trash' })
    expect(refused.status).toBe(500)
    expect(refused.body.error).toMatch('Trash is one of the folders')
    await settled()
    expect(mail.deleteFoldersOnServer).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), ['Work/Projects', 'Work'])
  })

  it('sets a Gmail label’s color at once, and in Gmail behind', async () => {
    const one = gmailOf('one@gmail.com')
    mail.listFolders.mockResolvedValue([folder('Work')])
    let answer
    mail.reconnect.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    expect((await api('folders/color', { accountId: one.id, path: 'Work', color: '#fb4c2f' })).status).toBe(200)
    const listed = (await api('folders')).body.find((a) => a.accountId === one.id)
    expect(listed.folders).toEqual([{ ...folder('Work'), color: '#fb4c2f' }])
    expect((await api('folders/color', { accountId: one.id, path: 'Work', color: '#123456' })).status).toBe(500)
    answer()
  })
})

describe('a message', () => {
  const report = [
    'From: Anna Schmidt <anna@example.com>',
    'Reply-To: The List <list@example.com>',
    'To: Me <me@example.com>, Ben <ben@example.com>',
    'Cc: Carla <carla@example.com>',
    'Subject: Report',
    'Date: Thu, 01 Oct 2026 10:00:00 +0000',
    'Message-ID: <3@x>',
    'References: <1@x> <2@x>',
    'List-Unsubscribe: <https://example.com/unsubscribe>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="mixed"',
    '',
    '--mixed',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'The report.',
    '--mixed',
    'Content-Type: application/pdf',
    'Content-Disposition: attachment; filename="report.pdf"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from('%PDF-1.4').toString('base64'),
    '--mixed',
    'Content-Type: application/octet-stream',
    'Content-Disposition: attachment',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from([0, 1, 2]).toString('base64'),
    '--mixed--',
    '',
  ].join('\r\n')

  const newsletter = [
    'From: news@shop.example',
    'To: me@example.com',
    'Subject: News',
    'Message-ID: <n@x>',
    'References: <only@x>',
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="mixed"',
    '',
    '--mixed',
    'Content-Type: multipart/related; boundary="related"',
    '',
    '--related',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<p>Hello <img src="cid:logo@x"></p>',
    '--related',
    'Content-Type: image/png',
    'Content-ID: <logo@x>',
    'Content-Disposition: inline; filename="logo.png"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from('png').toString('base64'),
    '--related--',
    '--mixed',
    'Content-Type: text/csv; name="prices.csv"',
    'Content-Disposition: attachment; filename="prices.csv"',
    '',
    'item,price',
    '--mixed--',
    '',
  ].join('\r\n')

  let one
  beforeEach(() => {
    one = account('me@example.com')
  })

  it('reads a message for the reader', async () => {
    mail.message.mockResolvedValue(await simpleParser(report))
    const { body } = await api(`message?account=${one.id}&folder=INBOX&uid=7`)
    expect(mail.message).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', '7')
    expect(body).toEqual({
      subject: 'Report',
      from: { address: 'anna@example.com', name: 'Anna Schmidt' },
      replyTo: [{ address: 'list@example.com', name: 'The List' }],
      to: [
        { address: 'me@example.com', name: 'Me' },
        { address: 'ben@example.com', name: 'Ben' },
      ],
      cc: [{ address: 'carla@example.com', name: 'Carla' }],
      bcc: [],
      date: '2026-10-01T10:00:00.000Z',
      messageId: '<3@x>',
      references: ['<1@x>', '<2@x>'],
      html: null,
      text: 'The report.',
      unsubscribe: 'offered',
      attachments: [
        { index: 0, filename: 'report.pdf', contentType: 'application/pdf', size: 8 },
        { index: 1, filename: 'attachment-2', contentType: 'application/octet-stream', size: 3 },
      ],
    })
  })

  it('says why a message may not be from whom it says', async () => {
    const phish = ['From: "PayPal Support" <x@random.ru>', 'To: me@example.com', 'Reply-To: help@paypal-help.example', 'Subject: Your account', '', 'Log in.'].join('\r\n')
    mail.message.mockResolvedValue(await simpleParser(phish))
    const { body } = await api(`message?account=${one.id}&folder=INBOX&uid=8`)
    expect(body.hints).toEqual(['This says it’s from PayPal, but it was sent from random.ru.', 'Replies would go to help@paypal-help.example, not to random.ru.'])
  })

  it('leaves out the images HTML shows inline', async () => {
    mail.message.mockResolvedValue(await simpleParser(newsletter))
    const { body } = await api(`message?account=${one.id}&folder=INBOX&uid=1`)
    expect(body.html).toContain('data:image/png;base64,')
    expect(body.attachments).toEqual([{ index: 1, filename: 'prices.csv', contentType: 'text/csv', size: 10 }])
    expect(body.references).toEqual(['<only@x>'])
    expect(body.unsubscribe).toBe('none')
    expect(body.replyTo).toEqual([])
    expect(body.cc).toEqual([])
  })

  it('downloads an attachment by its place', async () => {
    mail.message.mockResolvedValue(await simpleParser(report))
    const response = await fetch(`${base}/api/attachment?account=${one.id}&folder=INBOX&uid=7&index=0`, { headers: { 'x-dispatch-token': token } })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/pdf')
    expect(response.headers.get('content-disposition')).toMatch(/^attachment; filename="?report\.pdf"?$/)
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
    expect(response.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
    expect(Buffer.from(await response.arrayBuffer()).toString()).toBe('%PDF-1.4')
  })

  it('names an attachment without a name as the reader lists it', async () => {
    mail.message.mockResolvedValue(await simpleParser(report))
    const response = await fetch(`${base}/api/attachment?account=${one.id}&folder=INBOX&uid=7&index=1`, { headers: { 'x-dispatch-token': token } })
    expect(response.headers.get('content-disposition')).toMatch(/^attachment; filename="?attachment-2"?$/)
    expect([...Buffer.from(await response.arrayBuffer())]).toEqual([0, 1, 2])
  })

  it('says when there is no such attachment', async () => {
    mail.message.mockResolvedValue(await simpleParser(report))
    const { status, body } = await api(`attachment?account=${one.id}&folder=INBOX&uid=7&index=5`)
    expect(status).toBe(404)
    expect(body).toEqual({ error: 'No such attachment.' })
  })

  it('gives a forward the files the reader lists', async () => {
    mail.message.mockResolvedValue(await simpleParser(report))
    const { body } = await api(`attachments?account=${one.id}&folder=INBOX&uid=7`)
    expect(mail.message).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', '7')
    expect(body).toEqual([
      { filename: 'report.pdf', contentType: 'application/pdf', size: 8, content: Buffer.from('%PDF-1.4').toString('base64') },
      { filename: 'attachment-2', contentType: 'application/octet-stream', size: 3, content: Buffer.from([0, 1, 2]).toString('base64') },
    ])
  })

  it('leaves the images HTML shows inline out of a forward', async () => {
    mail.message.mockResolvedValue(await simpleParser(newsletter))
    const { body } = await api(`attachments?account=${one.id}&folder=INBOX&uid=1`)
    expect(body).toEqual([{ filename: 'prices.csv', contentType: 'text/csv', size: 10, content: Buffer.from('item,price').toString('base64') }])
  })

  it('unsubscribes with the message’s list headers', async () => {
    mail.listHeaders.mockResolvedValue('List-Unsubscribe: <https://example.com/u>')
    mocks.unsubscribe.unsubscribe.mockResolvedValue({ how: 'one-click' })
    const { body } = await api('unsubscribe', { accountId: one.id, folder: 'INBOX', uid: 7 })
    expect(body).toEqual({ how: 'one-click' })
    expect(mail.listHeaders).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', 7)
    expect(mocks.unsubscribe.unsubscribe).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'List-Unsubscribe: <https://example.com/u>')
  })
})

describe('drafts', () => {
  let one
  let two
  beforeEach(() => {
    one = account('one@example.com')
    two = account('two@example.com')
  })

  const recording = { filename: 'workshop.mov', contentType: 'video/quicktime', size: 40_000_000, content: Buffer.alloc(40_000_000).toString('base64') }

  it('saves a draft whose files come to more than 50 MB of JSON', async () => {
    const { status } = await api('drafts', { accountId: one.id, to: '', text: 'The recording', attachments: [recording], cc: '', bcc: '', subject: '' })
    expect(status).toBe(200)
    expect(smtp.compose.mock.calls[0][1].attachments[0].size).toBe(40_000_000)
  })

  it('sends a message with them', async () => {
    const { status } = await api('send', { accountId: one.id, to: 'anna@example.com', text: 'The recording', attachments: [recording], cc: '', bcc: '', subject: '' })
    expect(status).toBe(200)
    expect(smtp.send).toHaveBeenCalledTimes(1)
  })

  it('opens a saved draft to write on', async () => {
    const raw = [
      'From: one@example.com',
      'To: Carla <carla@example.com>, "Weber, Jonas" <jonas@example.com>, david@example.com',
      'Cc: Ben <ben@example.com>',
      'Bcc: boss@example.com',
      'Subject: Re: Plans',
      'In-Reply-To: <1@x>',
      'References: <1@x>',
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="b"',
      '',
      '--b',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Draft text',
      '',
      '--b',
      'Content-Type: text/plain',
      'Content-Disposition: attachment; filename="notes.txt"',
      '',
      'notes',
      '--b--',
      '',
    ].join('\r\n')
    mail.message.mockResolvedValue(await simpleParser(raw))
    const { body } = await api(`draft?account=${one.id}&folder=Drafts&uid=12`)
    expect(body).toEqual({
      accountId: one.id,
      to: 'Carla <carla@example.com>, "Weber, Jonas" <jonas@example.com>, david@example.com',
      cc: 'Ben <ben@example.com>',
      bcc: 'boss@example.com',
      subject: 'Re: Plans',
      text: 'Draft text',
      inReplyTo: '<1@x>',
      references: ['<1@x>'],
      attachments: [{ filename: 'notes.txt', contentType: 'text/plain', size: 5, content: Buffer.from('notes').toString('base64') }],
      saved: { accountId: one.id, folder: 'Drafts', uid: 12 },
    })
  })

  it('opens a saved draft with its Markdown, images and quote', async () => {
    const { compose } = await vi.importActual('./mail/send.ts')
    const png = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64')
    const image = { filename: 'photo.png', contentType: 'image/png', size: 8, content: png, cid: 'photo@dispatch' }
    const quote = `<p>Anna wrote:</p><blockquote><p>Hi <b>there</b></p><img alt="logo" src="data:image/png;base64,${png}"></blockquote>`
    const draft = { accountId: one.id, to: 'anna@example.com', subject: 'Re: Hi', text: 'Look: ![photo.png](cid:photo@dispatch)', quote, attachments: [image], cc: '', bcc: '' }
    mail.message.mockResolvedValue(await simpleParser(await compose(one, draft, { forDrafts: true })))
    const { body } = await api(`draft?account=${one.id}&folder=Drafts&uid=12`)
    expect(body.text).toBe(draft.text)
    expect(body.attachments).toEqual([image])
    expect(body.quote).toBe(quote)
  })

  it('opens a saved draft with the blank lines at the end of its text', async () => {
    const { compose } = await vi.importActual('./mail/send.ts')
    for (const text of ['Hi', 'Hi\n', 'Hi\n\n', '\n\n-- \nMe\n\n\n', '']) {
      mail.message.mockResolvedValue(await simpleParser(await compose(one, { accountId: one.id, to: 'anna@example.com', subject: 'Re: Hi', text, attachments: [] }, { forDrafts: true })))
      expect((await api(`draft?account=${one.id}&folder=Drafts&uid=12`)).body.text).toBe(text)
    }
  })

  it('opens a draft with the reminder and the choice of signing', async () => {
    const { compose } = await vi.importActual('./mail/send.ts')
    const draft = { accountId: one.id, to: 'anna@example.com', subject: 'Hi', text: 'Hello', remind: '2026-11-02T09:00:00.000Z', sign: false, cc: '', bcc: '', attachments: [] }
    mail.message.mockResolvedValue(await simpleParser(await compose(one, draft, { forDrafts: true })))
    expect((await api(`draft?account=${one.id}&folder=Drafts&uid=12`)).body).toMatchObject({ remind: draft.remind, sign: false })
    mail.message.mockResolvedValue(await simpleParser(await compose(one, { ...draft, remind: undefined, sign: undefined }, { forDrafts: true })))
    expect((await api(`draft?account=${one.id}&folder=Drafts&uid=12`)).body).not.toHaveProperty('sign')
  })

  it('opens a draft written from another identity as from that one', async () => {
    mail.message.mockResolvedValue(await simpleParser('From: Team <Team@example.com>\r\nTo: a@example.com\r\nSubject: Hi\r\n\r\nHello\r\n'))
    expect((await api(`draft?account=${one.id}&folder=Drafts&uid=12`)).body.from).toBe('team@example.com')
  })

  it('opens a draft written in Gmail with its Markdown and quote apart', async () => {
    const raw = [
      'From: Me <me@example.com>',
      'To: Anna <anna@example.com>',
      'Subject: Re: The flat',
      'In-Reply-To: <1@x>',
      'MIME-Version: 1.0',
      'Content-Type: multipart/alternative; boundary="b"',
      '',
      '--b',
      'Content-Type: text/plain; charset=utf-8',
      '',
      '',
      '',
      'Good day,',
      '',
      'Thanks for handling it. As my notice said, my flatmate would like to ',
      'apply for the flat.',
      '',
      'On Oct 26, 2026, 11:03 AM, Anna <anna@example.com> wrote:',
      '',
      'We have your notice.',
      '',
      '--b',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<div dir="ltr"><div dir="auto" style="font-family:-apple-system,&#39;Helvetica Neue&#39;,Arial,sans-serif"><p>Good day,</p>',
      '<p>Thanks for <b>handling</b> it. As my notice said, my flatmate would like to apply for the flat.</p></div>',
      '<div><p>On Oct 26, 2026, 11:03 AM, Anna &lt;<a href="mailto:anna@example.com">anna@example.com</a>&gt; wrote:</p>',
      '<blockquote type="cite" style="margin:0 0 0 .8ex"><p>We have your notice.</p></blockquote></div></div>',
      '--b--',
      '',
    ].join('\r\n')
    mail.message.mockResolvedValue(await simpleParser(raw))
    const { body } = await api(`draft?account=${one.id}&folder=Drafts&uid=12`)
    expect(body.text).toBe('Good day,\n\nThanks for **handling** it. As my notice said, my flatmate would like to apply for the flat.')
    expect(body.quote).toBe(
      '<p>On Oct 26, 2026, 11:03 AM, Anna &lt;<a href="mailto:anna@example.com">anna@example.com</a>&gt; wrote:</p>\n<blockquote type="cite" style="margin:0 0 0 .8ex"><p>We have your notice.</p></blockquote>',
    )
  })

  it('opens a draft written in Gmail without a quote', async () => {
    const raw = 'From: Me <me@example.com>\r\nTo: a@example.com\r\nSubject: Hi\r\nMIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary="b"\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nA long line that Gmail\r\nwrapped.\r\n--b\r\nContent-Type: text/html\r\n\r\n<div dir="ltr">A long line that Gmail wrapped.</div>\r\n--b--\r\n'
    mail.message.mockResolvedValue(await simpleParser(raw))
    const { body } = await api(`draft?account=${one.id}&folder=Drafts&uid=12`)
    expect(body.text).toBe('A long line that Gmail wrapped.')
    expect(body).not.toHaveProperty('quote')
  })

  it('saves a draft with its Bcc, in place of the version before', async () => {
    mail.saveDraft.mockResolvedValue({ folder: 'Drafts', uid: 13 })
    const draft = { accountId: one.id, to: 'a@example.com', bcc: 'b@example.com', subject: 'Hi', text: 'Hello', attachments: [], cc: '' }
    const saved = { accountId: one.id, folder: 'Drafts', uid: 12 }
    const { body } = await api('drafts', { ...draft, saved })
    expect(body).toEqual({ accountId: one.id, folder: 'Drafts', uid: 13 })
    expect(smtp.compose).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draft, { forDrafts: true })
    expect(mail.saveDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), Buffer.from('raw message'), saved)
    expect(mail.discardDraft).not.toHaveBeenCalled()
  })

  it('saves a first draft as new', async () => {
    mail.saveDraft.mockResolvedValue({ folder: 'Drafts', uid: 1 })
    await api('drafts', { accountId: one.id, to: '', text: 'Hello', attachments: [], cc: '', bcc: '', subject: '' })
    expect(mail.saveDraft.mock.calls[0][2]).toBeNull()
  })

  it('saves each version of a draft with the same Message-ID', async () => {
    mail.saveDraft.mockResolvedValue({ folder: 'Drafts', uid: 1 })
    const draft = { accountId: one.id, kept: 'k9', to: '', text: 'Hello', attachments: [], cc: '', bcc: '', subject: '' }
    await api('drafts', draft)
    await api('drafts', { ...draft, text: 'Hello again' })
    const ids = smtp.compose.mock.calls.map((call) => call[1].messageId)
    expect(ids).toEqual(['<draft.k9@example.com>', '<draft.k9@example.com>'])
  })

  it('tells the windows a draft was saved', async () => {
    mail.saveDraft.mockResolvedValue({ folder: 'Drafts', uid: 1 })
    const stream = await events()
    await api('drafts', { accountId: one.id, to: '', text: 'Hello', attachments: [], cc: '', bcc: '', subject: '' })
    let event
    do event = await stream.next()
    while (event.type !== 'mail')
    expect(event).toEqual({ type: 'mail', accountId: one.id })
    stream.close()
  })

  it('moves a draft to the account its From line now names', async () => {
    mail.saveDraft.mockResolvedValue({ folder: 'Drafts', uid: 1 })
    mail.discardDraft.mockRejectedValue(new Error('gone already'))
    const saved = { accountId: one.id, folder: 'Drafts', uid: 12 }
    const { status, body } = await api('drafts', { accountId: two.id, text: 'Hello', attachments: [], saved, to: '', cc: '', bcc: '', subject: '' })
    expect(status).toBe(200)
    expect(body).toEqual({ accountId: two.id, folder: 'Drafts', uid: 1 })
    await settled()
    expect(mail.discardDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draftAt(saved))
    expect(mail.saveDraft).toHaveBeenCalledWith(expect.objectContaining({ id: two.id }), expect.any(Buffer), null)
  })

  it('keeps the old account’s copy of a moved draft when the new would not save it', async () => {
    mail.saveDraft.mockRejectedValue(new Error('two@example.com has no Drafts folder.'))
    const saved = { accountId: one.id, folder: 'Drafts', uid: 12 }
    const { status } = await api('drafts', { accountId: two.id, text: 'Hello', attachments: [], saved, to: '', cc: '', bcc: '', subject: '' })
    expect(status).toBe(500)
    expect(mail.discardDraft).not.toHaveBeenCalled()
  })

  it('deletes drafts for good, not to Trash, and Undo saves them again', async () => {
    const saved = { accountId: one.id, folder: 'Drafts', uid: 12 }
    const original = Buffer.from('Subject: Hi\r\nContent-Type: text/plain; charset=iso-8859-1\r\n\r\nGr\xfc\xdfe\r\n', 'latin1')
    mail.original.mockResolvedValue(original)
    const { body } = await api('drafts/delete', { items: [saved] })
    await settled()
    expect(mail.original).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'Drafts', 12)
    expect(mail.discardDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draftAt(saved))
    expect(mail.original.mock.invocationCallOrder[0]).toBeLessThan(mail.discardDraft.mock.invocationCallOrder[0])
    expect(mail.move).not.toHaveBeenCalled()
    mail.saveDraft.mockResolvedValue({ folder: 'Drafts', uid: 30 })
    expect((await api('drafts/undelete', { undo: body.undo })).body).toEqual({ restored: [{ accountId: one.id, folder: 'Drafts', uid: 30 }] })
    expect(mail.saveDraft.mock.calls.at(-1)[1].equals(original)).toBe(true)
    expect((await api('drafts/undelete', { undo: body.undo })).status).toBe(404)
  })

  it('tells the windows a draft was deleted', async () => {
    const stream = await events()
    await api('drafts/delete', { items: [{ accountId: one.id, folder: 'Drafts', uid: 12 }] })
    let event
    do event = await stream.next()
    while (event.type !== 'mail')
    expect(event).toEqual({ type: 'mail', accountId: one.id })
    stream.close()
  })

  it('undoes deleting a draft that waits for its server', async () => {
    let answer
    mail.reconnect.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const { body } = await api('drafts/delete', { items: [{ accountId: one.id, folder: 'Drafts', uid: 12 }] })
    expect((await api('drafts/undelete', { undo: body.undo })).body).toEqual({ restored: [] })
    answer()
    await settled()
    expect(mail.discardDraft).not.toHaveBeenCalled()
    expect(mail.saveDraft).not.toHaveBeenCalled()
  })

  it('deletes a draft it can’t read first all the same', async () => {
    mail.original.mockRejectedValueOnce(new Error('No such message'))
    const { body } = await api('drafts/delete', { items: [{ accountId: one.id, folder: 'Drafts', uid: 12 }] })
    await settled()
    expect(mail.discardDraft).toHaveBeenCalled()
    expect(await api('drafts/undelete', { undo: body.undo })).toMatchObject({ status: 404, body: { error: 'That can’t be undone.' } })
    expect(mail.saveDraft).not.toHaveBeenCalled()
  })

  it('discards a draft', async () => {
    const saved = { accountId: one.id, folder: 'Drafts', uid: 12 }
    expect((await api('drafts/discard', saved)).body).toEqual({})
    await vi.waitFor(() => expect(mail.discardDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draftAt(saved)))
  })

  const saving = () => {
    let finish = () => {}
    mail.saveDraft.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    return (uid) => finish({ folder: 'Drafts', uid })
  }

  it('saves a draft in place of the copy the save before it is making', async () => {
    const saved = { accountId: one.id, folder: 'Drafts', uid: 12 }
    const draft = { accountId: one.id, kept: 'k1', to: '', text: 'Hello', attachments: [], cc: '', bcc: '', subject: '' }
    const finish = saving()
    const first = api('drafts', { ...draft, saved })
    await vi.waitFor(() => expect(mail.saveDraft).toHaveBeenCalledTimes(1))
    mail.saveDraft.mockResolvedValueOnce({ folder: 'Drafts', uid: 14 })
    const second = api('drafts', { ...draft, text: 'Hello again', saved })
    await new Promise((r) => setTimeout(r, 50))
    expect(mail.saveDraft).toHaveBeenCalledTimes(1)
    finish(13)
    expect((await first).body).toEqual({ accountId: one.id, folder: 'Drafts', uid: 13 })
    expect((await second).body).toEqual({ accountId: one.id, folder: 'Drafts', uid: 14 })
    expect(mail.saveDraft.mock.calls[1][2]).toEqual({ accountId: one.id, folder: 'Drafts', uid: 13 })
  })

  it('discards the copy a save under way makes', async () => {
    const saved = { accountId: one.id, folder: 'Drafts', uid: 12 }
    const finish = saving()
    api('drafts', { accountId: one.id, kept: 'k2', to: '', text: 'Hello', attachments: [], saved, cc: '', bcc: '', subject: '' })
    await vi.waitFor(() => expect(mail.saveDraft).toHaveBeenCalledTimes(1))
    expect((await api('drafts/discard', { ...saved, kept: 'k2' })).body).toEqual({})
    expect(mail.discardDraft).not.toHaveBeenCalled()
    finish(13)
    await vi.waitFor(() => expect(mail.discardDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draftAt({ folder: 'Drafts', uid: 13 })))
  })

  it('saves a draft handed over in place of the copy a save under way makes', async () => {
    const saved = { accountId: one.id, folder: 'Drafts', uid: 12 }
    const draft = { accountId: one.id, kept: 'k3', to: '', text: 'Hello', attachments: [], cc: '', bcc: '', subject: '' }
    const finish = saving()
    api('drafts', { ...draft, saved })
    await vi.waitFor(() => expect(mail.saveDraft).toHaveBeenCalledTimes(1))
    mail.saveDraft.mockResolvedValueOnce({ folder: 'Drafts', uid: 14 })
    await api('kept', { id: 'k3', draft: { ...draft, text: 'Hello again', saved }, open: false })
    finish(13)
    await vi.waitFor(() => expect(mail.saveDraft).toHaveBeenCalledTimes(2))
    expect(mail.saveDraft.mock.calls[1][2]).toEqual({ accountId: one.id, folder: 'Drafts', uid: 13 })
    const stream = await events()
    let event
    do event = await stream.next()
    while (event.type !== 'notice')
    expect(event).toEqual({ type: 'notice', text: 'A message without a subject is in Drafts now.' })
    stream.close()
    expect((await api('kept')).body).toEqual([])
  })

  it('saves what a page that went away was writing, once even if it comes back late', async () => {
    const draft = { accountId: one.id, kept: 'left', to: '', text: 'Hello', attachments: [], cc: '', bcc: '', subject: 'Plans' }
    const stream = await events()
    const headers = { 'x-dispatch-token': token, 'x-dispatch-page': 'p1', 'content-type': 'application/json' }
    const left = new AbortController()
    await fetch(`${base}/api/events?page=p1`, { headers, signal: left.signal })
    await fetch(`${base}/api/kept`, { method: 'POST', headers, body: JSON.stringify({ id: 'left', draft }) })
    mail.saveDraft.mockResolvedValueOnce({ folder: 'Drafts', uid: 21 })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      left.abort()
      await vi.waitFor(() => {
        vi.advanceTimersByTime(1000)
        expect(mail.saveDraft).toHaveBeenCalledTimes(1)
      })
    } finally {
      vi.useRealTimers()
    }
    expect(smtp.compose.mock.calls[0][1]).toMatchObject({ subject: 'Plans', text: 'Hello' })
    let event
    do event = await stream.next()
    while (event.type !== 'notice')
    expect(event.text).toBe('“Plans” is in Drafts now.')
    stream.close()
    expect(keptHere.list()).toEqual([])
    await api('drafts', { ...draft, text: 'Hello again' })
    expect(mail.saveDraft.mock.calls[1][2]).toEqual({ accountId: one.id, folder: 'Drafts', uid: 21 })
  })
})

describe('sending', () => {
  const WENT_AS = '<went@example.com>'
  let one
  beforeEach(() => {
    one = account('one@example.com')
  })

  it('sends, then discards the draft it was saved as', async () => {
    const saved = { accountId: one.id, folder: 'Drafts', uid: 4 }
    const { body } = await api('send', { accountId: one.id, saved, to: 'a@example.com', subject: 'Hi', text: 'Hello', attachments: [], cc: '', bcc: '' })
    expect(body).toEqual({ messageId: WENT_AS })
    expect(smtp.send).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), { to: 'a@example.com', cc: '', bcc: '', subject: 'Hi', text: 'Hello', attachments: [] })
    await settled()
    expect(mail.discardDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draftAt(saved))
    expect(smtp.send.mock.invocationCallOrder[0]).toBeLessThan(mail.discardDraft.mock.invocationCallOrder[0])
  })

  it('discards the copy a save under way makes, once it has gone', async () => {
    let finish = () => {}
    mail.saveDraft.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    const saved = { accountId: one.id, folder: 'Drafts', uid: 4 }
    const draft = { accountId: one.id, kept: 'k4', to: 'a@example.com', subject: 'Hi', text: 'Hello', attachments: [], cc: '', bcc: '' }
    api('drafts', { ...draft, saved })
    await vi.waitFor(() => expect(mail.saveDraft).toHaveBeenCalledTimes(1))
    const sending = api('send', { ...draft, saved })
    await vi.waitFor(() => expect(smtp.send).toHaveBeenCalled())
    finish({ folder: 'Drafts', uid: 5 })
    expect((await sending).status).toBe(200)
    await settled()
    expect(mail.discardDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draftAt({ folder: 'Drafts', uid: 5 }))
    expect(mail.discardDraft).toHaveBeenCalledTimes(1)
  })

  it('discards the copy a save under way makes of a message to send later', async () => {
    let finish = () => {}
    mail.saveDraft.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    const saved = { accountId: one.id, folder: 'Drafts', uid: 4 }
    const draft = { accountId: one.id, kept: 'k5', to: 'a@example.com', subject: 'Hi', text: 'Hello', attachments: [], cc: '', bcc: '' }
    api('drafts', { ...draft, saved })
    await vi.waitFor(() => expect(mail.saveDraft).toHaveBeenCalledTimes(1))
    const scheduling = api('schedule', { draft: { ...draft, saved }, at: '2026-10-25T08:00:00.000Z' })
    await new Promise((r) => setTimeout(r, 50))
    finish({ folder: 'Drafts', uid: 5 })
    expect((await scheduling).status).toBe(200)
    await settled()
    expect(mail.discardDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draftAt({ folder: 'Drafts', uid: 5 }))
    expect(mail.discardDraft).toHaveBeenCalledTimes(1)
  })

  it('keeps the draft when sending fails', async () => {
    smtp.send.mockRejectedValue(new Error('Mailbox full'))
    const { status, body } = await api('send', { accountId: one.id, saved: { accountId: one.id, folder: 'Drafts', uid: 4 }, to: 'a@example.com', cc: '', bcc: '', subject: '', text: '', attachments: [] })
    expect(status).toBe(500)
    expect(body).toEqual({ error: 'Mailbox full' })
    expect(mail.discardDraft).not.toHaveBeenCalled()
  })

  it('sends even when the draft cannot be discarded', async () => {
    mail.discardDraft.mockRejectedValue(new Error('gone'))
    const { status } = await api('send', { accountId: one.id, saved: { accountId: one.id, folder: 'Drafts', uid: 4 }, to: 'a@example.com', cc: '', bcc: '', subject: '', text: '', attachments: [] })
    expect(status).toBe(200)
  })

  it('says whom the server refused', async () => {
    smtp.send.mockResolvedValue({ messageId: WENT_AS, unsaved: Object.assign(new Error('550 5.1.1 No such mailbox'), { refused: ['bad@example.com'] }) })
    const saved = { accountId: one.id, folder: 'Drafts', uid: 4 }
    const { body } = await api('send', { accountId: one.id, saved, to: 'a@example.com, bad@example.com', subject: 'Hi', cc: '', bcc: '', text: '', attachments: [] })
    expect(body).toEqual({ messageId: WENT_AS, warning: 'Sent “Hi”, but not to bad@example.com: the server refused them (550 5.1.1 No such mailbox).' })
    expect(schedule.sendLater).not.toHaveBeenCalled()
    await settled()
    expect(mail.discardDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draftAt(saved))
  })

  it('keeps a message to send as soon as its server can be reached', async () => {
    smtp.send.mockRejectedValue(Object.assign(new Error('getaddrinfo ENOTFOUND smtp.example.com'), { code: 'ENOTFOUND' }))
    const saved = { accountId: one.id, folder: 'Drafts', uid: 4 }
    const { body } = await api('send', { accountId: one.id, saved, to: 'a@example.com', subject: 'Hi', remind: '2026-10-25T08:00:00.000Z', cc: '', bcc: '', text: '', attachments: [] })
    expect(body).toEqual({ queued: true })
    expect(schedule.sendLater).toHaveBeenCalledWith({ accountId: one.id, to: 'a@example.com', cc: '', bcc: '', subject: 'Hi', text: '', attachments: [], remind: '2026-10-25T08:00:00.000Z' }, expect.any(String), { soon: true })
    await settled()
    expect(mail.discardDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draftAt(saved))
  })

  it('keeps the draft rather than send it again when the connection broke', async () => {
    smtp.send.mockRejectedValue(new TypeError('fetch failed', { cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }) }))
    const saved = { accountId: one.id, folder: 'Drafts', uid: 4 }
    const { status, body } = await api('send', { accountId: one.id, saved, to: 'a@example.com', subject: 'Hi', cc: '', bcc: '', text: '', attachments: [] })
    expect(status).toBe(500)
    expect(body).toEqual({ error: 'It may not have been sent: the connection broke (fetch failed). Check Sent before sending it again.' })
    expect(schedule.sendLater).not.toHaveBeenCalled()
    expect(mail.discardDraft).not.toHaveBeenCalled()
  })

  it('says what waits for servers that cannot be reached', async () => {
    expect((await api('outbox')).body).toEqual({ offline: [], cutOff: false, waiting: [] })
    expect(await api('outbox/cancel', { id: 'nothing' })).toEqual({ status: 404, body: { error: 'That is done already.' } })
  })

  const unsaved = { to: 'a@example.com', cc: '', bcc: '', subject: '', text: '', attachments: [] }

  it('schedules a message, leaving the saved draft', async () => {
    schedule.sendLater.mockReturnValue('job-7')
    const saved = { accountId: one.id, folder: 'Drafts', uid: 4 }
    const message = { accountId: one.id, to: 'a@example.com', cc: '', bcc: '', subject: 'Later', text: 'Hi', attachments: [] }
    const { body } = await api('schedule', { draft: { ...message, saved }, at: '2026-10-22T08:00:00.000Z' })
    expect(body).toEqual({ id: 'job-7' })
    expect(schedule.sendLater).toHaveBeenCalledWith(message, '2026-10-22T08:00:00.000Z')
    await settled()
    expect(mail.discardDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draftAt(saved))
  })

  it('schedules a message that was never saved', async () => {
    schedule.sendLater.mockReturnValue('job-8')
    await api('schedule', { draft: { ...unsaved, accountId: one.id }, at: '2026-10-22T08:00:00.000Z' })
    expect(mail.discardDraft).not.toHaveBeenCalled()
  })

  it('schedules nothing for an account that is gone', async () => {
    const { status, body } = await api('schedule', { draft: { ...unsaved, accountId: 'missing' }, at: '2026-10-22T08:00:00.000Z' })
    expect(status).toBe(500)
    expect(body.error).toBe('That account no longer exists.')
    expect(schedule.sendLater).not.toHaveBeenCalled()
  })

  it.each([['tomorrow'], ['']])('schedules nothing for %o, which is not a time', async (at) => {
    const { status, body } = await api('schedule', { draft: { ...unsaved, accountId: one.id }, at })
    expect(status).toBe(400)
    expect(body).toEqual({ error: 'That is not a time.' })
    expect(schedule.sendLater).not.toHaveBeenCalled()
  })

  it.each([[null], [1761120000000]])('schedules nothing for %o, which is not text', async (at) => {
    const { status } = await api('schedule', { draft: { ...unsaved, accountId: one.id }, at })
    expect(status).toBe(400)
    expect(schedule.sendLater).not.toHaveBeenCalled()
  })

  it('takes a message off the schedule as a draft', async () => {
    schedule.unschedule.mockReturnValue({ accountId: one.id, to: 'a@example.com' })
    expect((await api('unschedule', { id: 'job-7' })).body).toEqual({ accountId: one.id, to: 'a@example.com' })
    expect(schedule.unschedule).toHaveBeenCalledWith('job-7')
  })

  it('holds a message sent with Undo’s seconds for the schedule to send', async () => {
    const draft = { accountId: one.id, kept: 'k9', saved: { accountId: one.id, folder: 'Drafts', uid: 4 }, to: 'a@example.com', subject: 'Hi', text: 'Hello', attachments: [], cc: '', bcc: '' }
    const before = Date.now()
    const { body } = await api('send', { ...draft, id: 'h1', after: 5000 })
    expect(body).toEqual({ messageId: '<chosen@example.com>' })
    expect(schedule.hold).toHaveBeenCalledWith('h1', draft, expect.any(String))
    expect(Date.parse(schedule.hold.mock.calls[0][2]) - before).toBeGreaterThanOrEqual(5000)
    expect(Date.parse(schedule.hold.mock.calls[0][2]) - before).toBeLessThan(6000)
    expect(smtp.send).not.toHaveBeenCalled()
    expect((await api('send', { ...draft, id: 'h2', after: 'soon' })).status).toBe(400)
    vi.stubEnv('DISPATCH_TIME_SCALE', '3')
    await api('send', { ...draft, id: 'h3', after: 6000 })
    vi.unstubAllEnvs()
    expect(Date.parse(schedule.hold.mock.calls[1][2]) - Date.now()).toBeLessThan(2100)
  })

  it('has the schedule send what it held as a message sent at once', async () => {
    const saved = { accountId: one.id, folder: 'Drafts', uid: 4 }
    expect(await sendHeld({ accountId: one.id, saved, to: 'a@example.com', subject: 'Hi', text: 'Hello', attachments: [] })).toEqual({ messageId: WENT_AS })
    expect(smtp.send).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), { to: 'a@example.com', subject: 'Hi', text: 'Hello', attachments: [] })
    await settled()
    expect(mail.discardDraft).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), draftAt(saved))
  })

  it('keeps nothing on this Mac of a message held for Undo', async () => {
    saveJobs([{ id: 'h1', kind: 'send', at: '2026-10-21T10:00:05.000Z', held: true, draft: { accountId: one.id, kept: 'k9', to: 'a@example.com' } }])
    await api('kept', { id: 'k9', draft: { accountId: one.id, to: 'a@example.com', cc: '', bcc: '', subject: '', text: '', attachments: [] } })
    expect(keptHere.list().map((k) => k.id)).not.toContain('k9')
    saveJobs([])
  })

  it('sends what is held for Undo as Dispatch quits', async () => {
    await close()
    expect(schedule.leaving).toHaveBeenCalled()
    expect(schedule.leaving.mock.invocationCallOrder[0]).toBeLessThan(mail.closeAll.mock.invocationCallOrder[0])
  })

  it('says when the message has gone already', async () => {
    const { status, body } = await api('unschedule', { id: 'job-7' })
    expect(status).toBe(404)
    expect(body).toEqual({ error: 'That message has been sent already.' })
  })
})

describe('triage', () => {
  let one
  let two
  beforeEach(() => {
    one = account('one@example.com')
    two = account('two@example.com')
  })

  it('flags messages folder by folder', async () => {
    const items = [
      { accountId: one.id, folder: 'INBOX', uid: 1 },
      { accountId: one.id, folder: 'INBOX', uid: 2 },
      { accountId: one.id, folder: 'Archive', uid: 3 },
      { accountId: two.id, folder: 'INBOX', uid: 4 },
    ]
    await api('flag', { items, flag: 'starred', value: true })
    expect(mail.setFlag.mock.calls.map(([a, ...rest]) => [a.id, ...rest])).toEqual([
      [one.id, 'INBOX', [1, 2], '\\Flagged', true],
      [one.id, 'Archive', [3], '\\Flagged', true],
      [two.id, 'INBOX', [4], '\\Flagged', true],
    ])
    await api('flag', { items: items.slice(0, 1), flag: 'seen', value: false })
    expect(mail.setFlag).toHaveBeenLastCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', [1], '\\Seen', false)
  })

  it('moves messages folder by folder and says how to undo it', async () => {
    const items = [
      { accountId: one.id, folder: 'INBOX', uid: 1, messageId: '<1@x>' },
      { accountId: two.id, folder: 'Trash', uid: 2, messageId: '<2@x>' },
    ]
    const snoozed = (accountId, from, uid) => ({ id: `${accountId}-${from}`, kind: 'snooze', at: '2026-10-22T08:00:00.000Z', accountId, from, to: 'INBOX', messages: [{ was: uid, uid, messageId: `<${uid}@x>` }], ids: [], threadId: null })
    saveJobs([snoozed(one.id, 'INBOX', 1), snoozed(two.id, 'Trash', 2), snoozed(two.id, 'Trash', 3)])
    const { body } = await api('move', { items, to: 'archive' })
    const ended = (uid) => [{ at: '2026-10-22T08:00:00.000Z', to: 'INBOX', messages: [{ was: uid, uid, messageId: `<${uid}@x>` }], ids: [], threadId: null }]
    const waiting = (accountId, to, was, messageId) => ({ accountId, from: 'Archive', to, messages: [{ was, uid: expect.any(Number), messageId }], queued: expect.any(String), snoozes: ended(was) })
    expect(body).toEqual({ undo: [waiting(one.id, 'INBOX', 1, '<1@x>'), waiting(two.id, 'Trash', 2, '<2@x>')] })
    await settled()
    expect(mail.move.mock.calls.map(([a, folder, group, to]) => [a.id, folder, group, to])).toEqual([
      [one.id, 'INBOX', [{ uid: 1, messageId: '<1@x>' }], { path: 'Archive' }],
      [two.id, 'Trash', [{ uid: 2, messageId: '<2@x>' }], { path: 'Archive' }],
    ])
    expect(jobs().map((job) => job.messages[0].uid)).toEqual([3])
  })

  it('moves the messages of a conversation the list has not loaded', async () => {
    mail.inConversation.mockResolvedValue([{ uid: 1, messageId: '<a@x>' }, { uid: 3, messageId: '<c@x>' }])
    const items = [{ accountId: one.id, folder: 'INBOX', uid: 3, messageId: '<c@x>' }]
    await api('move', { items, conversations: [{ items, ids: ['<c@x>', '<a@x>'], threadId: null }], to: 'archive' })
    expect(mail.inConversation).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', { threadId: null, ids: ['<c@x>', '<a@x>'] })
    await settled()
    expect(mail.move.mock.calls[0][2].map((m) => m.uid)).toEqual([3, 1])
  })

  it('mutes and snoozes the whole of a conversation too', async () => {
    mail.inConversation.mockResolvedValue([{ uid: 1, messageId: '<a@x>' }, { uid: 3, messageId: '<c@x>' }])
    const thread = { items: [{ accountId: one.id, folder: 'INBOX', uid: 3, messageId: '<c@x>' }], ids: ['<c@x>', '<a@x>'], threadId: null }
    await api('snooze', { threads: [thread], at: '2026-10-22T08:00:00.000Z' })
    expect(schedule.snooze.mock.calls[0][0][0].items.map((i) => i.uid)).toEqual([3, 1])
    await api('mute', { threads: [{ ...thread, subject: 'Budget' }] })
    await settled()
    expect(mail.move.mock.calls.at(-1)[2].map((m) => m.uid)).toEqual([3, 1])
  })

  it('moves messages to a folder by its path', async () => {
    await api('move', { items: [{ accountId: one.id, folder: 'INBOX', uid: 1 }], to: { accountId: one.id, path: 'Projects' } })
    await settled()
    expect(mail.move.mock.calls[0][3]).toEqual({ path: 'Projects' })
  })

  it('refuses to move mail out of a folder shared read only, or into Drafts', async () => {
    mail.listFolders.mockResolvedValue([
      { path: 'INBOX', name: 'INBOX', role: 'inbox' },
      { path: 'Drafts', name: 'Drafts', role: 'drafts' },
      { path: 'Support', name: 'Support', role: null, shared: { owner: 'team@example.com', inbox: false }, rights: 'lrs' },
    ])
    expect((await api('move', { items: [{ accountId: one.id, folder: 'Support', uid: 1 }], to: 'archive' })).body.error).toBe('You may read mail in Support, but not move or delete it.')
    expect((await api('move', { items: [{ accountId: one.id, folder: 'INBOX', uid: 1 }], to: { accountId: one.id, path: 'Drafts' } })).body.error).toBe('Mail can’t be moved into Drafts.')
    await settled()
    expect(mail.move).not.toHaveBeenCalled()
  })

  it('says so when a server refuses a move it answered already', async () => {
    const stream = await events()
    mail.move.mockRejectedValue(new Error('The server refused to move the messages.'))
    const { status } = await api('move', { items: [{ accountId: one.id, folder: 'INBOX', uid: 1 }], to: 'trash' })
    expect(status).toBe(200)
    await settled()
    let event
    do event = await stream.next()
    while (event.type !== 'notice')
    expect(event.text).toBe('one@example.com refused: Delete a message (The server refused to move the messages.).')
    stream.close()
  })

  it('undoes moves, saying where each message is now', async () => {
    mail.restore.mockImplementation(async (a) => (a.id === one.id ? [{ was: 1, uid: 20 }] : [{ was: 5, uid: null }]))
    const moves = [
      { accountId: one.id, from: 'Archive', to: 'INBOX', messages: [{ was: 1, uid: 9, messageId: '<1@x>' }] },
      { accountId: two.id, from: 'Snoozed', to: 'Projects', messages: [{ was: 5, uid: 3, messageId: '<5@x>' }] },
    ]
    const snoozed = (accountId, from, uid) => ({ id: `${accountId}-${uid}`, kind: 'snooze', at: '2026-10-22T08:00:00.000Z', accountId, from, to: 'INBOX', messages: [{ was: uid, uid, messageId: `<${uid}@x>` }], ids: [], threadId: null })
    saveJobs([snoozed(two.id, 'Snoozed', 3), snoozed(two.id, 'Snoozed', 4)])
    saveMuted([{ id: 'm1', accountId: one.id, threadId: null, ids: ['<1@x>'], subject: 'Offsite' }])
    const { body } = await api('restore', { moves })
    expect(muted()).toEqual([])
    expect(jobs().map((job) => job.messages[0].uid)).toEqual([4])
    expect(body).toEqual({
      restored: [
        { accountId: one.id, folder: 'INBOX', was: 1, uid: expect.any(Number) },
        { accountId: two.id, folder: 'Projects', was: 5, uid: expect.any(Number) },
      ],
    })
    await settled()
    expect(mail.restore.mock.calls.map(([a, move]) => [a.id, move])).toEqual([
      [one.id, { from: 'Archive', to: 'INBOX', messages: moves[0].messages }],
      [two.id, { from: 'Snoozed', to: 'Projects', messages: moves[1].messages }],
    ])
  })

  it('lists what is scheduled', async () => {
    const list = { snoozed: [{ id: 's1', at: '2026-10-22T08:00:00.000Z' }], sends: [] }
    schedule.list.mockReturnValue(list)
    expect((await api('scheduled')).body).toEqual(list)
  })

  it('snoozes conversations until a time and says how to undo it', async () => {
    const undo = [{ accountId: one.id, from: 'Snoozed', to: 'INBOX', messages: [] }]
    schedule.snooze.mockResolvedValue(undo)
    const threads = [{ items: [{ accountId: one.id, folder: 'INBOX', uid: 1 }], ids: ['<1@x>'], threadId: null }]
    expect((await api('snooze', { threads, at: '2026-10-22T08:00:00.000Z' })).body).toEqual({ undo })
    expect(schedule.snooze).toHaveBeenCalledWith(threads, '2026-10-22T08:00:00.000Z')
  })

  it('snoozes nothing until a time that is not one', async () => {
    const { status, body } = await api('snooze', { threads: [], at: 'someday' })
    expect(status).toBe(400)
    expect(body).toEqual({ error: 'That is not a time.' })
    expect(schedule.snooze).not.toHaveBeenCalled()
  })
})

describe('counts, people and settings', () => {
  it('counts unread mail across accounts and tells the dock', async () => {
    const one = account('one@example.com')
    const two = account('two@example.com')
    const three = account('three@example.com')
    mail.unread.mockImplementation(async (a) => {
      if (a.id === three.id) throw new Error('offline')
      return a.id === one.id ? 3 : 4
    })
    mail.draftCount.mockImplementation(async (a) => {
      if (a.id === three.id) throw new Error('offline')
      return a.id === one.id ? 2 : 0
    })
    mail.draftReplies.mockImplementation(async (a) => (a.id === one.id ? [{ threadId: null, ids: ['<lunch@example.com>'] }] : []))
    expect((await api('unread')).body).toEqual({
      total: 7,
      accounts: { [one.id]: 3, [two.id]: 4, [three.id]: 0 },
      loud: { [one.id]: 3, [two.id]: 4, [three.id]: 0 },
      splits: {},
      shared: { [one.id]: {}, [two.id]: {}, [three.id]: {} },
      drafts: { [one.id]: 2, [two.id]: 0, [three.id]: 0 },
      replies: { [one.id]: [{ threadId: null, ids: ['<lunch@example.com>'] }], [two.id]: [], [three.id]: [] },
      feeds: {},
    })
    expect(caller.onBadge).toHaveBeenCalledWith('7')
  })

  it('suggests people from every account, the most written to first', async () => {
    const one = account('one@example.com')
    const two = account('two@example.com')
    account('three@example.com')
    mail.contacts.mockImplementation(async (a) => {
      if (a.id === one.id) {
        return [
          { name: '', address: 'carla@example.com', weight: 3, yours: ['one@example.com'] },
          { name: 'Two', address: 'two@example.com', weight: 50, yours: ['one@example.com'] },
        ]
      }
      if (a.id === two.id) {
        return [
          { name: 'Carla Gomez', address: 'carla@example.com', weight: 2, yours: ['two@example.com', 'one@example.com'] },
          { name: 'Ben', address: 'ben@example.com', weight: 4, yours: ['two@example.com'] },
          { name: 'One', address: 'one@example.com', weight: 90, yours: ['two@example.com'] },
        ]
      }
      throw new Error('offline')
    })
    expect((await api('contacts')).body).toEqual([
      { name: 'Carla Gomez', address: 'carla@example.com', weight: 5, yours: ['one@example.com', 'two@example.com'] },
      { name: 'Ben', address: 'ben@example.com', weight: 4, yours: ['two@example.com'] },
    ])
  })

  it('keeps the name it knew first', async () => {
    account('one@example.com')
    account('two@example.com')
    mail.contacts
      .mockResolvedValueOnce([{ name: 'Carla', address: 'carla@example.com', weight: 1, yours: ['one@example.com'] }])
      .mockResolvedValueOnce([{ name: 'C. Gomez', address: 'carla@example.com', weight: 1, yours: ['two@example.com'] }])
    expect((await api('contacts')).body).toEqual([{ name: 'Carla', address: 'carla@example.com', weight: 2, yours: ['one@example.com', 'two@example.com'] }])
  })

  it('serves the picture for an address', async () => {
    pictures.pictureOf.mockResolvedValue({ type: 'image/jpeg', data: Buffer.from('jpeg bytes') })
    const response = await fetch(`${base}/api/picture?address=paul%40northwind.test`, { headers: { 'x-dispatch-token': token }, redirect: 'manual' })
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/jpeg')
    expect(response.headers.get('cache-control')).toBe('private, max-age=3600')
    expect(Buffer.from(await response.arrayBuffer()).toString()).toBe('jpeg bytes')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('answers 404 for an address without a picture', async () => {
    const response = await fetch(`${base}/api/picture?address=ben%40example.com`, { headers: { 'x-dispatch-token': token }, redirect: 'manual' })
    expect(response.status).toBe(404)
    expect(response.headers.get('cache-control')).toBe('private, max-age=600')
    expect((await fetch(`${base}/api/picture`, { headers: { 'x-dispatch-token': token } })).status).toBe(400)
  })

  it('answers settings whole and keeps only what was sent', async () => {
    const shown = { ...DEFAULT_SETTINGS, appleTranslates: [], ai: AI_OFF, voice: expect.objectContaining({ on: true, engine: null, needs: 'choice', languages: ['en', 'de'] }) }
    expect((await api('settings')).body).toEqual(shown)
    expect((await api('settings', { undoSend: 10 })).body).toEqual({ ...shown, undoSend: 10 })
    expect((await api('settings', { snippets: [{ name: 'hi', text: 'Hello' }] })).body).toEqual({ ...shown, undoSend: 10, snippets: [{ name: 'hi', text: 'Hello' }] })
    expect(readData('settings.json', {})).toEqual({ undoSend: 10, snippets: [{ name: 'hi', text: 'Hello' }] })
    expect((await api('settings', { people: false })).body).toMatchObject({ calendar: true, people: false })
  })
})

describe('events', () => {
  it('streams what the server broadcasts', async () => {
    const stream = await events()
    expect(stream.response.headers.get('content-type')).toMatch(/^text\/event-stream/)
    expect(stream.response.headers.get('cache-control')).toBe('no-store')
    broadcast({ type: 'open', id: 'a:INBOX:1' })
    broadcast({ type: 'scheduled' })
    expect(await stream.next()).toEqual({ type: 'open', id: 'a:INBOX:1' })
    expect(await stream.next()).toEqual({ type: 'scheduled' })
    stream.close()
  })

  it('tells the windows when settings change', async () => {
    const stream = await events()
    await api('settings', { undoSend: 10 })
    expect(await stream.next()).toEqual({ type: 'settings' })
    stream.close()
  })

  it('announces new mail to the window, the caller and the schedule', async () => {
    const one = account('one@example.com')
    mail.unread.mockResolvedValue(2)
    await arrived(one.id)
    const [[watched, onNew]] = mail.watch.mock.calls
    expect(watched.id).toBe(one.id)
    const stream = await events()
    const messages = [{ id: `${one.id}:INBOX:5`, parents: [] }]
    onNew(watched, messages, { uidvalidity: '1' })
    expect(await stream.next()).toEqual({ type: 'mail', accountId: one.id })
    expect(caller.onNewMail).toHaveBeenCalledWith(watched, [{ ...messages[0], preview: '', vip: false }], { sound: true, accounts: 1 })
    expect(schedule.answered).toHaveBeenCalledWith(watched, messages)
    await vi.waitFor(() => expect(caller.onBadge).toHaveBeenCalledWith('2'))
    stream.close()
  })

  it('tells the window when muted mail has gone to Done', async () => {
    const one = account('one@example.com')
    await arrived(one.id)
    const [[watched, onNew]] = mail.watch.mock.calls
    saveMuted([{ id: 'm1', accountId: one.id, threadId: null, ids: ['<first@example.com>'], subject: 'Offsite' }])
    const stream = await events()
    const reply = { id: `${one.id}:INBOX:5`, uid: 5, messageId: '<reply@example.com>', parents: ['<first@example.com>'] }
    expect(await onNew(watched, [reply], { uidvalidity: '1' })).toEqual([])
    expect(await stream.next()).toEqual({ type: 'mail', accountId: one.id })
    expect(mail.move).toHaveBeenCalledWith(watched, 'INBOX', [{ uid: 5, messageId: '<reply@example.com>' }], { role: 'archive' })
    expect(caller.onNewMail).not.toHaveBeenCalled()
    stream.close()
  })

  it('tells of mail that came while the connection was down only if it is recent, not after a night asleep', async () => {
    const one = account('one@example.com')
    await arrived(one.id)
    const [[watched, onNew]] = mail.watch.mock.calls
    const stream = await events()
    const then = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString()
    const messages = [{ id: `${one.id}:INBOX:5`, date: then(3), parents: [] }, { id: `${one.id}:INBOX:6`, date: then(600), parents: [] }]
    onNew(watched, messages, { uidvalidity: '1', late: true })
    expect(await stream.next()).toEqual({ type: 'mail', accountId: one.id })
    expect(caller.onNewMail).toHaveBeenCalledWith(watched, [{ ...messages[0], preview: '', vip: false }], { sound: true, accounts: 1 })
    stream.close()
  })

  it('does not tell of mail that arrived read', async () => {
    const one = account('one@example.com')
    await arrived(one.id)
    const [[watched, onNew]] = mail.watch.mock.calls
    const stream = await events()
    const messages = [{ id: `${one.id}:INBOX:5`, seen: true, parents: [] }, { id: `${one.id}:INBOX:6`, seen: false, parents: [] }]
    onNew(watched, messages, { uidvalidity: '1' })
    expect(await stream.next()).toEqual({ type: 'mail', accountId: one.id })
    expect(caller.onNewMail).toHaveBeenCalledWith(watched, [{ ...messages[1], preview: '', vip: false }], { sound: true, accounts: 1 })
    expect(schedule.answered).toHaveBeenCalledWith(watched, messages)
    stream.close()
  })

  it('marks new mail the window already shows in its list', async () => {
    const one = account('one@example.com')
    await arrived(one.id)
    const [[watched, onNew]] = mail.watch.mock.calls
    const stream = await events()
    const arrive = async (uid) => {
      const message = { id: `${one.id}:INBOX:${uid}`, parents: [] }
      onNew(watched, [message], { uidvalidity: '1' })
      await stream.next()
      return caller.onNewMail.mock.lastCall[1][0].onScreen
    }
    await api('list-shown', { view: { account: one.id } })
    expect(await arrive(5)).toBe(true)
    await api('list-shown', { view: {} })
    expect(await arrive(6)).toBe(true)
    await api('list-shown', { view: { account: one.id, folder: 'Archive' } })
    expect(await arrive(7)).toBeUndefined()
    await api('list-shown', { view: { account: one.id, q: 'from:anna' } })
    expect(await arrive(8)).toBeUndefined()
    await api('list-shown', { view: null })
    expect(await arrive(9)).toBeUndefined()
    stream.close()
  })

  it('tells the caller of new mail as Settings → Notifications say, and shows the Dock’s badge as General says', async () => {
    const one = account('one@example.com')
    mail.unread.mockResolvedValue(3)
    await arrived(one.id)
    const [[watched, onNew]] = mail.watch.mock.calls
    const messages = [{ id: `${one.id}:INBOX:5`, from: { address: 'anna@example.com' }, parents: [] }]
    await api('settings', { badge: 'dot' })
    await vi.waitFor(() => expect(caller.onBadge).toHaveBeenCalledWith('•'))
    await api('settings', { notifications: { left: [one.id] } })
    await vi.waitFor(() => expect(caller.onBadge).toHaveBeenLastCalledWith(''))
    const stream = await events()
    onNew(watched, messages, { uidvalidity: '1' })
    expect(await stream.next()).toEqual({ type: 'mail', accountId: one.id })
    await api('settings', { notifications: { sound: false } })
    expect(await stream.next()).toEqual({ type: 'settings' })
    onNew(watched, messages, { uidvalidity: '1' })
    expect(await stream.next()).toEqual({ type: 'mail', accountId: one.id })
    expect(caller.onNewMail).toHaveBeenCalledTimes(1)
    expect(caller.onNewMail).toHaveBeenCalledWith(watched, [{ ...messages[0], preview: '', vip: false }], { sound: false, accounts: 1 })
    stream.close()
  })

  it('tells of a VIP’s mail always, with a preview unless it is hidden', async () => {
    const one = account('one@example.com')
    mail.unread.mockResolvedValue(1)
    await arrived(one.id)
    const [[watched, onNew]] = mail.watch.mock.calls
    const anna = { id: `${one.id}:INBOX:5`, uid: 5, from: { address: 'Anna@example.com' }, snippet: 'Shall we   try the new place?', parents: [] }
    const shop = { id: `${one.id}:INBOX:6`, uid: 6, from: { address: 'news@shop.example' }, snippet: 'Sale', parents: [] }
    await api('settings', { notifications: { from: 'vips', vips: ['anna@example.com'] } })
    await onNew(watched, [anna, shop], { uidvalidity: '1' })
    expect(caller.onNewMail).toHaveBeenLastCalledWith(watched, [{ ...anna, preview: 'Shall we try the new place?', vip: true }], { sound: true, accounts: 1 })
    await api('settings', { notifications: { left: [one.id], preview: false, vips: ['anna@example.com'] } })
    await onNew(watched, [anna, shop], { uidvalidity: '1' })
    expect(caller.onNewMail).toHaveBeenLastCalledWith(watched, [{ ...anna, preview: '', vip: true }], { sound: true, accounts: 1 })
  })

  it('takes a notification back once its message is read or leaves the inbox', async () => {
    const one = account('one@example.com')
    mail.unread.mockResolvedValue(3)
    await arrived(one.id)
    const [[watched, onNew]] = mail.watch.mock.calls
    const item = (uid) => ({ accountId: one.id, folder: 'INBOX', uid, messageId: `<${uid}@x>` })
    await onNew(watched, [5, 6, 7, 8].map((uid) => ({ id: `${one.id}:INBOX:${uid}`, ...item(uid), from: { address: 'anna@example.com' }, parents: [] })), { uidvalidity: '1' })
    await api('flag', { items: [item(5)], flag: 'seen', value: false })
    await api('flag', { items: [item(9)], flag: 'seen', value: true })
    expect(caller.onRead).not.toHaveBeenCalled()
    await api('flag', { items: [item(5)], flag: 'seen', value: true })
    expect(caller.onRead.mock.calls).toEqual([[one.id, 5]])
    await api('move', { items: [item(6)], to: 'archive' })
    expect(caller.onRead).toHaveBeenLastCalledWith(one.id, 6)
    await mailAction({ items: [item(7)], ids: ['<7@x>'], threadId: null }, 'delete')
    await settled()
    expect(mail.move).toHaveBeenLastCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', [{ uid: 7, messageId: '<7@x>' }], { path: 'Trash' })
    expect(caller.onRead).toHaveBeenLastCalledWith(one.id, 7)
    await mailAction({ items: [item(8)], ids: ['<8@x>'], threadId: 't8' }, 'snooze')
    expect(schedule.snooze).toHaveBeenCalledWith([{ items: [item(8)], ids: ['<8@x>'], threadId: 't8' }], expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:00:00\.000Z$/))
    expect(caller.onRead).toHaveBeenLastCalledWith(one.id, 8)
    expect(caller.onRead).toHaveBeenCalledTimes(4)
  })

  it('marks the whole conversation done from a notification', async () => {
    const one = account('one@example.com')
    await arrived(one.id)
    mail.inConversation.mockResolvedValue([{ uid: 4, messageId: '<4@x>' }, { uid: 5, messageId: '<5@x>' }])
    const item = { accountId: one.id, folder: 'INBOX', uid: 5, messageId: '<5@x>' }
    await mailAction({ items: [item], ids: ['<5@x>', '<4@x>'], threadId: null }, 'done')
    await settled()
    expect(mail.move.mock.calls.at(-1)[2].map((m) => m.uid)).toEqual([5, 4])
  })

  it('makes the Done folder a notification asks for', async () => {
    const one = account('one@example.com')
    mail.hasDoneFolder.mockResolvedValueOnce(false)
    expect(await hasDoneFolder({ accountId: one.id, folder: 'INBOX' })).toBe(false)
    expect(await makeDoneFolder(one.id)).toBe('Archive')
    await settled()
    expect(mail.makeFolderOnServer).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'Archive', 'archive')
  })

  it('takes a notification back once muting moves its conversation out', async () => {
    const one = account('one@example.com')
    mail.unread.mockResolvedValue(1)
    await arrived(one.id)
    const [[watched, onNew]] = mail.watch.mock.calls
    const item = { accountId: one.id, folder: 'INBOX', uid: 5, messageId: '<5@x>' }
    await onNew(watched, [{ id: `${one.id}:INBOX:5`, ...item, from: { address: 'anna@example.com' }, parents: [] }], { uidvalidity: '1' })
    await api('mute', { threads: [{ items: [item], ids: ['<5@x>'], threadId: null, subject: 'Hi' }] })
    expect(caller.onRead).toHaveBeenCalledWith(one.id, 5)
  })

  it('passes on the schedule’s news and its alerts', async () => {
    account('one@example.com')
    mail.unread.mockResolvedValue(1)
    const stream = await events()
    scheduleEvents({ type: 'notice', text: 'Sent “Hi”' })
    expect(await stream.next()).toEqual({ type: 'notice', text: 'Sent “Hi”' })
    expect(caller.onAlert).not.toHaveBeenCalled()
    scheduleEvents({ type: 'notice', text: '“Hi” was not sent', alert: true })
    expect(await stream.next()).toEqual({ type: 'notice', text: '“Hi” was not sent', alert: true })
    expect(caller.onAlert).toHaveBeenCalledWith('“Hi” was not sent')
    expect(caller.onBadge).not.toHaveBeenCalled()
    scheduleEvents({ type: 'mail', accountId: 'a1' })
    expect(await stream.next()).toEqual({ type: 'mail', accountId: 'a1' })
    await vi.waitFor(() => expect(caller.onBadge).toHaveBeenCalledWith('1'))
    stream.close()
  })

  it('holds what it is told for a window that is not listening yet', async () => {
    await new Promise((resolve) => setTimeout(resolve, 50))
    tell({ type: 'mailto', url: 'mailto:anna@example.com' })
    tell({ type: 'command', id: 'compose' })
    const stream = await events()
    expect(await stream.next()).toEqual({ type: 'mailto', url: 'mailto:anna@example.com' })
    expect(await stream.next()).toEqual({ type: 'command', id: 'compose' })
    tell({ type: 'command', id: 'search' })
    expect(await stream.next()).toEqual({ type: 'command', id: 'search' })
    stream.close()
    await new Promise((resolve) => setTimeout(resolve, 50))
    tell({ type: 'command', id: 'shortcuts' })
    const again = await events()
    expect(await again.next()).toEqual({ type: 'command', id: 'shortcuts' })
    again.close()
  })

  it('stops writing to a window that has gone', async () => {
    const stream = await events()
    stream.close()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(() => broadcast({ type: 'scheduled' })).not.toThrow()
  })
})

describe('feeds', () => {
  const site = createServer((req, res) => {
    if (req.url !== '/feed.xml') return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': 'application/rss+xml' }).end(
      `<rss><channel><title>Site</title>
        <item><title>Older</title><guid>1</guid><link>http://${req.headers.host}/posts/1</link><pubDate>Mon, 19 Oct 2026 08:00:00 GMT</pubDate><description>One</description></item>
        <item><title>Newer</title><guid>2</guid><link>http://${req.headers.host}/posts/2</link><pubDate>Tue, 20 Oct 2026 08:00:00 GMT</pubDate><description>Two</description></item>
      </channel></rss>`,
    )
  })
  let feedUrl
  beforeAll(async () => {
    await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve))
    feedUrl = `http://127.0.0.1:${site.address().port}/feed.xml`
  })
  afterAll(() => site.close())
  beforeAll(() => store.close())
  afterEach(() => store.close())

  it('follows a feed, which then has folders of its own', async () => {
    const one = account('one@example.com')
    mail.listFolders.mockResolvedValue([{ path: 'INBOX', name: 'INBOX', role: 'inbox' }])
    await api('settings', { feeds: true })
    const { body: feed } = await api('feeds', { url: feedUrl })
    expect(feed).toMatchObject({ url: feedUrl, title: 'Site' })
    expect(store.list()).toEqual([feed])
    expect((await api('folders')).body).toEqual([
      { accountId: one.id, folders: [{ path: 'INBOX', name: 'INBOX', role: 'inbox' }] },
      {
        accountId: 'feeds',
        folders: [
          { path: 'INBOX', name: 'All feeds', role: 'inbox' },
          { path: 'today', name: 'Today', role: 'today' },
          { path: 'unread', name: 'Unread', role: 'unread' },
          { path: 'starred', name: 'Starred', role: 'starred' },
          { path: feed.id, name: 'Site', role: null, parent: null, url: feedUrl, error: null, icon: null, articles: true },
        ],
      },
    ])
    expect((await api('feeds', { url: feedUrl })).body).toEqual({ error: 'You already follow Site.' })
  })

  it('makes, renames and deletes folders of feeds', async () => {
    account('one@example.com')
    mail.listFolders.mockResolvedValue([])
    await api('settings', { feeds: true })
    const { body: feed } = await api('feeds', { url: feedUrl })
    expect((await api('feeds/folders', { name: 'Reading' })).body).toEqual({ name: 'Reading' })
    expect((await api('feeds/folders', { name: 'reading' })).body).toEqual({ error: 'There is already a folder named reading.' })
    await api(`feeds/${feed.id}`, { folder: 'Reading' }, 'PATCH')
    expect((await api('feeds/folders/rename', { from: 'Reading', name: 'Later' })).body).toEqual({ name: 'Later' })
    expect(store.list()[0].folder).toBe('Later')
    await api('feeds/folders/delete', { name: 'Later' })
    expect(store.list()[0].folder).toBeNull()
    expect((await api('folders')).body.find((f) => f.accountId === 'feeds').folders.filter((f) => f.role === 'folder')).toEqual([])
  })

  it('has feeds off until Settings turns them on', async () => {
    const one = account('one@example.com')
    mail.listFolders.mockResolvedValue([{ path: 'INBOX', name: 'INBOX', role: 'inbox' }])
    expect((await api('settings')).body.feeds).toBe(false)
    await api('feeds', { url: feedUrl })
    expect((await api('settings')).body.feeds).toBe(false)
    expect((await api('folders')).body.map((f) => f.accountId)).toEqual([one.id])
    expect((await api('unread')).body.feeds).toEqual({})
    expect((await api('settings', { feeds: true })).body.feeds).toBe(true)
    expect((await api('folders')).body.map((f) => f.accountId)).toEqual([one.id, 'feeds'])
    expect((await api('unread')).body.feeds).toMatchObject({ INBOX: 2 })
  })

  it('tells the window that feeds’ folders and counts changed', async () => {
    account('one@example.com')
    const stream = await events()
    await api('settings', { feeds: true })
    expect(await stream.next()).toEqual({ type: 'folders', accountId: 'feeds' })
    expect(await stream.next()).toEqual({ type: 'mail', accountId: 'feeds' })
    stream.close()
  })

  it('lists, reads, flags and moves feed items like mail', async () => {
    account('one@example.com')
    await api('settings', { feeds: true })
    const { body: feed } = await api('feeds', { url: feedUrl })
    const { body: page } = await api(`messages?account=feeds&folder=${feed.id}`)
    expect(page.messages.map((m) => m.subject)).toEqual(['Newer', 'Older'])
    expect((await api('messages')).body.messages).toEqual([])
    expect(mail.page).toHaveBeenCalledTimes(1)

    const [newer] = page.messages
    expect((await api(`message?account=feeds&folder=${feed.id}&uid=${newer.uid}`)).body).toMatchObject({ subject: 'Newer', text: 'Two', link: feedUrl.replace('feed.xml', 'posts/2') })
    expect((await api('unread')).body.feeds).toEqual({ INBOX: 2, today: 0, [feed.id]: 2 })

    const item = { accountId: 'feeds', folder: feed.id, uid: newer.uid, messageId: newer.messageId }
    await api('flag', { items: [item], flag: 'starred', value: true })
    expect((await api('messages?account=feeds&folder=starred')).body.messages.map((m) => m.subject)).toEqual(['Newer'])

    const { body: moved } = await api('move', { items: [item], to: 'trash' })
    expect((await api(`messages?account=feeds&folder=${feed.id}`)).body.messages.map((m) => m.subject)).toEqual(['Older'])
    expect((await api('restore', { moves: moved.undo })).body).toEqual({ restored: [{ accountId: 'feeds', folder: feed.id, was: newer.uid, uid: newer.uid }] })
    expect((await api(`messages?account=feeds&folder=${feed.id}&q=newer`)).body.messages.map((m) => m.subject)).toEqual(['Newer'])
    expect(mail.move).not.toHaveBeenCalled()

    expect((await api(`feeds/${feed.id}`, undefined, 'DELETE')).status).toBe(200)
    expect(store.list()).toEqual([])
  })

  it('gives the feeds as OPML to save, and follows another reader’s', async () => {
    const response = await fetch(`${base}/api/feeds/opml`, { headers: { 'x-dispatch-token': token } })
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="Dispatch feeds.opml"')
    expect(await response.text()).toContain('<opml version="2.0">')
    const opml = `<opml><body><outline type="rss" text="Mine" xmlUrl="${feedUrl}"/></body></opml>`
    expect((await api('feeds/opml', { text: opml })).body).toEqual({ added: 1, known: 0, failed: [] })
    expect(store.list().map((f) => f.title)).toEqual(['Mine'])
    expect((await api('feeds/opml', { text: 'nonsense' })).body).toEqual({ error: 'That is not an OPML file.' })
  })

  it('gives the settings as a file to save, and takes them back', async () => {
    account('one@example.com')
    const { body: feed } = await api('feeds', { url: feedUrl })
    await api('settings', { snippets: [{ name: 'thanks', text: 'Thank you!' }], sizes: { sidebar: 300 } })
    const response = await fetch(`${base}/api/settings/file`, { headers: { 'x-dispatch-token': token } })
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="Dispatch settings.json"')
    const text = await response.text()

    await api(`feeds/${feed.id}`, undefined, 'DELETE')
    await api('settings', { snippets: [], sizes: { sidebar: 200 } })
    const { body } = await api('settings/file', { text })
    expect(body).toMatchObject({ settings: expect.any(Number), templates: 0, missing: [], feeds: 1 })
    expect(body.shown.snippets).toEqual([{ name: 'thanks', text: 'Thank you!' }])
    expect(body.shown.sizes).toEqual({ sidebar: 200 })
    expect(store.list().map((f) => f.url)).toEqual([feedUrl])
    expect((await api('settings/file', { text: 'nonsense' })).body).toEqual({ error: 'This isn’t a settings file Dispatch exported.' })
  })

  it('takes back a settings file made without any feeds followed', async () => {
    await api('settings', { snippets: [{ name: 'thanks', text: 'Thank you!' }] })
    const text = await (await fetch(`${base}/api/settings/file`, { headers: { 'x-dispatch-token': token } })).text()
    await api('settings', { snippets: [] })
    const { status, body } = await api('settings/file', { text })
    expect(status).toBe(200)
    expect(body).toMatchObject({ feeds: 0, shown: { snippets: [{ name: 'thanks', text: 'Thank you!' }] } })
  })

  it('has no icon for a site without one', async () => {
    const { body: feed } = await api('feeds', { url: feedUrl })
    expect((await api(`feeds/${feed.id}/icon?v=1`)).status).toBe(404)
  })

  it('renames a feed', async () => {
    const { body: feed } = await api('feeds', { url: feedUrl })
    expect((await api(`feeds/${feed.id}`, { title: 'My site' }, 'PATCH')).body).toMatchObject({ id: feed.id, title: 'My site' })
  })
})

describe('an account’s calendars, shown on their own', () => {
  const google = { kind: 'google', name: '', imap: {}, smtp: {} }
  const calendarOf = (id) => listAccounts().find((a) => a.id === id)?.calendar

  it('shows a Google account’s calendars where signing in allowed them, and not once they were stopped', async () => {
    calendarAccess.google.mockResolvedValue('https://www.googleapis.com/calendar/v3')
    saveAccount({ ...google, id: 'allowed-1', email: 'allowed@gmail.com', username: 'allowed@gmail.com' })
    saveAccount({ ...google, id: 'stopped-1', email: 'stopped@gmail.com', username: 'stopped@gmail.com', calendar: null })
    await arrived('allowed-1')
    await vi.waitFor(() => expect(calendarOf('allowed-1')).toEqual({ url: 'https://www.googleapis.com/calendar/v3' }))
    expect(calendarAccess.google.mock.calls.map(([a]) => a.id)).toEqual(['allowed-1'])
    expect(calendarOf('stopped-1')).toBeNull()
  })

  it('asks a Microsoft account that didn’t allow them again once it signs in again, not before', async () => {
    calendarAccess.microsoft.mockRejectedValue(Object.assign(new Error('Sign in again to allow it.'), { access: 'microsoft' }))
    saveAccount({ kind: 'microsoft', id: 'later-1', name: '', email: 'me@work.org', username: 'me@work.org', imap: {}, smtp: {} })
    await arrived('later-1')
    await vi.waitFor(() => expect(calendarAccess.microsoft).toHaveBeenCalledTimes(1))
    await arrived(account('other@example.com').id)
    expect(calendarAccess.microsoft).toHaveBeenCalledTimes(1)
    expect(calendarOf('later-1')).toBeUndefined()

    calendarAccess.microsoft.mockResolvedValue('https://graph.microsoft.com/v1.0')
    oauth.signInStatus.mockReturnValue({ status: 'done', accountId: 'later-1' })
    oauth.permissions.mockResolvedValue([])
    await fetch(`${base}/oauth/callback?state=s1&code=c1`)
    await vi.waitFor(() => expect(calendarOf('later-1')).toEqual({ url: 'https://graph.microsoft.com/v1.0' }))
  })

  it('shows a Google account’s tasks where it allows them, and not once they were stopped', async () => {
    calendarAccess.googleTasks.mockResolvedValue(undefined)
    saveAccount({ ...google, id: 'tasks-1', email: 'tasks@gmail.com', username: 'tasks@gmail.com' })
    saveAccount({ ...google, id: 'tasks-2', email: 'notasks@gmail.com', username: 'notasks@gmail.com', tasks: false })
    await arrived('tasks-1')
    await vi.waitFor(() => expect(listAccounts().find((a) => a.id === 'tasks-1')?.tasks).toBe(true))
    expect(calendarAccess.googleTasks.mock.calls.map(([a]) => a.id)).toEqual(['tasks-1'])
    expect(listAccounts().find((a) => a.id === 'tasks-2')?.tasks).toBe(false)
  })

  it('reads an IMAP account’s contacts where its host keeps them, and not again once removed', async () => {
    const one = account('contacts@example.com')
    calendarAccess.contacts.mockImplementation(async ({ account: id }) => {
      const book = { id: 'book-own', kind: 'carddav', name: 'contacts@example.com', url: 'https://dav.example.com/', username: null, account: id, base: null, added: new Date().toISOString() }
      saveAddressBooks([book])
      return book
    })
    await arrived(one.id)
    await vi.waitFor(() => expect(calendarAccess.contacts).toHaveBeenCalledWith(expect.objectContaining({ kind: 'carddav', account: one.id })))
    expect((await api('address-books')).body.map((b) => b.id)).toEqual(['book-own'])
    await api('address-books/book-own', undefined, 'DELETE')
    expect(listAccounts().find((a) => a.id === one.id)?.contacts).toBeNull()
  })

  it('looks once for an IMAP account’s calendar server', async () => {
    const one = account('nocal@example.com')
    await arrived(one.id)
    await vi.waitFor(() => expect(calendarOf(one.id)).toBeNull())
    expect(calendarAccess.find).toHaveBeenCalledTimes(1)
  })
})

describe('calendars', () => {
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  tomorrow.setHours(10, 0, 0, 0)
  const stamp = (date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const site = createServer((req, res) => {
    if (req.url !== '/team.ics') return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': 'text/calendar' }).end(
      ['BEGIN:VCALENDAR', 'X-WR-CALNAME:Team', 'BEGIN:VEVENT', 'UID:planning', `DTSTART:${stamp(tomorrow)}`, `DTEND:${stamp(new Date(+tomorrow + 3600_000))}`, 'SUMMARY:Planning', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'),
    )
  })
  let url
  beforeAll(async () => {
    await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve))
    url = `http://127.0.0.1:${site.address().port}/team.ics`
  })
  afterAll(() => site.close())
  beforeEach(() => copy.close())

  it('follows a calendar, lists what happens in it and says what clashes', async () => {
    const { body: calendar } = await api('calendars', { url })
    expect(calendar).toMatchObject({ name: 'Team', source: 'subscription' })
    const span = new URLSearchParams({ from: new Date(+tomorrow - 3600_000).toISOString(), to: new Date(+tomorrow + 86_400_000).toISOString() })
    const { body: found } = await api(`occurrences?${span}`)
    expect(found).toEqual([expect.objectContaining({ summary: 'Planning', start: tomorrow.toISOString(), calendar: calendar.id })])
    expect((await api(`event?id=${found[0].id}`)).body).toMatchObject({ summary: 'Planning', calendarName: 'Team' })
    const clash = new URLSearchParams({ start: new Date(+tomorrow + 1800_000).toISOString(), end: new Date(+tomorrow + 5400_000).toISOString() })
    expect((await api(`clashes?${clash}`)).body.map((o) => o.summary)).toEqual(['Planning'])
    expect((await api('occurrences/search?q=plan')).body).toEqual([expect.objectContaining({ id: found[0].id, summary: 'Planning' })])
    expect((await api('occurrences/search?q=plan is:unread')).body).toEqual([])
    const file = await fetch(`${base}/api/event/ics?id=${encodeURIComponent(found[0].id)}`, { headers: { 'x-dispatch-token': token } })
    expect(file.headers.get('content-disposition')).toBe('attachment; filename=Planning.ics')
    expect(await file.text()).toMatch(/^BEGIN:VCALENDAR[^]*SUMMARY:Planning[^]*END:VCALENDAR\r\n$/)
    expect((await api(`calendars/${calendar.id}`, { hidden: true }, 'PATCH')).body).toMatchObject({ hidden: true })
    expect((await api(`occurrences?${span}`)).body).toEqual([])
    expect((await api('occurrences/search?q=plan')).body).toEqual([])
    expect((await api(`calendars/${calendar.id}`, undefined, 'DELETE')).status).toBe(200)
    expect((await api('calendars')).body).toEqual([])
  })

  it('refuses a span that is not one, and an event that has gone', async () => {
    expect((await api('occurrences?from=tomorrow&to=later')).body).toEqual({ error: 'That is not a span of time.' })
    expect((await api('event?id=gone')).status).toBe(404)
  })
})

describe('booking pages', () => {
  const tomorrow = new Date()
  tomorrow.setDate(tomorrow.getDate() + 1)
  tomorrow.setHours(10, 0, 0, 0)
  const stamp = (date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const site = createServer((req, res) =>
    res.writeHead(200, { 'content-type': 'text/calendar' }).end(
      ['BEGIN:VCALENDAR', 'X-WR-CALNAME:Work', 'BEGIN:VEVENT', 'UID:board', `DTSTART:${stamp(tomorrow)}`, `DTEND:${stamp(new Date(+tomorrow + 3600_000))}`, 'SUMMARY:Secret board meeting', 'LOCATION:Room Moon', 'ATTENDEE;CN=Cleo:mailto:cleo@example.com', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'),
    ),
  )
  let pages
  let pagesServer
  beforeAll(async () => {
    await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve))
    const listen = vi.spyOn(Server.prototype, 'listen')
    const started = await startServer({ port: 0, token: 'other-token', staticDir, booking: true, anyHost: true })
    pagesServer = listen.mock.contexts[0]
    listen.mockRestore()
    pages = new URL(started.url).origin
  })
  afterAll(async () => {
    site.close()
    pagesServer.closeAllConnections()
    await new Promise((resolve) => pagesServer.close(resolve))
  })
  beforeEach(() => {
    copy.close()
    booking.resetLimits()
  })
  const all = { 0: [['00:00', '24:00']], 1: [['00:00', '24:00']], 2: [['00:00', '24:00']], 3: [['00:00', '24:00']], 4: [['00:00', '24:00']], 5: [['00:00', '24:00']], 6: [['00:00', '24:00']] }
  const setUp = () =>
    booking.configure({
      settings: { hours: all, notice: 0, ahead: 3, lengths: [60], zone: 'Europe/Berlin', bookedIn: 'nowhere', name: 'Fynn Klein', line: 'Pick a time for a call.' },
      personal: { id: 'fynn-abc234', open: true },
      address: 'https://book.example.com',
    })

  it('are only on a server of its own, never on the app’s', async () => {
    expect((await fetch(`${base}/book`)).headers.get('x-dispatch')).toBeNull()
    expect((await fetch(`${base}/book/fynn-abc234`)).status).toBe(404)
    const home = await fetch(`${pages}/book`)
    expect(home.status).toBe(200)
    expect(home.headers.get('x-dispatch')).toBe('booking')
    expect(home.headers.get('content-security-policy')).toContain("default-src 'none'")
  })

  it('take a booking sent as anything but a form for an empty form', async () => {
    setUp()
    const res = await fetch(`${pages}/book/fynn-abc234`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":"Eve"}' })
    expect(res.status).toBe(400)
    expect(await res.text()).toContain('Fynn Klein')
  })

  it('show free times only and ask for no token', async () => {
    setUp()
    await fetch(`${pages}/api/calendars`, { method: 'POST', headers: { 'x-dispatch-token': 'other-token', 'content-type': 'application/json' }, body: JSON.stringify({ url: `http://127.0.0.1:${site.address().port}/work.ics` }) })
    const res = await fetch(`${pages}/book/fynn-abc234/times?length=60`)
    expect(res.status).toBe(200)
    const sent = await res.text()
    const { times } = JSON.parse(sent)
    expect(times.length).toBeGreaterThan(10)
    expect(times.map((t) => t.start)).not.toContain(tomorrow.toISOString())
    expect(times.map((t) => t.start)).toContain(new Date(+tomorrow + 3600_000).toISOString())
    expect(Object.keys(times[0]).sort()).toEqual(['end', 'start'])
    for (const word of ['Secret', 'board', 'Moon', 'cleo', 'Work']) expect(sent).not.toContain(word)
    const page = await (await fetch(`${pages}/book/fynn-abc234?tz=Europe/Berlin&day=${tomorrow.toLocaleDateString('sv')}`)).text()
    expect(page).toContain('Book time with Fynn Klein')
    expect(page).toContain('11:00')
    for (const word of ['Secret', 'Moon', 'cleo']) expect(page).not.toContain(word)
    expect((await fetch(`${pages}/api/calendars`)).status).toBe(401)
    expect((await fetch(`${pages}/api/calendars?token=x`, { headers: { cookie: 'fynn-abc234' } })).status).toBe(401)
  })

  it('say a link is closed and nothing else', async () => {
    setUp()
    const res = await fetch(`${pages}/book/fynn-zzzzzz`)
    expect(res.status).toBe(404)
    const page = await res.text()
    expect(page).toContain('This link is closed.')
    expect(page).not.toContain('Fynn')
    expect((await fetch(`${pages}/book/fynn-zzzzzz`, { method: 'POST', body: new URLSearchParams({ name: 'A', address: 'a@example.com' }) })).status).toBe(410)
  })

  it('cancel nothing when a cancel link is only opened', async () => {
    setUp()
    const res = await fetch(`${pages}/book/cancel/aaaaaaaaaaaaaaaaaaaa`)
    expect(res.status).toBe(404)
    expect(await res.text()).toContain('can’t be canceled here any more')
  })

  it('speak German to a browser that asks for it', async () => {
    setUp()
    const page = await (await fetch(`${pages}/book/fynn-abc234`, { headers: { 'accept-language': 'de-CH,de;q=0.9,en;q=0.5' } })).text()
    expect(page).toContain('Termin mit Fynn Klein buchen')
  })

  it('keep to the limits on requests', async () => {
    setUp()
    let last
    for (let i = 0; i < 61; i++) last = await fetch(`${pages}/book`)
    expect(last.status).toBe(429)
  })

  it('keep to them whoever X-Forwarded-For claims asks', async () => {
    setUp()
    let last
    for (let i = 0; i < 61; i++) last = await fetch(`${pages}/book`, { headers: { 'x-forwarded-for': `203.0.113.${i}` } })
    expect(last.status).toBe(429)
  })
})

describe('a server of its own without the UI', () => {
  let bare
  let bareServer
  beforeAll(async () => {
    const listen = vi.spyOn(Server.prototype, 'listen')
    const started = await startServer({ port: 0, token: 'bare-token', booking: true, anyHost: true, trustProxy: 'loopback' })
    bareServer = listen.mock.contexts[0]
    listen.mockRestore()
    bare = new URL(started.url).origin
  })
  afterAll(async () => {
    bareServer.closeAllConnections()
    await new Promise((resolve) => bareServer.close(resolve))
  })

  it('shows no page of the app', async () => {
    expect((await fetch(`${bare}/`)).status).toBe(404)
    expect((await fetch(`${bare}/index.html`)).status).toBe(404)
  })

  it('keeps a browser that reached it over HTTPS to HTTPS', async () => {
    expect((await fetch(`${bare}/`, { headers: { 'x-forwarded-proto': 'https' } })).headers.get('strict-transport-security')).toBe('max-age=31536000')
    expect((await fetch(`${bare}/`)).headers.get('strict-transport-security')).toBeNull()
  })

  it('still answers the linked Mac and the people booking', async () => {
    expect((await fetch(`${bare}/api/link`, { headers: { 'x-dispatch-token': 'bare-token' } })).status).toBe(200)
    expect((await fetch(`${bare}/api/link`)).status).toBe(401)
    expect((await fetch(`${bare}/book`)).headers.get('x-dispatch')).toBe('booking')
  })

  it('says its page shows in a browser’s tab', async () => {
    const desktop = await fetch(`${bare}/api/desktop`, { headers: { 'x-dispatch-token': 'bare-token' } })
    expect((await desktop.json()).tab).toBe(true)
  })

  it('leaves the provider’s sign-in page for the page asking to open', async () => {
    const started = await fetch(`${bare}/api/oauth`, { method: 'POST', headers: { 'x-dispatch-token': 'bare-token', 'content-type': 'application/json' }, body: JSON.stringify({ provider: 'google' }) })
    expect(await started.json()).toEqual({ state: 'state-1', url: 'https://accounts.example.com/sign-in', opened: false })
  })

  const hand = (method, path, body) => fetch(`${bare}/api/link${path}`, { method, headers: { 'x-dispatch-token': 'bare-token', 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
  const handedSettings = { hours: {}, daysOff: [], notice: 0, ahead: 21, perDay: null, lengths: [30], gap: 0, busy: {}, bookedIn: null, title: '{name}', place: '', notes: '', name: 'Fynn', line: '', zone: 'UTC' }
  const hosts = { imap: { host: '127.0.0.1', port: 1, secure: true }, smtp: { host: '127.0.0.1', port: 1, secure: true } }

  it('takes a shared mailbox from a linked Mac without a secret of its own', async () => {
    const parent = { kind: 'microsoft', name: 'Parent', email: 'parent@contoso.example', username: 'parent@contoso.example', ...hosts }
    expect((await hand('PUT', '/accounts/parent', { account: parent, secret: 'refresh' })).status).toBe(200)
    expect((await hand('PUT', '/accounts/shared', { account: { ...parent, name: 'Team', email: 'info@contoso.example', via: 'parent' } })).status).toBe(200)
    expect(listAccounts().find((a) => a.id === 'shared')).toMatchObject({ via: 'parent' })
    expect(() => getSecret('shared')).toThrow()
    await hand('DELETE', '/accounts/shared')
    await hand('DELETE', '/accounts/parent')
  })

  it('books into a calendar of an account a linked Mac just handed over', async () => {
    const remote = 'https://dav.example.com/mila/work/'
    standIn(caldav, { calendars: async () => [{ remote, name: 'Work', color: null, writable: true }] })
    const account = { kind: 'password', name: 'Mila', email: 'mila@example.com', username: 'mila@example.com', ...hosts, calendar: { url: 'https://dav.example.com/mila/' } }
    expect((await hand('PUT', '/accounts/mila', { account, secret: 'pw' })).status).toBe(200)
    await hand('PUT', '/booking', { settings: handedSettings, personal: { id: 'fynn-abc234', open: true }, address: 'https://book.example.com' })
    const made = await hand('POST', '/booking/links', { length: 30, days: [], to: [], calendar: rowId('mila', remote) })
    expect([made.status, (await made.json()).error]).toEqual([200, undefined])
    await hand('DELETE', '/accounts/mila')
  })

  it('lists the task lists of an account a linked Mac just handed over', async () => {
    standIn(caldav, {
      calendars: async () => [],
      taskLists: async () => [{ remote: 'https://dav.example.com/mila/todo/', name: 'Errands', color: null, writable: true }],
      changes: async () => ({ cursor: null, all: true, changed: [], removed: [] }),
    })
    const account = { kind: 'password', name: 'Mila', email: 'mila@example.com', username: 'mila@example.com', ...hosts, calendar: { url: 'https://dav.example.com/mila/' } }
    expect((await hand('PUT', '/accounts/mila', { account, secret: 'pw' })).status).toBe(200)
    expect(db.data().prepare('SELECT name FROM lists WHERE source = ?').all('mila')).toEqual([{ name: 'Errands' }])
    await hand('DELETE', '/accounts/mila')
  })

  it('refuses what a linked Mac hands over that would break the server', async () => {
    const account = { kind: 'password', name: 'X', email: 'x@example.com', username: 'x@example.com', ...hosts }
    const { imap: _, ...noImap } = account
    const { smtp: __, ...noSmtp } = account
    for (const [id, body] of [
      ['x1', { account: noImap, secret: 'pw' }],
      ['x2', { account: noSmtp, secret: 'pw' }],
      ['x3', { account: { ...account, imap: { host: 'a' } }, secret: 'pw' }],
      ['..%2F..%2Fevil', { account, secret: 'pw' }],
      ['x4', { account: { ...account, via: 'nobody' } }],
    ]) {
      const res = await hand('PUT', `/accounts/${id}`, body)
      expect([id, res.status]).toEqual([id, 400])
    }
    expect(listAccounts()).toEqual([])
  })

  it('refuses an address that says one wrong token after another, and no other', async () => {
    const from = (ip, token) => fetch(`${bare}/api/link`, { headers: { 'x-forwarded-for': ip, 'x-dispatch-token': token } })
    for (let i = 0; i < 20; i++) expect((await from('203.0.113.9', `guess-${i}`)).status).toBe(401)
    const refused = await from('203.0.113.9', 'bare-token')
    expect([refused.status, (await refused.json()).error]).toEqual([429, 'Too many wrong tokens from here. Try again in a few minutes.'])
    expect((await from('203.0.113.10', 'bare-token')).status).toBe(200)
    for (let i = 0; i < 21; i++) await fetch(`${bare}/api/link`, { headers: { 'x-dispatch-token': 'wrong' } })
    expect((await fetch(`${bare}/api/link`, { headers: { 'x-dispatch-token': 'bare-token' } })).status).toBe(200)
  })

  describe('signing a browser in', () => {
    const https = (ip) => ({ 'x-forwarded-for': ip, 'x-forwarded-proto': 'https' })
    const signIn = (given, headers = https('203.0.113.20')) =>
      fetch(`${bare}/api/sign-in`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ token: given }) })
    const cookieOf = (res) => res.headers.get('set-cookie').split(';')[0]
    const fromPage = (cookie) => ({ cookie, 'x-dispatch-token': '', 'content-type': 'application/json' })
    const reads = async (cookie) => (await fetch(`${bare}/api/settings`, { headers: { cookie } })).status
    const browsers = async (headers) => (await (await fetch(`${bare}/api/browsers`, { headers })).json()).browsers

    it('signs a browser in with the token, for thirty days', async () => {
      const res = await signIn('bare-token')
      const set = res.headers.get('set-cookie')
      expect(res.status).toBe(200)
      expect(set).toMatch(/^dispatch-browser-\d+=[\w-]{43};/)
      for (const part of ['Max-Age=2592000', 'Path=/api', 'HttpOnly', 'Secure', 'SameSite=Strict']) expect(set.split('; ')).toContain(part)
      expect(set).not.toContain('bare-token')
      expect(await reads(cookieOf(res))).toBe(200)
    })

    it('lets the page write with the cookie, and no form of another site', async () => {
      const cookie = cookieOf(await signIn('bare-token'))
      const write = (headers) => fetch(`${bare}/api/session`, { method: 'POST', headers })
      const written = await write(fromPage(cookie))
      expect([written.status, written.headers.get('set-cookie')]).toEqual([200, null])
      expect((await write({ cookie })).status).toBe(401)
      expect((await write(fromPage('dispatch-browser-1=made-up'))).status).toBe(401)
    })

    it('takes no other token, and counts the tries', async () => {
      const wrong = await signIn('a guess', https('203.0.113.21'))
      expect([wrong.status, wrong.headers.get('set-cookie'), (await wrong.json()).error]).toEqual([401, null, 'That isn’t this server’s token.'])
      for (let i = 0; i < 19; i++) await signIn(`guess ${i}`, https('203.0.113.21'))
      expect((await signIn('bare-token', https('203.0.113.21'))).status).toBe(429)
    })

    it('counts no page that is not signed in as a guess', async () => {
      const from = { 'x-forwarded-for': '203.0.113.23' }
      for (let i = 0; i < 25; i++) expect((await fetch(`${bare}/api/settings`, { headers: { ...from, ...fromPage('dispatch-browser-1=signed-out') } })).status).toBe(401)
      expect((await fetch(`${bare}/api/link`, { headers: { ...from, 'x-dispatch-token': 'bare-token' } })).status).toBe(200)
    })

    it('signs in over https, or on the machine itself', async () => {
      const plain = await signIn('bare-token', { 'x-forwarded-for': '203.0.113.22' })
      expect([plain.status, plain.headers.get('set-cookie'), (await plain.json()).error]).toEqual([400, null, 'Open this page with https:// to sign in.'])
      const here = await signIn('bare-token', {})
      expect(here.status).toBe(200)
      expect(here.headers.get('set-cookie').split('; ')).not.toContain('Secure')
    })

    it('takes a page asked for by another name as not on the machine itself', async () => {
      const status = await new Promise((resolve, reject) => {
        const req = request(`${bare}/api/sign-in`, { method: 'POST', headers: { host: 'mail.example', 'content-type': 'application/json' } }, (res) => (res.resume(), resolve(res.statusCode)))
        req.on('error', reject)
        req.end(JSON.stringify({ token: 'bare-token' }))
      })
      expect(status).toBe(400)
    })

    it('lists the browsers signed in, and signs each out', async () => {
      const [here, other] = [cookieOf(await signIn('bare-token')), cookieOf(await signIn('bare-token'))]
      const listed = await browsers({ cookie: here })
      expect(listed.filter((browser) => browser.here)).toEqual([{ id: expect.any(String), browser: null, system: null, since: expect.any(String), used: expect.any(String), here: true }])
      expect((await browsers({ 'x-dispatch-token': 'bare-token' })).map((browser) => browser.here)).toEqual(listed.map(() => false))

      const { id } = (await browsers({ cookie: other })).find((browser) => browser.here)
      expect((await fetch(`${bare}/api/browsers/${id}`, { method: 'DELETE', headers: fromPage(here) })).status).toBe(200)
      expect([await reads(other), await reads(here)]).toEqual([401, 200])

      const out = await fetch(`${bare}/api/sign-out`, { method: 'POST', headers: fromPage(here) })
      expect(out.headers.get('set-cookie')).toMatch(/^dispatch-browser-\d+=;/)
      expect(await reads(here)).toBe(401)
    })
  })

  it('says booking links need an address people reach it by', async () => {
    expect((await hand('PUT', '/booking', { settings: handedSettings, personal: { id: 'fynn-abc234', open: true }, address: null })).status).toBe(200)
    const res = await hand('POST', '/booking/links', { length: 30, days: [], to: [], calendar: null })
    expect(res.status).toBe(409)
    await hand('PUT', '/booking', { settings: null })
  })

  it('starts with an account in accounts.json that has no servers', async () => {
    const broken = saveAccount({ kind: 'password', name: 'Broken', email: 'broken@example.com', username: 'broken@example.com' })
    const started = await startServer({ port: 0, token: 'second-token', booking: true, anyHost: true })
    expect((await fetch(`${new URL(started.url).origin}/api/link`, { headers: { 'x-dispatch-token': 'second-token' } })).status).toBe(200)
    await started.close()
    await hand('DELETE', `/accounts/${broken.id}`)
  })

  it('behind a proxy it was told to trust, keeps to the limits by who asks', async () => {
    booking.resetLimits()
    let last
    for (let i = 0; i < 61; i++) last = await fetch(`${bare}/book`, { headers: { 'x-forwarded-for': `203.0.113.${i}` } })
    expect(last.status).toBe(200)
    for (let i = 0; i < 61; i++) last = await fetch(`${bare}/book`, { headers: { 'x-forwarded-for': '203.0.113.7' } })
    expect(last.status).toBe(429)
  })
})

describe('tasks', () => {
  beforeEach(() => db.close())

  it('lists the list on this Mac and makes, changes and deletes a task from mail', async () => {
    const mail = { messageId: '<q4@acme.de>', accountId: 'a1', subject: 'Q4 roadmap review', from: 'Anna Weber', date: '2026-10-20T14:42:00.000Z' }
    expect((await api('tasks')).body).toEqual({ lists: [expect.objectContaining({ id: 'local', name: 'Tasks' })], tasks: [], reminders: { here: expect.any(Boolean), shown: false } })
    const { body: made } = await api('tasks', { list: 'local', title: 'Check the cost estimate', due: '2026-10-23', mail })
    expect(made).toMatchObject({ title: 'Check the cost estimate', due: '2026-10-23', mail })
    const { body: done } = await api(`tasks/${made.id}`, { done: true }, 'PATCH')
    expect(done.done).toEqual(expect.any(String))
    const { body: deleted } = await api(`tasks/${made.id}`, undefined, 'DELETE')
    expect(deleted.gone).toEqual([expect.objectContaining({ title: 'Check the cost estimate' })])
    expect((await api('tasks')).body.tasks).toEqual([])
    expect((await api('tasks/restore', { gone: deleted.gone })).body).toMatchObject({ title: 'Check the cost estimate', mail })
  })

  it('gives a task’s file back as a download never run as a page', async () => {
    const { body: made } = await api('tasks', { list: 'local', title: 'Read the page' })
    const page = Buffer.from('<script>fetch("/api/settings")</script>').toString('base64')
    const { body: kept } = await api(`tasks/${made.id}/files`, { filename: 'page.html', contentType: 'text/html', content: page })
    const response = await fetch(`${base}/api/tasks/files/${kept.attachments[0].id}`, { headers: { 'x-dispatch-token': token } })
    expect(response.headers.get('content-disposition')).toMatch(/^attachment; filename="?page\.html"?$/)
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
  })

  it('marks a task done, or moves it a day on, from its notification', async () => {
    const day = (n) => {
      const d = new Date()
      d.setDate(d.getDate() + n)
      return d.toLocaleDateString('sv')
    }
    const at = (n) => new Date(`${day(n)}T16:00:00`).toISOString()
    const { body: made } = await api('tasks', { list: 'local', title: 'Check in', due: day(0), remind: at(0) })
    await taskAction(made.id, 'tomorrow')
    const mine = async () => (await api('tasks')).body.tasks.find((t) => t.id === made.id)
    expect(await mine()).toMatchObject({ due: day(1), remind: at(1) })
    await taskAction(made.id, 'done')
    expect((await mine()).done).toEqual(expect.any(String))
  })

  it('shows Apple’s Reminders once macOS allows it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dispatch-reminders-'))
    const file = remindersFile(join(dir, 'reminders.json'), { access: 'notDetermined', grant: 'denied', lists: [{ remote: 'CAL', name: 'Home', reminders: [] }] })
    vi.stubEnv('DISPATCH_REMINDERS_HELPER', join(import.meta.dirname, '..', 'test', 'fake-reminders.ts'))
    vi.stubEnv('DISPATCH_FAKE_REMINDERS', file)
    try {
      expect((await api('tasks')).body.reminders).toEqual({ here: true, shown: false })
      expect(await api('tasks/reminders', {})).toEqual({ status: 403, body: { error: expect.stringContaining('System Settings'), privacy: true } })
      expect(storedSetting('reminders')).toBeUndefined()
      await api('tasks/reminders/privacy', {})
      if (process.platform === 'darwin') expect(caller.openExternal).toHaveBeenCalledWith(privacyPane('reminders'))

      remindersFile(file, { access: 'full', lists: [{ remote: 'CAL', name: 'Home', reminders: [] }] })
      const { body } = await api('tasks/reminders', {})
      expect(body.lists).toContainEqual(expect.objectContaining({ kind: 'reminders', name: 'Home' }))
      expect((await api('tasks')).body.reminders).toEqual({ here: true, shown: true })

      expect((await api('tasks/reminders', undefined, 'DELETE')).body.lists).not.toContainEqual(expect.objectContaining({ kind: 'reminders' }))
      expect(storedSetting('reminders')).toBe(false)
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('says what is wrong with a task it cannot make or change', async () => {
    expect((await api('tasks', { list: 'local', title: '' })).body).toEqual({ error: 'Give the task a name.' })
    expect((await api('tasks/gone', { done: true }, 'PATCH')).body).toEqual({ error: 'That task is no longer there.' })
    expect((await api('tasks/restore', { gone: [] })).status).toBe(400)
  })
})

describe('templates', () => {
  it('saves a draft as a template, lists it without its files’ content, renames and removes it', async () => {
    const file = { filename: 'prices.pdf', contentType: 'application/pdf', size: 4, content: 'JVBE' }
    const saved = (await api('templates', { name: 'prices', draft: { accountId: 'a1', to: '', cc: '', bcc: '', subject: 'Prices', text: 'Attached.', attachments: [file] } })).body
    expect(saved).toMatchObject({ name: 'prices', subject: 'Prices', attachments: [{ filename: 'prices.pdf', size: 4 }] })
    expect((await api('templates')).body).toEqual([saved])
    expect((await api(`templates/${saved.id}`)).body.attachments).toEqual([file])
    expect((await api(`templates/${saved.id}`, { name: 'price list' }, 'PATCH')).body).toEqual([{ ...saved, name: 'price-list' }])
    expect((await api(`templates/${saved.id}`, undefined, 'DELETE')).body).toEqual([])
    expect(await api(`templates/${saved.id}`)).toEqual({ status: 404, body: { error: 'That template no longer exists.' } })
  })

  it('refuses a template without a name', async () => {
    expect(await api('templates', { name: ' ', draft: {} })).toMatchObject({ status: 500, body: { error: 'A template needs a name.' } })
  })

  it('shows an event’s place in Maps, or on Google Maps', async () => {
    expect(await api('maps', { place: ' Café Rosa, Mainz ' })).toEqual({ status: 200, body: {} })
    expect(caller.openExternal).toHaveBeenCalledWith(mapsLink('Café Rosa, Mainz'))
    caller.openExternal.mockClear()
    expect(await api('maps', { place: '  ' })).toEqual({ status: 400, body: { error: 'There is no place to show.' } })
    expect(caller.openExternal).not.toHaveBeenCalled()
  })
})

describe('the Mac app', () => {
  it('offers nothing an app can’t do', async () => {
    expect((await api('desktop')).body).toEqual({
      quickLook: false,
      thumbnails: false,
      mailApp: null,
      calendarApp: null,
      login: null,
      print: false,
      pdf: false,
      windows: false,
      tab: false,
      open: false,
      saveAll: false,
      menuBar: false,
      keyring: true,
      spotlight: false,
      handoff: false,
      browser: null,
    })
    expect(await api('open', { url: 'https://blog.example/post' })).toEqual({
      status: 404,
      body: { error: 'Only the app can open web pages.' },
    })
    expect(await api('print', { html: '<p>Hi</p>', allowed: [] })).toEqual({
      status: 404,
      body: { error: 'Printing is only in the app.' },
    })
    expect((await api('pdf', { html: '<p>Hi</p>', allowed: [] })).status).toBe(404)
    expect(await api('desktop/default-app', { app: 'mailApp' })).toEqual({
      status: 404,
      body: { error: 'Only the app can open links.' },
    })
    expect((await api('quicklook', { account: 'a', folder: 'INBOX', uid: 1, index: 0 })).status).toBe(404)
    expect((await api('attachments/save', { account: 'a', folder: 'INBOX', uid: 1 })).status).toBe(404)
    expect(await api('windows', { draft: { accountId: 'a', to: '', cc: '', bcc: '', subject: '', text: '', attachments: [] } })).toEqual({
      status: 404,
      body: { error: 'Drafts open in windows of their own only in the app.' },
    })
  })

  describe('with it', () => {
    const desktop = {
      quickLook: vi.fn(async () => {}),
      thumbnail: vi.fn(async (name: string) => (name === 'q3.pdf' ? Buffer.from(`png of ${name}`) : null)),
      mailApp: { isDefault: vi.fn(() => false), makeDefault: vi.fn() },
      login: { on: vi.fn(() => false), set: vi.fn() },
      theme: vi.fn(),
      menuBar: vi.fn(),
      fitPopover: vi.fn(),
      print: vi.fn(async () => {}),
      pdf: vi.fn(async () => Buffer.from('%PDF-1.4 page')),
      windows: { open: vi.fn(), close: vi.fn(), main: vi.fn(), front: vi.fn(), view: vi.fn() },
      open: vi.fn(),
      chooseFolder: vi.fn(),
      reading: vi.fn(),
      zoomBy: vi.fn(),
      browser: vi.fn(async () => 'Google Chrome'),
    }
    let app
    let themeAtStart
    let menuBarAtStart

    beforeAll(async () => {
      const listen = vi.spyOn(Server.prototype, 'listen')
      const started = await startServer({ port: 0, token, staticDir, ...caller, desktop })
      themeAtStart = [...desktop.theme.mock.calls]
      menuBarAtStart = [...desktop.menuBar.mock.calls]
      app = {
        server: listen.mock.contexts[0],
        base: new URL(started.url).origin,
        toWindow: started.toWindow,
        tell: started.tell,
        broadcast: started.broadcast,
      }
      listen.mockRestore()
    })

    afterAll(async () => {
      app.server.closeAllConnections()
      await new Promise((resolve) => app.server.close(resolve))
    })

    const call = async (path, body) => {
      const response = await fetch(`${app.base}/api/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { 'x-dispatch-token': token, 'content-type': 'application/json' },
        body: body && JSON.stringify(body),
      })
      return { status: response.status, body: await response.json() }
    }

    it('says what it offers, and makes Dispatch the default mail app', async () => {
      desktop.mailApp.isDefault.mockReturnValue(false)
      expect((await call('desktop')).body).toEqual({
        quickLook: true,
        thumbnails: true,
        mailApp: 'other',
        calendarApp: null,
        login: false,
        print: true,
        pdf: true,
        windows: true,
        tab: false,
        open: true,
        saveAll: true,
        menuBar: true,
        keyring: true,
        spotlight: false,
        handoff: true,
        browser: 'Google Chrome',
      })
      desktop.mailApp.makeDefault.mockImplementation(() => desktop.mailApp.isDefault.mockReturnValue(true))
      expect((await call('desktop/default-app', { app: 'mailApp' })).body).toEqual({ mailApp: 'default', calendarApp: null })
      expect(desktop.mailApp.makeDefault).toHaveBeenCalled()
    })

    it('offers the conversation read to Handoff, and nothing once none is', async () => {
      const gmail = account('me@gmail.com', { kind: 'google' })
      const other = account('me@icloud.com')
      await call('reading', { accountId: gmail.id, messageId: '<a@b>' })
      await vi.waitFor(() => expect(desktop.reading).toHaveBeenCalledTimes(1))
      expect(desktop.reading).toHaveBeenLastCalledWith({
        messageId: '<a@b>',
        account: 'me@gmail.com',
        webpage: 'https://mail.google.com/mail/u/me%40gmail.com/#search/rfc822msgid%3Aa%40b',
      })
      await call('reading', { accountId: other.id, messageId: '<c@d>' })
      await vi.waitFor(() =>
        expect(desktop.reading).toHaveBeenLastCalledWith({
          messageId: '<c@d>',
          account: 'me@icloud.com',
          webpage: null,
        }),
      )
      await call('reading', {})
      await vi.waitFor(() => expect(desktop.reading).toHaveBeenLastCalledWith(null))
    })

    it('zooms the windows a step, and no further than one', async () => {
      expect((await call('zoom', { by: -1 })).status).toBe(200)
      expect(desktop.zoomBy).toHaveBeenCalledWith(-1)
      expect((await call('zoom', { by: 5 })).status).toBe(400)
      expect(desktop.zoomBy).toHaveBeenCalledTimes(1)
    })

    it('opens at login, or not, as asked', async () => {
      desktop.login.set.mockImplementation((on) => desktop.login.on.mockReturnValue(on))
      expect((await call('desktop/login', { on: true })).body).toEqual({ login: true })
      expect(desktop.login.set).toHaveBeenCalledWith(true)
      expect((await call('desktop/login', { on: false })).body).toEqual({ login: false })
    })

    it('checks for an update and installs it as asked', async () => {
      expect((await call('desktop/updates', { action: 'check' })).status).toBe(404)
      const updates = {
        state: vi.fn(() => ({ status: 'ready', version: '0.2.0', next: '0.3.0' })),
        check: vi.fn(async () => ({ status: 'current', version: '0.2.0' })),
        install: vi.fn(() => true),
      }
      desktop.updates = updates
      expect((await call('desktop')).body.updates).toEqual({ status: 'ready', version: '0.2.0', next: '0.3.0' })
      expect((await call('desktop/updates', { action: 'check' })).body).toEqual({
        updates: { status: 'current', version: '0.2.0' },
      })
      expect(updates.check).toHaveBeenCalledWith({ manual: true })
      expect((await call('desktop/updates', { action: 'install' })).body.installing).toBe(true)
      delete desktop.updates
    })

    async function stream(window, main) {
      const response = await fetch(
        `${app.base}/api/events?${window ? `window=${window}` : ''}${main ? `main=${main}` : ''}`,
        { headers: { 'x-dispatch-token': token } },
      )
      const reader = response.body.getReader()
      let buffer = ''
      return {
        async next() {
          while (!buffer.includes('\n\n')) buffer += new TextDecoder().decode((await reader.read()).value)
          const [event, ...rest] = buffer.split('\n\n')
          buffer = rest.join('\n\n')
          return JSON.parse(event.replace(/^data: /, ''))
        },
        close: () => reader.cancel(),
      }
    }

    it('opens a draft in a window of its own', async () => {
      const draft = {
        accountId: 'a1',
        to: 'anna@example.com',
        cc: '',
        bcc: '',
        subject: 'Hi',
        text: 'Hello',
        attachments: [],
      }
      const { id } = (await call('windows', { draft })).body
      expect(desktop.windows.open).toHaveBeenCalledWith(id)
      expect((await call(`windows/${id}`)).body).toEqual({ draft: { ...draft, kept: expect.any(String) } })
      const other = (await call('windows', { draft: { ...draft, kept: 'k9' } })).body.id
      expect((await call(`windows/${other}`)).body.draft.kept).toBe('k9')
      const main = await stream()
      const own = await stream(id)
      await call(`windows/${id}/close`, { draft: { ...draft, text: 'Hello again' }, at: '2026-10-23T08:00:00.000Z' })
      expect(await main.next()).toEqual({
        type: 'send',
        draft: { ...draft, text: 'Hello again' },
        at: '2026-10-23T08:00:00.000Z',
      })
      expect(desktop.windows.close).toHaveBeenCalledWith(id)
      expect(desktop.windows.main).toHaveBeenCalled()
      expect((await call(`windows/${id}`)).status).toBe(404)
      main.close()
      own.close()
    })

    it('lists the newest unread conversations for the menu bar', async () => {
      account('me@example.com')
      mail.unread.mockResolvedValue(3)
      const unread = (uid, date, fields = {}) => ({ ...summary('me@example.com', uid, date), messageId: `<m${uid}@example.com>`, parents: [], threadId: null, from: { name: 'Anna', address: 'anna@example.com' }, subject: `Message ${uid}`, snippet: 'Hello', seen: false, ...fields })
      mail.search.mockResolvedValue([unread(1, '2026-10-20T10:00:00.000Z'), unread(2, '2026-10-22T10:00:00.000Z'), unread(3, '2026-10-21T10:00:00.000Z', { seen: true })])
      const { body } = await call('menubar?limit=5')
      expect(mail.search).toHaveBeenCalledWith(expect.objectContaining({ email: 'me@example.com' }), 'INBOX', 'is:unread in:inbox', [], undefined)
      expect(body.unread).toBe(3)
      expect(body.mail.map((m) => [m.uid, m.from, m.subject, m.preview])).toEqual([[2, 'Anna', 'Message 2', 'Hello'], [1, 'Anna', 'Message 1', 'Hello']])
      const main = await stream()
      await call('menubar', { action: 'open', mail: body.mail[0] })
      expect(desktop.windows.front).toHaveBeenCalled()
      expect(await main.next()).toEqual({ type: 'open', id: body.mail[0].id, accountId: body.mail[0].accountId, messageId: '<m2@example.com>' })
      desktop.windows.main.mockClear()
      await call('menubar', { action: 'reply', mail: body.mail[0], text: 'On my way' })
      expect(desktop.windows.main).toHaveBeenCalled()
      expect(await main.next()).toEqual({ type: 'reply', item: { accountId: body.mail[0].accountId, folder: 'INBOX', uid: 2, messageId: '<m2@example.com>' }, text: 'On my way' })
      main.close()
    })

    it('fits the menu bar popover to its page', async () => {
      await call('menubar/height', { height: 212.5 })
      expect(desktop.fitPopover).toHaveBeenLastCalledWith(212.5)
      desktop.fitPopover.mockClear()
      await call('menubar/height', { height: 0 })
      expect(desktop.fitPopover).not.toHaveBeenCalled()
    })

    it('opens another main window where a link goes', async () => {
      const first = await stream(undefined, 'm1')
      const { id } = (await call('windows/main', { link: 'dispatch://tasks' })).body
      expect(desktop.windows.view).toHaveBeenCalledWith(id, 'dispatch://tasks')
      const second = await stream(undefined, id)
      expect(await second.next()).toEqual({ type: 'link', url: 'dispatch://tasks' })
      app.tell({ type: 'command', id: 'compose' }, id)
      app.tell({ type: 'notice', text: 'Sent' })
      app.broadcast({ type: 'drafts' })
      expect(await first.next()).toEqual({ type: 'notice', text: 'Sent' })
      expect(await first.next()).toEqual({ type: 'drafts' })
      expect(await second.next()).toEqual({ type: 'command', id: 'compose' })
      expect(await second.next()).toEqual({ type: 'drafts' })
      first.close()
      second.close()
    })

    it('tells a draft’s window, and only it, when it is to close', async () => {
      const draft = { accountId: 'a', to: '', cc: '', bcc: '', subject: '', text: '', attachments: [] }
      const { id } = (await call('windows', { draft, error: 'Not sent' })).body
      expect((await call(`windows/${id}`)).body).toEqual({
        draft: { ...draft, kept: expect.any(String) },
        error: 'Not sent',
      })
      const main = await stream()
      const own = await stream(id)
      app.toWindow(id, { type: 'close' })
      expect(await own.next()).toEqual({ type: 'close' })
      await call(`windows/${id}/close`, {})
      expect(await main.next()).toEqual({ type: 'drafts' })
      expect(desktop.windows.main).not.toHaveBeenCalled()
      main.close()
      own.close()
    })

    it('saves all of a message’s attachments into the folder picked', async () => {
      const one = account('one@example.com')
      const folder = mkdtempSync(join(tmpdir(), 'save-all-'))
      try {
        writeFileSync(join(folder, 'q3.pdf'), 'mine')
        const attachments = [
          { filename: 'q3.pdf', contentType: 'application/pdf', content: Buffer.from('pdf') },
          { contentType: 'image/png', related: true, cid: 'logo', content: Buffer.from('png') },
          { filename: 'q3.csv', contentType: 'text/csv', content: Buffer.from('csv') },
        ]
        mail.message.mockResolvedValue({ attachments })
        desktop.chooseFolder.mockResolvedValueOnce(folder)
        expect((await call('attachments/save', { account: one.id, folder: 'INBOX', uid: 7 })).body).toEqual({
          folder: basename(folder),
          files: ['q3 2.pdf', 'q3.csv'],
        })
        expect(mail.message).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', 7)
        expect(readFileSync(join(folder, 'q3.pdf'), 'utf8')).toBe('mine')
        desktop.chooseFolder.mockResolvedValueOnce(undefined)
        expect((await call('attachments/save', { account: one.id, folder: 'INBOX', uid: 7 })).body).toEqual({
          files: [],
        })
        mail.message.mockResolvedValue({ attachments: [] })
        desktop.chooseFolder.mockClear()
        expect((await call('attachments/save', { account: one.id, folder: 'INBOX', uid: 7 })).status).toBe(404)
        expect(desktop.chooseFolder).not.toHaveBeenCalled()
      } finally {
        rmSync(folder, { recursive: true, force: true })
      }
    })

    describe('exporting', () => {
      const exported = async (body) => {
        const response = await fetch(`${app.base}/api/export`, { method: 'POST', headers: { 'x-dispatch-token': token, 'content-type': 'application/json' }, body: JSON.stringify(body) })
        return { status: response.status, lines: (await response.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l)) }
      }
      const eml = (subject) => Buffer.from(`Subject: ${subject}\r\n\r\nHello\r\n`)

      it('writes the mail of every account into a new folder', async () => {
        const one = account('one@example.com')
        account('two@example.com')
        const folder = mkdtempSync(join(tmpdir(), 'dispatch-export-route-'))
        try {
          desktop.chooseFolder.mockResolvedValueOnce(folder)
          mail.listFolders.mockImplementation(async () => [{ path: 'INBOX', name: 'Inbox', role: 'inbox' }])
          mail.sources.mockImplementation(async function* (a) {
            yield { uid: 1, source: eml(`Hello from ${a.email}`), internalDate: new Date('2026-01-05T09:04:03Z'), flags: new Set() }
          })
          const { status, lines } = await exported({ format: 'eml', mail: true, contacts: false, calendars: false })
          expect(status).toBe(200)
          expect(desktop.chooseFolder).toHaveBeenLastCalledWith('Export Mail')
          expect(lines.filter((l) => 'folder' in l && !('done' in l))).toEqual([{ folder: 'INBOX', account: 'one@example.com' }, { folder: 'INBOX', account: 'two@example.com' }])
          const { done } = lines.at(-1)
          expect(done).toMatchObject({ messages: 2, folders: 2, contacts: 0, calendars: 0, failed: [] })
          expect(done.folder).toMatch(/^Dispatch export \d{4}-\d{2}-\d{2}$/)
          expect(readFileSync(join(folder, done.folder, 'one@example.com', 'Inbox', 'Hello from one@example.com.eml'), 'utf8')).toBe('Subject: Hello from one@example.com\r\n\r\nHello\r\n')
          desktop.chooseFolder.mockResolvedValueOnce(folder)
          const again = (await exported({ format: 'mbox', accounts: [one.id], mail: true, contacts: false, calendars: false })).lines.at(-1).done
          expect(again.folder).toBe(`${done.folder} 2`)
          expect(readFileSync(join(folder, again.folder, 'one@example.com', 'Inbox.mbox'), 'utf8')).toContain('Subject: Hello from one@example.com')
        } finally {
          rmSync(folder, { recursive: true, force: true })
        }
      })

      it('names the folder for the day here, not in UTC', async () => {
        account('one@example.com')
        const folder = mkdtempSync(join(tmpdir(), 'dispatch-export-route-'))
        vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-01T23:30:00Z') })
        try {
          desktop.chooseFolder.mockResolvedValueOnce(folder)
          mail.listFolders.mockImplementation(async () => [])
          const { done } = (await exported({ format: 'eml', mail: true, contacts: false, calendars: false })).lines.at(-1)
          expect(done.folder).toBe('Dispatch export 2026-03-02')
        } finally {
          vi.useRealTimers()
          rmSync(folder, { recursive: true, force: true })
        }
      })

      it('writes nothing where the user picks no folder', async () => {
        account('one@example.com')
        desktop.chooseFolder.mockResolvedValueOnce(undefined)
        expect((await exported({ format: 'eml', mail: true, contacts: false, calendars: false })).lines).toEqual([{ declined: true }])
        desktop.chooseFolder.mockClear()
        expect((await exported({ format: 'zip', mail: true, contacts: false, calendars: false })).status).toBe(400)
        expect((await exported({ format: 'eml', mail: false, contacts: false, calendars: false })).status).toBe(400)
        expect(desktop.chooseFolder).not.toHaveBeenCalled()
      })

      it('begins nothing once a folder is picked where the request was dropped', async () => {
        account('one@example.com')
        const folder = mkdtempSync(join(tmpdir(), 'dispatch-export-route-'))
        try {
          let pick
          desktop.chooseFolder.mockImplementationOnce(() => new Promise((resolve) => (pick = resolve)))
          mail.listFolders.mockImplementation(async () => [{ path: 'INBOX', name: 'Inbox', role: 'inbox' }])
          mail.sources.mockClear()
          const stop = new AbortController()
          const asked = fetch(`${app.base}/api/export`, { method: 'POST', headers: { 'x-dispatch-token': token, 'content-type': 'application/json' }, body: JSON.stringify({ format: 'eml', mail: true, contacts: false, calendars: false }), signal: stop.signal }).then((r) => r.text()).catch(() => null)
          await vi.waitFor(() => expect(pick).toBeTypeOf('function'))
          stop.abort()
          await asked
          await new Promise((resolve) => setTimeout(resolve, 50))
          pick(folder)
          await new Promise((resolve) => setTimeout(resolve, 100))
          expect(readdirSync(folder)).toEqual([])
          expect(mail.sources).not.toHaveBeenCalled()
        } finally {
          rmSync(folder, { recursive: true, force: true })
        }
      })

      it('stops as the request is dropped, with what was written kept', async () => {
        account('one@example.com')
        const folder = mkdtempSync(join(tmpdir(), 'dispatch-export-route-'))
        try {
          desktop.chooseFolder.mockResolvedValueOnce(folder)
          mail.listFolders.mockImplementation(async () => [{ path: 'INBOX', name: 'Inbox', role: 'inbox' }])
          mail.sources.mockImplementation(async function* () {
            for (let i = 1; i <= 1000; i++) {
              yield { uid: i, source: eml(`Message ${i}`), internalDate: new Date(), flags: new Set() }
              await new Promise((resolve) => setTimeout(resolve, 5))
            }
          })
          const stop = new AbortController()
          const response = await fetch(`${app.base}/api/export`, { method: 'POST', headers: { 'x-dispatch-token': token, 'content-type': 'application/json' }, body: JSON.stringify({ format: 'eml', mail: true, contacts: false, calendars: false }), signal: stop.signal })
          const reader = response.body.getReader()
          await reader.read()
          await new Promise((resolve) => setTimeout(resolve, 80))
          stop.abort()
          await expect(reader.read()).rejects.toThrow()
          await new Promise((resolve) => setTimeout(resolve, 200))
          const [exportFolder] = readdirSync(folder)
          const written = readdirSync(join(folder, exportFolder, 'one@example.com', 'Inbox'))
          expect(written.length).toBeGreaterThan(0)
          expect(written.length).toBeLessThan(1000)
          const before = written.length
          await new Promise((resolve) => setTimeout(resolve, 100))
          expect(readdirSync(join(folder, exportFolder, 'one@example.com', 'Inbox')).length).toBe(before)
        } finally {
          rmSync(folder, { recursive: true, force: true })
        }
      })
    })

    it('opens web pages in the browser and nothing else', async () => {
      expect((await call('open', { url: 'https://blog.example/post', behind: true })).body).toEqual({})
      expect(desktop.open).toHaveBeenCalledWith('https://blog.example/post', { behind: true })
      await call('open', { url: 'https://blog.example/other' })
      expect(desktop.open).toHaveBeenLastCalledWith('https://blog.example/other', { behind: false })
      desktop.open.mockClear()
      for (const url of ['file:///etc/passwd', 'javascript:alert(1)', ''])
        expect((await call('open', { url })).status).toBe(400)
      expect(desktop.open).not.toHaveBeenCalled()
    })

    it('prints a page and makes a PDF of one, loading only what is allowed', async () => {
      expect(
        (await call('print', { html: '<h1>Lunch?</h1>', allowed: ['https://pics.example/a.png'], title: 'Lunch?' }))
          .body,
      ).toEqual({})
      expect(desktop.print).toHaveBeenCalledWith('<h1>Lunch?</h1>', ['https://pics.example/a.png'], 'Lunch?')
      const response = await fetch(`${app.base}/api/pdf`, {
        method: 'POST',
        headers: { 'x-dispatch-token': token, 'content-type': 'application/json' },
        body: JSON.stringify({ html: '<h1>Lunch?</h1>', allowed: [] }),
      })
      expect(response.headers.get('content-type')).toBe('application/pdf')
      expect(await response.text()).toBe('%PDF-1.4 page')
      expect(desktop.pdf).toHaveBeenCalledWith('<h1>Lunch?</h1>', [])
    })

    it('shows the window in the theme set', async () => {
      expect(themeAtStart).toEqual([['system']])
      await call('settings', { appearance: { theme: 'dark', textSize: 'large' } })
      expect(desktop.theme).toHaveBeenCalledWith('dark')
      desktop.theme.mockClear()
      await call('settings', { undoSend: 10 })
      expect(desktop.theme).not.toHaveBeenCalled()
    })

    it('puts Dispatch in the menu bar as the setting says', async () => {
      expect(menuBarAtStart).toEqual([[false]])
      await call('settings', { menuBar: true })
      expect(desktop.menuBar).toHaveBeenLastCalledWith(true)
      await call('settings', { menuBar: false })
      expect(desktop.menuBar).toHaveBeenLastCalledWith(false)
      desktop.menuBar.mockClear()
      await call('settings', { undoSend: 10 })
      expect(desktop.menuBar).not.toHaveBeenCalled()
    })

    it('shows an attachment in Quick Look', async () => {
      const one = account('one@example.com')
      const content = Buffer.from('%PDF')
      mail.message.mockResolvedValue({ attachments: [{ filename: 'q3.pdf', content }, { content: Buffer.from('x') }] })
      expect(await call('quicklook', { account: one.id, folder: 'INBOX', uid: 4, index: 0 })).toEqual({
        status: 200,
        body: {},
      })
      expect(mail.message).toHaveBeenCalledWith(expect.objectContaining({ id: one.id }), 'INBOX', 4)
      expect(desktop.quickLook).toHaveBeenCalledWith('q3.pdf', content)
      await call('quicklook', { account: one.id, folder: 'INBOX', uid: 4, index: 1 })
      expect(desktop.quickLook).toHaveBeenLastCalledWith('attachment-2', Buffer.from('x'))
      expect(await call('quicklook', { account: one.id, folder: 'INBOX', uid: 4, index: 5 })).toEqual({
        status: 404,
        body: { error: 'No such attachment.' },
      })
    })

    it('draws an attachment’s first page', async () => {
      const one = account('one@example.com')
      const content = Buffer.from('%PDF')
      mail.message.mockResolvedValue({ attachments: [{ filename: 'q3.pdf', content }, { filename: 'odd.xyz', content: Buffer.from('x') }] })
      const picture = (index: number) => fetch(`${app.base}/api/thumbnail?account=${one.id}&folder=INBOX&uid=4&index=${index}`, { headers: { 'x-dispatch-token': token } })
      const drawn = await picture(0)
      expect(drawn.status).toBe(200)
      expect(drawn.headers.get('content-type')).toBe('image/png')
      expect(Buffer.from(await drawn.arrayBuffer()).toString()).toBe('png of q3.pdf')
      expect(desktop.thumbnail).toHaveBeenCalledWith('q3.pdf', content)
      expect(await (await picture(1)).json()).toEqual({ error: 'No preview for this file.' })
    })
  })
})

const wholeSummary = (fields) => ({ id: 'x', parents: [], threadId: null, subject: '', woke: null, seen: true, starred: false, draft: false, snippet: '', ...fields })

describe('AI', () => {
  let stub
  beforeAll(async () => (stub = await startAiStub({ reply: () => 'Thursday works.' })))
  afterAll(() => stub.close())

  async function write(draft) {
    const response = await fetch(`${base}/api/ai/write`, {
      method: 'POST',
      headers: { 'x-dispatch-token': token, 'content-type': 'application/json' },
      body: JSON.stringify(draft),
    })
    const text = await response.text()
    return {
      status: response.status,
      lines: response.ok
        ? text
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line))
        : JSON.parse(text),
    }
  }

  it('changes through its own route, and never shows the key', async () => {
    const changed = await api('ai', { on: true, provider: 'openai', model: 'gpt-x', key: 'sk-secret-9z9z' }, 'PUT')
    expect(changed.body).toMatchObject({ on: true, provider: 'openai', key: '9z9z', ready: true })
    const shown = await api('settings')
    expect(shown.body.ai).toMatchObject({ provider: 'openai', key: '9z9z' })
    expect(JSON.stringify(shown.body)).not.toContain('sk-secret')
    await api('settings', { ai: { on: false }, undoSend: 10 })
    expect((await api('settings')).body.ai.on).toBe(true)
  })

  it('checks the key by listing its models', async () => {
    await api('ai', { on: true, provider: 'other', url: stub.url }, 'PUT')
    expect((await api('ai/check', {})).body).toEqual({
      models: ['stub-large', 'stub-small'],
      names: {},
      families: [],
      resolved: { model: null, quick: null },
    })
    stub.fail = { status: 401, message: 'no' }
    expect(await api('ai/check', {})).toEqual({ status: 400, body: { error: 'The server didn’t accept the key.' } })
    stub.fail = null
  })

  it('streams what the model writes, a line of JSON at a time', async () => {
    const me = account('me@example.com', { name: 'Me' })
    await api('ai', { on: true, provider: 'other', model: 'llama3', url: stub.url }, 'PUT')
    stub.requests = []
    const { status, lines } = await write({
      accountId: me.id,
      instruction: 'say Thursday works',
      to: 'anna@example.com',
      subject: 'Lunch',
    })
    expect(status).toBe(200)
    expect(lines.map((l) => l.text).join('')).toBe('Thursday works.')
    expect(stub.requests[0].body.messages[1].content).toContain('<instruction>\nsay Thursday works\n</instruction>')
    expect(stub.requests[0].body.messages[0].content).toContain('for Me <me@example.com>')
  })

  async function streamOf(path, body, headers = {}) {
    const response = await fetch(`${base}/api/${path}`, {
      method: 'POST',
      headers: { 'x-dispatch-token': token, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
    const text = await response.text()
    return response.ok
      ? text
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line))
      : { status: response.status, ...JSON.parse(text) }
  }
  const textIn = (lines) => lines.map((l) => l.text ?? '').join('')
  const mailFrom = (from, text) =>
    simpleParser(`From: ${from}\r\nTo: me@example.com\r\nSubject: Lunch\r\nMessage-ID: <m1@example.com>\r\n\r\n${text}`)

  it('gives search the user’s language preferences as a starting point', async () => {
    account('me@example.com', { name: 'Me' })
    await api('settings', { language: 'de' })
    await api('voice', { languages: ['de', 'en'] }, 'PUT')
    await api('ai', { on: true, provider: 'other', model: 'big-2', quick: 'small-1', url: stub.url }, 'PUT')
    stub.requests = []
    stub.reply = () => 'from:anna'
    try {
      await streamOf('ai/ask', { question: 'when is lunch?' }, { 'accept-language': 'fr-CH,ja;q=0.8' })
      expect(stub.requests[0].body.messages[1].content).toContain('Their languages: de, en, fr-CH, ja')
      expect(stub.requests[0].body.messages[0].content).toContain(
        'Broaden to the words and languages found in the mail',
      )
    } finally {
      await api('settings', { language: 'system' })
    }
  })

  it('summarizes a conversation from each message’s own text', async () => {
    const me = account('me@example.com', { name: 'Me' })
    await api('ai', { on: true, provider: 'other', model: 'big-2', quick: 'small-1', url: stub.url }, 'PUT')
    stub.requests = []
    stub.reply = () => 'Lunch on Friday. Anna asks if 1pm works.'
    mail.message.mockResolvedValue(
      await mailFrom('Anna <anna@example.com>', 'Does 1pm work?\r\n\r\nOn Mon, Me wrote:\r\n> Lunch on Friday?'),
    )
    const items = [
      wholeSummary({
        accountId: me.id,
        folder: 'INBOX',
        uid: 7,
        messageId: '<m1@example.com>',
        from: { name: 'Anna', address: 'anna@example.com' },
        to: [],
        date: '2026-10-20T10:00:00Z',
      }),
    ]
    expect(textIn(await streamOf('ai/summary', { items, subject: 'Lunch' }))).toBe(
      'Lunch on Friday. Anna asks if 1pm works.',
    )
    expect(mail.message).toHaveBeenCalledWith(expect.objectContaining({ id: me.id }), 'INBOX', 7)
    const [request] = stub.requests
    expect(request.body.model).toBe('small-1')
    expect(request.body.messages[1].content).toContain('Does 1pm work?')
    expect(request.body.messages[1].content).not.toContain('Lunch on Friday?')

    stub.requests = []
    stub.reply = () => 'The time is 1pm.'
    const answered = await streamOf('ai/summary', {
      items,
      question: 'what time?',
      before: [{ question: 'who?', answer: 'Anna' }],
    })
    expect(textIn(answered)).toBe('The time is 1pm.')
    expect(stub.requests[0].body.model).toBe('big-2')
    expect(stub.requests[0].body.messages[1].content).toContain('<question>\nwhat time?\n</question>')
  })

  it('suggests the tasks a conversation gives the user', async () => {
    const me = account('me@example.com', { name: 'Me' })
    await api('ai', { on: true, provider: 'other', model: 'big-2', quick: 'small-1', url: stub.url }, 'PUT')
    stub.requests = []
    stub.reply = () =>
      'Here: [{"title": "Send Anna the signed contract", "due": "2026-10-23"}, {"title": "Book the room", "due": "2026-10-23T14:00"}, {"title": "", "due": null}, {"title": "Call", "due": "soon"}]'
    mail.message.mockResolvedValue(
      await mailFrom('Anna <anna@example.com>', 'Could you send the signed contract by Friday?'),
    )
    const items = [
      wholeSummary({
        accountId: me.id,
        folder: 'INBOX',
        uid: 7,
        messageId: '<m1@example.com>',
        from: { name: 'Anna', address: 'anna@example.com' },
        to: [],
        date: '2026-10-20T10:00:00Z',
      }),
    ]
    const { body } = await api('ai/tasks', { items, subject: 'Contract' })
    expect(body.suggestions).toEqual([
      { title: 'Send Anna the signed contract', due: '2026-10-23' },
      { title: 'Book the room', due: new Date('2026-10-23T14:00').toISOString() },
      { title: 'Call', due: null },
    ])
    expect(stub.requests[0].body.model).toBe('small-1')
    expect(stub.requests[0].body.messages[1].content).toContain('Could you send the signed contract by Friday?')
    expect(stub.requests[0].body.messages[1].content).toContain('List what Me has to do because of this conversation')
  })

  it('answers an extension with the quick model, but not for mail of an account left out of AI', async () => {
    const me = account('me@example.com')
    const out = account('out@example.com')
    await api('ai', { on: true, provider: 'other', model: 'big-2', quick: 'small-1', url: stub.url, left: [out.id] }, 'PUT')
    stub.requests = []
    stub.reply = () => '1 | Newsletter'
    expect((await api('ai/answer', { system: 'Pick', prompt: '1 | news', quick: true, accounts: [me.id] })).body).toEqual({ text: '1 | Newsletter' })
    expect(stub.requests[0].body.model).toBe('small-1')
    expect(await api('ai/answer', { system: 'Pick', prompt: '1 | news', quick: true, accounts: [me.id, out.id] })).toEqual({ status: 409, body: { error: 'out@example.com is left out of AI in Settings → AI.' } })
    expect(stub.requests).toHaveLength(1)
    expect((await api('ai/cost', { input: 1000, output: 100, quick: true })).body).toEqual({ cost: 0 })
  })

  it('translates each piece of a message into the language asked for', async () => {
    const me = account('me@example.com', { name: 'Me' })
    await api('ai', { on: true, provider: 'other', model: 'big-2', quick: 'small-1', url: stub.url }, 'PUT')
    stub.requests = []
    const tagged = (...texts: string[]) => (body: { messages: { content: string }[] }) => {
      const tag = body.messages[1].content.match(/<(\w+) i="0">/)![1]
      return texts.map((text, i) => `<${tag} i="${i}">${text}</${tag}>`).join('\n')
    }
    stub.reply = tagged('Does 1pm work for you?', 'Anna')
    expect(await streamOf('translate', { accountId: me.id, texts: ['Passt dir 13 Uhr?', 'Anna'], language: 'en' })).toEqual([
      { index: 0, text: 'Does 1pm work for you?' },
      { index: 1, text: 'Anna' },
    ])
    const [request] = stub.requests
    expect(request.body.model).toBe('small-1')
    expect(request.body.messages[0].content).toContain('into English')
    expect(request.body.messages[1].content).toMatch(/<(t\w+) i="0">Passt dir 13 Uhr\?<\/\1>/)

    stub.reply = tagged('Is 1pm OK?', 'Anna')
    expect(await streamOf('translate', { accountId: me.id, texts: ['Passt dir 13 Uhr?', 'Anna'], language: 'en' })).toEqual([
      { index: 0, text: 'Does 1pm work for you?' },
      { index: 1, text: 'Anna' },
    ])
    expect(stub.requests).toHaveLength(1)
    expect((await streamOf('translate', { accountId: me.id, texts: ['Passt dir 13 Uhr?', 'Anna'], language: 'de' }))[0]).toEqual({ index: 0, text: 'Is 1pm OK?' })

    expect(await streamOf('translate', { accountId: me.id, texts: [' '], language: 'en' })).toEqual([{ error: 'This message has no text to translate.' }])
    expect(await streamOf('translate', { accountId: me.id, language: 'en' })).toMatchObject({ status: 400 })
    expect(await streamOf('translate', { accountId: 'nobody', texts: ['Hallo'], language: 'en' })).toMatchObject({ status: 400 })
    expect(await streamOf('translate', { texts: ['Hallo'], language: 'en' })).toMatchObject({ status: 400 })
    stub.reply = tagged('Hello')
    expect(await streamOf('translate', { accountId: FEEDS, texts: ['Привет'], language: 'en' })).toEqual([{ index: 0, text: 'Hello' }])
  })

  it('translates with Apple’s translation unless Settings → General picks AI', async () => {
    const me = account('me@example.com', { name: 'Me' })
    const file = translateFile(join(mkdtempSync(join(tmpdir(), 'dispatch-translate-')), 'translate.json'), { missing: ['ja'], replies: [{ when: 'Passt dir', text: 'Does 1pm suit you?' }] })
    vi.stubEnv('DISPATCH_TRANSLATE_HELPER', join(import.meta.dirname, '..', 'test', 'fake-translate.ts'))
    vi.stubEnv('DISPATCH_FAKE_TRANSLATE', file)
    const item = { accountId: me.id, texts: ['Passt dir 13 Uhr?', ''] }
    expect((await api('settings')).body.appleTranslates).toEqual(['de', 'en', 'fr', 'ja'])
    expect(await streamOf('translate', { ...item, language: 'en', from: 'de' })).toEqual([{ index: 0, text: 'Does 1pm suit you?' }, { index: 1, text: '' }])
    expect(await streamOf('translate', { ...item, language: 'en', from: 'ja' })).toEqual([{ error: 'This language isn’t downloaded for translating yet.', download: 'ja' }])
    expect(await streamOf('translate', { ...item, language: 'en', from: 'el' })).toEqual([{ error: 'Apple’s translation can’t translate this message.' }])

    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), cancels: true }))
    expect((await api('translate/download', { from: 'ja', to: 'en' })).body).toEqual({ installed: false })
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), cancels: false }))
    expect((await api('translate/download', { from: 'ja', to: 'en' })).body).toEqual({ installed: true })
    expect((await streamOf('translate', { ...item, language: 'en', from: 'ja' }))[0]).toEqual({ index: 0, text: 'Does 1pm suit you?' })

    await api('settings', { translator: 'ai' })
    expect(await streamOf('translate', { ...item, language: 'en', from: 'de' })).toMatchObject({ status: 409 })
  })

  it('answers a question from the mail its searches find', async () => {
    const me = account('me@example.com', { name: 'Me' })
    const work = account('me@work.org')
    await api(
      'ai',
      { on: true, provider: 'other', model: 'big-2', quick: 'small-1', url: stub.url, left: [work.id] },
      'PUT',
    )
    stub.requests = []
    stub.reply = (body) =>
      body.model === 'small-1' ? '1. from:landlord lease\n2. Mietvertrag' : 'It ends on 31 March [1].'
    const lease = {
      id: `${me.id}:INBOX:3`,
      accountId: me.id,
      folder: 'INBOX',
      uid: 3,
      messageId: '<lease@example.com>',
      from: { address: 'landlord@example.com' },
      to: [],
      subject: 'Lease',
      date: '2026-01-05T10:00:00Z',
      snippet: 'Your lease ends',
    }
    mail.search.mockImplementation(async (a, path, query) => (a.id === me.id && query.includes('lease') ? [lease] : []))
    mail.message.mockResolvedValue(await mailFrom('landlord@example.com', 'Your lease ends on 31 March.'))
    const lines = await streamOf('ai/ask', { question: 'when does my lease end?' })
    expect(lines[0]).toEqual({
      queries: ['from:landlord lease', 'Mietvertrag'],
      sources: [{ summary: lease, query: 'from:landlord lease' }],
    })
    expect(textIn(lines)).toBe('It ends on 31 March [1].')
    expect(mail.search.mock.calls.map(([a]) => a.id)).not.toContain(work.id)
    expect(stub.requests).toHaveLength(4)
    expect(stub.requests[0].body.messages[1].content).toBe(
      '<context>\nThe user: Me <me@example.com>\n</context>\n\n<ask>\nwhen does my lease end?\n</ask>\n\n<reading>\nDispatch, without AI, reads the words as: lease end\n</reading>',
    )
    expect(stub.requests[1].body.messages[1].content).toContain(
      '<search query="from:landlord lease" messages="1" events="0">\n- landlord@example.com · "Lease" · 2026-01-05\n</search>',
    )
    expect(stub.requests[2].body.messages[0].content).toContain('answer DONE')
    expect(stub.requests[3].body.messages[1].content).toContain('<message number="1" from="landlord@example.com"')
    expect(stub.requests[3].body.messages[1].content).toContain('Your lease ends on 31 March.')

    stub.requests = []
    mail.search.mockResolvedValue([])
    expect(await streamOf('ai/ask', { question: 'where is my passport?' })).toEqual([
      { queries: ['from:landlord lease', 'Mietvertrag'], sources: [] },
    ])
    expect(stub.requests).toHaveLength(2)
  })

  it('searches again for what the mail it read points to', async () => {
    const me = account('me@example.com', { name: 'Me' })
    await api('ai', { on: true, provider: 'other', model: 'big-2', quick: 'small-1', url: stub.url }, 'PUT')
    const booking = {
      id: `${me.id}:INBOX:7`,
      accountId: me.id,
      folder: 'INBOX',
      uid: 7,
      messageId: '<booking@x>',
      from: { address: 'booking@alaska.example' },
      to: [],
      subject: 'Your flight to San Francisco',
      date: '2026-10-14T10:00:00Z',
      snippet: '',
    }
    const seat = {
      id: `${me.id}:INBOX:8`,
      accountId: me.id,
      folder: 'INBOX',
      uid: 8,
      messageId: '<seat@x>',
      from: { address: 'seats@alaska.example' },
      to: [],
      subject: 'Seat confirmation',
      date: '2026-10-20T10:00:00Z',
      snippet: '',
    }
    mail.search.mockImplementation(async (a, path, query) =>
      /flight/.test(query) ? [booking] : /RKTVNI/.test(query) ? [seat, booking] : [],
    )
    const texts = { 7: 'Confirmation code RKTVNI. AS 612, LAX to SFO, Fri Dec 4.', 8: 'Your seat for RKTVNI is 14A.' }
    mail.message.mockImplementation(async (a, path, uid) => mailFrom('x@alaska.example', texts[uid]))
    stub.requests = []
    const following = (body) => body.messages[0].content.includes('answer DONE')
    stub.reply = (body) =>
      body.model === 'big-2'
        ? 'Seat 14A [2] on AS 612 [1].'
        : following(body)
          ? body.messages[1].content.includes('14A')
            ? 'DONE'
            : 'RKTVNI\nflight seat'
          : 'flight seat'
    const lines = await streamOf('ai/ask', { question: 'Which seat do I have on my flight to SF?' })
    expect(lines[0]).toEqual({ queries: ['flight seat'], sources: [{ summary: booking, query: 'flight seat' }] })
    expect(lines[1]).toEqual({
      queries: ['flight seat'],
      followed: ['RKTVNI'],
      sources: [
        { summary: booking, query: 'flight seat' },
        { summary: seat, query: 'RKTVNI' },
      ],
    })
    expect(textIn(lines)).toBe('Seat 14A [2] on AS 612 [1].')
    const asked = stub.requests.map((r) => r.body)
    expect(asked.filter(following)).toHaveLength(2)
    expect(asked.filter(following)[0].messages[1].content).toContain('Confirmation code RKTVNI')
    expect(asked.filter(following)[0].messages[1].content).toContain('<searched>\nflight seat\n</searched>')
    expect(asked.filter(following)[1].messages[1].content).toContain('<searched>\nflight seat\nRKTVNI\n</searched>')
    expect(asked.at(-1).messages[1].content).toContain('<message number="2" from="seats@alaska.example"')
    expect(asked.at(-1).messages[1].content).toContain('Your seat for RKTVNI is 14A.')
  })

  it('leaves a model that thinks first room to write its searches', async () => {
    const me = account('me@example.com', { name: 'Me' })
    await api('ai', { on: true, provider: 'anthropic', key: 'sk-ant-1', quick: 'Haiku', url: stub.url }, 'PUT')
    stub.thinks = 600
    stub.requests = []
    stub.reply = (body) => (body.model === 'claude-haiku-5-5' ? 'flight SFO OR "San Francisco"' : 'On 12 November [1].')
    const flight = {
      id: `${me.id}:INBOX:7`,
      accountId: me.id,
      folder: 'INBOX',
      uid: 7,
      messageId: '<flight@example.com>',
      from: { address: 'booking@airline.example' },
      to: [],
      subject: 'Your flight to San Francisco',
      date: '2026-10-01T10:00:00Z',
      snippet: 'FRA → SFO',
    }
    mail.search.mockImplementation(async (a, path, query) => (query.includes('flight') ? [flight] : []))
    mail.message.mockResolvedValue(await mailFrom('booking@airline.example', 'FRA → SFO on 12 November.'))
    try {
      const lines = await streamOf('ai/ask', { question: 'When is my flight to SF?' })
      expect(lines[0]).toEqual({
        queries: ['flight SFO OR "San Francisco"'],
        sources: [{ summary: flight, query: 'flight SFO OR "San Francisco"' }],
      })
      expect(textIn(lines)).toBe('On 12 November [1].')
    } finally {
      stub.thinks = 0
    }
  })

  it('searches in two rounds', async () => {
    const me = account('me@example.com', { name: 'Me' })
    const work = account('me@work.org')
    await api(
      'ai',
      { on: true, provider: 'other', model: 'big-2', quick: 'small-1', url: stub.url, left: [work.id] },
      'PUT',
    )
    await api('settings', { searches: [{ id: 's1', name: 'Bills', query: 'from:stadtwerke OR from:telekom' }] })
    const kept = (uid, from, to = [{ name: 'Me', address: 'me@example.com' }]) => ({
      uid,
      messageId: `<k${uid}@x>`,
      parents: [],
      threadId: null,
      from,
      to,
      cc: [],
      bcc: [],
      subject: 'x',
      date: `2026-10-0${uid}T10:00:00Z`,
      seen: true,
      starred: false,
      draft: false,
      bulk: false,
      attachment: false,
      snippet: '',
    })
    const power = { name: 'Stadtwerke', address: 'rechnung@stadtwerke.de' }
    cache.put(me.id, 'INBOX', [kept(1, power), kept(2, power), kept(3, { name: 'Anna', address: 'anna@example.com' })])
    cache.put(me.id, 'Sent', [
      kept(4, { name: 'Me', address: 'me@example.com' }, [{ name: 'Ben', address: 'ben@example.com' }]),
    ])
    cache.put(work.id, 'INBOX', [kept(5, { name: 'Secret', address: 'boss@work.org' })])
    const bill = {
      id: `${me.id}:INBOX:1`,
      accountId: me.id,
      folder: 'INBOX',
      uid: 1,
      from: power,
      to: [],
      subject: 'Ihre Rechnung Oktober',
      date: '2026-10-01T10:00:00Z',
      attachment: true,
    }
    mail.search.mockImplementation(async (a, path, query) => (query.includes('stadtwerke') ? [bill] : []))
    stub.requests = []
    stub.reply = (body) =>
      body.messages[1].content.includes('<tried>')
        ? 'from:stadtwerke.de has:attachment'
        : 'subject:"power bill"\nfrom:stadtwerke rechnung'
    expect((await api('ai/query', { text: 'the power bill with the PDF' })).body).toEqual({
      query: 'from:stadtwerke.de has:attachment',
      by: 'ai',
    })
    const [trying, keeping] = stub.requests.map((r) => r.body)
    expect([trying.model, keeping.model]).toEqual(['small-1', 'small-1'])
    const context =
      '<context>\nThe user: Me <me@example.com>\nPeople and senders in their mail, most mail first: Stadtwerke <rechnung@stadtwerke.de> (2), Ben <ben@example.com> (1), Anna <anna@example.com> (1)\nTheir saved searches: Bills = from:stadtwerke OR from:telekom\n</context>'
    expect(trying.messages[1].content).toBe(
      `${context}\n\n<ask>\nthe power bill with the PDF\n</ask>\n\n<reading>\nDispatch, without AI, reads the words as: power bill has:attachment\n</reading>`,
    )
    expect(trying.messages[0].content).toContain('one to three searches to try')
    expect(keeping.messages[1].content).toContain(
      '<search query="subject:\'power bill\'" messages="0" events="0">\n</search>',
    )
    expect(keeping.messages[1].content).toContain(
      '<search query="from:stadtwerke rechnung" messages="1" events="0">\n- Stadtwerke <rechnung@stadtwerke.de> · "Ihre Rechnung Oktober" · 2026-10-01 · attachment\n</search>',
    )
    for (const { messages } of [trying, keeping]) expect(JSON.stringify(messages)).not.toMatch(/work\.org/)
    expect(mail.search.mock.calls.map(([a]) => a.id)).not.toContain(work.id)
  })

  it('turns words as people say them into one search', async () => {
    await api('ai', { on: true, provider: 'other', model: 'big-2', url: stub.url }, 'PUT')
    stub.reply = () => '```\nsubject:invoice has:attachment after:2026/3/1\n```'
    expect((await api('ai/query', { text: 'invoices since march with a pdf' })).body).toEqual({
      query: 'subject:invoice has:attachment after:2026/3/1',
      by: 'ai',
    })
    stub.reply = () => 'filename:pdf category:promotions older:2026/1/1'
    expect((await api('ai/query', { text: 'old promo pdfs' })).body).toEqual({
      query: 'has:attachment is:bulk before:2026/1/1',
      by: 'ai',
    })
    stub.fail = { status: 500, message: 'overloaded' }
    expect((await api('ai/query', { text: 'unread from Anna with attachments' })).body).toEqual({
      query: 'is:unread from:Anna has:attachment',
      by: 'words',
    })
    stub.fail = null
    await api('ai', { on: false }, 'PUT')
    expect((await api('ai/query', { text: 'starred newsletters' })).body).toEqual({
      query: 'is:starred is:bulk',
      by: 'words',
    })
  })

  it('does not write with the mail of an account left out', async () => {
    const me = account('me@example.com', { name: 'Me' })
    const work = account('me@work.org')
    await api('ai', { on: true, provider: 'other', model: 'llama3', url: stub.url, left: [work.id] }, 'PUT')
    const kept = (uid, messageId) => ({
      uid,
      messageId,
      parents: [],
      threadId: null,
      from: { name: 'Boss', address: 'boss@work.org' },
      to: [],
      cc: [],
      bcc: [],
      subject: 'Budget',
      date: '2026-10-01T10:00:00Z',
      seen: true,
      starred: false,
      draft: false,
      bulk: false,
      attachment: false,
      snippet: '',
    })
    cache.put(work.id, 'INBOX', [kept(1, '<only-work@x>'), kept(2, '<both@x>')])
    cache.put(me.id, 'INBOX', [kept(3, '<both@x>')])
    stub.requests = []
    for (const field of ['inReplyTo', 'forwarding']) {
      expect(
        await write({
          accountId: me.id,
          instruction: 'hi',
          quote: '<p>The budget is 5 million</p>',
          [field]: '<only-work@x>',
        }),
      ).toEqual({ status: 409, lines: { error: 'me@work.org is left out of AI in Settings → AI.' } })
    }
    expect(stub.requests).toEqual([])
    expect((await write({ accountId: me.id, instruction: 'hi', inReplyTo: '<both@x>' })).status).toBe(200)
    expect((await write({ accountId: me.id, instruction: 'hi', inReplyTo: '<unknown@x>' })).status).toBe(200)
  })

  it('gives a reply the mail it answers from the copy on this Mac, not that of an account left out', async () => {
    const me = account('me@example.com', { name: 'Me' })
    const work = account('me@work.org')
    await api('ai', { on: true, provider: 'other', model: 'llama3', url: stub.url, left: [work.id] }, 'PUT')
    const kept = (uid, messageId) => ({
      uid,
      messageId,
      parents: [],
      threadId: null,
      from: { name: 'Anna', address: 'anna@example.com' },
      to: [],
      cc: [],
      bcc: [],
      subject: 'Lunch',
      date: '2026-10-01T10:00:00Z',
      seen: true,
      starred: false,
      draft: false,
      bulk: false,
      attachment: false,
      snippet: '',
    })
    cache.put(me.id, 'INBOX', [kept(7, '<lunch@x>')])
    cache.put(work.id, 'INBOX', [kept(8, '<secret@x>')])
    mail.message.mockResolvedValue(
      await mailFrom('Anna <anna@example.com>', 'Can we meet on Thursday?\r\n\r\nOn Mon, Me wrote:\r\n> Lunch?'),
    )
    stub.requests = []
    expect((await write({ accountId: me.id, instruction: '', replying: true, inReplyTo: '<lunch@x>' })).status).toBe(
      200,
    )
    const prompt = stub.requests[0].body.messages[1].content
    expect(prompt).toContain('<mail>\nCan we meet on Thursday?\n</mail>')
    expect(prompt).toContain('Write a reply to the last message in <mail>.')
    expect((await write({ accountId: me.id, instruction: '', replying: true, inReplyTo: '<secret@x>' })).status).toBe(
      409,
    )
  })

  it('searches no calendar of an account left out, nor names one to the model', async () => {
    const me = account('me@example.com', { name: 'Me' })
    const work = account('me@work.org')
    await api(
      'ai',
      { on: true, provider: 'other', model: 'big-2', quick: 'small-1', url: stub.url, left: [work.id] },
      'PUT',
    )
    const searched = []
    const search = vi.spyOn(calendarReading, 'search')
    const list = vi.spyOn(sources, 'list').mockReturnValue([
      { id: 'c1', source: me.id, name: 'Private', hidden: false },
      { id: 'c2', source: work.id, name: 'Board', hidden: false },
    ])
    mail.search.mockResolvedValue([])
    stub.requests = []
    stub.reply = () => 'meeting'
    try {
      await streamOf('ai/ask', { question: 'when is the board meeting?' })
      await api('ai/query', { text: 'the board meeting' })
      searched.push(...search.mock.calls)
    } finally {
      search.mockRestore()
      list.mockRestore()
    }
    expect(searched.length).toBeGreaterThan(0)
    for (const call of searched) expect(call[2]).toEqual({ except: [work.id] })
    const told = JSON.stringify(stub.requests.map((r) => r.body.messages))
    expect(told).toContain('Private')
    expect(told).not.toContain('Board')
  })

  it('names no account left out to the model as the owner of a summary', async () => {
    const me = account('me@example.com', { name: 'Me' })
    account('me@work.org', { name: 'Work Person' })
    await api(
      'ai',
      { on: true, provider: 'other', model: 'big-2', quick: 'small-1', url: stub.url, left: [me.id] },
      'PUT',
    )
    stub.requests = []
    stub.reply = () => 'A post.'
    const items = [
      wholeSummary({
        accountId: 'feeds',
        folder: 'INBOX',
        uid: 1,
        messageId: '<1@feeds.dispatch.invalid>',
        from: { name: 'Blog' },
        to: [],
        date: '2026-10-20T10:00:00Z',
        snippet: 'A post',
      }),
    ]
    await streamOf('ai/summary', { items, subject: 'A post' })
    await streamOf('ai/tasks', { items, subject: 'A post' })
    expect(JSON.stringify(stub.requests.map((r) => r.body))).not.toContain('me@example.com')
    expect(stub.requests.length).toBeGreaterThan(0)
  })

  it('says why it cannot write, before or while it does', async () => {
    const me = account('me@example.com')
    await api('ai', { on: false }, 'PUT')
    expect(await write({ accountId: me.id, instruction: 'hi' })).toEqual({
      status: 409,
      lines: { error: 'AI is off. Turn it on in Settings → AI.' },
    })
    await api('ai', { on: true, provider: 'other', model: 'llama3', url: stub.url, left: [me.id] }, 'PUT')
    expect((await write({ accountId: me.id, instruction: 'hi' })).lines).toEqual({
      error: 'me@example.com is left out of AI in Settings → AI.',
    })
    await api('ai', { left: [] }, 'PUT')
    stub.fail = { status: 500, message: 'overloaded' }
    expect((await write({ accountId: me.id, instruction: 'hi' })).lines).toEqual([
      { error: 'The server answered 500: overloaded' },
    ])
    stub.fail = null
  })
})

describe('dictation', () => {
  let stub
  beforeAll(
    async () =>
      (stub = await startAiStub({
        transcribe: (body) => `Heard ${body.seconds.toFixed(0)} seconds in ${body.language}.`,
      })),
  )
  afterAll(() => stub.close())

  const speech = (seconds) => {
    const samples = Int16Array.from({ length: Math.round((seconds + 1) * 16000) }, (_, i) =>
      i < seconds * 16000 ? Math.round(8000 * Math.sin((2 * Math.PI * 220 * i) / 16000)) : 0,
    )
    return Buffer.from(samples.buffer)
  }

  it('says what must happen first, before it listens', async () => {
    expect(await api('voice/listen', { language: 'en' })).toEqual({
      status: 409,
      body: { error: 'Pick how Dispatch hears you first.', needs: 'choice' },
    })
    await api('voice', { engine: 'provider', provider: 'groq' }, 'PUT')
    expect((await api('voice/listen', { language: 'en' })).body).toEqual({
      error: 'Add your Groq key in Settings → Writing.',
      needs: 'provider',
    })
  })

  it('hears the audio the page posts and streams back what was said', async () => {
    const changed = await api(
      'voice',
      { engine: 'provider', provider: 'other', url: stub.url, key: 'secret-key-5x5x' },
      'PUT',
    )
    expect(changed.body).toMatchObject({ engine: 'provider', key: '5x5x', needs: null })
    expect(JSON.stringify((await api('settings')).body)).not.toContain('secret-key')

    const response = await fetch(`${base}/api/voice/listen`, {
      method: 'POST',
      headers: { 'x-dispatch-token': token, 'content-type': 'application/json' },
      body: JSON.stringify({ language: 'de', names: ['Anna'] }),
    })
    expect(response.headers.get('content-type')).toMatch(/ndjson/)
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let text = ''
    const next = async () => {
      while (!text.includes('\n')) {
        const { value, done } = await reader.read()
        if (done) return null
        text += decoder.decode(value)
      }
      const [line, ...rest] = text.split('\n')
      text = rest.join('\n')
      return JSON.parse(line)
    }
    const { id, engine, language } = await next()
    expect({ engine, language }).toEqual({ engine: 'provider', language: 'de' })
    const audio = speech(2)
    for (let at = 0; at < audio.length; at += 8000) {
      const posted = await fetch(`${base}/api/voice/${id}/audio`, {
        method: 'POST',
        headers: { 'x-dispatch-token': token, 'content-type': 'application/octet-stream' },
        body: audio.subarray(at, at + 8000),
      })
      expect(posted.status).toBe(200)
    }
    expect((await api(`voice/${id}/stop`, {})).status).toBe(200)
    expect(await next()).toEqual({ final: 'Heard 2 seconds in de.' })
    expect(await next()).toEqual({ stopped: 'stopped' })
    expect(stub.requests.at(-1).headers.authorization).toBe('Bearer secret-key-5x5x')
    expect(stub.requests.at(-1).body.prompt).toBe('Anna')
    expect(
      (
        await fetch(`${base}/api/voice/${id}/audio`, {
          method: 'POST',
          headers: { 'x-dispatch-token': token },
          body: audio,
        })
      ).status,
    ).toBe(404)
  })

  it('asks for the microphone where the app can', async () => {
    expect((await api('voice/microphone', {})).body).toEqual({ microphone: 'granted', recognition: null })
  })

  it.skipIf(process.platform === 'win32')(
    'asks macOS for speech recognition only where the older recognizer needs it',
    async () => {
      const { tmpdir } = await import('node:os')
      const fake = join(tmpdir(), `fake-speech-${process.pid}.ts`)
      const asked = `${fake}.asked`
      const helper = (engine) =>
        writeFileSync(
          fake,
          `import { writeFileSync } from 'node:fs'\nconst [command] = process.argv.slice(2)\nif (command === 'authorize') writeFileSync(${JSON.stringify(asked)}, 'yes')\nconsole.log(JSON.stringify(command === 'authorize' ? { authorized: 'authorized' } : { authorized: 'notDetermined', engine: '${engine}', locales: {} }))\n`,
        )
      helper('analyzer')
      const before = process.env.DISPATCH_SPEECH_HELPER
      process.env.DISPATCH_SPEECH_HELPER = fake
      try {
        await api('voice', { engine: 'apple' }, 'PUT')
        expect((await api('voice/microphone', {})).body).toEqual({ microphone: 'granted', recognition: null })
        helper('recognizer')
        expect((await api('voice/microphone', {})).body).toEqual({ microphone: 'granted', recognition: 'authorized' })
        expect(readFileSync(asked, 'utf8')).toBe('yes')
      } finally {
        process.env.DISPATCH_SPEECH_HELPER = before
      }
    },
  )
})

describe('starting', () => {
  it('drops at start the mail of an account removed as Dispatch quit', async () => {
    cache.close()
    cache.open()
    cache.put('gone', 'INBOX', [{ uid: 1, messageId: '<1@x>', parents: [], threadId: null, from: { name: '', address: 'a@x.de' }, to: [], cc: [], bcc: [], subject: 'Hi', date: '2026-10-25T10:00:00.000Z', seen: true, starred: false, draft: false, bulk: false, attachment: false, snippet: 'Hi' }])
    cache.close()
    const started = await startServer({ port: 0, token: 'other-token', keepCache: true })
    try {
      expect(cached.keptAccounts()).toEqual([])
    } finally {
      await started.close()
    }
  })
})
