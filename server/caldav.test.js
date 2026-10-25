import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../test/electron.js'
import { setSecret } from './accounts.js'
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
})
