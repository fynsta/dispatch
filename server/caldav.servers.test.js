import { randomUUID } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { CALDAV, PASSWORD, serversReady, testAccount } from '../test/mail-servers.js'
import { saveAccount } from './accounts.js'
import * as caldav from './caldav.js'
import * as calendars from './calendars.js'

beforeAll(() => serversReady())

const crlf = (lines) => lines.join('\r\n') + '\r\n'
const HOUR = 3600_000
const soon = Math.ceil(Date.now() / HOUR) * HOUR + 24 * HOUR
const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
const event = (uid, summary, at = soon, extra = []) =>
  crlf(['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Test//EN', 'BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${stamp(Date.now())}`, `DTSTART:${stamp(at)}`, `DTEND:${stamp(at + HOUR)}`, `SUMMARY:${summary}`, ...extra, 'END:VEVENT', 'END:VCALENDAR'])

// The test's own requests, beside Dispatch's, to put calendars and events on the server as another app would.
let account
let home
const auth = () => ({ authorization: `Basic ${Buffer.from(`${account.email}:${PASSWORD}`).toString('base64')}` })
const dav = (path, method, body, headers = {}) => fetch(new URL(path, CALDAV), { method, body, headers: { ...auth(), ...headers } })
async function makeCalendar(name, { color = '#ff2968', tasks = false } = {}) {
  const path = `/${encodeURIComponent(account.email)}/${randomUUID()}/`
  const response = await dav(
    path,
    'MKCALENDAR',
    `<?xml version="1.0"?><c:mkcalendar xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/"><d:set><d:prop>
      <d:displayname>${name}</d:displayname><a:calendar-color>${color}FF</a:calendar-color>
      <c:supported-calendar-component-set><c:comp name="${tasks ? 'VTODO' : 'VEVENT'}"/></c:supported-calendar-component-set>
    </d:prop></d:set></c:mkcalendar>`,
    { 'content-type': 'application/xml' },
  )
  expect(response.status).toBe(201)
  return path
}
const put = (path, uid, text) => dav(`${path}${uid}.ics`, 'PUT', text, { 'content-type': 'text/calendar' })
const remove = (path, uid) => dav(`${path}${uid}.ics`, 'DELETE')

beforeEach(() => {
  account = testAccount()
})

describe('finding the server', () => {
  it('finds the home of the account’s calendars from the address given, and the calendars that hold events', async () => {
    const work = await makeCalendar('Work')
    await makeCalendar('Reminders', { tasks: true })
    home = await caldav.find(account, CALDAV)
    expect(home).toBe(new URL(`/${encodeURIComponent(account.email)}/`, CALDAV).href)
    expect(await caldav.calendars({ ...account, calendar: { url: home } })).toEqual([{ remote: new URL(work, CALDAV).href, name: 'Work', color: '#ff2968', writable: true }])
  })

  it('says so when the account has no calendars there', async () => {
    await expect(caldav.find(account, CALDAV)).rejects.toThrow('localhost:31232 has no calendars for this account.')
  })

  it('says so when nothing there is a calendar server', async () => {
    await expect(caldav.find(account, 'http://localhost:31080/')).rejects.toThrow(/localhost:31080/)
  })
})

describe('syncing', () => {
  let remote
  let withCalendar
  beforeEach(async () => {
    const path = await makeCalendar('Work')
    remote = new URL(path, CALDAV).href
    withCalendar = { ...account, calendar: { url: await caldav.find(account, CALDAV) } }
    await put(path, 'lunch', event('lunch', 'Lunch'))
    await put(path, 'review', event('review', 'Review', soon + 2 * HOUR))
  })

  const summaries = (resources) => resources.map((r) => r.ics.match(/SUMMARY:(.*)/)[1].trim()).sort()

  it('fetches everything the first time, then what changed since its token', async () => {
    const first = await caldav.changes(withCalendar, { remote, cursor: null })
    expect(summaries(first.all)).toEqual(['Lunch', 'Review'])
    expect(first.cursor).toBeTruthy()
    const path = new URL(remote).pathname
    await put(path, 'lunch', event('lunch', 'Later lunch', soon + HOUR))
    await remove(path, 'review')
    const next = await caldav.changes(withCalendar, { remote, cursor: first.cursor })
    expect(summaries(next.changed)).toEqual(['Later lunch'])
    expect(next.removed).toEqual([`${path}review.ics`])
    expect(next.cursor).not.toBe(first.cursor)
  })

  it('starts again from nothing when the server has forgotten its token', async () => {
    const again = await caldav.changes(withCalendar, { remote, cursor: 'http://radicale.org/ns/sync/forgotten' })
    expect(summaries(again.all)).toEqual(['Lunch', 'Review'])
  })

  it('compares ETags for a server without sync-collection', async () => {
    const first = await caldav.changes(withCalendar, { remote, cursor: 'etags', etags: {} })
    expect(summaries(first.changed)).toEqual(['Lunch', 'Review'])
    const etags = Object.fromEntries(first.changed.map((r) => [r.href, r.etag]))
    const path = new URL(remote).pathname
    await remove(path, 'review')
    expect(await caldav.changes(withCalendar, { remote, cursor: 'etags', etags })).toEqual({ cursor: 'etags', changed: [], removed: [`${path}review.ics`] })
  })

  it('shows the account’s events through calendars.js, and what changes on the server', async () => {
    calendars.open(mkdtempSync(join(tmpdir(), 'dispatch-calendars-')))
    try {
      saveAccount(withCalendar)
      await calendars.refreshNow()
      expect(calendars.list().map((c) => [c.name, c.source])).toEqual([['Work', account.id]])
      expect(calendars.between(soon, soon + 4 * HOUR).map((o) => o.summary)).toEqual(['Lunch', 'Review'])
      await remove(new URL(remote).pathname, 'lunch')
      expect(await calendars.refreshNow(account.id)).toBe(true)
      expect(calendars.between(soon, soon + 4 * HOUR).map((o) => o.summary)).toEqual(['Review'])
    } finally {
      calendars.close()
    }
  })
})
