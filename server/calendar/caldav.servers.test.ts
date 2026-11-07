import { randomUUID } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { CALDAV, MAILPIT, PASSWORD, serversReady, testAccount } from '../../test/mail-servers.ts'
import { saveAccount } from '../accounts/accounts.ts'
import { updateSettings } from '../settings.ts'
import * as caldav from './caldav.ts'
import * as calendars from './calendars.ts'
import * as copy from './copy.ts'
import * as writing from './writing.ts'
import * as reading from './reading.ts'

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
    await expect(caldav.find(account, CALDAV)).rejects.toThrow(`${new URL(CALDAV).host} has no calendars for this account.`)
  })

  it('says so when nothing there is a calendar server', async () => {
    await expect(caldav.find(account, `${MAILPIT}/`)).rejects.toThrow(new URL(MAILPIT).host)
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
    copy.open(mkdtempSync(join(tmpdir(), 'dispatch-calendars-')))
    try {
      saveAccount(withCalendar)
      await calendars.refreshNow()
      expect(copy.list().map((c) => [c.name, c.source])).toEqual([['Work', account.id]])
      expect(calendars.between(soon, soon + 4 * HOUR).map((o) => o.summary)).toEqual(['Lunch', 'Review'])
      await remove(new URL(remote).pathname, 'lunch')
      expect(await calendars.refreshNow(account.id)).toBe(true)
      expect(calendars.between(soon, soon + 4 * HOUR).map((o) => o.summary)).toEqual(['Review'])
    } finally {
      copy.close()
    }
  })
})

