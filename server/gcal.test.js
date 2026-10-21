import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const oauth = vi.hoisted(() => ({
  accessToken: vi.fn(async () => 'token'),
  hasScope: vi.fn(async () => true),
  GOOGLE_CALENDAR_SCOPES: ['calendarlist', 'events'],
  GMAIL_SETTINGS_SCOPE: 'settings',
}))
vi.mock('./oauth.js', () => oauth)

const { saveAccount, saveCalendarChoices } = await import('./accounts.js')
const calendars = await import('./calendars.js')
const gcal = await import('./gcal.js')

// Google Calendar as the tests have it: the calendar list, and each calendar's events, which a sync token lists again
// from where it was given, each calendar's its own. `changes` are what came since each token; a token in `gone` is one
// Google has forgotten.
let list
let events
let changes
let gone
let asked
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost')
  asked.push({ path: url.pathname, params: Object.fromEntries(url.searchParams), auth: req.headers.authorization })
  const send = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  if (url.pathname === '/users/me/calendarList') return send(200, { items: list })
  const match = url.pathname.match(/^\/calendars\/([^/]+)\/events$/)
  if (!match) return send(404, { error: { message: 'Not found' } })
  const token = url.searchParams.get('syncToken')
  if (token && gone.has(token)) return send(410, { error: { message: 'Sync token is no longer valid, a full sync is required.' } })
  if (token) return send(200, { items: changes[token] ?? [], nextSyncToken: `${token}+` })
  // The first sync comes in two pages.
  const all = events[decodeURIComponent(match[1])] ?? []
  if (!url.searchParams.get('pageToken')) return send(200, { items: all.slice(0, 1), nextPageToken: 'page-2' })
  return send(200, { items: all.slice(1), nextSyncToken: `sync-1@${decodeURIComponent(match[1])}` })
})

beforeAll(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  gcal.useApi(`http://127.0.0.1:${server.address().port}`)
})
afterAll(() => server.close())

const HOUR = 3600_000
const soon = Math.ceil(Date.now() / HOUR) * HOUR + 24 * HOUR
const iso = (ms) => new Date(ms).toISOString()
const account = { id: 'g1', kind: 'google', email: 'me@gmail.com', name: 'Me', calendar: { url: 'https://www.googleapis.com/calendar/v3' }, imap: {}, smtp: {} }

// A weekly standup, in UTC so that its weeks are whole weeks of ms, with one occurrence moved and one cancelled, a lunch,
// and an all-day trip.
const standup = {
  id: 'standup',
  iCalUID: 'standup@google.com',
  status: 'confirmed',
  summary: 'Standup',
  start: { dateTime: iso(soon), timeZone: 'UTC' },
  end: { dateTime: iso(soon + HOUR / 4), timeZone: 'UTC' },
  recurrence: ['RRULE:FREQ=WEEKLY;COUNT=4'],
  hangoutLink: 'https://meet.google.com/abc-defg-hij',
  organizer: { email: 'anna@example.com', displayName: 'Anna' },
  attendees: [
    { email: 'anna@example.com', displayName: 'Anna', responseStatus: 'accepted' },
    { email: 'me@gmail.com', responseStatus: 'tentative', self: true },
  ],
}
const moved = { id: 'standup_2', recurringEventId: 'standup', iCalUID: 'standup@google.com', status: 'confirmed', summary: 'Standup, later', originalStartTime: { dateTime: iso(soon + 7 * 24 * HOUR), timeZone: 'UTC' }, start: { dateTime: iso(soon + 7 * 24 * HOUR + 2 * HOUR) }, end: { dateTime: iso(soon + 7 * 24 * HOUR + 2.25 * HOUR) } }
const cancelled = { id: 'standup_3', recurringEventId: 'standup', iCalUID: 'standup@google.com', status: 'cancelled', originalStartTime: { dateTime: iso(soon + 14 * 24 * HOUR), timeZone: 'UTC' } }
const lunch = { id: 'lunch', iCalUID: 'lunch@google.com', status: 'confirmed', summary: 'Lunch; with Lena, Jonas', location: 'Café Rosa', start: { dateTime: iso(soon + 3 * HOUR) }, end: { dateTime: iso(soon + 4 * HOUR) }, transparency: 'transparent' }
const day = (ms) => new Date(ms).toLocaleDateString('sv')
const trip = { id: 'trip', iCalUID: 'trip@google.com', status: 'confirmed', summary: 'Trip', start: { date: day(soon + 2 * 24 * HOUR) }, end: { date: day(soon + 4 * 24 * HOUR) } }

beforeEach(() => {
  list = [
    { id: 'me@gmail.com', summary: 'me@gmail.com', summaryOverride: 'Mine', backgroundColor: '#9fe1e7', accessRole: 'owner' },
    { id: 'en.german#holiday@group.v.calendar.google.com', summary: 'Holidays in Germany', backgroundColor: '#16a765', accessRole: 'reader' },
  ]
  events = { 'me@gmail.com': [standup, moved, cancelled, lunch, trip], 'en.german#holiday@group.v.calendar.google.com': [] }
  changes = {}
  gone = new Set()
  asked = []
  oauth.hasScope.mockResolvedValue(true)
  saveCalendarChoices({ subscriptions: [], names: {}, colors: {}, hidden: [] })
  calendars.open(mkdtempSync(join(tmpdir(), 'dispatch-gcal-')))
  saveAccount(account)
})
afterEach(() => calendars.close())

