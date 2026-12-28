import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { standIn } from '../../test/stand-in.ts'
import { saveAccount } from '../accounts/accounts.ts'
import * as oauth from '../accounts/oauth.ts'
import { refusedForNow, unreachable } from '../net/reach.ts'
import { updateSettings } from '../settings.ts'
import * as calendars from './calendars.ts'
import { saveCalendarChoices } from './choices.ts'
import * as copy from './copy.ts'
import * as sources from './sources.ts'
import * as freebusy from './freebusy.ts'
import * as links from './links.ts'
import * as gcal from './gcal.ts'
import { withTodos } from './planning.ts'
import * as reading from './reading.ts'
import * as writing from './writing.ts'

vi.mock('../accounts/oauth.ts', { spy: true })

let list
let events
let changes
let gone
let asked
let written = []
let failing = null
let refusing = []
let freeBusy = {}
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  const send = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
  if (req.method !== 'GET') {
    let text = ''
    for await (const chunk of req) text += chunk
    written.push({ method: req.method, path: decodeURIComponent(url.pathname), params: Object.fromEntries(url.searchParams), body: text ? JSON.parse(text) : null, ifMatch: req.headers['if-match'] })
    if (req.method === failing) return send(500, { error: { message: 'Backend Error' } })
    const refusal = refusing.findIndex((r) => r.method === req.method)
    if (refusal >= 0) {
      const [{ status, reason }] = refusing.splice(refusal, 1)
      return send(status, { error: { message: reason, errors: [{ reason }] } })
    }
    if (req.method === 'DELETE') return res.writeHead(204).end()
    if (url.pathname === '/freeBusy') return send(200, { calendars: freeBusy })
    return send(200, req.method === 'POST' ? { id: 'made' } : { etag: '"patched"' })
  }
  asked.push({ path: url.pathname, params: Object.fromEntries(url.searchParams), auth: req.headers.authorization })
  const one = decodeURIComponent(url.pathname).match(/^\/calendars\/([^/]+)\/events\/([^/]+)$/)
  if (one) return send(200, Object.values(events).flat().find((e) => e.id === one[2]) ?? {})
  if (url.pathname === '/users/me/calendarList') return send(200, { items: list })
  const match = url.pathname.match(/^\/calendars\/([^/]+)\/events$/)
  if (!match) return send(404, { error: { message: 'Not found' } })
  const token = url.searchParams.get('syncToken')
  if (token && gone.has(token)) return send(410, { error: { message: 'Sync token is no longer valid, a full sync is required.' } })
  if (token) return send(200, { items: changes[token] ?? [], nextSyncToken: `${token}+` })
  const all = events[decodeURIComponent(match[1])] ?? []
  if (!url.searchParams.get('pageToken')) return send(200, { items: all.slice(0, 1), nextPageToken: 'page-2' })
  return send(200, { items: all.slice(1), nextSyncToken: `sync-1@${decodeURIComponent(match[1])}` })
})

const web = fetch
const googleAt = (at) => vi.stubGlobal('fetch', (url, init) => web(String(url).replace('https://www.googleapis.com/calendar/v3', at), init))

beforeAll(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  googleAt(`http://127.0.0.1:${server.address().port}`)
})
afterAll(() => server.close())

const HOUR = 3600_000
const soon = new Date(new Date().setDate(new Date().getDate() + 2)).setHours(10, 0, 0, 0)
const iso = (ms) => new Date(ms).toISOString()
const crlf = (lines) => lines.join('\r\n') + '\r\n'
const account = { id: 'g1', kind: 'google', email: 'me@gmail.com', name: 'Me', calendar: { url: 'https://www.googleapis.com/calendar/v3' }, imap: {}, smtp: {} }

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
    { id: 'me@gmail.com', summary: 'me@gmail.com', summaryOverride: 'Mine', backgroundColor: '#9fe1e7', accessRole: 'owner', primary: true },
    { id: 'en.german#holiday@group.v.calendar.google.com', summary: 'Holidays in Germany', backgroundColor: '#16a765', accessRole: 'reader' },
  ]
  events = { 'me@gmail.com': [standup, moved, cancelled, lunch, trip], 'en.german#holiday@group.v.calendar.google.com': [] }
  changes = {}
  gone = new Set()
  asked = []
  written = []
  failing = null
  refusing = []
  freeBusy = {}
  standIn(oauth, { accessToken: async () => 'token', hasScope: async () => true })
  saveCalendarChoices({ subscriptions: [], names: {}, colors: {}, hidden: [] })
  copy.open(mkdtempSync(join(tmpdir(), 'dispatch-gcal-')))
  saveAccount(account)
})
afterEach(() => copy.close())

const summaries = (from = soon - HOUR, to = soon + 30 * 24 * HOUR) => calendars.between(from, to).map((o) => o.summary)

