import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.js'
import { setSecret } from '../accounts/accounts.js'
import * as caldav from './caldav.js'

// A CalDAV server's answers, as fetch gives them, one per request, in order; caldav.servers.test.js has a real one.
const account = { id: 'caldav-test', kind: 'password', email: 'me@example.com', username: '' }
const remote = 'https://dav.example.com/cal/'
const multistatus = (inside, token) =>
  new Response(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${inside}${token ? `<d:sync-token>${token}</d:sync-token>` : ''}</d:multistatus>`, {
    status: 207,
    headers: { 'content-type': 'application/xml' },
  })
const found = (href, props) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`
const failed = (href, status) => `<d:response><d:href>${href}</d:href><d:status>HTTP/1.1 ${status}</d:status></d:response>`
const ics = (uid) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART:20261025T100000Z\r\nSUMMARY:${uid}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`
const event = (href, etag) => found(href, `<d:getetag>${etag}</d:getetag><c:calendar-data>${ics(href)}</c:calendar-data>`)

let answers
beforeEach(() => {
  setSecret(account.id, 'secret')
  answers = vi.fn()
  vi.stubGlobal('fetch', answers)
})
afterEach(() => {
  vi.unstubAllGlobals()
  resetData()
})

describe('where the password goes', () => {
  const home = (href) => multistatus(found('/', `<c:calendar-home-set><d:href>${href}</d:href></c:calendar-home-set>`))
  const seen = () => answers.mock.calls.map(([url, init]) => ({ url, signedIn: Boolean(init.headers.authorization) }))

  it('stays with the site of the server, though that server names another', async () => {
    answers.mockResolvedValueOnce(home('http://other.example.net/home/'))
    await expect(caldav.find(account, 'https://dav.example.com/')).rejects.toThrow('names a calendar server on another site')
    expect(seen()).toEqual([{ url: 'https://dav.example.com/', signedIn: true }])
  })

  it('may follow a server to another host of its own site', async () => {
    answers.mockResolvedValueOnce(home('https://p12-dav.example.com/home/')).mockResolvedValueOnce(multistatus(found('/home/work/', '<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>Work</d:displayname>')))
    expect(await caldav.find(account, 'https://dav.example.com/')).toBe('https://p12-dav.example.com/home/')
  })

  it('does not go to the website of an address’s domain whose mail is kept elsewhere', () => {
    const hosted = { ...account, email: 'me@mydomain.org', imap: { host: 'imap.mailhost.net' } }
    expect(caldav.candidates(hosted)).toEqual(['https://imap.mailhost.net/.well-known/caldav'])
    const own = { ...account, email: 'me@mydomain.org', imap: { host: 'mail.mydomain.org' } }
    expect(caldav.candidates(own)).toEqual(['https://mydomain.org/.well-known/caldav', 'https://mail.mydomain.org/.well-known/caldav'])
  })
})

describe('changes by sync-collection', () => {
  it('keeps its token when an event that changed could not be fetched', async () => {
    answers
      .mockResolvedValueOnce(multistatus(found('/cal/a.ics', '<d:getetag>"a2"</d:getetag>'), 'urn:sync:2'))
      .mockResolvedValueOnce(multistatus(failed('/cal/a.ics', '503 Service Unavailable')))
    // The next sync from urn:sync:2 would not name the event again.
    await expect(caldav.changes(account, { remote, cursor: 'urn:sync:1' })).rejects.toThrow('dav.example.com could not give one of the calendar’s events: 503 Service Unavailable')
    expect(answers).toHaveBeenCalledTimes(2)
  })

  it('takes an event deleted before it was fetched as gone', async () => {
    answers
      .mockResolvedValueOnce(multistatus(found('/cal/a.ics', '<d:getetag>"a2"</d:getetag>') + found('/cal/b.ics', '<d:getetag>"b2"</d:getetag>'), 'urn:sync:2'))
      .mockResolvedValueOnce(multistatus(failed('/cal/a.ics', '404 Not Found') + event('/cal/b.ics', '"b2"')))
    const result = await caldav.changes(account, { remote, cursor: 'urn:sync:1' })
    expect(result).toMatchObject({ cursor: 'urn:sync:2', removed: [] })
    expect(result.changed.map((e) => e.href)).toEqual(['/cal/b.ics'])
  })

  it('goes on where a server cut the first sync short, and has the whole calendar only then', async () => {
    const truncated = `<d:response><d:href>/cal/</d:href><d:status>HTTP/1.1 507 Insufficient Storage</d:status><d:error><d:number-of-matches-within-limits/></d:error></d:response>`
    answers
      .mockResolvedValueOnce(multistatus(found('/cal/a.ics', '<d:getetag>"a1"</d:getetag>') + truncated, 'urn:sync:partial'))
      .mockResolvedValueOnce(multistatus(event('/cal/a.ics', '"a1"')))
      .mockResolvedValueOnce(multistatus(found('/cal/b.ics', '<d:getetag>"b1"</d:getetag>'), 'urn:sync:complete'))
      .mockResolvedValueOnce(multistatus(event('/cal/b.ics', '"b1"')))
    const result = await caldav.changes(account, { remote, cursor: null })
    expect(answers.mock.calls[2][1].body).toContain('<d:sync-token>urn:sync:partial</d:sync-token>')
    expect(result.cursor).toBe('urn:sync:complete')
    expect(result.all.map((e) => e.href)).toEqual(['/cal/a.ics', '/cal/b.ics'])
  })

  it('fails rather than take part of a calendar for all of it, when a server cuts it short without a token to go on from', async () => {
    const truncated = `<d:response><d:href>/cal/</d:href><d:status>HTTP/1.1 507 Insufficient Storage</d:status></d:response>`
    answers.mockResolvedValueOnce(multistatus(found('/cal/a.ics', '<d:getetag>"a1"</d:getetag>') + truncated)).mockResolvedValueOnce(multistatus(event('/cal/a.ics', '"a1"')))
    await expect(caldav.changes(account, { remote, cursor: null })).rejects.toThrow('dav.example.com did not give all of the calendar’s events.')
  })
})