const summaries = (from = soon - HOUR, to = soon + 30 * 24 * HOUR) => calendars.between(from, to).map((o) => o.summary)

describe('Google calendars', () => {
  it('lists the account’s calendars, by the names and colors Google gives them', async () => {
    expect(await gcal.calendars(account)).toEqual([
      { remote: 'me@gmail.com', name: 'Mine', color: '#9fe1e7', writable: true },
      { remote: 'en.german#holiday@group.v.calendar.google.com', name: 'Holidays in Germany', color: '#16a765', writable: false },
    ])
    expect(asked[0].auth).toBe('Bearer token')
  })

  it('shows every page of events the first time, a repeating one with the occurrences it changes', async () => {
    await calendars.refreshNow()
    expect(calendars.list().map((c) => [c.name, c.source, c.color])).toEqual([
      ['Holidays in Germany', 'g1', '#16a765'],
      ['Mine', 'g1', '#9fe1e7'],
    ])
    // Each calendar's events in two pages.
    expect(asked.filter((a) => a.path.includes('/events')).map((a) => a.params.pageToken ?? 'first')).toEqual(['first', 'page-2', 'first', 'page-2'])
    // The third standup is cancelled, the second moved two hours on.
    expect(summaries()).toEqual(['Standup', 'Lunch; with Lena, Jonas', 'Trip', 'Standup, later', 'Standup'])
    const found = calendars.between(soon - HOUR, soon + 30 * 24 * HOUR)
    expect(found.find((o) => o.summary === 'Standup, later').start).toBe(iso(soon + 7 * 24 * HOUR + 2 * HOUR))
    expect(found.find((o) => o.summary === 'Lunch; with Lena, Jonas')).toMatchObject({ busy: false, location: 'Café Rosa' })
    expect(found.find((o) => o.summary === 'Trip')).toMatchObject({ allDay: true, start: day(soon + 2 * 24 * HOUR) })
    // How the account answered, from its own guest line.
    expect(found[0]).toMatchObject({ answer: 'tentative', repeats: true })
    expect(calendars.event(found[0].id)).toMatchObject({ meeting: 'https://meet.google.com/abc-defg-hij', organizer: { name: 'Anna', address: 'anna@example.com' } })
  })

  it('keeps a repeating event at its time in its own zone, across a change to winter time', async () => {
    // Monday 19 October 2026, 10:00 in Berlin, every week: 08:00 UTC before 25 October and 09:00 after.
    events['me@gmail.com'] = [{ ...standup, recurrence: ['RRULE:FREQ=WEEKLY'], start: { dateTime: '2026-10-19T10:00:00+02:00', timeZone: 'Europe/Berlin' }, end: { dateTime: '2026-10-19T10:15:00+02:00', timeZone: 'Europe/Berlin' } }]
    await calendars.refreshNow()
    expect(calendars.between(Date.parse('2026-10-18'), Date.parse('2026-11-01')).map((o) => o.start)).toEqual(['2026-10-19T08:00:00.000Z', '2026-10-26T09:00:00.000Z'])
  })

  it('takes in what changed since its sync token: a new occurrence changed into the event it belongs to, and one deleted', async () => {
    await calendars.refreshNow()
    const renamed = { ...moved, id: 'standup_4', summary: 'Standup, short', originalStartTime: { dateTime: iso(soon + 21 * 24 * HOUR), timeZone: 'UTC' }, start: { dateTime: iso(soon + 21 * 24 * HOUR) }, end: { dateTime: iso(soon + 21 * 24 * HOUR + HOUR / 12) } }
    changes['sync-1@me@gmail.com'] = [renamed, { id: 'lunch', status: 'cancelled' }]
    expect(await calendars.refreshNow('g1')).toBe(true)
    expect(asked.some((a) => a.params.syncToken === 'sync-1@me@gmail.com')).toBe(true)
    expect(summaries()).toEqual(['Standup', 'Trip', 'Standup, later', 'Standup, short'])
    // The event itself deleted takes its occurrences with it.
    changes['sync-1@me@gmail.com+'] = [{ id: 'standup', status: 'cancelled' }]
    await calendars.refreshNow('g1')
    expect(summaries()).toEqual(['Trip'])
  })

  it('starts again from nothing when Google has forgotten its token', async () => {
    await calendars.refreshNow()
    gone.add('sync-1@me@gmail.com')
    events['me@gmail.com'] = [trip]
    await calendars.refreshNow('g1')
    expect(summaries()).toEqual(['Trip'])
  })

  it('asks for another sign-in when the account has not allowed its calendars', async () => {
    oauth.hasScope.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    await expect(gcal.checkAccess(account)).rejects.toMatchObject({ access: 'google', message: 'Dispatch may not read this account’s calendars yet. Sign in again to allow it.' })
  })

  it('leaves Google accounts whose calendars are not shown alone', async () => {
    saveAccount({ ...account, calendar: null })
    await calendars.refreshNow()
    expect(calendars.list()).toEqual([])
    expect(asked).toEqual([])
  })
})