describe('Google calendars', () => {
  it('lists the account’s calendars', async () => {
    expect(await gcal.calendars(account)).toEqual([
      { remote: 'me@gmail.com', name: 'Mine', color: '#9fe1e7', writable: true, main: true },
      { remote: 'en.german#holiday@group.v.calendar.google.com', name: 'Holidays in Germany', color: '#16a765', writable: false, main: false },
    ])
    expect(asked[0].auth).toBe('Bearer token')
  })

  it('shows every page of events the first time', async () => {
    await calendars.refreshNow()
    expect(sources.list().map((c) => [c.name, c.source, c.color])).toEqual([
      ['Holidays in Germany', 'g1', '#16a765'],
      ['Mine', 'g1', '#9fe1e7'],
    ])
    expect(asked.filter((a) => a.path.includes('/events')).map((a) => a.params.pageToken ?? 'first')).toEqual(['first', 'page-2', 'first', 'page-2'])
    expect(summaries()).toEqual(['Standup', 'Lunch; with Lena, Jonas', 'Trip', 'Standup, later', 'Standup'])
    const found = calendars.between(soon - HOUR, soon + 30 * 24 * HOUR)
    expect(found.find((o) => o.summary === 'Standup, later').start).toBe(iso(soon + 7 * 24 * HOUR + 2 * HOUR))
    expect(found.find((o) => o.summary === 'Lunch; with Lena, Jonas')).toMatchObject({ busy: false, location: 'Café Rosa' })
    expect(found.find((o) => o.summary === 'Trip')).toMatchObject({ allDay: true, start: day(soon + 2 * 24 * HOUR) })
    expect(found[0]).toMatchObject({ answer: 'tentative', repeats: true })
    expect(reading.event(found[0].id)).toMatchObject({ meeting: 'https://meet.google.com/abc-defg-hij', organizer: { name: 'Anna', address: 'anna@example.com' } })
  })

  it('keeps a repeating event at its time in its own zone', async () => {
    events['me@gmail.com'] = [{ ...standup, recurrence: ['RRULE:FREQ=WEEKLY'], start: { dateTime: '2026-10-19T10:00:00+02:00', timeZone: 'Europe/Berlin' }, end: { dateTime: '2026-10-19T10:15:00+02:00', timeZone: 'Europe/Berlin' } }]
    await calendars.refreshNow()
    expect(calendars.between(Date.parse('2026-10-18'), Date.parse('2026-11-01')).map((o) => o.start)).toEqual(['2026-10-19T08:00:00.000Z', '2026-10-26T09:00:00.000Z'])
  })

  it('keeps the zones Google gives an event that does not repeat', async () => {
    const flight = { id: 'tp350', iCalUID: 'tp350@google.com', status: 'confirmed', summary: 'Flight to Lisbon (TP 350)', start: { dateTime: iso(soon), timeZone: 'Europe/Berlin' }, end: { dateTime: iso(soon + 11 * HOUR), timeZone: 'Asia/Tokyo' } }
    events['me@gmail.com'] = [flight, lunch]
    await calendars.refreshNow()
    const [shown, plain] = calendars.between(soon - HOUR, soon + 12 * HOUR).map((o) => reading.event(o.id))
    expect(shown).toMatchObject({ start: iso(soon), end: iso(soon + 11 * HOUR), timeZone: 'Europe/Berlin', endTimeZone: 'Asia/Tokyo' })
    expect(plain).toMatchObject({ start: iso(soon + 3 * HOUR), timeZone: null, endTimeZone: null })
  })

  it('takes in what changed since its sync token', async () => {
    await calendars.refreshNow()
    const renamed = { ...moved, id: 'standup_4', summary: 'Standup, short', originalStartTime: { dateTime: iso(soon + 21 * 24 * HOUR), timeZone: 'UTC' }, start: { dateTime: iso(soon + 21 * 24 * HOUR) }, end: { dateTime: iso(soon + 21 * 24 * HOUR + HOUR / 12) } }
    changes['sync-1@me@gmail.com'] = [renamed, { id: 'lunch', status: 'cancelled' }]
    expect(await calendars.refreshNow('g1')).toBe(true)
    expect(asked.some((a) => a.params.syncToken === 'sync-1@me@gmail.com')).toBe(true)
    expect(summaries()).toEqual(['Standup', 'Trip', 'Standup, later', 'Standup, short'])
    changes['sync-1@me@gmail.com+'] = [{ id: 'standup', status: 'cancelled' }]
    await calendars.refreshNow('g1')
    expect(summaries()).toEqual(['Trip'])
  })

  it('puts changed occurrences back to the rule when Google lists them by ID alone', async () => {
    const week = 7 * 24 * HOUR
    const instance = (ms) => `standup_${iso(ms).replace(/[-:]/g, '').replace('.000', '')}`
    events['me@gmail.com'] = [standup, { ...moved, id: instance(soon + week) }, { ...cancelled, id: instance(soon + 2 * week) }]
    await calendars.refreshNow()
    expect(summaries()).toEqual(['Standup', 'Standup, later', 'Standup'])
    const later = { ...standup, start: { dateTime: iso(soon + HOUR), timeZone: 'UTC' }, end: { dateTime: iso(soon + 1.25 * HOUR), timeZone: 'UTC' } }
    changes['sync-1@me@gmail.com'] = [later, { id: instance(soon + week), status: 'cancelled' }, { id: instance(soon + 2 * week), status: 'cancelled' }]
    await calendars.refreshNow('g1')
    expect(summaries()).toEqual(['Standup', 'Standup', 'Standup', 'Standup'])
    changes['sync-1@me@gmail.com+'] = [standup]
    await calendars.refreshNow('g1')
    expect(summaries()).toEqual(['Standup', 'Standup', 'Standup', 'Standup'])
  })

  it('leaves out an occurrence cancelled without its event’s UID', async () => {
    const { iCalUID: _, ...bare } = cancelled
    events['me@gmail.com'] = [standup, bare]
    await calendars.refreshNow()
    expect(summaries()).toEqual(['Standup', 'Standup', 'Standup'])
    events['me@gmail.com'] = [standup]
    gone.add('sync-1@me@gmail.com')
    await calendars.refreshNow('g1')
    expect(summaries()).toHaveLength(4)
    changes['sync-1@me@gmail.com'] = [bare]
    gone.clear()
    await calendars.refreshNow('g1')
    expect(summaries()).toEqual(['Standup', 'Standup', 'Standup'])
  })

  it('shows the Drive files an event links to', async () => {
    events['me@gmail.com'] = [{ ...lunch, attachments: [{ fileUrl: 'https://drive.google.com/open?id=menu', title: 'Menu; "lunch"', mimeType: 'application/pdf', fileId: 'menu' }] }]
    await calendars.refreshNow()
    const [found] = calendars.between(soon - HOUR, soon + 30 * 24 * HOUR)
    expect(reading.event(found.id).files).toEqual([{ name: "Menu; 'lunch'", url: 'https://drive.google.com/open?id=menu', type: 'application/pdf' }])
  })

  it('leaves out the note Google gives other apps', async () => {
    const note = 'To see detailed information for automatically created events like this one, use the official Google Calendar app. https://g.co/calendar\n\nThis event was created from an email that you received in Gmail. https://mail.google.com/mail?extsrc=cal&plid=ACUX6DM'
    events['me@gmail.com'] = [{ ...lunch, id: 'flight', iCalUID: 'flight@google.com', eventType: 'fromGmail', summary: 'Flight to Lisbon', description: note }]
    await calendars.refreshNow()
    const [found] = calendars.between(soon - HOUR, soon + 30 * 24 * HOUR)
    expect(reading.event(found.id)).toMatchObject({ summary: 'Flight to Lisbon', location: 'Café Rosa', description: '', fromGmail: true, mine: true })
  })

  it('tells an unchanged event made from a mail that Gmail made again', async () => {
    const flight = { ...lunch, summary: 'Flight to Oslo (SK 926)', source: { title: 'Your trip', url: 'https://mail.google.com/mail/#search/rfc822msgid:trip%40example.com' } }
    const made = (id, updated) => ({ ...flight, id, iCalUID: `${id}@google.com`, created: '2026-11-09T10:00:00.000Z', updated })
    const later = { start: { dateTime: iso(soon + 27 * HOUR) }, end: { dateTime: iso(soon + 28 * HOUR) } }
    events['me@gmail.com'] = [
      made('ours', '2026-11-09T10:00:00.500Z'),
      made('edited', '2026-11-20T08:00:00.000Z'),
      { ...made('next-day', '2026-11-09T10:00:00.000Z'), ...later },
      { ...flight, id: 'gmails', iCalUID: 'gmails@google.com', eventType: 'fromGmail', source: undefined },
    ]
    await calendars.refreshNow()
    expect(links.replacedByGmail(soon - HOUR).map((id) => copy.fromId(id)?.uid)).toEqual(['ours@google.com'])
  })

  it('leaves out the birthdays Google makes of the contacts', async () => {
    events['me@gmail.com'] = [lunch, { ...lunch, id: 'bday', iCalUID: 'bday@google.com', eventType: 'birthday', summary: 'Anna Weber', birthdayProperties: { contact: 'people/c1', type: 'birthday' } }]
    await calendars.refreshNow()
    expect(calendars.between(soon - HOUR, soon + 30 * 24 * HOUR).map((o) => o.summary)).toEqual([lunch.summary])
  })

  it('shows the color Google gives an event', async () => {
    events['me@gmail.com'] = [{ ...lunch, colorId: '11' }, trip]
    await calendars.refreshNow()
    expect(calendars.between(soon - HOUR, soon + 30 * 24 * HOUR).map((o) => [o.summary, o.color])).toEqual([
      [lunch.summary, 'red'],
      ['Trip', null],
    ])
  })

  it('sets and takes off an event’s color', async () => {
    events['me@gmail.com'] = [lunch]
    await calendars.refreshNow()
    const [found] = calendars.between(soon - HOUR, soon + 30 * 24 * HOUR)
    expect((await writing.colorsOf(found.calendar))[1]).toEqual({ id: '2', color: 'mediumseagreen', name: 'Sage' })
    await (await writing.change(found.id, { color: { id: '2', color: 'mediumseagreen' } })).done
    expect(written.at(-1)).toMatchObject({ method: 'PATCH', path: '/calendars/me@gmail.com/events/lunch', body: { colorId: '2' } })
    expect(calendars.between(soon - HOUR, soon + 30 * 24 * HOUR)[0].color).toBe('mediumseagreen')
    await (await writing.change(found.id, { color: null })).done
    expect(written.at(-1).body).toEqual({ colorId: null })
  })

  it('colors invitations and events Gmail made', async () => {
    events['me@gmail.com'] = [
      { ...lunch, organizer: standup.organizer, attendees: standup.attendees },
      { ...trip, eventType: 'fromGmail', organizer: { email: 'me@gmail.com', self: true } },
    ]
    await calendars.refreshNow()
    for (const found of calendars.between(soon - HOUR, soon + 30 * 24 * HOUR)) await (await writing.change(found.id, { color: { id: '5', color: 'goldenrod' } })).done
    expect(written.map((w) => w.body)).toEqual([{ colorId: '5' }, { colorId: '5' }])
  })

  it('changes only the reminders of an event Gmail made', async () => {
    events['me@gmail.com'] = [{ ...lunch, id: 'flight', iCalUID: 'flight@google.com', eventType: 'fromGmail', summary: 'Flight to Lisbon', organizer: { email: 'me@gmail.com', self: true } }]
    await calendars.refreshNow()
    const [found] = calendars.between(soon - HOUR, soon + 30 * 24 * HOUR)
    await expect(writing.change(found.id, { summary: 'Flight to Porto' })).rejects.toThrow('Gmail made this event, so only its reminders can change. Edit it to make it your own.')
    await expect(writing.change(found.id, { reminders: [60] })).resolves.toBeTruthy()
  })

  it('changes only an invitation’s reminders', async () => {
    events['me@gmail.com'] = [{ ...lunch, organizer: standup.organizer, attendees: standup.attendees }]
    await calendars.refreshNow()
    const [found] = calendars.between(soon - HOUR, soon + 30 * 24 * HOUR)
    expect(reading.event(found.id)).toMatchObject({ mine: false, guestsCanModify: false })
    await expect(writing.change(found.id, { summary: 'Lunch, later' })).rejects.toThrow('Only its organizer can change more than its reminders.')
    await (await writing.change(found.id, { reminders: [30] })).done
    expect(written.at(-1)).toMatchObject({ method: 'PATCH', path: '/calendars/me@gmail.com/events/lunch', body: { reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 30 }] } } })
  })

  it('changes an invitation whose organizer lets guests change it, but not its guests', async () => {
    events['me@gmail.com'] = [{ ...lunch, organizer: standup.organizer, attendees: standup.attendees, guestsCanModify: true }]
    await calendars.refreshNow()
    const [found] = calendars.between(soon - HOUR, soon + 30 * 24 * HOUR)
    expect(reading.event(found.id)).toMatchObject({ mine: false, guestsCanModify: true })
    await (await writing.change(found.id, { summary: 'Lunch, later' })).done
    expect(written.at(-1)).toMatchObject({ method: 'PATCH', body: { summary: 'Lunch, later' } })
    await expect(writing.change(found.id, { guests: [{ name: 'Ben', address: 'ben@example.com' }] })).rejects.toThrow('Only its organizer can change more than its reminders.')
  })

  it('starts again when Google has forgotten its token', async () => {
    await calendars.refreshNow()
    gone.add('sync-1@me@gmail.com')
    events['me@gmail.com'] = [trip]
    await calendars.refreshNow('g1')
    expect(summaries()).toEqual(['Trip'])
  })

  it('asks for another sign-in when calendars are not allowed', async () => {
    oauth.hasScope.mockResolvedValueOnce(true).mockResolvedValueOnce(false)
    await expect(gcal.checkAccess(account)).rejects.toMatchObject({ access: 'google', message: 'Sign in again to let Dispatch read this account’s calendars.' })
  })

  it('tells when guests are busy', async () => {
    freeBusy = {
      'anna@example.com': { busy: [{ start: iso(soon), end: iso(soon + HOUR) }] },
      'stranger@example.org': { errors: [{ domain: 'global', reason: 'notFound' }], busy: [] },
    }
    expect(await gcal.busy(account, ['anna@example.com', 'stranger@example.org', 'nobody@example.net'], iso(soon), iso(soon + 24 * HOUR))).toEqual({
      'anna@example.com': [{ start: iso(soon), end: iso(soon + HOUR) }],
      'stranger@example.org': null,
      'nobody@example.net': null,
    })
    expect(written.at(-1).body).toEqual({ timeMin: iso(soon), timeMax: iso(soon + 24 * HOUR), items: [{ id: 'anna@example.com' }, { id: 'stranger@example.org' }, { id: 'nobody@example.net' }] })
  })

  it('finds the busy times of a guest written with capitals', async () => {
    freeBusy = { 'anna@example.com': { busy: [{ start: iso(soon), end: iso(soon + HOUR) }] } }
    expect(await gcal.busy(account, ['Anna@Example.com'], iso(soon), iso(soon + 24 * HOUR))).toEqual({ 'Anna@Example.com': [{ start: iso(soon), end: iso(soon + HOUR) }] })
  })

  it('asks for another sign-in to see when guests are free', async () => {
    oauth.hasScope.mockResolvedValueOnce(false)
    await expect(gcal.busy(account, ['anna@example.com'], iso(soon), iso(soon + HOUR))).rejects.toMatchObject({ access: 'google', permission: 'free-busy' })
  })

  it('finds the times the user and the guests are all free', async () => {
    await calendars.refreshNow()
    const [mine] = sources.list()
    freeBusy = { 'anna@example.com': { busy: [{ start: iso(soon + HOUR / 4), end: iso(soon + 1.25 * HOUR) }] } }
    updateSettings({ booking: { settings: { hours: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, [['00:00', '24:00']]])) } } })
    const found = await freebusy.freeBusy({ calendar: mine.id, guests: ['anna@example.com'], start: iso(soon), end: iso(soon + HOUR) }, soon - HOUR)
    expect(found.you).toContainEqual({ start: iso(soon), end: iso(soon + HOUR / 4), allDay: false })
    expect(found.guests).toEqual({ 'anna@example.com': [{ start: iso(soon + HOUR / 4), end: iso(soon + 1.25 * HOUR) }] })
    const starts = found.free.map((f) => f.start)
    expect(starts).not.toContain(iso(soon))
    expect(starts).not.toContain(iso(soon + HOUR / 2))
    expect(starts).toContain(iso(soon + 1.5 * HOUR))
  })

  it('leaves Google accounts whose calendars are not shown alone', async () => {
    saveAccount({ ...account, calendar: null })
    await calendars.refreshNow()
    expect(sources.list()).toEqual([])
    expect(asked).toEqual([])
  })
})