describe('writing', () => {
  let path
  let withCalendar
  let calendarId
  beforeEach(async () => {
    path = await makeCalendar('Home')
    withCalendar = saveAccount({ ...account, calendar: { url: await caldav.find(account, CALDAV) } })
    copy.open(mkdtempSync(join(tmpdir(), 'dispatch-calendars-')))
    await calendars.refreshNow(account.id, { list: true })
    calendarId = copy.list().find((c) => c.source === account.id).id
  })
  afterEach(() => copy.close())

  const shown = () => calendars.between(soon - HOUR, soon + 30 * 24 * HOUR).filter((o) => o.calendar === calendarId)
  const onServer = async (uid) => (await dav(`${path}${uid}.ics`, 'GET')).text()
  // A write once the server has done it (see writing.ts): what its guests were mailed.
  const done = async (write) => (await write).done

  it('makes an event on the server, and leaves inviting its guests to Dispatch, as Radicale does not schedule', async () => {
    const { mail } = await done(writing.create(calendarId, { summary: 'Dentist', location: 'Praxis', start: new Date(soon).toISOString(), end: new Date(soon + HOUR).toISOString(), timeZone: 'Europe/Berlin', guests: [{ name: 'Anna', address: 'anna@test.local' }] }))
    expect(shown().map((o) => [o.summary, o.location, o.start])).toEqual([['Dentist', 'Praxis', new Date(soon).toISOString()]])
    expect(mail).toEqual([{ method: 'REQUEST', ics: expect.stringContaining('METHOD:REQUEST'), to: [{ name: 'Anna', address: 'anna@test.local' }], summary: 'Dentist' }])
    expect(mail[0].ics.replace(/\r\n /g, '')).toContain('ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE;CN="Anna":mailto:anna@test.local')
  })

  it('changes one occurrence of a repeating event, then all of them, and deletes one and then the rest', async () => {
    await put(path, 'standup', event('standup', 'Standup', soon, ['RRULE:FREQ=DAILY;COUNT=3']))
    await calendars.refreshNow(account.id)
    const [, second] = shown()
    const later = [
      ['Standup', new Date(soon).toISOString()],
      ['Standup, later', new Date(soon + 26 * HOUR).toISOString()],
      ['Standup', new Date(soon + 48 * HOUR).toISOString()],
    ]
    const changing = writing.change(second.id, { summary: 'Standup, later', start: new Date(soon + 26 * HOUR).toISOString(), end: new Date(soon + 27 * HOUR).toISOString() }, { which: 'one' })
    // The copy has it before the server, as the server comes to have it.
    await changing
    expect(shown().map((o) => [o.summary, o.start])).toEqual(later)
    await done(changing)
    expect(shown().map((o) => [o.summary, o.start])).toEqual(later)
    expect(await onServer('standup')).toContain('RECURRENCE-ID')
    await done(writing.change(shown()[0].id, { location: 'Room 4' }, { which: 'all' }))
    expect(shown().map((o) => o.location)).toEqual(['Room 4', 'Room 4', 'Room 4'])
    await done(writing.remove(shown()[2].id, { which: 'one' }))
    expect(shown().map((o) => o.summary)).toEqual(['Standup', 'Standup, later'])
    await done(writing.remove(shown()[0].id, { which: 'all' }))
    expect(shown()).toEqual([])
    expect((await dav(`${path}standup.ics`, 'GET')).status).toBe(404)
  })

  it('makes a repeating event, then changes one occurrence and those after it, as an event of their own, and deletes those', async () => {
    await done(writing.create(calendarId, { summary: 'Yoga', start: new Date(soon).toISOString(), end: new Date(soon + HOUR).toISOString(), repeat: 'FREQ=DAILY;COUNT=4' }))
    expect(shown().map((o) => o.summary)).toEqual(['Yoga', 'Yoga', 'Yoga', 'Yoga'])
    const [first, , third] = shown()
    expect(reading.event(first.id)).toMatchObject({ repeats: true, repeat: 'FREQ=DAILY;COUNT=4' })
    await done(writing.change(third.id, { summary: 'Yoga, later', start: new Date(soon + 49 * HOUR).toISOString(), end: new Date(soon + 50 * HOUR).toISOString() }, { which: 'following' }))
    expect(shown().map((o) => [o.summary, o.start])).toEqual([
      ['Yoga', new Date(soon).toISOString()],
      ['Yoga', new Date(soon + 24 * HOUR).toISOString()],
      ['Yoga, later', new Date(soon + 49 * HOUR).toISOString()],
      ['Yoga, later', new Date(soon + 73 * HOUR).toISOString()],
    ])
    expect(reading.event(shown()[2].id).repeat).toBe('FREQ=DAILY;COUNT=2')
    await done(writing.remove(shown()[1].id, { which: 'following' }))
    expect(shown().map((o) => o.summary)).toEqual(['Yoga', 'Yoga, later', 'Yoga, later'])
  })

  it('keeps an event, and a series, at the second 02:30 the night the clocks go back in Berlin', async () => {
    // 02:30 on 25 October 2026 is 00:30Z in summer time, then 01:30Z after the clocks go back.
    const second = { start: '2026-10-25T01:30:00.000Z', end: '2026-10-25T02:30:00.000Z', timeZone: 'Europe/Berlin' }
    const night = () => calendars.between(Date.parse('2026-10-24T00:00:00Z'), Date.parse('2026-11-10T00:00:00Z')).filter((o) => o.calendar === calendarId)
    await done(writing.create(calendarId, { summary: 'Once', ...second }))
    await done(writing.create(calendarId, { summary: 'Weekly', ...second, repeat: 'FREQ=WEEKLY;COUNT=3' }))
    await done(writing.change(night().find((o) => o.summary === 'Weekly').id, { location: 'Gate 3' }, { which: 'all' }))
    await calendars.refreshNow(account.id)
    expect(night().map((o) => [o.summary, o.start, o.end, o.location])).toEqual([
      ['Once', second.start, second.end, ''],
      ['Weekly', second.start, second.end, 'Gate 3'],
      ['Weekly', '2026-11-01T01:30:00.000Z', '2026-11-01T02:30:00.000Z', 'Gate 3'],
      ['Weekly', '2026-11-08T01:30:00.000Z', '2026-11-08T02:30:00.000Z', 'Gate 3'],
    ])
    // Its first dragged to 10:00, with all of them: the series moves, and nothing is left changed apart.
    const weekly = night().find((o) => o.summary === 'Weekly')
    const { uid } = reading.event(weekly.id)
    await done(writing.change(weekly.id, { start: '2026-10-25T09:00:00.000Z', end: '2026-10-25T10:00:00.000Z', timeZone: 'Europe/Berlin' }, { which: 'all' }))
    expect(night().filter((o) => o.summary === 'Weekly').map((o) => o.start)).toEqual(['2026-10-25T09:00:00.000Z', '2026-11-01T09:00:00.000Z', '2026-11-08T09:00:00.000Z'])
    expect(await onServer(uid)).not.toContain('RECURRENCE-ID')
  })

  it('answers an invitation in the calendar, and leaves telling its organizer to Dispatch', async () => {
    await put(path, 'party', event('party', 'Party', soon, ['ORGANIZER;CN=Anna:mailto:anna@test.local', `ATTENDEE;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${account.email}`]))
    await calendars.refreshNow(account.id)
    const id = calendars.inCalendar(account.id, 'party')
    const { mail } = await done(writing.respond(id, 'tentative'))
    expect(shown().map((o) => o.answer)).toEqual(['tentative'])
    expect(await onServer('party')).toContain(`ATTENDEE;PARTSTAT=TENTATIVE:mailto:${account.email}`)
    expect(mail).toEqual([{ method: 'REPLY', ics: expect.stringContaining('METHOD:REPLY'), to: [{ name: 'Anna', address: 'anna@test.local' }], summary: 'Party' }])
  })

  it('answers an invitation sent to another of the account’s addresses as that address', async () => {
    updateSettings({ identities: { [account.id]: [{ name: 'Me at Work', email: 'me@work.test' }] } })
    try {
      await put(path, 'offsite', event('offsite', 'Offsite', soon, ['ORGANIZER;CN=Anna:mailto:anna@test.local', 'ATTENDEE;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:Me@Work.test']))
      await calendars.refreshNow(account.id)
      const id = calendars.inCalendar(account.id, 'offsite')
      const { mail } = await done(writing.respond(id, 'declined'))
      expect(shown().map((o) => o.answer)).toEqual(['declined'])
      expect(await onServer('offsite')).toContain('ATTENDEE;PARTSTAT=DECLINED:mailto:Me@Work.test')
      expect(mail).toEqual([{ method: 'REPLY', ics: expect.stringContaining('ATTENDEE;PARTSTAT=DECLINED;CN="Me at Work":mailto:me@work.test'), to: [{ name: 'Anna', address: 'anna@test.local' }], summary: 'Offsite', from: 'me@work.test' }])
    } finally {
      updateSettings({ identities: undefined })
    }
  })

  it('refuses a change to an event changed elsewhere meanwhile, which then shows as it was changed there', async () => {
    await put(path, 'lunch', event('lunch', 'Lunch'))
    await calendars.refreshNow(account.id)
    const [lunch] = shown()
    await put(path, 'lunch', event('lunch', 'Brunch', soon + HOUR))
    const changing = writing.change(lunch.id, { summary: 'Mine' })
    await changing
    expect(shown().map((o) => o.summary)).toEqual(['Mine'])
    await expect(done(changing)).rejects.toThrow('changed elsewhere')
    await writing.settled()
    expect(shown().map((o) => [o.summary, o.start])).toEqual([['Brunch', new Date(soon + HOUR).toISOString()]])
    void withCalendar
  })
})
