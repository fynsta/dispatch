// The backend: who may ask it, signing in, accounts and send-as addresses, and the Shortcuts actions.
import { mail, smtp, oauth, pictures, identities, caller, token, base, port, shortcutsKey, api, events, withHost, account, summary, mocks } from '../test/backend.js'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { dataFile } from '../test/platform.js'
import { getSecret, listAccounts, saveAccount, setSecret } from './accounts/accounts.js'
import { startServer } from './index.js'
import * as cache from './mail/cache.js'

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

  it('reads with its own key, under /api/shortcuts/ alone, and never changes anything', async () => {
    account('me@example.com')
    expect((await ask('accounts', 'wrong')).status).toBe(401)
    expect((await ask('accounts')).body).toEqual({ accounts: [{ id: 'me@example.com', name: 'me@example.com' }] })
    expect((await fetch(`${base}/api/settings`, { headers: { 'x-dispatch-shortcuts': shortcutsKey } })).status).toBe(401)
    expect((await fetch(`${base}/api/accounts`, { headers: { 'x-dispatch-shortcuts': shortcutsKey } })).status).toBe(401)
    expect((await ask('find?q=hi', shortcutsKey, 'POST')).status).toBe(401)
  })

  it('counts what is unread, in all accounts or one named by its address or name', async () => {
    account('me@example.com')
    account('work@example.com', { name: 'Work' })
    mail.unread.mockImplementation(async (a) => (a.email === 'me@example.com' ? 3 : 4))
    expect((await ask('unread')).body).toEqual({ unread: 7 })
    expect((await ask('unread?account=Work')).body).toEqual({ unread: 4 })
    expect((await ask('unread?account=nobody@example.com')).body.error).toBe('Dispatch has no account named nobody@example.com.')
  })

  it('finds the newest messages a search finds, each with the link that opens it', async () => {
    account('me@example.com')
    mail.search.mockResolvedValue([found(1, '2026-10-20T10:00:00.000Z'), found(2, '2026-10-22T10:00:00.000Z', { seen: true }), found(3, '2026-10-21T10:00:00.000Z', { messageId: null })])
    const { body } = await ask('find?q=from%3Aanna&limit=5')
    expect(mail.search).toHaveBeenCalledWith(expect.objectContaining({ email: 'me@example.com' }), 'INBOX', 'from:anna', [], undefined)
    expect(body.messages.map((m) => m.subject)).toEqual(['Message 2', 'Message 1'])
    expect(body.messages[0]).toEqual({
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
    expect(await withHost(`/api/accounts?token=${token}`, 'evil.example')).toBe(403)
    expect(await withHost(`/api/accounts?token=${token}`, '127.0.0.1.evil.example:80')).toBe(403)
    expect(await withHost('/oauth/callback?state=s', 'evil.example:80')).toBe(403)
    expect(oauth.finishSignIn).not.toHaveBeenCalled()
  })

  it('answers requests to localhost or 127.0.0.1', async () => {
    expect(await withHost(`/api/settings?token=${token}`, `localhost:${port}`)).toBe(200)
    expect(await withHost(`/api/settings?token=${token}`, `127.0.0.1:${port}`)).toBe(200)
  })

  it('answers the API only with the token, in the header or the query', async () => {
    expect((await fetch(`${base}/api/settings`)).status).toBe(401)
    expect(await (await fetch(`${base}/api/settings`)).json()).toEqual({ error: 'Not authorised.' })
    expect((await fetch(`${base}/api/settings`, { headers: { 'x-dispatch-token': 'wrong' } })).status).toBe(401)
    expect((await fetch(`${base}/api/settings?token=wrong`)).status).toBe(401)
    // A token given twice, or only the start of it, is none.
    expect((await fetch(`${base}/api/settings?token=${token}&token=${token}`)).status).toBe(401)
    expect((await fetch(`${base}/api/settings?token=${token.slice(0, -1)}`)).status).toBe(401)
    expect((await fetch(`${base}/api/settings`, { headers: { 'x-dispatch-token': token } })).status).toBe(200)
    expect((await fetch(`${base}/api/settings?token=${token}`)).status).toBe(200)
  })

  it('takes a megabyte of JSON from most routes and a draft’s files’ worth from those that carry them', async () => {
    const post = (path) =>
      fetch(`${base}/api/${path}`, { method: 'POST', headers: { 'x-dispatch-token': token, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'x'.repeat(2_000_000) }) })
    expect((await post('folders')).status).toBe(413)
    expect((await post('templates')).status).not.toBe(413)
    expect((await post('tasks/any/files')).status).not.toBe(413)
  })

  it('does not start with an empty token, which a request with none would match', async () => {
    await expect(startServer({ port: 0, token: '' })).rejects.toThrow('token')
    await expect(startServer({ port: 0, token: '  ' })).rejects.toThrow('token')
  })

  it('lets mail dragged out to the Finder be fetched with the files key, which reads only messages as files', async () => {
    const { id } = account('files@example.com')
    mail.sources.mockImplementation(async function* () {
      yield { source: Buffer.from('Subject: Grüße\r\n\r\nHello\r\n'), internalDate: new Date('2026-01-05T09:04:03Z'), flags: new Set(['\\Seen']) }
    })
    mail.original.mockResolvedValue(Buffer.from('Subject: Grüße\r\n\r\nHello\r\n'))
    const { filesKey } = (await api('desktop')).body
    expect(filesKey).toMatch(/^[\w-]{32}$/)
    const eml = await fetch(`${base}/api/eml?account=${id}&folder=INBOX&uid=7&key=${filesKey}`)
    expect(eml.status).toBe(200)
    expect(eml.headers.get('content-disposition')).toBe(`attachment; filename="Gr??e.eml"; filename*=UTF-8''Gr%C3%BC%C3%9Fe.eml`)
    expect(await eml.text()).toBe('Subject: Grüße\r\n\r\nHello\r\n')
    const mbox = await fetch(`${base}/api/mbox?account=${id}&folder=INBOX&name=Inbox&key=${filesKey}`)
    expect(await mbox.text()).toBe('From MAILER-DAEMON Mon Jan  5 09:04:03 2026\nStatus: RO\nSubject: Grüße\n\nHello\n\n')
    expect((await fetch(`${base}/api/eml?account=${id}&folder=INBOX&uid=7&key=wrong`)).status).toBe(401)
    expect((await fetch(`${base}/api/settings?key=${filesKey}`)).status).toBe(401)
    expect((await fetch(`${base}/api/import?account=${id}&folder=INBOX&key=${filesKey}`, { method: 'POST', body: 'x' })).status).toBe(401)
  })

  it('saves a message as .eml from the copy while its server can’t be reached, as it came', async () => {
    const { id } = account('offline@example.com')
    const dir = mkdtempSync(join(tmpdir(), 'dispatch-eml-'))
    cache.open(dir)
    try {
      const summary = (uid, subject, date) => ({ uid, messageId: `<${uid}@trip.com>`, parents: [], threadId: null, from: { name: 'Trip.com', address: 'noreply@trip.com' }, to: [], cc: [], bcc: [], subject, date, seen: true, starred: false, draft: false, bulk: false, attachment: false, snippet: subject })
      cache.put(id, 'INBOX', [summary(7, '[Buchungsbestätigung] Golden Lotus House', '2026-10-25T10:00:00.000Z'), summary(10, 'Old', '2024-01-01T00:00:00.000Z')])
      const original = Buffer.from('Subject: =?UTF-8?Q?[Buchungsbest=C3=A4tigung]_Tung_Nam_Lou?=\r\nDKIM-Signature: v=1; d=trip.com\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\n\r\nBooking 42\r\n--b--\r\n')
      cache.putSources(id, 'INBOX', new Map([[7, original]]))
      // Older mail keeps its text, but not as it came.
      cache.putBodies(id, 'INBOX', new Map([[10, 'Old booking']]))
      mail.original.mockRejectedValue(Object.assign(new Error('getaddrinfo ENOTFOUND imap.example.com'), { code: 'ENOTFOUND' }))
      const eml = await fetch(`${base}/api/eml?account=${id}&folder=INBOX&uid=7&token=${token}`)
      expect(eml.status).toBe(200)
      expect(eml.headers.get('content-disposition')).toContain(`filename*=UTF-8''%5BBuchungsbest%C3%A4tigung%5D%20Tung%20Nam%20Lou.eml`)
      expect(Buffer.from(await eml.arrayBuffer()).equals(original)).toBe(true)
      // Not kept as it came, it says why.
      for (const uid of [8, 10]) {
        const gone = await fetch(`${base}/api/eml?account=${id}&folder=INBOX&uid=${uid}&token=${token}`)
        expect([gone.status, (await gone.json()).error]).toEqual([500, 'getaddrinfo ENOTFOUND imap.example.com'])
      }
    } finally {
      cache.close()
      mail.original.mockReset()
    }
  })

  it('saves as mbox more messages than an address can name, handed over first, with the token or the files key', async () => {
    const { id } = account('many@example.com')
    mail.sources.mockImplementation(async function* (_account, _folder, uids) {
      for (const uid of uids) yield { source: Buffer.from(`Subject: ${uid}\r\n\r\nHi\r\n`), internalDate: new Date('2026-01-05T09:04:03Z'), flags: new Set() }
    })
    // 150 of them in the address itself was more than the server reads of one, and it answered 431.
    const items = Array.from({ length: 150 }, (_, i) => ({ accountId: id, folder: 'INBOX', uid: i + 1 }))
    expect((await api('mbox', { selection: 's1', items })).status).toBe(200)
    const { filesKey } = (await api('desktop')).body
    for (const pass of [`token=${token}`, `key=${filesKey}`]) {
      const mbox = await fetch(`${base}/api/mbox?selection=s1&name=Chosen&${pass}`)
      expect(mbox.status).toBe(200)
      expect(mbox.headers.get('content-disposition')).toBe('attachment; filename=Chosen.mbox')
      expect((await mbox.text()).match(/^From MAILER-DAEMON /gm)).toHaveLength(150)
    }
    expect(mail.sources).toHaveBeenLastCalledWith(expect.objectContaining({ id }), 'INBOX', items.map((i) => i.uid))
    expect((await fetch(`${base}/api/mbox?selection=other&name=Chosen&token=${token}`)).status).toBe(404)
  })

  it('serves the UI without the token, under a policy that runs only its own scripts', async () => {
    const response = await fetch(`${base}/`)
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('<title>Dispatch</title>')
    expect(response.headers.get('content-security-policy')).toBe(
      "default-src 'self'; script-src 'self'; img-src * data: blob:; style-src * 'unsafe-inline'; font-src * data:; frame-src 'self'; connect-src 'self'",
    )
  })

  it('answers an unknown error as JSON', async () => {
    const { status, body } = await api('conversation', { accountId: 'missing', folder: 'INBOX' })
    expect(status).toBe(500)
    expect(body).toEqual({ error: 'That account no longer exists.' })
  })

  it('answers with the status an error carries', async () => {
    const { status, body } = await api('shortcuts/unread?account=nobody')
    expect(status).toBe(404)
    expect(body).toEqual({ error: 'Dispatch has no account named nobody.' })
  })

  it('refuses a body of the wrong shape with a 400, not a TypeError’s 500', async () => {
    const wrong = [
      ['discover', {}],
      ['discover', { email: 5 }],
      ['accounts', { email: ['a@b.c'] }],
      ['oauth', {}],
      ['oauth', { provider: 'toString' }],
      ['mute', {}],
      ['restore', {}],
      ['bounce/invitation', {}],
      ['feeds/refresh', { id: { a: 1 } }],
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
  it('finishes a sign-in the browser comes back with, without the token', async () => {
    const response = await fetch(`${base}/oauth/callback?state=s1&code=c1`)
    expect(response.status).toBe(200)
    const page = await response.text()
    expect(page).toContain('<h1>You are signed in</h1>')
    expect(page).toContain('Close this tab and go back to Dispatch.')
    expect(page).not.toContain('Not everything')
    expect(oauth.finishSignIn).toHaveBeenCalledWith({ state: 's1', code: 'c1' })
  })

  it('looks up the pictures of an account that signs in again, which may allow its contacts now', async () => {
    oauth.signInStatus.mockReturnValue({ status: 'done', accountId: 'a1' })
    expect((await fetch(`${base}/oauth/callback?state=s1&code=c1`)).status).toBe(200)
    expect(oauth.signInStatus).toHaveBeenCalledWith('s1')
    expect(pictures.forget).toHaveBeenCalledWith('a1')
  })

  it('goes on to the sign-in page the provider is asked again on', async () => {
    oauth.finishSignIn.mockResolvedValue({ next: 'https://login.example.com/again' })
    const response = await fetch(`${base}/oauth/callback?state=s1&error=access_denied`, { redirect: 'manual' })
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe('https://login.example.com/again')
    expect(pictures.forget).not.toHaveBeenCalled()
  })

  it('says when the provider left something out, which the account’s settings ask for again', async () => {
    saveAccount({ id: 'a1', kind: 'microsoft', name: '', email: 'me@work.org', username: 'me@work.org', imap: {}, smtp: {} })
    oauth.signInStatus.mockReturnValue({ status: 'done', accountId: 'a1' })
    const page = async () => (await fetch(`${base}/oauth/callback?state=s1&code=c1`)).text()
    oauth.permissions.mockResolvedValue([
      { id: 'send', what: 'Send mail', granted: true, admin: false },
      { id: 'pictures', what: 'Show colleagues’ pictures', granted: false, admin: true },
    ])
    expect(await page()).not.toContain('Not everything')

    // Calendars, which signing in doesn't ask Microsoft for, aren't left out.
    oauth.permissions.mockResolvedValue([{ id: 'calendars', what: 'Show your calendars', granted: false, admin: false }])
    expect(await page()).not.toContain('Not everything')

    oauth.permissions.mockResolvedValue([{ id: 'settings', what: 'Change the auto-reply and filters', granted: false, admin: false }])
    const without = await page()
    expect(without).toContain('Not everything Dispatch asked for was allowed.')
    expect(without).toContain('<span>Change the auto-reply and filters</span>')
  })

  it('asks only about what signing in again asked for', async () => {
    saveAccount({ id: 'a1', kind: 'google', name: '', email: 'me@gmail.com', username: 'me@gmail.com', imap: {}, smtp: {} })
    oauth.permissions.mockResolvedValue([
      { id: 'settings', what: 'Change the auto-reply, filters and signatures', granted: false, admin: false },
      { id: 'calendars', what: 'Show your calendars', granted: true, admin: false },
      { id: 'save-contacts', what: 'Save people to your contacts', granted: true, admin: false },
    ])
    // Allowed what it asked for, though the account still lacks what it didn't ask for.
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
    expect(page).toContain('&lt;script>alert(1)&lt;/script> refused')
    expect(page).not.toContain('<script>')
  })

  it('starts a sign-in in the browser, coming back to this port', async () => {
    const { body } = await api('oauth', { provider: 'google', email: 'me@gmail.com' })
    expect(oauth.startSignIn).toHaveBeenCalledWith('google', 'me@gmail.com', port, undefined)
    expect(caller.openExternal).toHaveBeenCalledWith('https://accounts.example.com/sign-in')
    expect(body).toEqual({ state: 'state-1', url: 'https://accounts.example.com/sign-in' })
  })

  it('signs in again for what an account lacks', async () => {
    await api('oauth', { provider: 'microsoft', email: 'me@work.org', ask: ['send', 'settings'] })
    expect(oauth.startSignIn).toHaveBeenCalledWith('microsoft', 'me@work.org', port, ['send', 'settings'])
  })

  it('says how a sign-in stands, and nothing else about it', async () => {
    oauth.signInStatus.mockReturnValue({ status: 'done', accountId: 'a1', verifier: 'private', redirectUri: 'http://x' })
    expect((await api('oauth/state-1')).body).toEqual({ status: 'done', accountId: 'a1' })
    expect(oauth.signInStatus).toHaveBeenCalledWith('state-1')
  })
})

describe('accounts', () => {
  it('lists accounts without their servers, and watches each', async () => {
    const one = account('one@example.com', { name: 'One' })
    const two = account('two@example.com')
    const { body } = await api('accounts')
    expect(body).toEqual([
      { id: one.id, kind: 'password', name: 'One', email: 'one@example.com', calendar: null, smime: null, pgp: null },
      { id: two.id, kind: 'password', name: '', email: 'two@example.com', calendar: null, smime: null, pgp: null },
    ])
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
    expect(body).toEqual({ ...fields, email: 'me@example.com', kind: 'password', id: expect.any(String) })
    expect(listAccounts()).toEqual([body])
    expect(getSecret(body.id)).toBe('hunter2')
    expect(JSON.stringify(dataFile('secrets.json'))).not.toContain('hunter2')
    expect(JSON.stringify(dataFile('accounts.json'))).not.toContain('hunter2')
    const checked = { ...fields, email: 'me@example.com', kind: 'password' }
    expect(mail.verify).toHaveBeenCalledWith(checked, 'hunter2')
    expect(smtp.verify).toHaveBeenCalledWith(checked, 'hunter2')
    expect(mail.verify.mock.invocationCallOrder[0]).toBeLessThan(smtp.verify.mock.invocationCallOrder[0])
    expect(mail.forget).toHaveBeenCalledWith(body.id)
  })

  it('adds an account beside the others even when the request names another’s ID', async () => {
    const one = account('one@example.com', { name: 'One' })
    const { body } = await api('accounts', { id: one.id, email: 'two@example.com', password: 'pw', imap: { host: 'imap.example.com', port: 993 }, smtp: { host: 'smtp.example.com', port: 465 } })
    expect(body.id).not.toBe(one.id)
    expect(listAccounts().map((a) => a.email)).toEqual(['one@example.com', 'two@example.com'])
  })

  it('adds nothing when the password is refused, and says so in words', async () => {
    mail.verify.mockRejectedValue(Object.assign(new Error('Command failed'), { authenticationFailed: true }))
    const { status, body } = await api('accounts', { email: 'me@example.com', password: 'wrong', imap: { host: 'imap.example.com', port: 993 }, smtp: { host: 'smtp.example.com', port: 465 } })
    expect(status).toBe(400)
    expect(body).toEqual({ error: expect.stringMatching(/^imap\.example\.com did not take the password for me@example\.com\./), servers: false })
    expect(smtp.verify).not.toHaveBeenCalled()
    expect(listAccounts()).toEqual([])
    expect(dataFile('secrets.json')).toBeUndefined()
  })

  // A server without the app, as the demos' and the Docker image's, has no menu to tell its language to: it speaks it itself.
  it('says why in the language Settings → General picks', async () => {
    mail.verify.mockRejectedValue(Object.assign(new Error('Command failed'), { authenticationFailed: true }))
    await api('settings', { language: 'de' })
    const { body } = await api('accounts', { email: 'me@gmx.de', password: 'wrong', imap: { host: 'imap.gmx.net', port: 993 }, smtp: { host: 'mail.gmx.net', port: 587 } })
    await api('settings', { language: 'en' })
    expect(body.error).toMatch(/^imap\.gmx\.net hat das Passwort für me@gmx\.de nicht angenommen\. GMX lässt Mail-Apps herein/)
  })

  it('adds nothing when the SMTP server does not answer, and points at the server settings', async () => {
    smtp.verify.mockRejectedValue(Object.assign(new Error('Connection timeout'), { code: 'ETIMEDOUT' }))
    const { status, body } = await api('accounts', { email: 'me@example.com', password: 'pass', imap: { host: 'imap.example.com', port: 993 }, smtp: { host: 'smtp.example.com', port: 465 } })
    expect(status).toBe(400)
    expect(body).toEqual({ error: 'smtp.example.com did not answer on port 465. Check the SMTP server and port under Server settings, or try again in a moment.', servers: true })
    expect(listAccounts()).toEqual([])
  })

  it('changes what is set for an account in Dispatch, and nothing else', async () => {
    const one = account('one@example.com', { name: 'One' })
    const { status, body } = await api(`accounts/${one.id}`, { label: 'Work', color: 35, name: 'One Person', email: 'evil@example.com' }, 'PATCH')
    expect(status).toBe(200)
    expect(body).toEqual({ id: one.id, kind: 'password', name: 'One Person', email: 'one@example.com', label: 'Work', color: 35, calendar: null, smime: null, pgp: null })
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
    expect(pictures.forget).toHaveBeenCalledWith(one.id)
    expect(identities.forget).toHaveBeenCalledWith(one.id)
    expect(listAccounts()).toEqual([two])
    expect(() => getSecret(one.id)).toThrow()
  })

  it('removes an account at once, and its mail from this Mac once its connections have closed', async () => {
    const one = account('one@example.com')
    const dir = mkdtempSync(join(tmpdir(), 'dispatch-remove-'))
    cache.open(dir)
    try {
      cache.put(one.id, 'INBOX', [{ uid: 1, messageId: '<1@x>', parents: [], threadId: null, from: { name: '', address: 'a@x.de' }, to: [], cc: [], bcc: [], subject: 'Hi', date: '2026-10-25T10:00:00.000Z', seen: true, starred: false, draft: false, bulk: false, attachment: false, snippet: 'Hi' }])
      let closed
      mail.forget.mockReturnValueOnce(new Promise((resolve) => (closed = resolve)))
      const stream = await events()
      expect((await api(`accounts/${one.id}`, undefined, 'DELETE')).body).toEqual({})
      expect(await stream.next()).toEqual({ type: 'accounts' })
      stream.close()
      expect(listAccounts()).toEqual([])
      // A sync under way would put it back.
      expect(cache.keptAccounts()).toEqual([one.id])
      closed()
      await vi.waitFor(() => expect(cache.keptAccounts()).toEqual([]))
    } finally {
      cache.close()
    }
  })

  it('drops at start the mail of an account removed as Dispatch quit', async () => {
    // Where startServer opens it.
    cache.open()
    cache.put('gone', 'INBOX', [{ uid: 1, messageId: '<1@x>', parents: [], threadId: null, from: { name: '', address: 'a@x.de' }, to: [], cc: [], bcc: [], subject: 'Hi', date: '2026-10-25T10:00:00.000Z', seen: true, starred: false, draft: false, bulk: false, attachment: false, snippet: 'Hi' }])
    cache.close()
    const started = await startServer({ port: 0, token: 'other-token', keepCache: true })
    try {
      expect(cache.keptAccounts()).toEqual([])
    } finally {
      await started.close()
    }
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