describe('writing to Google calendars', () => {
  const calendar = { remote: 'me@gmail.com' }

  describe('in a secondary calendar, which organizes its own events', () => {
    const plan = 'plan@group.calendar.google.com'
    const inPlan = (event) => ({ ...lunch, organizer: { email: plan, displayName: 'Plan', self: true }, ...event })
    const me = { creator: { email: 'me@gmail.com' } }
    const anna = { creator: { email: 'anna@example.com' } }
    const guests = { attendees: [{ email: 'anna@example.com', responseStatus: 'accepted' }] }
    const settingsEvent = { summary: 'Settings', description: 'dispatch-plan-settings v1 plan=a-plan changed=2026-01-01T00:00:00.000Z batches=09:00' }
    const fetched = async (event) => {
      list = [{ id: plan, summary: 'Plan', accessRole: 'writer' }]
      events[plan] = [inPlan(event)]
      await calendars.refreshNow()
      const calendar = sources.list().find((c) => c.name === 'Plan').id
      return copy.idOf({ calendar, href: 'lunch', uid: 'lunch@google.com', key: lunch.start.dateTime })
    }

    it.each([['without guests', {}], ['with guests', guests]])('changes an event one made, %s', async (_what, more) => {
      const id = await fetched({ ...me, ...more })
      expect(reading.event(id)).toMatchObject({ mine: true, organizer: { address: plan } })
      await (await writing.change(id, { summary: 'Lunch, later' })).done
      expect(written.at(-1)).toMatchObject({ method: 'PATCH', body: { summary: 'Lunch, later' } })
    })

    it.each([['someone else made', anna], ['Google names no one for', {}]])('neither changes nor plans an event %s', async (_what, by) => {
      const id = await fetched(by)
      updateSettings({ planCalendar: copy.fromId(id).calendar })
      const [shown] = withTodos(calendars.between(soon - HOUR, soon + 30 * 24 * HOUR))
      expect(shown).toMatchObject({ mine: false, reschedulable: false })
      expect(shown.todo).toBeFalsy()
      await expect(writing.change(id, { summary: 'Lunch, later' })).rejects.toThrow('Only its organizer can change more than its reminders.')
    })

    it.each([['oneself', me], ['someone else', anna], ['no one named', {}]])('changes and removes the plan’s settings made by %s', async (_whose, by) => {
      const id = await fetched({ ...settingsEvent, ...by })
      await (await writing.change(id, { summary: 'Plan settings' })).done
      expect(written.at(-1)).toMatchObject({ method: 'PATCH', body: { summary: 'Plan settings' } })
      await (await writing.remove(id)).done
      expect(written.at(-1)).toMatchObject({ method: 'DELETE' })
    })
  })

  it('makes an event that leaves its day free', async () => {
    await gcal.create(account, calendar, { summary: 'Settings', start: '2026-11-03', end: '2026-11-04', allDay: true, free: true })
    expect(written[0].body).toMatchObject({ start: { date: '2026-11-03' }, end: { date: '2026-11-04' }, transparency: 'transparent' })
  })

  it('makes an event with its guests, reminder and a Meet link', async () => {
    await gcal.create(account, calendar, { summary: 'Lunch', location: 'Café Rosa', start: iso(soon), end: iso(soon + HOUR), timeZone: 'Europe/Berlin', guests: [{ name: 'Anna', address: 'anna@example.com' }, { name: '', address: 'me@gmail.com' }], reminders: [15], meeting: true })
    const [made] = written
    expect(made).toMatchObject({ method: 'POST', path: '/calendars/me@gmail.com/events', params: { sendUpdates: 'all', conferenceDataVersion: '1' } })
    expect(made.body).toMatchObject({
      summary: 'Lunch',
      location: 'Café Rosa',
      start: { dateTime: iso(soon), timeZone: 'Europe/Berlin' },
      end: { dateTime: iso(soon + HOUR), timeZone: 'Europe/Berlin' },
      attendees: [{ email: 'anna@example.com', displayName: 'Anna' }],
      reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 15 }] },
      conferenceData: { createRequest: { conferenceSolutionKey: { type: 'hangoutsMeet' } } },
    })
  })

  it('moves an event into another calendar without telling its guests', async () => {
    await gcal.move(account, calendar, { href: 'lunch' }, { remote: 'team@group.calendar.google.com' })
    expect(written).toEqual([{ method: 'POST', path: '/calendars/me@gmail.com/events/lunch/move', params: { destination: 'team@group.calendar.google.com', sendUpdates: 'none' }, body: null }])
  })

  it('links an event to the mail it was made from', async () => {
    await gcal.create(account, calendar, { summary: 'Flight to Lisbon', start: iso(soon), end: iso(soon + HOUR), mail: { messageId: '<hbrwdk/1@qatar.com>', subject: 'Your booking' } })
    const source = { title: 'Your booking', url: 'https://mail.google.com/mail/#search/rfc822msgid:hbrwdk%2F1%40qatar.com' }
    expect(written[0].body.source).toEqual(source)
    events['me@gmail.com'] = [{ ...lunch, source }]
    await calendars.refreshNow()
    const [found] = calendars.between(soon - HOUR, soon + 30 * 24 * HOUR)
    expect(reading.event(found.id).mail).toBe('<hbrwdk/1@qatar.com>')
  })

  it('links an event to files on Drive and the web', async () => {
    const files = [
      { name: 'Agenda.pdf', url: 'https://drive.google.com/file/d/agenda/view', type: 'application/pdf' },
      { name: 'Plan.docx', url: 'https://contoso.sharepoint.com/:w:/g/plan', type: null },
    ]
    await gcal.create(account, calendar, { summary: 'Review', start: iso(soon), end: iso(soon + HOUR), files })
    expect(written[0].params).toMatchObject({ supportsAttachments: 'true' })
    expect(written[0].body.attachments).toEqual([
      { fileUrl: 'https://drive.google.com/file/d/agenda/view', title: 'Agenda.pdf', mimeType: 'application/pdf' },
      { fileUrl: 'https://contoso.sharepoint.com/:w:/g/plan', title: 'Plan.docx' },
    ])
    await gcal.update(account, calendar, { href: 'lunch' }, { files: [] })
    expect(written[1]).toMatchObject({ method: 'PATCH', params: { supportsAttachments: 'true' }, body: { attachments: [] } })
  })

  it('says Google could not be reached as the network does', async () => {
    const closed = createServer()
    await new Promise((resolve) => closed.listen(0, '127.0.0.1', resolve))
    googleAt(`http://127.0.0.1:${closed.address().port}`)
    await new Promise((resolve) => closed.close(resolve))
    try {
      const error = await gcal.create(account, calendar, { summary: 'Lunch', start: iso(soon), end: iso(soon + HOUR) }).catch((e) => e)
      expect(error.message).toBe('Couldn’t reach Google Calendar.')
      expect(unreachable(error)).toBe(true)
    } finally {
      googleAt(`http://127.0.0.1:${server.address().port}`)
    }
  })

  it('ends an event on another zone’s clock where the draft gives one', async () => {
    await gcal.create(account, calendar, { summary: 'Flight to Hong Kong (QR 306)', start: iso(soon), end: iso(soon + 8 * HOUR), timeZone: 'Asia/Qatar', endTimeZone: 'Asia/Hong_Kong' })
    expect(written[0].body).toMatchObject({ start: { dateTime: iso(soon), timeZone: 'Asia/Qatar' }, end: { dateTime: iso(soon + 8 * HOUR), timeZone: 'Asia/Hong_Kong' } })
  })

  it('changes one occurrence by its instance’s ID', async () => {
    const key = iso(soon + 7 * 24 * HOUR)
    const resource = { href: 'standup', key, was: { start: key, end: iso(soon + 7 * 24 * HOUR + HOUR / 4) }, repeats: true }
    await gcal.update(account, calendar, resource, { summary: 'Once' }, { which: 'one' })
    expect(written[0]).toMatchObject({ method: 'PATCH', path: `/calendars/me@gmail.com/events/standup_${new Date(key).toISOString().replace(/[-:]/g, '').replace('.000', '')}`, body: { summary: 'Once' } })
    await gcal.update(account, calendar, resource, { start: iso(soon + 7 * 24 * HOUR + HOUR), end: iso(soon + 7 * 24 * HOUR + 2 * HOUR), allDay: false }, { which: 'all' })
    expect(written[1]).toMatchObject({ method: 'PATCH', path: '/calendars/me@gmail.com/events/standup', body: { start: { dateTime: iso(soon + HOUR), timeZone: 'UTC' }, end: { dateTime: iso(soon + 2 * HOUR), timeZone: 'UTC' } } })
  })

  it('makes an event given no zone in this machine’s', async () => {
    await gcal.create(account, calendar, { summary: 'Dentist', start: iso(soon), end: iso(soon + HOUR), allDay: false })
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone
    expect(written[0].body).toMatchObject({ start: { dateTime: iso(soon), timeZone: here }, end: { dateTime: iso(soon + HOUR), timeZone: here } })
  })

  it('makes an event repeat and changes how it repeats', async () => {
    await gcal.create(account, calendar, { summary: 'Yoga', start: iso(soon), end: iso(soon + HOUR), allDay: false, repeat: 'FREQ=WEEKLY;COUNT=3' })
    expect(written[0].body).toMatchObject({ recurrence: ['RRULE:FREQ=WEEKLY;COUNT=3'], start: { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone } })
    events['me@gmail.com'] = [{ ...standup, recurrence: ['RRULE:FREQ=WEEKLY;COUNT=4', 'EXDATE:20300101T000000Z'] }]
    const key = iso(soon + 7 * 24 * HOUR)
    await gcal.update(account, calendar, { href: 'standup', key, was: { start: key, end: key }, repeats: true }, { repeat: 'FREQ=DAILY' }, { which: 'all' })
    expect(written[1]).toMatchObject({ method: 'PATCH', path: '/calendars/me@gmail.com/events/standup', body: { recurrence: ['RRULE:FREQ=DAILY', 'EXDATE:20300101T000000Z'] } })
    await gcal.update(account, calendar, { href: 'standup', key, was: { start: key, end: key }, repeats: true }, { summary: 'Once', repeat: null }, { which: 'one' })
    expect(written[2].body).toEqual({ summary: 'Once' })
  })

  it('keeps each guest’s answer when the guests change', async () => {
    events['me@gmail.com'] = [{ ...lunch, organizer: { email: 'me@gmail.com', self: true }, attendees: [{ email: 'me@gmail.com', organizer: true, self: true, responseStatus: 'accepted' }, { email: 'anna@example.com', displayName: 'Anna', responseStatus: 'accepted' }] }]
    const guests = [{ name: 'Anna', address: 'anna@example.com' }, { name: 'Ben', address: 'ben@example.com' }, { name: 'Me', address: 'me@gmail.com' }]
    await gcal.update(account, calendar, { href: 'lunch' }, { guests })
    expect(written.at(-1).body.attendees).toEqual([
      { email: 'me@gmail.com', responseStatus: 'accepted' },
      { email: 'anna@example.com', displayName: 'Anna', responseStatus: 'accepted' },
      { email: 'ben@example.com', displayName: 'Ben' },
    ])
    await gcal.update(account, calendar, { href: 'lunch' }, { guests: [] })
    expect(written.at(-1).body.attendees).toEqual([])
  })

  it('keeps the guests’ answers in the event that takes over from an occurrence on', async () => {
    const stamp = (ms) => iso(ms).replace(/[-:]/g, '').replace('.000', '')
    const ics = crlf(['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:standup@google.com', `DTSTART:${stamp(soon)}`, `DTEND:${stamp(soon + HOUR / 4)}`, 'RRULE:FREQ=WEEKLY;COUNT=4', 'END:VEVENT', 'END:VCALENDAR'])
    const key = iso(soon + 14 * 24 * HOUR)
    const resource = { href: 'standup', key, was: { start: key, end: iso(soon + 14 * 24 * HOUR + HOUR / 4) }, repeats: true, ics }
    await gcal.update(account, calendar, resource, { guests: [{ name: 'Anna', address: 'anna@example.com' }, { name: 'Ben', address: 'ben@example.com' }] }, { which: 'following' })
    expect(written[0]).toMatchObject({ method: 'POST', body: { attendees: [{ email: 'me@gmail.com', responseStatus: 'tentative' }, { email: 'anna@example.com', responseStatus: 'accepted' }, { email: 'ben@example.com' }] } })
  })

  it('changes an occurrence and those after it as Google does', async () => {
    const stamp = (ms) => iso(ms).replace(/[-:]/g, '').replace('.000', '')
    const ics = crlf(['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:standup@google.com', `DTSTART:${stamp(soon)}`, `DTEND:${stamp(soon + HOUR / 4)}`, 'RRULE:FREQ=WEEKLY;COUNT=4', 'END:VEVENT', 'END:VCALENDAR'])
    const key = iso(soon + 14 * 24 * HOUR)
    const resource = { href: 'standup', key, was: { start: key, end: iso(soon + 14 * 24 * HOUR + HOUR / 4) }, repeats: true, ics }
    await gcal.update(account, calendar, resource, { summary: 'Standup, later', start: iso(soon + 14 * 24 * HOUR + HOUR), end: iso(soon + 14 * 24 * HOUR + 2 * HOUR), allDay: false }, { which: 'following' })
    expect(written[0]).toMatchObject({
      method: 'POST',
      path: '/calendars/me@gmail.com/events',
      body: { summary: 'Standup, later', start: { dateTime: iso(soon + 14 * 24 * HOUR + HOUR), timeZone: 'UTC' }, recurrence: ['RRULE:FREQ=WEEKLY;COUNT=2'], attendees: [{ email: 'anna@example.com' }, { email: 'me@gmail.com' }] },
    })
    const dayBefore = stamp(Math.floor((soon + 14 * 24 * HOUR) / (24 * HOUR)) * 24 * HOUR - 1000)
    expect(written[1]).toMatchObject({ method: 'PATCH', path: '/calendars/me@gmail.com/events/standup', params: { sendUpdates: 'all' }, body: { recurrence: [`RRULE:FREQ=WEEKLY;UNTIL=${dayBefore}`] } })
    await gcal.remove(account, calendar, resource, { which: 'following' })
    expect(written[2]).toMatchObject({ method: 'PATCH', body: { recurrence: [`RRULE:FREQ=WEEKLY;UNTIL=${dayBefore}`] } })
    await gcal.remove(account, calendar, { ...resource, key: iso(soon) }, { which: 'following' })
    expect(written[3]).toMatchObject({ method: 'DELETE', path: '/calendars/me@gmail.com/events/standup' })
  })

  it('leaves an event whole when changing an occurrence and those after it fails', async () => {
    const stamp = (ms) => iso(ms).replace(/[-:]/g, '').replace('.000', '')
    const ics = crlf(['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:standup@google.com', `DTSTART:${stamp(soon)}`, `DTEND:${stamp(soon + HOUR / 4)}`, 'RRULE:FREQ=WEEKLY;COUNT=4', 'END:VEVENT', 'END:VCALENDAR'])
    const key = iso(soon + 14 * 24 * HOUR)
    const resource = { href: 'standup', key, was: { start: key, end: iso(soon + 14 * 24 * HOUR + HOUR / 4) }, repeats: true, ics }
    failing = 'POST'
    await expect(gcal.update(account, calendar, resource, { summary: 'Standup, later' }, { which: 'following' })).rejects.toThrow('Backend Error')
    expect(written.map((w) => w.method)).toEqual(['POST'])
    failing = 'PATCH'
    written = []
    await expect(gcal.update(account, calendar, resource, { summary: 'Standup, later' }, { which: 'following' })).rejects.toThrow('Backend Error')
    expect(written.map((w) => `${w.method} ${w.path}`)).toEqual(['POST /calendars/me@gmail.com/events', 'PATCH /calendars/me@gmail.com/events/standup', 'DELETE /calendars/me@gmail.com/events/made'])
  })

  it('leaves a change Google says came too fast to be tried again later', async () => {
    const stamp = (ms) => iso(ms).replace(/[-:]/g, '').replace('.000', '')
    const ics = crlf(['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:standup@google.com', `DTSTART:${stamp(soon)}`, `DTEND:${stamp(soon + HOUR / 4)}`, 'RRULE:FREQ=WEEKLY;COUNT=4', 'END:VEVENT', 'END:VCALENDAR'])
    const key = iso(soon + 14 * 24 * HOUR)
    const resource = { href: 'standup', key, was: { start: key, end: iso(soon + 14 * 24 * HOUR + HOUR / 4) }, repeats: true, ics }
    refusing = [{ method: 'PATCH', status: 403, reason: 'rateLimitExceeded' }]
    const error = await gcal.update(account, calendar, resource, { summary: 'Standup, later' }, { which: 'following' }).catch((e) => e)
    expect(refusedForNow(error)).toBe(true)
    expect(written.map((w) => w.method)).toEqual(['POST', 'PATCH', 'DELETE'])
  })

  it('moves the weekdays the rule picks when the series moves to another day', async () => {
    events['me@gmail.com'] = [{ ...standup, id: 'review', recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=4', 'EXDATE;TZID=Europe/Berlin:20261102T100000'], start: { dateTime: '2026-10-26T10:00:00+01:00', timeZone: 'Europe/Berlin' }, end: { dateTime: '2026-10-26T11:00:00+01:00', timeZone: 'Europe/Berlin' } }]
    const resource = { href: 'review', key: '2026-11-09T09:00:00.000Z', was: { start: '2026-11-09T09:00:00.000Z', end: '2026-11-09T10:00:00.000Z' }, repeats: true }
    await gcal.update(account, calendar, resource, { start: '2026-11-10T09:00:00.000Z', end: '2026-11-10T10:00:00.000Z', allDay: false }, { which: 'all' })
    expect(written[0].body).toMatchObject({ start: { dateTime: '2026-10-27T09:00:00.000Z', timeZone: 'Europe/Berlin' }, recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=TU;COUNT=4', 'EXDATE;TZID=Europe/Berlin:20261103T100000'] })
    await gcal.update(account, calendar, resource, { start: '2026-11-09T11:00:00.000Z', end: '2026-11-09T12:00:00.000Z', allDay: false }, { which: 'all' })
    expect(written[1].body.recurrence).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=4', 'EXDATE;TZID=Europe/Berlin:20261102T120000'])
    events['me@gmail.com'][0].recurrence = ['RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=4', 'EXDATE:20261102T090000Z,20261109T090000Z']
    await gcal.update(account, calendar, resource, { start: '2026-11-11T09:00:00.000Z', end: '2026-11-11T10:00:00.000Z', allDay: false }, { which: 'all' })
    expect(written[2].body.recurrence).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=WE;COUNT=4', 'EXDATE:20261104T090000Z,20261111T090000Z'])
    events['me@gmail.com'] = [{ ...standup, id: 'review', recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO', 'EXDATE;VALUE=DATE:20261102'], start: { date: '2026-10-26' }, end: { date: '2026-10-27' } }]
    await gcal.update(account, calendar, { href: 'review', key: '2026-11-09', was: { start: '2026-11-09', end: '2026-11-10' }, repeats: true }, { start: '2026-11-12', end: '2026-11-13', allDay: true }, { which: 'all' })
    expect(written[3].body.recurrence).toEqual(['RRULE:FREQ=WEEKLY;BYDAY=TH', 'EXDATE;VALUE=DATE:20261105'])
  })

  it('moves a series a day on across the clock change', async () => {
    events['me@gmail.com'] = [{ ...standup, id: 'run', recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=SA', 'EXDATE:20261017T080000Z'], start: { dateTime: '2026-10-03T10:00:00+02:00', timeZone: 'Europe/Berlin' }, end: { dateTime: '2026-10-03T11:00:00+02:00', timeZone: 'Europe/Berlin' } }]
    const resource = { href: 'run', key: '2026-10-24T08:00:00.000Z', was: { start: '2026-10-24T08:00:00.000Z', end: '2026-10-24T09:00:00.000Z' }, repeats: true }
    await gcal.update(account, calendar, resource, { start: '2026-10-25T09:00:00.000Z', end: '2026-10-25T10:00:00.000Z', allDay: false, timeZone: 'Europe/Berlin' }, { which: 'all' })
    expect(written[0].body).toMatchObject({ start: { dateTime: '2026-10-04T08:00:00.000Z', timeZone: 'Europe/Berlin' }, end: { dateTime: '2026-10-04T09:00:00.000Z' }, recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=SU', 'EXDATE:20261018T080000Z'] })
  })

  it('repeats a series by the rule given as it moves', async () => {
    const key = iso(soon + 7 * 24 * HOUR)
    const resource = { href: 'standup', key, was: { start: key, end: iso(soon + 7 * 24 * HOUR + HOUR / 4) }, repeats: true }
    const later = { start: iso(soon + 8 * 24 * HOUR), end: iso(soon + 8 * 24 * HOUR + HOUR / 4), allDay: false }
    await gcal.update(account, calendar, resource, { ...later, repeat: 'FREQ=DAILY;COUNT=8' }, { which: 'all' })
    expect(written[0].body.recurrence).toEqual(['RRULE:FREQ=DAILY;COUNT=8'])
    await gcal.update(account, calendar, resource, { ...later, repeat: null }, { which: 'all' })
    expect(written[1].body.recurrence).toEqual([])
  })

  it('deletes an occurrence or the event', async () => {
    await gcal.remove(account, calendar, { href: 'lunch', key: iso(soon + 3 * HOUR), repeats: false }, { which: 'one' })
    expect(written[0]).toMatchObject({ method: 'DELETE', path: '/calendars/me@gmail.com/events/lunch', params: { sendUpdates: 'all' } })
    await gcal.respond(account, calendar, { href: 'standup' }, 'declined')
    expect(written[1]).toMatchObject({ method: 'PATCH', path: '/calendars/me@gmail.com/events/standup', body: { attendees: [{ email: 'anna@example.com', responseStatus: 'accepted' }, { email: 'me@gmail.com', responseStatus: 'declined', self: true }] } })
    await expect(gcal.respond(account, calendar, { href: 'lunch' }, 'accepted')).rejects.toThrow('not invited')
    await gcal.respond(account, calendar, { href: 'standup' }, 'tentative', { tell: false })
    expect(written.at(-1)).toMatchObject({ method: 'PATCH', params: { sendUpdates: 'none' } })
  })

  it('answers one occurrence alone, by its instance', async () => {
    const key = iso(soon + 7 * 24 * HOUR)
    const instance = `standup_${key.replace(/[-:]/g, '').replace(/\.\d{3}/, '')}`
    events['me@gmail.com'] = [...events['me@gmail.com'], { ...standup, id: instance }]
    await gcal.respond(account, calendar, { href: 'standup', key, repeats: true }, 'declined', { which: 'one' })
    expect(written.at(-1)).toMatchObject({ method: 'PATCH', path: `/calendars/me@gmail.com/events/${instance}` })
  })

  it('answers as the address invited', async () => {
    updateSettings({ identities: { g1: [{ name: 'Me at Work', email: 'me@work.example' }] } })
    events['me@gmail.com'] = [{ ...standup, id: 'aliased', attendees: [{ email: 'anna@example.com', responseStatus: 'accepted' }, { email: 'Me@Work.example', responseStatus: 'needsAction' }] }]
    try {
      await gcal.respond(account, calendar, { href: 'aliased' }, 'accepted')
      expect(written[0].body.attendees).toEqual([{ email: 'anna@example.com', responseStatus: 'accepted' }, { email: 'Me@Work.example', responseStatus: 'accepted' }])
    } finally {
      updateSettings({ identities: undefined })
    }
  })

  it('takes the guests whose invitation came back off an event without a word, and tells the others', async () => {
    const booked = (...emails) => ({ ...lunch, id: 'booked', organizer: { email: 'me@gmail.com', self: true }, attendees: [{ email: 'me@gmail.com', organizer: true, self: true }, ...emails.map((email) => ({ email }))] })
    events['me@gmail.com'] = [booked('Typo@test.com')]
    await gcal.remove(account, calendar, { href: 'booked', repeats: false }, { untold: ['typo@test.com'] })
    expect(written).toMatchObject([
      { method: 'PATCH', path: '/calendars/me@gmail.com/events/booked', params: { sendUpdates: 'none' }, body: { attendees: [{ email: 'me@gmail.com', organizer: true, self: true }] } },
      { method: 'DELETE', path: '/calendars/me@gmail.com/events/booked', params: { sendUpdates: 'none' } },
    ])
    written = []
    events['me@gmail.com'] = [booked('typo@test.com', 'bo@example.com')]
    await gcal.remove(account, calendar, { href: 'booked', repeats: false }, { untold: ['typo@test.com'] })
    expect(written.map((w) => [w.method, w.params.sendUpdates, w.body?.attendees?.map((a) => a.email)])).toEqual([
      ['PATCH', 'none', ['me@gmail.com', 'bo@example.com']],
      ['DELETE', 'all', undefined],
    ])
  })

  it('keeps the reminders Google cannot in Dispatch', async () => {
    await calendars.refreshNow()
    const shown = () => calendars.between(soon - HOUR, soon + 30 * 24 * HOUR).find((o) => o.summary === 'Trip')
    events['me@gmail.com'] = events['me@gmail.com'].map((e) => (e.id === 'trip' ? { ...e, reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 900 }] } } : e))
    changes['sync-1@me@gmail.com'] = events['me@gmail.com'].filter((e) => e.id === 'trip')
    await writing.change(shown().id, { reminders: [-540, 900] })
    await writing.settled()
    expect(written.find((w) => w.method === 'PATCH').body.reminders).toEqual({ useDefault: false, overrides: [{ method: 'popup', minutes: 900 }] })
    expect(reading.event(shown().id).reminders).toEqual([900, -540])
    const nine = new Date(`${shown().start}T09:00:00`).getTime()
    expect(calendars.due(nine - 1, nine).map((o) => o.summary)).toEqual(['Trip'])
    await writing.change(shown().id, { reminders: [900] })
    await writing.settled()
    expect(calendars.due(nine - 1, nine)).toEqual([])
  })

  it('keeps a repeating event’s own ETag', async () => {
    events['me@gmail.com'] = [{ ...standup, etag: '"standup-1"' }, { ...moved, etag: '"moved-1"' }]
    await calendars.refreshNow()
    expect(copy.data().prepare("SELECT etag FROM resources WHERE href = 'standup'").get().etag).toBe('"standup-1"')
    changes['sync-1@me@gmail.com'] = [{ ...moved, summary: 'Standup, much later', etag: '"moved-2"' }]
    await calendars.refreshNow('g1')
    expect(copy.data().prepare("SELECT etag FROM resources WHERE href = 'standup'").get().etag).toBe('"standup-1"')
  })

  it('changes and deletes an event only as it was fetched', async () => {
    const lunchAt = { href: 'lunch', key: iso(soon + 3 * HOUR), was: { start: iso(soon + 3 * HOUR), end: iso(soon + 4 * HOUR) }, repeats: false, etag: '"lunch-1"' }
    expect(await gcal.update(account, calendar, lunchAt, { summary: 'Lunch' })).toEqual({ etag: '"patched"' })
    await gcal.remove(account, calendar, lunchAt)
    expect(written.map((w) => [w.method, w.ifMatch])).toEqual([['PATCH', '"lunch-1"'], ['DELETE', '"lunch-1"']])
    written = []
    const key = iso(soon + 7 * 24 * HOUR)
    await gcal.update(account, calendar, { href: 'standup', key, was: { start: key, end: key }, repeats: true, etag: '"standup-1"' }, { summary: 'Once' }, { which: 'one' })
    expect(written[0].ifMatch).toBeUndefined()
    refusing = [{ method: 'PATCH', status: 412, reason: 'conditionNotMet' }]
    await expect(gcal.update(account, calendar, lunchAt, { summary: 'Lunch' })).rejects.toThrow('The event was changed elsewhere meanwhile. Try again once it has been fetched.')
  })

  it('answers an invitation as it was when read', async () => {
    events['me@gmail.com'] = [{ ...standup, etag: '"standup-2"' }]
    await gcal.respond(account, calendar, { href: 'standup' }, 'accepted')
    expect(written[0]).toMatchObject({ method: 'PATCH', ifMatch: '"standup-2"' })
  })

  it('takes back a change Google refused because the event changed elsewhere', async () => {
    events['me@gmail.com'] = [{ ...lunch, etag: '"lunch-1"' }]
    await calendars.refreshNow()
    const [found] = calendars.between(soon - HOUR, soon + 30 * 24 * HOUR)
    refusing = [{ method: 'PATCH', status: 412, reason: 'conditionNotMet' }]
    const { done } = await writing.change(found.id, { summary: 'Brunch' })
    await expect(done).rejects.toThrow('changed elsewhere')
    expect(written[0].ifMatch).toBe('"lunch-1"')
    await writing.settled()
    expect(calendars.between(soon - HOUR, soon + 30 * 24 * HOUR).map((o) => o.summary)).toEqual([lunch.summary])
  })

  it('keeps the reminders an event sets itself', async () => {
    events['me@gmail.com'] = [{ ...lunch, reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 30 }, { method: 'email', minutes: 60 }] } }, { ...trip, reminders: { useDefault: false } }]
    await calendars.refreshNow()
    const shown = calendars.between(soon - HOUR, soon + 30 * 24 * HOUR)
    expect(shown.map((o) => [o.summary, reading.event(o.id).reminders])).toEqual([
      ['Lunch; with Lena, Jonas', [30]],
      ['Trip', []],
    ])
  })
})
