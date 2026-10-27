// The backend's feeds, calendars, booking pages, tasks and templates, and a server of its own without the UI.
import { mail, smtp, oauth, caller, calendarAccess, token, staticDir, base, port, move, taskAction, close, api, account, summary } from '../test/backend.js'
import { mkdtempSync } from 'node:fs'
import { createServer, Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { remindersFile } from '../test/fake-reminders.js'
import { getSecret, listAccounts, saveAccount, saveAddressBooks, settings } from './accounts/accounts.js'
import * as booking from './calendar/booking.js'
import * as calendars from './calendar/calendars.js'
import { mapsLink } from './calendar/maps.js'
import * as feeds from './feeds/feeds.js'
import * as tasks from './tasks/tasks.js'
import { startServer } from './index.js'

describe('feeds', () => {
  // A site with a feed of two posts.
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
  // The app data folder is emptied before each test, and the feeds' database opens again in it. It is closed before
  // that, as Windows won't delete it open.
  beforeAll(() => feeds.close())
  afterEach(() => feeds.close())

  it('follows a feed, which then has folders of its own beside the accounts', async () => {
    const one = account('one@example.com')
    mail.folders.mockResolvedValue([{ path: 'INBOX', name: 'INBOX', role: 'inbox' }])
    const { body: feed } = await api('feeds', { url: feedUrl })
    expect(feed).toMatchObject({ url: feedUrl, title: 'Site' })
    expect((await api('feeds')).body).toEqual([feed])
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

  it('makes, renames and deletes folders of feeds, and says why it cannot', async () => {
    account('one@example.com')
    mail.folders.mockResolvedValue([])
    const { body: feed } = await api('feeds', { url: feedUrl })
    expect((await api('feeds/folders', { name: 'Reading' })).body).toEqual({ name: 'Reading' })
    expect((await api('feeds/folders', { name: 'reading' })).body).toEqual({ error: 'There is already a folder named reading.' })
    await api(`feeds/${feed.id}`, { folder: 'Reading' }, 'PATCH')
    expect((await api('feeds/folders/rename', { from: 'Reading', name: 'Later' })).body).toEqual({ name: 'Later' })
    expect((await api('feeds')).body[0].folder).toBe('Later')
    await api('feeds/folders/delete', { name: 'Later' })
    expect((await api('feeds')).body[0].folder).toBeNull()
    expect((await api('folders')).body.find((f) => f.accountId === 'feeds').folders.filter((f) => f.role === 'folder')).toEqual([])
  })

  it('has feeds off until Settings turns them on, but on for whoever followed feeds before', async () => {
    const one = account('one@example.com')
    mail.folders.mockResolvedValue([{ path: 'INBOX', name: 'INBOX', role: 'inbox' }])
    expect((await api('settings')).body.feeds).toBe(false)
    // Feeds followed before there was the switch keep showing.
    await api('feeds', { url: feedUrl })
    expect((await api('settings')).body.feeds).toBe(true)

    expect((await api('settings', { feeds: false })).body.feeds).toBe(false)
    expect((await api('folders')).body.map((f) => f.accountId)).toEqual([one.id])
    expect((await api('unread')).body.feeds).toEqual({})
    // What they brought is kept, for when they are on again.
    expect((await api('settings', { feeds: true })).body.feeds).toBe(true)
    expect((await api('folders')).body.map((f) => f.accountId)).toEqual([one.id, 'feeds'])
    expect((await api('unread')).body.feeds).toMatchObject({ INBOX: 2 })
  })

  it('lists, reads, flags and moves feed items through the same routes as mail, but leaves them out of all inboxes', async () => {
    account('one@example.com')
    const { body: feed } = await api('feeds', { url: feedUrl })
    const { body: page } = await api(`messages?account=feeds&folder=${feed.id}`)
    expect(page.messages.map((m) => m.subject)).toEqual(['Newer', 'Older'])
    expect((await api('messages')).body.messages).toEqual([])
    expect(mail.page).toHaveBeenCalledTimes(1)

    const [newer] = page.messages
    expect((await api(`message?account=feeds&folder=${feed.id}&uid=${newer.uid}`)).body).toMatchObject({ subject: 'Newer', text: 'Two', link: feedUrl.replace('feed.xml', 'posts/2') })
    expect((await api('unread')).body.feeds).toEqual({ INBOX: 1, today: 0, [feed.id]: 1 })

    const item = { accountId: 'feeds', folder: feed.id, uid: newer.uid, messageId: newer.messageId }
    await api('flag', { items: [item], flag: 'starred', value: true })
    expect((await api('messages?account=feeds&folder=starred')).body.messages.map((m) => m.subject)).toEqual(['Newer'])

    const { body: moved } = await api('move', { items: [item], to: 'trash' })
    expect((await api(`messages?account=feeds&folder=${feed.id}`)).body.messages.map((m) => m.subject)).toEqual(['Older'])
    expect((await api('restore', { moves: moved.undo })).body).toEqual({ restored: [{ accountId: 'feeds', folder: feed.id, was: newer.uid, uid: newer.uid }] })
    expect((await api(`messages?account=feeds&folder=${feed.id}&q=newer`)).body.messages.map((m) => m.subject)).toEqual(['Newer'])
    expect(mail.move).not.toHaveBeenCalled()

    expect((await api(`feeds/${feed.id}`, undefined, 'DELETE')).status).toBe(200)
    expect((await api('feeds')).body).toEqual([])
  })

  it('gives the feeds as OPML to save, and follows those of another reader’s', async () => {
    const response = await fetch(`${base}/api/feeds/opml`, { headers: { 'x-dispatch-token': token } })
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="Dispatch feeds.opml"')
    expect(await response.text()).toContain('<opml version="2.0">')
    const opml = `<opml><body><outline type="rss" text="Mine" xmlUrl="${feedUrl}"/></body></opml>`
    expect((await api('feeds/opml', { text: opml })).body).toEqual({ added: 1, known: 0, failed: [] })
    expect((await api('feeds')).body.map((f) => f.title)).toEqual(['Mine'])
    expect((await api('feeds/opml', { text: 'nonsense' })).body).toEqual({ error: 'That is not an OPML file.' })
  })

  it('gives the settings as a file to save, with the feeds, and takes them back from one', async () => {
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
    expect((await api('feeds')).body.map((f) => f.url)).toEqual([feedUrl])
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
    expect((await api(`feeds/${feed.id}/icon`)).status).toBe(404)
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
    await api('accounts')
    await vi.waitFor(() => expect(calendarOf('allowed-1')).toEqual({ url: 'https://www.googleapis.com/calendar/v3' }))
    expect(calendarAccess.google.mock.calls.map(([a]) => a.id)).toEqual(['allowed-1'])
    expect(calendarOf('stopped-1')).toBeNull()
  })

  it('asks a Microsoft account that didn’t allow them again once it signs in again, not before', async () => {
    calendarAccess.microsoft.mockRejectedValue(Object.assign(new Error('Sign in again to allow it.'), { access: 'microsoft' }))
    saveAccount({ kind: 'microsoft', id: 'later-1', name: '', email: 'me@work.org', username: 'me@work.org', imap: {}, smtp: {} })
    await api('accounts')
    await vi.waitFor(() => expect(calendarAccess.microsoft).toHaveBeenCalledTimes(1))
    await api('accounts')
    expect(calendarAccess.microsoft).toHaveBeenCalledTimes(1)
    expect(calendarOf('later-1')).toBeUndefined()

    calendarAccess.microsoft.mockResolvedValue('https://graph.microsoft.com/v1.0')
    oauth.signInStatus.mockReturnValue({ status: 'done', accountId: 'later-1' })
    oauth.permissions.mockResolvedValue([])
    await fetch(`${base}/oauth/callback?state=s1&code=c1`)
    await api('accounts')
    await vi.waitFor(() => expect(calendarOf('later-1')).toEqual({ url: 'https://graph.microsoft.com/v1.0' }))
  })

  it('shows a Google account’s tasks where it allows them, and not once they were stopped', async () => {
    calendarAccess.googleTasks.mockResolvedValue(undefined)
    saveAccount({ ...google, id: 'tasks-1', email: 'tasks@gmail.com', username: 'tasks@gmail.com' })
    saveAccount({ ...google, id: 'tasks-2', email: 'notasks@gmail.com', username: 'notasks@gmail.com', tasks: false })
    await api('accounts')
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
    await api('accounts')
    await vi.waitFor(() => expect(calendarAccess.contacts).toHaveBeenCalledWith(expect.objectContaining({ kind: 'carddav', account: one.id })))
    expect((await api('address-books')).body.map((b) => b.id)).toEqual(['book-own'])
    await api('address-books/book-own', undefined, 'DELETE')
    expect(listAccounts().find((a) => a.id === one.id)?.contacts).toBeNull()
  })

  it('looks once for an IMAP account’s calendar server, and leaves it be where there is none', async () => {
    const one = account('nocal@example.com')
    await api('accounts')
    await vi.waitFor(() => expect(calendarOf(one.id)).toBeNull())
    expect(calendarAccess.find).toHaveBeenCalledTimes(1)
  })
})

describe('calendars', () => {
  // A site with a calendar of one meeting, tomorrow at ten.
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
  // The app data folder is emptied before each test; the calendars' database opens again in it.
  beforeEach(() => calendars.close())

  it('follows a calendar, lists what happens in it, reads an event and says what clashes', async () => {
    const { body: calendar } = await api('calendars', { url })
    expect(calendar).toMatchObject({ name: 'Team', source: 'subscription' })
    const span = new URLSearchParams({ from: new Date(+tomorrow - 3600_000).toISOString(), to: new Date(+tomorrow + 86_400_000).toISOString() })
    const { body: found } = await api(`occurrences?${span}`)
    expect(found).toEqual([expect.objectContaining({ summary: 'Planning', start: tomorrow.toISOString(), calendar: calendar.id })])
    expect((await api(`event?id=${found[0].id}`)).body).toMatchObject({ summary: 'Planning', calendarName: 'Team' })
    const clash = new URLSearchParams({ start: new Date(+tomorrow + 1800_000).toISOString(), end: new Date(+tomorrow + 5400_000).toISOString() })
    expect((await api(`clashes?${clash}`)).body.map((o) => o.summary)).toEqual(['Planning'])
    // A search finds it as the search field shows it, beside the mail.
    expect((await api('occurrences/search?q=plan')).body).toEqual([expect.objectContaining({ id: found[0].id, summary: 'Planning' })])
    expect((await api('occurrences/search?q=plan is:unread')).body).toEqual([])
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
  // A calendar with a board meeting tomorrow at ten, whose title, place and guests are no one else's business.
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
    calendars.close()
    booking.resetLimits()
  })
  const all = { 0: [['00:00', '24:00']], 1: [['00:00', '24:00']], 2: [['00:00', '24:00']], 3: [['00:00', '24:00']], 4: [['00:00', '24:00']], 5: [['00:00', '24:00']], 6: [['00:00', '24:00']] }
  const setUp = () =>
    booking.configure({
      settings: { hours: all, notice: 0, ahead: 3, lengths: [60], zone: 'Europe/Berlin', bookedIn: 'nowhere', name: 'Fynn Starke', line: 'Pick a time for a call.' },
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

  it('take a booking sent as anything but a form for a form with nothing in it, not for a failure', async () => {
    setUp()
    const res = await fetch(`${pages}/book/fynn-abc234`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":"Eve"}' })
    expect(res.status).toBe(400)
    expect(await res.text()).toContain('Fynn Starke')
  })

  it('show free times only, never what fills the rest, and ask for no token, which reaches nothing else', async () => {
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
    expect(page).toContain('Book time with Fynn Starke')
    expect(page).toContain('11:00')
    for (const word of ['Secret', 'Moon', 'cleo']) expect(page).not.toContain(word)
    expect((await fetch(`${pages}/api/calendars`)).status).toBe(401)
    expect((await fetch(`${pages}/api/calendars?token=x`, { headers: { cookie: 'fynn-abc234' } })).status).toBe(401)
  })

  it('say a link is closed, and nothing else, not even whose it was', async () => {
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
    expect(await res.text()).toContain('can’t be cancelled here any more')
  })

  it('speak German to a browser that asks for it', async () => {
    setUp()
    const page = await (await fetch(`${pages}/book/fynn-abc234`, { headers: { 'accept-language': 'de-CH,de;q=0.9,en;q=0.5' } })).text()
    expect(page).toContain('Termin mit Fynn Starke buchen')
  })

  it('keep to the limits on requests', async () => {
    setUp()
    let last
    for (let i = 0; i < 61; i++) last = await fetch(`${pages}/book`)
    expect(last.status).toBe(429)
  })

  it('keep to them whoever X-Forwarded-For claims asks, without a proxy it was told to trust', async () => {
    setUp()
    let last
    for (let i = 0; i < 61; i++) last = await fetch(`${pages}/book`, { headers: { 'x-forwarded-for': `203.0.113.${i}` } })
    expect(last.status).toBe(429)
  })
})

describe('a server of its own without the UI', () => {
  // As standalone.js starts it unless DISPATCH_UI=1: what a linked Mac calls and the booking pages, and no page of the app.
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

  it('still answers the linked Mac and the people booking', async () => {
    expect((await fetch(`${bare}/api/link`, { headers: { 'x-dispatch-token': 'bare-token' } })).status).toBe(200)
    expect((await fetch(`${bare}/api/link`)).status).toBe(401)
    expect((await fetch(`${bare}/book`)).headers.get('x-dispatch')).toBe('booking')
  })

  const hand = (method, path, body) => fetch(`${bare}/api/link${path}`, { method, headers: { 'x-dispatch-token': 'bare-token', 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
  const hosts = { imap: { host: '127.0.0.1', port: 1, secure: true }, smtp: { host: '127.0.0.1', port: 1, secure: true } }

  it('takes a shared mailbox from a linked Mac, without a secret of its own, beside the account it opens through', async () => {
    const parent = { kind: 'microsoft', name: 'Parent', email: 'parent@contoso.example', username: 'parent@contoso.example', ...hosts }
    expect((await hand('PUT', '/accounts/parent', { account: parent, secret: 'refresh' })).status).toBe(200)
    expect((await hand('PUT', '/accounts/shared', { account: { ...parent, name: 'Team', email: 'info@contoso.example', via: 'parent' } })).status).toBe(200)
    expect(listAccounts().find((a) => a.id === 'shared')).toMatchObject({ via: 'parent' })
    expect(() => getSecret('shared')).toThrow()
    await hand('DELETE', '/accounts/shared')
    await hand('DELETE', '/accounts/parent')
  })

  it('refuses what a linked Mac hands over that would break the server, and saves none of it', async () => {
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

  it('says booking links need an address people reach it by, rather than making ones to null/', async () => {
    expect((await hand('PUT', '/booking', { settings: { name: 'Fynn', lengths: [30] }, personal: { id: 'fynn-abc234', open: true }, address: null })).status).toBe(200)
    const res = await hand('POST', '/booking/links', { length: 30 })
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

  it('behind a proxy it was told to trust, keeps to the limits by who the proxy says asks', async () => {
    booking.resetLimits()
    let last
    for (let i = 0; i < 61; i++) last = await fetch(`${bare}/book`, { headers: { 'x-forwarded-for': `203.0.113.${i}` } })
    expect(last.status).toBe(200)
    for (let i = 0; i < 61; i++) last = await fetch(`${bare}/book`, { headers: { 'x-forwarded-for': '203.0.113.7' } })
    expect(last.status).toBe(429)
  })
})

describe('tasks', () => {
  // The app data folder is emptied before each test; the tasks' database opens again in it.
  beforeEach(() => tasks.close())

  it('lists the list on this Mac, and makes, changes, deletes and makes again a task from mail', async () => {
    const mail = { messageId: '<q4@acme.de>', accountId: 'a1', subject: 'Q4 roadmap review', from: 'Anna Weber', date: '2026-10-20T14:42:00.000Z' }
    expect((await api('tasks')).body).toEqual({ lists: [expect.objectContaining({ id: 'local', name: 'On this Mac' })], tasks: [], reminders: { here: expect.any(Boolean), shown: false } })
    const { body: made } = await api('tasks', { list: 'local', title: 'Check the cost estimate', due: '2026-10-23', mail })
    expect(made).toMatchObject({ title: 'Check the cost estimate', due: '2026-10-23', mail })
    const { body: done } = await api(`tasks/${made.id}`, { done: true }, 'PATCH')
    expect(done.done).toEqual(expect.any(String))
    const { body: deleted } = await api(`tasks/${made.id}`, undefined, 'DELETE')
    expect(deleted.gone).toEqual([expect.objectContaining({ title: 'Check the cost estimate' })])
    expect((await api('tasks')).body.tasks).toEqual([])
    expect((await api('tasks/restore', { gone: deleted.gone })).body).toMatchObject({ title: 'Check the cost estimate', mail })
  })

  it('marks a task done, or moves it and its reminder a day on, from its notification', async () => {
    const day = (n) => {
      const d = new Date()
      d.setDate(d.getDate() + n)
      return d.toLocaleDateString('sv')
    }
    // 16:00 on the clock that day, whatever the clocks did in between.
    const at = (n) => new Date(`${day(n)}T16:00:00`).toISOString()
    const { body: made } = await api('tasks', { list: 'local', title: 'Check in', due: day(0), remind: at(0) })
    await taskAction(made.id, 'tomorrow')
    const mine = async () => (await api('tasks')).body.tasks.find((t) => t.id === made.id)
    expect(await mine()).toMatchObject({ due: day(1), remind: at(1) })
    await taskAction(made.id, 'done')
    expect((await mine()).done).toEqual(expect.any(String))
  })

  it('shows Apple’s Reminders once macOS allows it, and opens System Settings where it refused', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dispatch-reminders-'))
    const file = remindersFile(join(dir, 'reminders.json'), { access: 'notDetermined', grant: 'denied', lists: [{ remote: 'CAL', name: 'Home', reminders: [] }] })
    vi.stubEnv('DISPATCH_REMINDERS_HELPER', join(import.meta.dirname, '..', 'test', 'fake-reminders.js'))
    vi.stubEnv('DISPATCH_FAKE_REMINDERS', file)
    try {
      expect((await api('tasks')).body.reminders).toEqual({ here: true, shown: false })
      expect(await api('tasks/reminders', {})).toEqual({ status: 403, body: { error: expect.stringContaining('System Settings'), privacy: true } })
      expect(settings().reminders).toBeUndefined()
      await api('tasks/reminders/privacy', {})
      expect(caller.openExternal).toHaveBeenCalledWith('x-apple.systempreferences:com.apple.preference.security?Privacy_Reminders')

      remindersFile(file, { access: 'full', lists: [{ remote: 'CAL', name: 'Home', reminders: [] }] })
      const { body } = await api('tasks/reminders', {})
      expect(body.lists).toContainEqual(expect.objectContaining({ kind: 'reminders', name: 'Home' }))
      expect((await api('tasks')).body.reminders).toEqual({ here: true, shown: true })

      expect((await api('tasks/reminders', undefined, 'DELETE')).body.lists).not.toContainEqual(expect.objectContaining({ kind: 'reminders' }))
      expect(settings().reminders).toBe(false)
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

  it('shows an event’s place in Maps, or on Google Maps, and refuses none', async () => {
    expect(await api('maps', { place: ' Café Rosa, Mainz ' })).toEqual({ status: 200, body: {} })
    expect(caller.openExternal).toHaveBeenCalledWith(mapsLink('Café Rosa, Mainz'))
    caller.openExternal.mockClear()
    expect(await api('maps', { place: '  ' })).toEqual({ status: 400, body: { error: 'There is no place to show.' } })
    expect(caller.openExternal).not.toHaveBeenCalled()
  })
})
