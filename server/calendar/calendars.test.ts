import { mkdtempSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../../test/stand-in.ts'
import * as meetingmail from '../mail/meetingmail.ts'
import * as contacts from '../contacts/saved.ts'
import { noDetails } from '../contacts/details.ts'
import { calendarChoices, saveCalendarChoices } from './choices.ts'
import { saveAccount } from '../accounts/accounts.ts'
import { setSecret } from '../secrets.ts'
import { updateSettings } from '../settings.ts'
import * as calendars from './calendars.ts'
import * as inCalendar from '../bookings/inCalendar.ts'
import * as links from './links.ts'
import { writerOf } from './sources.ts'
import { keptBy } from './reminders.ts'
import { CalendarMail, invitationOf, meetingIn } from '../mail/invitations.ts'
import * as copy from './copy.ts'
import * as reach from '../net/reach.ts'
import * as reading from './reading.ts'
import * as sources from './sources.ts'
import * as writing from './writing.ts'

const exchange = { meetings: {} }
vi.mock('../mail/meetingmail.ts', { spy: true })
vi.mock('../contacts/saved.ts', { spy: true })
vi.mock('./copy.ts', { spy: true })

let pages
let asked
let base
const server = createServer((req, res) => {
  asked.push({ path: req.url, etag: req.headers['if-none-match'] })
  const page = pages[req.url]
  if (!page) return res.writeHead(404).end()
  if (page.etag && req.headers['if-none-match'] === page.etag) return res.writeHead(304).end()
  res.writeHead(page.status ?? 200, { 'content-type': 'text/calendar', ...(page.etag && { etag: page.etag }), ...page.headers })
  res.end(page.body)
})

server.keepAliveTimeout = 0
beforeAll(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}`
})
afterAll(() => (server.closeAllConnections(), server.close()))

let dir
beforeEach(() => {
  standIn(meetingmail, { meetingOf: async (account, id) => exchange.meetings[id] ?? null })
  pages = {}
  asked = []
  dir = mkdtempSync(join(tmpdir(), 'dispatch-calendars-'))
  saveCalendarChoices({ subscriptions: [], names: {}, colors: {}, hidden: [] })
  copy.open(dir)
})
afterEach(() => (copy.close(), vi.mocked(contacts.savedRecords).mockRestore()))

const crlf = (lines) => lines.join('\r\n') + '\r\n'
const ics = (events, head = ['X-WR-CALNAME:Team', 'X-APPLE-CALENDAR-COLOR:#1BADF8']) =>
  crlf([
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    ...head,
    ...events.flatMap((e) => ['BEGIN:VEVENT', ...e, 'END:VEVENT']),
    'END:VCALENDAR',
  ])
const now = Date.now()
const stamp = (ms) =>
  new Date(ms)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '')
const HOUR = 3600_000
const soon = Math.ceil(now / HOUR) * HOUR + 24 * HOUR
const standup = [
  'UID:standup',
  `DTSTART:${stamp(soon)}`,
  `DTEND:${stamp(soon + HOUR / 4)}`,
  'RRULE:FREQ=DAILY;COUNT=3',
  'SUMMARY:Standup',
]
const lunch = [
  'UID:lunch',
  `DTSTART:${stamp(soon + 3 * HOUR)}`,
  `DTEND:${stamp(soon + 4 * HOUR)}`,
  'SUMMARY:Lunch',
  'LOCATION:Café Rosa',
]
const summaries = (list) => list.map((o) => o.summary)

describe('the copy', () => {
  it('is made again from another version’s file', () => {
    const db = copy.data()
    db.exec(`INSERT INTO calendars (id, source, remote, name) VALUES ('old', 'subscription', '/old.ics', 'Old');
      INSERT INTO waiting (calendar, action) VALUES ('home', '{"kind":"create"}'); PRAGMA user_version = 7`)
    copy.close()
    copy.open(dir)
    expect(copy.data().prepare('SELECT count(*) AS n FROM calendars').get().n).toBe(0)
    expect(
      copy.data()
        .prepare('SELECT calendar, action FROM waiting')
        .all()
        .map((r) => ({ ...r })),
    ).toEqual([{ calendar: 'home', action: '{"kind":"create"}' }])
  })
})

describe('subscriptions', () => {
  it('follows a calendar by its address', async () => {
    pages['/team.ics'] = { body: ics([standup, lunch]), etag: '"1"' }
    const calendar = await calendars.subscribe(`${base}/team.ics`)
    expect(calendar).toMatchObject({
      source: 'subscription',
      name: 'Team',
      color: '#1badf8',
      writable: false,
      hidden: false,
      error: null,
      url: `${base}/team.ics`,
    })
    expect(sources.list()).toEqual([calendar])
    expect(calendarChoices().subscriptions).toEqual([
      expect.objectContaining({ id: calendar.id, url: `${base}/team.ics` }),
    ])
    expect(summaries(calendars.between(soon, soon + 3 * 24 * HOUR))).toEqual(['Standup', 'Lunch', 'Standup', 'Standup'])
    if (process.platform !== 'win32') expect(statSync(join(dir, 'calendars.db')).mode & 0o777).toBe(0o600)
  })

  it('reads a typed address as a feed’s is read', async () => {
    pages['/team.ics'] = { body: ics([lunch]) }
    await calendars.subscribe(`${base.replace('http://', '')}/team.ics`)
    expect(calendarChoices().subscriptions).toEqual([expect.objectContaining({ url: `${base}/team.ics` })])
  })

  it('refuses what is not a calendar or is followed already', async () => {
    await expect(calendars.subscribe('webcal://')).rejects.toThrow('That is not a web address.')
    await expect(calendars.subscribe('ftp://example.com/x.ics')).rejects.toThrow('That is not a web address.')
    pages['/page'] = { body: '<html>Not a calendar</html>' }
    await expect(calendars.subscribe(`${base}/page`)).rejects.toThrow('There is no calendar at 127.0.0.1.')
    pages['/team.ics'] = { body: ics([lunch]) }
    await calendars.subscribe(`${base}/team.ics`)
    await expect(calendars.subscribe(`${base}/team.ics`)).rejects.toThrow('You already follow Team.')
    expect(sources.list()).toHaveLength(1)
  })

  it('names one as asked', async () => {
    pages['/team.ics'] = { body: ics([lunch]) }
    expect(await calendars.subscribe(`${base}/team.ics`, { name: 'Work' })).toMatchObject({ name: 'Work' })
  })

  it('fetches it again with its ETag', async () => {
    pages['/team.ics'] = { body: ics([standup, lunch]), etag: '"1"' }
    const { id } = await calendars.subscribe(`${base}/team.ics`)
    expect(await calendars.refresh(id)).toBe(false)
    expect(asked.at(-1)).toEqual({ path: '/team.ics', etag: '"1"' })
    pages['/team.ics'] = { body: ics([lunch]), etag: '"2"' }
    expect(await calendars.refresh(id)).toBe(true)
    expect(summaries(calendars.between(soon, soon + 3 * 24 * HOUR))).toEqual(['Lunch'])
  })

  it('says why it could not be fetched, and keeps what it had', async () => {
    pages['/team.ics'] = { body: ics([lunch]) }
    const { id } = await calendars.subscribe(`${base}/team.ics`)
    delete pages['/team.ics']
    expect(await calendars.refresh(id)).toBe(false)
    expect(sources.list()[0].error).toBe('127.0.0.1 answered 404 Not Found.')
    expect(summaries(calendars.between(soon, soon + 24 * HOUR))).toEqual(['Lunch'])
  })

  it('is not sent on into your own network by the site it comes from', async () => {
    pages['/team.ics'] = { status: 302, headers: { location: 'http://10.0.0.1/team.ics' } }
    await expect(calendars.subscribe(`${base}/team.ics`)).rejects.toThrow('10.0.0.1 is inside your own network, which another site may not send Dispatch to.')
  })

  it('stops fetching one its site says is gone', async () => {
    pages['/team.ics'] = { body: ics([lunch]) }
    const { id } = await calendars.subscribe(`${base}/team.ics`)
    pages['/team.ics'] = { status: 410 }
    expect(await calendars.refresh(id)).toBe(false)
    expect(sources.list()[0].error).toBe('The calendar is gone from 127.0.0.1. Fetch it by hand to try again.')
    expect(copy.data().prepare('SELECT gone FROM calendars WHERE id = ?').get(id)).toEqual({ gone: 1 })
    pages['/team.ics'] = { body: ics([lunch]) }
    await calendars.refresh(id)
    expect(sources.list()[0].error).toBeNull()
    expect(copy.data().prepare('SELECT gone FROM calendars WHERE id = ?').get(id)).toEqual({ gone: 0 })
  })

  it('waits as long as a site that answers 503 asks', async () => {
    pages['/team.ics'] = { body: ics([lunch]) }
    const { id } = await calendars.subscribe(`${base}/team.ics`)
    pages['/team.ics'] = { status: 503, headers: { 'retry-after': '3600' } }
    await calendars.refresh(id)
    const { due } = copy.data().prepare('SELECT due FROM calendars WHERE id = ?').get(id)
    expect(Date.parse(due) - Date.now()).toBeGreaterThan(3500_000)
  })

  it('is followed at the address it moved to for good', async () => {
    pages['/old.ics'] = { status: 301, headers: { location: '/team.ics' } }
    pages['/team.ics'] = { body: ics([lunch]), etag: '"1"' }
    const { id } = await calendars.subscribe(`${base}/old.ics`)
    expect(sources.list()[0].url).toBe(`${base}/team.ics`)
    pages['/older.ics'] = { status: 301, headers: { location: '/team.ics' } }
    saveCalendarChoices({ subscriptions: calendarChoices().subscriptions.map((s) => ({ ...s, url: `${base}/older.ics` })) })
    await calendars.refresh(id)
    expect(calendarChoices().subscriptions[0].url).toBe(`${base}/team.ics`)
  })

  it('forgets a calendar unfollowed', async () => {
    pages['/team.ics'] = { body: ics([lunch]) }
    const { id } = await calendars.subscribe(`${base}/team.ics`)
    calendars.update(id, { name: 'Work', hidden: true })
    calendars.unsubscribe(id)
    expect(sources.list()).toEqual([])
    expect(calendars.between(soon, soon + 24 * HOUR, { hidden: true })).toEqual([])
    expect(calendarChoices()).toMatchObject({ subscriptions: [], names: {}, hidden: [] })
  })
})

describe('choices', () => {
  it('names, colors and hides a calendar in Dispatch', async () => {
    pages['/team.ics'] = { body: ics([lunch]) }
    const { id } = await calendars.subscribe(`${base}/team.ics`)
    expect(calendars.update(id, { name: ' Work ', color: '#ff0000', hidden: true })).toMatchObject({
      name: 'Work',
      named: true,
      color: '#ff0000',
      hidden: true,
    })
    expect(calendars.between(soon, soon + 24 * HOUR)).toEqual([])
    expect(summaries(calendars.between(soon, soon + 24 * HOUR, { hidden: true }))).toEqual(['Lunch'])
    expect(calendars.update(id, { name: '', color: null, hidden: false })).not.toHaveProperty('named')
    expect(calendars.update(id, {})).toMatchObject({
      name: 'Team',
      color: '#1badf8',
      hidden: false,
    })
    expect(() => calendars.update(id, { color: 'red' })).toThrow('That is not a color.')
  })

  it('refuses a calendar that does not exist', () => {
    expect(() => calendars.update('nope', { name: 'x' })).toThrow('That calendar no longer exists.')
  })
})

describe('occurrences', () => {
  it('works out those beyond the kept span', async () => {
    const later = soon + 3 * 365 * 24 * HOUR
    pages['/team.ics'] = {
      body: ics([['UID:far', `DTSTART:${stamp(later)}`, `DTEND:${stamp(later + HOUR)}`, 'SUMMARY:Far ahead'], lunch]),
    }
    await calendars.subscribe(`${base}/team.ics`)
    expect(summaries(calendars.between(later - HOUR, later + HOUR))).toEqual(['Far ahead'])
  })

  it('lists all-day events first on their day', async () => {
    const date = new Date(soon)
    const day = (d) =>
      `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
    const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1)
    const noon = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12).getTime()
    const meeting = ['UID:lunch', `DTSTART:${stamp(noon)}`, `DTEND:${stamp(noon + HOUR)}`, 'SUMMARY:Lunch']
    pages['/team.ics'] = {
      body: ics([
        meeting,
        [
          'UID:holiday',
          `DTSTART;VALUE=DATE:${day(date)}`,
          `DTEND;VALUE=DATE:${day(next)}`,
          'SUMMARY:Holiday',
          'TRANSP:TRANSPARENT',
        ],
      ]),
    }
    await calendars.subscribe(`${base}/team.ics`)
    const midnight = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
    const found = calendars.between(midnight, next.getTime())
    expect(found.map((o) => [o.summary, o.allDay, o.busy])).toEqual([
      ['Holiday', true, false],
      ['Lunch', false, true],
    ])
  })

  it('shows an event in several calendars once', async () => {
    pages['/team.ics'] = { body: ics([standup, lunch]) }
    pages['/home.ics'] = { body: ics([lunch], ['X-WR-CALNAME:Home']) }
    const team = await calendars.subscribe(`${base}/team.ics`)
    const home = await calendars.subscribe(`${base}/home.ics`)
    const shown = reading.onePerEvent(calendars.between(soon, soon + 4 * HOUR))
    expect(shown.map((o) => [o.summary, o.calendar, o.alsoIn])).toEqual([
      ['Standup', team.id, undefined],
      ['Lunch', team.id, [home.id]],
    ])
  })

  it('says what clashes with a time', async () => {
    pages['/team.ics'] = {
      body: ics([
        standup,
        lunch,
        [
          'UID:free',
          `DTSTART:${stamp(soon + 3 * HOUR)}`,
          `DTEND:${stamp(soon + 4 * HOUR)}`,
          'SUMMARY:Maybe',
          'TRANSP:TRANSPARENT',
        ],
      ]),
    }
    await calendars.subscribe(`${base}/team.ics`)
    const at = (ms) => new Date(ms).toISOString()
    expect(summaries(calendars.clashes(at(soon + 2.5 * HOUR), at(soon + 3.5 * HOUR)))).toEqual(['Lunch'])
    expect(summaries(calendars.clashes(at(soon + 2.5 * HOUR), at(soon + 3.5 * HOUR), { uid: 'lunch' }))).toEqual([])
    expect(summaries(calendars.clashes(at(soon + 4 * HOUR), at(soon + 5 * HOUR)))).toEqual([])
  })

  it('names a clash once when its event is in two calendars', async () => {
    pages['/team.ics'] = { body: ics([lunch]) }
    pages['/home.ics'] = { body: ics([lunch], ['X-WR-CALNAME:Home']) }
    await calendars.subscribe(`${base}/team.ics`)
    await calendars.subscribe(`${base}/home.ics`)
    const at = (ms) => new Date(ms).toISOString()
    expect(summaries(calendars.clashes(at(soon + 2.5 * HOUR), at(soon + 3.5 * HOUR)))).toEqual(['Lunch'])
  })

  it('counts as busy what booking counts: a busy day, in the calendars Busy in ticks', async () => {
    const day = new Date(soon + 3 * HOUR)
    const date = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
    pages['/away.ics'] = { body: ics([['UID:away', `DTSTART;VALUE=DATE:${date(day)}`, `DTEND;VALUE=DATE:${date(new Date(day.getTime() + 24 * HOUR))}`, 'SUMMARY:Away']]) }
    pages['/team.ics'] = { body: ics([lunch]) }
    const away = await calendars.subscribe(`${base}/away.ics`)
    const team = await calendars.subscribe(`${base}/team.ics`)
    const at = (ms) => new Date(ms).toISOString()
    try {
      expect(summaries(calendars.clashes(at(soon + 2.5 * HOUR), at(soon + 3.5 * HOUR)))).toEqual(['Away', 'Lunch'])
      updateSettings({ booking: { settings: { busy: { [away.id]: false, [team.id]: true } } } })
      expect(summaries(calendars.clashes(at(soon + 2.5 * HOUR), at(soon + 3.5 * HOUR)))).toEqual(['Lunch'])
      calendars.update(team.id, { hidden: true })
      expect(summaries(calendars.clashes(at(soon + 2.5 * HOUR), at(soon + 3.5 * HOUR)))).toEqual(['Lunch'])
    } finally {
      updateSettings({ booking: undefined })
    }
  })

  it('reads one occurrence in full, with the link to join it', async () => {
    const meeting = [
      ...lunch.slice(0, -2),
      'SUMMARY:Planning',
      'DESCRIPTION:Join: https://meet.google.com/abc-defg-hij\\nAgenda follows.',
      'ORGANIZER;CN=Anna:mailto:anna@example.com',
    ]
    pages['/team.ics'] = { body: ics([standup, meeting]) }
    await calendars.subscribe(`${base}/team.ics`)
    const [, second] = calendars.between(soon, soon + 48 * HOUR)
    const read = reading.event(second.id)
    expect(read).toMatchObject({
      summary: 'Planning',
      calendarName: 'Team',
      start: new Date(soon + 3 * HOUR).toISOString(),
      meeting: 'https://meet.google.com/abc-defg-hij',
      organizer: { name: 'Anna', address: 'anna@example.com' },
    })
    const third = calendars.between(soon + 24 * HOUR, soon + 25 * HOUR)[0]
    expect(reading.event(third.id)).toMatchObject({
      summary: 'Standup',
      start: new Date(soon + 24 * HOUR).toISOString(),
      repeats: true,
    })
    expect(reading.event('nonsense')).toBeNull()
  })

  it('takes a link given on a Join line as the link to join', async () => {
    const own = [
      ...lunch.slice(0, -2),
      'SUMMARY:Call',
      'DESCRIPTION:Join: https://video.example.org/room/42\n\nBring the numbers. https://zoom.us/j/1',
    ]
    pages['/team.ics'] = { body: ics([own]) }
    await calendars.subscribe(`${base}/team.ics`)
    const [call] = calendars.between(soon, soon + 24 * HOUR)
    expect(reading.event(call.id).meeting).toBe('https://video.example.org/room/42')
  })

  it('takes no Join line from someone else’s event, only a link on a known service', async () => {
    const theirs = [
      ...lunch.slice(0, -2),
      'SUMMARY:Call',
      'DESCRIPTION:Join: https://video.example.org/room/42\\n\\nBring the numbers. https://zoom.us/j/1',
      'ORGANIZER;CN=Anna:mailto:anna@example.com',
    ]
    pages['/team.ics'] = { body: ics([theirs]) }
    await calendars.subscribe(`${base}/team.ics`)
    const [call] = calendars.between(soon, soon + 24 * HOUR)
    expect(reading.event(call.id).meeting).toBe('https://zoom.us/j/1')
  })
})

describe('searching events', () => {
  const DAY = 24 * HOUR
  const day = (ms) => new Date(ms).toLocaleDateString('sv')
  const sync = [
    'UID:sync',
    `DTSTART:${stamp(soon - 21 * DAY)}`,
    `DTEND:${stamp(soon - 21 * DAY + HOUR)}`,
    'RRULE:FREQ=WEEKLY;COUNT=2',
    'SUMMARY:Team sync',
  ]
  const withAnna = [
    ...lunch,
    'ORGANIZER;CN=Anna Schmidt:mailto:anna@northwind.com',
    'ATTENDEE;CN=Ben Okafor:mailto:ben@example.com',
    'DESCRIPTION:Table for two by the window.',
  ]
  const yoga = [
    'UID:yoga',
    `DTSTART:${stamp(soon + 2 * DAY)}`,
    `DTEND:${stamp(soon + 2 * DAY + HOUR)}`,
    'RRULE:FREQ=WEEKLY;COUNT=4',
    'SUMMARY:Yoga',
    'LOCATION:Studio 3',
  ]
  const outdoors = [
    'UID:yoga',
    `RECURRENCE-ID:${stamp(soon + 9 * DAY)}`,
    `DTSTART:${stamp(soon + 9 * DAY)}`,
    `DTEND:${stamp(soon + 9 * DAY + HOUR)}`,
    'SUMMARY:Yoga',
    'LOCATION:Grüneburgpark',
  ]
  const dinner = [
    'UID:dinner',
    `DTSTART:${stamp(soon - 3 * 365 * DAY)}`,
    `DTEND:${stamp(soon - 3 * 365 * DAY + 2 * HOUR)}`,
    'SUMMARY:Anniversary dinner',
    'LOCATION:Lisbon',
  ]
  const party = [
    'UID:party',
    `DTSTART:${stamp(soon + 5 * DAY)}`,
    `DTEND:${stamp(soon + 5 * DAY + 3 * HOUR)}`,
    'SUMMARY:Leaving party',
    'STATUS:CANCELLED',
  ]
  const starts = (list) => list.map((o) => [o.summary, o.start])
  let team
  beforeEach(async () => {
    pages['/team.ics'] = { body: ics([standup, sync, withAnna, yoga, outdoors, dinner, party]) }
    team = await calendars.subscribe(`${base}/team.ics`)
  })

  it('finds each event once, at its next occurrence', () => {
    expect(starts(reading.search('standup'))).toEqual([['Standup', new Date(soon).toISOString()]])
    expect(starts(reading.search('team sync'))).toEqual([['Team sync', new Date(soon - 14 * DAY).toISOString()]])
    expect(summaries(reading.search('-nothing'))).toEqual([
      'Standup',
      'Lunch',
      'Yoga',
      'Leaving party',
      'Team sync',
      'Anniversary dinner',
    ])
  })

  it('finds an event by its place, notes and people', () => {
    expect(summaries(reading.search('window'))).toEqual(['Lunch'])
    expect(summaries(reading.search('rosa'))).toEqual(['Lunch'])
    expect(summaries(reading.search('with:anna'))).toEqual(['Lunch'])
    expect(summaries(reading.search('from:anna to:ben'))).toEqual(['Lunch'])
    expect(summaries(reading.search('from:ben'))).toEqual([])
    expect(starts(reading.search('lisbon'))).toEqual([
      ['Anniversary dinner', new Date(soon - 3 * 365 * DAY).toISOString()],
    ])
  })

  it('works out the occurrences of only the events it finds', () => {
    const worked = vi.spyOn(copy, 'occurrencesOfResource')
    expect(summaries(reading.search('standup'))).toEqual(['Standup'])
    expect(worked).not.toHaveBeenCalled()
    expect(summaries(reading.search('lisbon'))).toEqual(['Anniversary dinner'])
    expect(worked).toHaveBeenCalledOnce()
  })

  it('finds an event by its calendar', () => {
    calendars.update(team.id, { name: 'Work' })
    expect(summaries(reading.search('standup in:work'))).toEqual(['Standup'])
    expect(summaries(reading.search('standup -in:work'))).toEqual([])
  })

  it('finds a repeating event by what one changed occurrence says', () => {
    expect(summaries(reading.search('grüneburgpark'))).toEqual(['Yoga'])
    expect(summaries(reading.search('studio'))).toEqual(['Yoga'])
  })

  it('finds the occurrence a time names', () => {
    expect(starts(reading.search(`standup after:${day(soon + DAY)}`))).toEqual([
      ['Standup', new Date(soon + DAY).toISOString()],
    ])
    expect(starts(reading.search(`yoga after:${day(soon + 15 * DAY)}`))).toEqual([
      ['Yoga', new Date(soon + 16 * DAY).toISOString()],
    ])
    expect(reading.search(`standup before:${day(soon)}`)).toEqual([])
    expect(summaries(reading.search(`after:${day(soon + 4 * DAY)} before:${day(soon + 6 * DAY)}`))).toEqual([
      'Leaving party',
    ])
  })

  it('leaves out the calendars of the sources it is told to', () => {
    expect(summaries(reading.search('standup', new Date(), { except: ['some-account'] }))).toEqual(['Standup'])
    expect(reading.search('standup', new Date(), { except: [team.source] })).toEqual([])
  })

  it('says an event found was called off', () => {
    expect(reading.search('party')).toEqual([
      expect.objectContaining({ summary: 'Leaving party', status: 'cancelled' }),
    ])
  })

  it('finds nothing for an empty search', () => {
    expect(reading.search('  ')).toEqual([])
    expect(reading.search('lunch is:unread')).toEqual([])
    expect(reading.search('lunch in:sent')).toEqual([])
    expect(summaries(reading.search('lunch -has:attachment'))).toEqual(['Lunch'])
    calendars.update(team.id, { hidden: true })
    expect(reading.search('lunch')).toEqual([])
  })

  it('opens what it finds as the calendar shows it', () => {
    const [found] = reading.search('lunch')
    expect(reading.event(found.id)).toMatchObject({
      summary: 'Lunch',
      location: 'Café Rosa',
      organizer: { name: 'Anna Schmidt', address: 'anna@northwind.com' },
    })
  })
})

describe('the event added from a mail', () => {
  it('is the one that links to that mail alone', async () => {
    pages['/team.ics'] = { body: ics([[...lunch, 'URL:mid:tickets%40shop.example.org']]) }
    await calendars.subscribe(`${base}/team.ics`)
    expect(reading.event(calendars.addedFrom('<tickets@shop.example.org>'))).toMatchObject({ summary: 'Lunch' })
    expect(calendars.addedFrom('<tickets@shop.example')).toBeNull()
  })
})

describe('the event whose invitation came back', () => {
  const guest = (address) => `ATTENDEE;CN=Test;PARTSTAT=NEEDS-ACTION:mailto:${address}`
  const booked = (server) => [
    ...lunch,
    guest('Test@Test.com'),
    `DESCRIPTION:To cancel: ${server}/book/cancel/abcdefghjk`,
  ]
  const bounce = (fields = {}) => ({ recipients: [{ address: 'test@test.com' }], original: null, ...fields })
  afterEach(() => updateSettings({ server: undefined }))

  it('is the one that invites the address', async () => {
    const earlier = [
      'UID:earlier',
      `DTSTART:${stamp(soon - 48 * HOUR)}`,
      `DTEND:${stamp(soon - 47 * HOUR)}`,
      'SUMMARY:Earlier',
      guest('test@test.com'),
    ]
    pages['/team.ics'] = { body: ics([earlier, [...lunch, guest('test@test.com')], standup]) }
    await calendars.subscribe(`${base}/team.ics`)
    expect(invitationOf(bounce(), new Date(now).toISOString())).toMatchObject({
      uid: 'lunch',
      summary: 'Lunch',
      booking: null,
    })
    expect(invitationOf(bounce(), new Date(soon + 48 * HOUR).toISOString())).toMatchObject({ uid: 'lunch' })
    expect(invitationOf(bounce({ original: { uid: 'earlier' } }))).toMatchObject({ uid: 'earlier' })
    expect(invitationOf(bounce({ recipients: [{ address: 'nobody@test.com' }] }))).toBeNull()
  })

  it('was booked through the user’s link', async () => {
    pages['/team.ics'] = { body: ics([booked('https://book.example.org')]) }
    await calendars.subscribe(`${base}/team.ics`)
    expect(invitationOf(bounce())).toMatchObject({ booking: null })
    setSecret('dispatch-server', 'token')
    updateSettings({ server: { url: 'https://book.example.org', public: 'https://book.example.org/' } })
    expect(invitationOf(bounce())).toMatchObject({ uid: 'lunch', booking: 'abcdefghjk' })
    updateSettings({ server: { url: 'https://book.example.org', public: 'https://elsewhere.example.org' } })
    expect(invitationOf(bounce())).toMatchObject({ booking: null })
  })
})

describe('accounts’ calendars', () => {
  const account = { id: 'acc', kind: 'password', email: 'me@example.com', name: 'Me', imap: {}, smtp: {} }
  let listed
  let changes
  beforeAll(() => {
    sources.addSource('test', (a) => a?.id === 'acc', {
      calendars: async () => listed,
      changes: async (owner, calendar) => changes(calendar),
    })
  })

  it('deletes an event without telling the guests whose invitation came back', async () => {
    const removed = []
    sources.addSource('test', (a) => a?.id === 'acc', {
      calendars: async () => listed,
      changes: async (owner, calendar) => changes(calendar),
      create: async () => ({}),
      remove: async (account, calendar, resource, how) => removed.push(how),
    })
    saveAccount(account)
    listed = [{ remote: '/cal/work/', name: 'Work', writable: true }]
    const guests = (...addresses) => [
      ...lunch,
      'ORGANIZER:mailto:me@example.com',
      ...addresses.map((a) => `ATTENDEE:mailto:${a}`),
    ]
    changes = () => ({ cursor: 'one', all: [{ href: '/lunch.ics', ics: ics([guests('test@test.com')], []) }] })
    await calendars.refreshNow()
    await writing.remove(calendars.occurrenceOf(sources.list()[0].id, 'lunch').id, { untold: ['test@test.com'] })
    changes = () => ({
      cursor: 'two',
      all: [{ href: '/lunch.ics', ics: ics([guests('test@test.com', 'bo@example.com')], []) }],
    })
    await calendars.refreshNow()
    await writing.remove(calendars.occurrenceOf(sources.list()[0].id, 'lunch').id, { untold: ['test@test.com'] })
    expect(removed).toEqual([
      { which: 'all', untold: ['test@test.com'] },
      { which: 'all', untold: ['test@test.com'] },
    ])
  })

  it('shows the calendars an account has', async () => {
    saveAccount(account)
    listed = [{ remote: '/cal/work/', name: 'Work', color: '#00ff00', writable: true }]
    const invite = [...lunch, 'ATTENDEE;PARTSTAT=DECLINED:mailto:Me@Example.com']
    changes = () => ({ cursor: 'token-1', all: [{ href: '/cal/work/lunch.ics', etag: '"a"', ics: ics([invite], []) }] })
    expect(await calendars.refreshNow()).toBe(true)
    expect(sources.list()).toEqual([
      expect.objectContaining({ source: 'acc', name: 'Work', color: '#00ff00', writable: true }),
    ])
    expect(calendars.between(soon, soon + 24 * HOUR).map((o) => [o.summary, o.answer, o.busy])).toEqual([
      ['Lunch', 'declined', false],
    ])
  })

  it('keeps an account’s birthdays with the account', async () => {
    saveAccount(account)
    listed = [{ remote: '/cal/work/', name: 'Work', writable: true }]
    changes = () => ({ cursor: 'none', all: [] })
    const lena = { id: 'acc lena', place: { account: 'acc' }, name: 'Lena Vogel', addresses: ['lena@example.com'], labels: {}, organization: null, title: null, details: { ...noDetails(), birthday: '2001-11-28' }, photo: false }
    let records = [lena]
    standIn(contacts, { savedRecords: async () => records })
    await calendars.refreshNow()
    const birthdays = sources.list().find((c) => c.name === 'Birthdays')
    expect(birthdays).toMatchObject({ source: 'acc', writable: false })
    expect(calendars.between(now, now + 366 * 24 * HOUR).filter((o) => o.calendar === birthdays.id).map((o) => [o.summary, o.kind])).toEqual([['Lena Vogel', 'birthday']])
    records = []
    expect(await calendars.refreshBirthdays()).toBe(true)
    expect(sources.list().map((c) => c.name)).toEqual(['Work'])
  })

  it('shows no birthdays for an account whose calendars aren’t shown', async () => {
    saveAccount({ ...account, id: 'bare', email: 'bare@example.com' })
    const lena = { id: 'bare lena', place: { account: 'bare' }, name: 'Lena Vogel', addresses: ['lena@example.com'], labels: {}, organization: null, title: null, details: { ...noDetails(), birthday: '2001-11-28' }, photo: false }
    standIn(contacts, { savedRecords: async () => [lena] })
    await calendars.refreshNow()
    await calendars.refreshBirthdays()
    expect(sources.list().filter((c) => c.source === 'bare')).toEqual([])
  })

  it('shows how an invitation was answered in the calendar', async () => {
    saveAccount(account)
    listed = [{ remote: '/cal/work/', name: 'Work', writable: true }]
    const asked = (partstat) =>
      ics(
        [[...lunch, 'ORGANIZER:mailto:anna@example.com', `ATTENDEE;PARTSTAT=${partstat}:mailto:me@example.com`]],
        ['METHOD:REQUEST'],
      )
    const message = { attachments: [{ contentType: 'text/calendar', content: Buffer.from(asked('NEEDS-ACTION')) }] }
    const answered = (partstat) =>
      (changes = () => ({
        cursor: partstat,
        all: [
          { href: '/lunch.ics', ics: ics([[...lunch, `ATTENDEE;PARTSTAT=${partstat}:mailto:Me@Example.com`]], []) },
        ],
      }))
    answered('ACCEPTED')
    await calendars.refreshNow()
    expect(reading.answerOf('acc', 'lunch')).toBe('accepted')
    expect(reading.answerOf('other', 'lunch')).toBeNull()
    expect(new CalendarMail(account, message).invite()).toMatchObject({ answer: 'accepted', event: calendars.occurrenceOf(sources.list()[0].id, 'lunch').id })

    new CalendarMail(account, message).keepAnswer('declined')
    expect(new CalendarMail(account, message).invite().answer).toBe('declined')
    answered('TENTATIVE')
    await calendars.refreshNow()
    expect(new CalendarMail(account, message).invite().answer).toBe('tentative')
  })

  it('counts every event a mail brings', () => {
    saveAccount(account)
    const published = (...events) => new CalendarMail(account, { attachments: [{ contentType: 'text/calendar', content: Buffer.from(ics(events, ['METHOD:PUBLISH'])) }] }).invite()
    const dinner = ['UID:dinner', 'SUMMARY:Dinner', 'DTSTART:20261023T180000Z', 'DTEND:20261023T200000Z']
    const early = ['UID:early', 'SUMMARY:Breakfast', 'DTSTART:20261021T060000Z', 'DTEND:20261021T070000Z']
    expect(published(dinner, early)).toMatchObject({ several: { events: 2, files: [expect.stringContaining('Breakfast')] }, lastEnds: '2026-10-23T20:00:00.000Z' })
    expect(published(dinner).several).toBeUndefined()
    const yoga = ['UID:yoga', 'SUMMARY:Yoga', 'DTSTART:20261020T180000Z', 'RRULE:FREQ=WEEKLY;COUNT=2']
    expect(published(dinner, yoga)).toMatchObject({ several: { events: 2 }, lastEnds: null })
  })

  it('shows a guest’s answer with the event and everyone’s answers', async () => {
    saveAccount(account)
    listed = [{ remote: '/cal/work/', name: 'Work', color: '#00ff00', writable: true }]
    const own = [
      ...lunch,
      'ORGANIZER:mailto:me@example.com',
      'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:anna@example.com',
      'ATTENDEE;PARTSTAT=DECLINED:mailto:bo@example.com',
    ]
    changes = () => ({ cursor: 'one', all: [{ href: '/lunch.ics', ics: ics([own], []) }] })
    await calendars.refreshNow()
    const reply = ics([[...lunch, 'ORGANIZER:mailto:me@example.com', 'ATTENDEE;PARTSTAT=ACCEPTED:mailto:Anna@Example.com']], ['METHOD:REPLY'])
    const invite = new CalendarMail(account, { attachments: [{ contentType: 'text/calendar', content: Buffer.from(reply) }] }).invite()
    expect(invite.event).toBe(calendars.occurrenceOf(sources.list()[0].id, 'lunch').id)
    expect(invite.color).toBe('#00ff00')
    expect(invite.guests.map((g) => [g.address, g.status])).toEqual([
      ['anna@example.com', 'accepted'],
      ['bo@example.com', 'declined'],
    ])
  })

  it('finds an Outlook invitation to one occurrence of a meeting', async () => {
    saveAccount(account)
    listed = [{ remote: '/cal/work/', name: 'Work', writable: true }]
    const start = soon + 3 * HOUR
    const day = new Date(start).toISOString().slice(0, 10).split('-').map(Number)
    const hex = [day[0] >> 8, day[0] & 255, day[1], day[2]].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()
    const series = (date) => `040000008200E00074C5B7101A82E008${date}ACA568261E31DD01000000000000000010000000`
    const times = [`DTSTART:${stamp(start)}`, `DTEND:${stamp(start + HOUR)}`, 'SUMMARY:Team Weekly', 'ORGANIZER:mailto:anna@example.com']
    changes = () => ({
      cursor: 'exchange',
      all: [{ href: '/board.ics', ics: ics([[`UID:${series(hex)}`, ...times, 'ATTENDEE;PARTSTAT=ACCEPTED:mailto:me@example.com']], []) }],
    })
    await calendars.refreshNow()
    const asked = [`UID:${series('00000000')}`, `RECURRENCE-ID:${stamp(start)}`, ...times, 'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:me@example.com']
    const message = { attachments: [{ contentType: 'text/calendar', content: Buffer.from(ics([asked], ['METHOD:REQUEST'])) }] }

    const invite = new CalendarMail(account, message).invite()
    expect(invite).toMatchObject({ uid: series(hex), answer: 'accepted' })
    expect(calendars.clashes(invite.start, invite.end, { uid: invite.uid })).toEqual([])
    expect(reading.event(calendars.invitedOccurrence('acc', invite.uid))).toMatchObject({ answer: 'accepted' })
  })

  it('shows an invitation unanswered once the calendar asks again', async () => {
    saveAccount(account)
    listed = [{ remote: '/cal/work/', name: 'Work', writable: true }]
    const asked = (partstat) => [...lunch, 'ORGANIZER:mailto:anna@example.com', `ATTENDEE;PARTSTAT=${partstat}:mailto:me@example.com`]
    const calendarSays = (partstat) => (changes = () => ({ cursor: partstat, all: [{ href: '/lunch.ics', ics: ics([asked(partstat)], []) }] }))
    const message = { attachments: [{ contentType: 'text/calendar', content: Buffer.from(ics([asked('ACCEPTED')], ['METHOD:REQUEST'])) }] }

    calendarSays('NEEDS-ACTION')
    await calendars.refreshNow()
    expect(reading.answerOf('acc', 'lunch')).toBe('needs-action')
    expect(new CalendarMail(account, message).invite().answer).toBeNull()

    calendarSays('ACCEPTED')
    await calendars.refreshNow()
    new CalendarMail(account, message).keepAnswer('accepted')
    expect(new CalendarMail(account, message).invite().answer).toBe('accepted')
    calendarSays('NEEDS-ACTION')
    await calendars.refreshNow()
    expect(new CalendarMail(account, message).invite().answer).toBeNull()

    new CalendarMail(account, message).keepAnswer('tentative')
    expect(new CalendarMail(account, message).invite().answer).toBe('tentative')
  })

  it('shows the answer to an invitation sent to another of the account’s addresses', async () => {
    saveAccount(account)
    updateSettings({ identities: { acc: [{ name: 'Me at Work', email: 'Me@Work.example' }] } })
    listed = [{ remote: '/cal/work/', name: 'Work', writable: true }]
    const asked = (partstat) => [
      ...lunch,
      'ORGANIZER:mailto:anna@example.com',
      `ATTENDEE;PARTSTAT=${partstat}:mailto:me@work.example`,
    ]
    changes = () => ({ cursor: 'alias', all: [{ href: '/lunch.ics', ics: ics([asked('TENTATIVE')], []) }] })
    try {
      await calendars.refreshNow()
      expect(calendars.between(soon, soon + 24 * HOUR).map((o) => [o.summary, o.answer, o.mine])).toEqual([
        ['Lunch', 'tentative', false],
      ])
      expect(reading.event(calendars.invitedOccurrence('acc', 'lunch'))).toMatchObject({
        answer: 'tentative',
        attendees: [{ address: 'me@work.example', status: 'tentative', me: true }],
      })
      const message = {
        attachments: [
          { contentType: 'text/calendar', content: Buffer.from(ics([asked('ACCEPTED')], ['METHOD:REQUEST'])) },
        ],
      }
      expect(new CalendarMail({ ...account, id: 'not-in-a-calendar' }, message).invite().answer).toBeNull()
      expect(new CalendarMail(account, message).invite().answer).toBe('tentative')
    } finally {
      updateSettings({ identities: undefined })
    }
  })

  it('leaves an event made from a mail beside one a CalDAV invitation says Gmail made', async () => {
    saveAccount(account)
    listed = [{ remote: '/cal/work/', name: 'Work', writable: true }]
    const flight = (uid, lines) => [`UID:${uid}`, `DTSTART:${stamp(soon + 2 * HOUR)}`, `DTEND:${stamp(soon + 9 * HOUR)}`, 'SUMMARY:Flight to Oslo (SK 926)', ...lines]
    const ours = flight('ours', ['URL:mid:trip%40example.com', `CREATED:${stamp(soon - HOUR)}`, `LAST-MODIFIED:${stamp(soon - HOUR)}`])
    const invited = flight('invited', ['X-DISPATCH-FROM-GMAIL:TRUE', 'ORGANIZER:mailto:someone@example.com'])
    changes = () => ({ cursor: 'invited', all: [ours, invited].map((e, i) => ({ href: `/f${i}.ics`, ics: ics([e], []) })) })
    await calendars.refreshNow()
    expect(links.replacedByGmail(soon - HOUR)).toEqual([])
  })

  it('finds the flights Gmail put in the calendar, not those called off', async () => {
    saveAccount(account)
    listed = [{ remote: '/cal/work/', name: 'Work', writable: true }]
    const flight = (uid, summary, h, { cancelled = false, booking = 'K4WNP8' } = {}) => [
      `UID:${uid}`,
      `DTSTART:${stamp(soon + h * HOUR)}`,
      `DTEND:${stamp(soon + (h + 7) * HOUR)}`,
      `SUMMARY:${summary}`,
      'LOCATION:Zürich ZRH',
      `DESCRIPTION:Booking ${booking}`,
      ...(cancelled ? ['STATUS:CANCELLED'] : []),
    ]
    const events = [
      flight('qr124', 'Flight to Doha (QR 124)', 2),
      flight('qr306', 'Flight to Hongkong (QR 306)', 10, { cancelled: true }),
      flight('lx', 'Lunch with LX (LX 1902) team', 4),
      flight('cx', 'Flight to Hong Kong (CX 0288)', 30, { booking: 'MW4PZT' }),
    ]
    changes = () => ({ cursor: 'flights', all: events.map((e, i) => ({ href: `/f${i}.ics`, ics: ics([e], []) })) })
    await calendars.refreshNow()
    const found = (numbers, reference = null, from = soon, to = soon + 48 * HOUR) =>
      inCalendar.flightEvents({ numbers, reference }, from, to).map((f) => [f.number, f.event.summary, f.event.location])
    expect(found(['QR124', 'QR 306', 'CX288', 'LX1902'])).toEqual([
      ['QR124', 'Flight to Doha (QR 124)', 'Zürich ZRH'],
      ['CX288', 'Flight to Hong Kong (CX 0288)', 'Zürich ZRH'],
    ])
    expect(found(['CX288'], null, soon, soon + 24 * HOUR)).toEqual([])
    expect(found([])).toEqual([])
    expect(found([], 'MW4PZT')).toEqual([['CX288', 'Flight to Hong Kong (CX 0288)', 'Zürich ZRH']])
    expect(found([], 'K4WNP')).toEqual([])
  })

  it('finds the hotel stays Gmail put in the calendar, not those called off', async () => {
    saveAccount(account)
    listed = [{ remote: '/cal/work/', name: 'Work', writable: true }]
    const day = (ms) => new Date(ms).toISOString().slice(0, 10).replaceAll('-', '')
    const stay = (uid, summary, d, cancelled = false) => [
      `UID:${uid}`,
      `DTSTART;VALUE=DATE:${day(soon + d * 24 * HOUR)}`,
      `DTEND;VALUE=DATE:${day(soon + (d + 2) * 24 * HOUR)}`,
      `SUMMARY:${summary}`,
      'LOCATION:Seestrasse 88, Zürich',
      ...(cancelled ? ['STATUS:CANCELLED'] : []),
    ]
    const events = [
      stay('krone', 'Stay at Hotel Linde', 1),
      stay('old', 'Stay at Hotel Adler', 2, true),
      stay('talk', 'Talk about the stay at Krone', 1),
      stay('later', 'Stay at Pension Bergsicht', 9),
      stay('long-ago', 'Stay at Hotel Wittelsbach', -730),
      stay('gone', 'Stay at Hotel Post', -729, true),
    ]
    changes = () => ({ cursor: 'stays', all: events.map((e, i) => ({ href: `/s${i}.ics`, ics: ics([e], []) })) })
    await calendars.refreshNow()
    const found = (from, to) =>
      inCalendar.stayEvents(from, to).map((s) => [s.name, s.event.allDay, s.event.location])
    expect(found(soon - 24 * HOUR, soon + 20 * 24 * HOUR)).toEqual([
      ['Hotel Linde', true, 'Seestrasse 88, Zürich'],
      ['Pension Bergsicht', true, 'Seestrasse 88, Zürich'],
    ])
    expect(found(soon - 24 * HOUR, soon + 4 * 24 * HOUR)).toEqual([['Hotel Linde', true, 'Seestrasse 88, Zürich']])
    expect(found(soon - 735 * 24 * HOUR, soon - 700 * 24 * HOUR)).toEqual([
      ['Hotel Wittelsbach', true, 'Seestrasse 88, Zürich'],
    ])
  })

  it('finds the trains, tables, tickets and appointments Gmail put in the calendar', async () => {
    saveAccount(account)
    listed = [{ remote: '/cal/work/', name: 'Work', writable: true }]
    const event = (uid, summary, h, cancelled = false) => [
      `UID:${uid}`,
      `DTSTART:${stamp(soon + h * HOUR)}`,
      `DTEND:${stamp(soon + (h + 2) * HOUR)}`,
      `SUMMARY:${summary}`,
      ...(cancelled ? ['STATUS:CANCELLED'] : []),
    ]
    const events = [
      event('ice', 'Train to München Hbf', 1),
      event('zug', 'Zug nach Mannheim Hbf', 3),
      event('gone', 'Train to Amsterdam Centraal', 5, true),
      event('chiaia', 'Reservation at Bellavista', 7),
      event('game', 'Seattle Hawks vs. Denver Peaks', 9),
      event('bike', 'Appointment with Swapfiets', 11),
      event('arzt', 'Termin bei Dr. med. Anna Weber', 13),
      event('talk', 'Talk about the train to Mannheim', 15),
    ]
    changes = () => ({ cursor: 'booked', all: events.map((e, i) => ({ href: `/b${i}.ics`, ics: ics([e], []) })) })
    await calendars.refreshNow()
    const found = (kind, booked) => inCalendar.bookedEvents(kind, soon - HOUR, soon + 20 * HOUR, booked).map((b) => b.name)
    expect(found('trains')).toEqual(['München Hbf', 'Mannheim Hbf'])
    expect(found('restaurants')).toEqual(['Bellavista'])
    expect(found('appointments')).toEqual(['Swapfiets', 'Dr. med. Anna Weber'])
    expect(found('tickets', [{ name: 'Seattle Hawks vs. Denver Peaks' }])).toEqual(['Seattle Hawks vs. Denver Peaks'])
    expect(found('tickets', [])).toEqual([])
    const titled = (summary, allDay = false) => inCalendar.titledBooking({ summary, allDay })
    expect([titled('Bus to Paris Bercy-Seine (Zentrum)'), titled('Bus nach Hamburg ZOB')]).toEqual([
      { kind: 'buses', name: 'Paris Bercy-Seine (Zentrum)' },
      { kind: 'buses', name: 'Hamburg ZOB' },
    ])
    expect([titled('Train to Amsterdam Centraal'), titled('Reservation at Bellavista'), titled('Appointment with Swapfiets')]).toEqual([
      { kind: 'trains', name: 'Amsterdam Centraal' },
      { kind: 'restaurants', name: 'Bellavista' },
      { kind: 'appointments', name: 'Swapfiets' },
    ])
    expect([titled('Stay at Pinecrest Inn'), titled('Stay at Pinecrest Inn', true)]).toEqual([null, { kind: 'hotels', name: 'Pinecrest Inn' }])
  })

  it('says which events Gmail made', async () => {
    saveAccount(account)
    listed = [{ remote: '/cal/work/', name: 'Work', writable: true }]
    const event = (uid, gmail) => [`UID:${uid}`, `DTSTART:${stamp(soon + HOUR)}`, `DTEND:${stamp(soon + 2 * HOUR)}`, 'SUMMARY:Appointment with Swapfiets', ...(gmail ? ['X-DISPATCH-FROM-GMAIL:TRUE'] : [])]
    changes = () => ({ cursor: 'own', all: [{ href: '/own.ics', ics: ics([event('own', false)], []) }] })
    await calendars.refreshNow()
    expect(calendars.gmailMakesEvents(account.id)).toBe(false)
    changes = () => ({ cursor: 'both', all: [{ href: '/own.ics', ics: ics([event('own', false)], []) }, { href: '/gmail.ics', ics: ics([event('gmail', true)], []) }] })
    await calendars.refreshNow()
    expect(calendars.gmailMakesEvents(account.id)).toBe(true)
    expect(calendars.gmailMakesEvents('another')).toBe(false)
    expect(inCalendar.bookedEvents('appointments', soon, soon + 2 * HOUR).map((b) => [b.event.uid, b.event.fromGmail]).sort()).toEqual([['gmail', true], ['own', false]])
  })

  it('links stays by their dates and hotel name', async () => {
    saveAccount(account)
    listed = [{ remote: '/cal/work/', name: 'Work', writable: true }]
    const day = (d) => new Date(soon + d * 24 * HOUR).toISOString().slice(0, 10)
    const stay = (uid, title, end) => [
      `UID:${uid}`,
      `DTSTART;VALUE=DATE:${day(1).replaceAll('-', '')}`,
      `DTEND;VALUE=DATE:${day(end).replaceAll('-', '')}`,
      `SUMMARY:${title}`,
      'LOCATION:Kyoto',
    ]
    changes = () => ({
      cursor: 'local-stays',
      all: [stay('fr', 'Séjour au Hotel Linde', 4), stay('ja', '京都ホテル', 4), stay('wrong', '京都ホテル', 5)].map(
        (e, i) => ({ href: `/local-stay${i}.ics`, ics: ics([e], []) }),
      ),
    })
    await calendars.refreshNow()
    expect(
      inCalendar
        .stayEvents(soon, soon + 5 * 24 * HOUR, [{ name: '京都ホテル', checkIn: day(1), checkOut: day(3) }])
        .map((s) => s.name),
    ).toEqual(['Hotel Linde', '京都ホテル'])
  })

  it('finds the event an Outlook mail says was called off only when exactly one matches', async () => {
    saveAccount(account)
    listed = [{ remote: '/cal/work/', name: 'Work', writable: true }]
    const at = (h) => [`DTSTART:${stamp(soon + h * HOUR)}`, `DTEND:${stamp(soon + (h + 1) * HOUR)}`]
    const meeting = (uid, summary, h, { organizer = 'tomas@northwind.test', cancelled = true } = {}) => [
      `UID:${uid}`,
      ...at(h),
      `SUMMARY:${summary}`,
      `ORGANIZER:mailto:${organizer}`,
      'ATTENDEE;PARTSTAT=ACCEPTED:mailto:me@example.com',
      ...(cancelled ? ['STATUS:CANCELLED'] : []),
    ]
    let events = [
      meeting('mentoring', 'Abgesagt: Mentoring | Mila x Tomas', 2),
      meeting('other', 'Mentoring | Mila x Tomas', 4, { cancelled: false }),
      meeting('lena', 'Abgesagt: Mentoring | Mila x Lotte', 6, { organizer: 'lotte@northwind.test' }),
    ]
    changes = () => ({
      cursor: String(events.length),
      all: events.map((e, i) => ({ href: `/e${i}.ics`, ics: ics([e], []) })),
    })
    await calendars.refreshNow()
    const mail = ({
      subject = 'Abgesagt: Mentoring | Mila x Tomas',
      topic = 'Mentoring | Mila x Tomas',
      from = 'tomas@northwind.test',
      text = 'Microsoft Outlook Web Access: https://outlook.office365.com/owa/northwind.test/?itemid=AAMk&exvsurl=1&path=/calendar/item',
    } = {}) => ({
      subject,
      text,
      from: { value: [{ name: 'Tomas', address: from }] },
      headers: new Map([['thread-topic', topic]]),
      attachments: [],
    })

    const found = async (m, of = account) => {
      const ask = new CalendarMail(of, m).ask()
      return ask && (await meetingIn(of, ask))
    }
    expect(await found(mail())).toMatchObject({
      method: 'CANCEL',
      uid: 'mentoring',
      summary: 'Mentoring | Mila x Tomas',
      cancelled: true,
      organizer: { address: 'tomas@northwind.test' },
      event: calendars.occurrenceOf(sources.list()[0].id, 'mentoring').id,
    })
    expect(await found(mail({ from: 'mallory@example.com' }))).toBeNull()
    expect(await found(mail({ subject: 'Mentoring | Mila x Tomas', topic: '' }))).toBeNull()
    expect(await found(mail({ text: 'See https://outlook.office365.com/owa/ for the slides.' }))).toBeNull()
    expect(await found(mail(), { ...account, id: 'elsewhere' })).toBeNull()
    events = [...events, meeting('again', 'Abgesagt: Mentoring | Mila x Tomas', 8)]
    await calendars.refreshNow()
    expect(await found(mail())).toBeNull()
  })

  it('takes a Microsoft account’s cancelling from Exchange', async () => {
    const outlook = { ...account, kind: 'microsoft' }
    saveAccount(outlook)
    listed = [{ remote: '/cal/work/', name: 'Work', writable: true }]
    const meeting = (uid, h, cancelled = true) => [
      `UID:${uid}`,
      `DTSTART:${stamp(soon + h * HOUR)}`,
      `DTEND:${stamp(soon + (h + 1) * HOUR)}`,
      'SUMMARY:Abgesagt: Mentoring | Mila x Tomas',
      'ORGANIZER:mailto:tomas@northwind.test',
      'ATTENDEE;PARTSTAT=ACCEPTED:mailto:me@example.com',
      ...(cancelled ? ['STATUS:CANCELLED'] : []),
    ]
    let events = [meeting('mentoring', 2), meeting('earlier', -20)]
    changes = () => ({
      cursor: String(events.length),
      all: events.map((e, i) => ({ href: `/e${i}.ics`, ics: ics([e], []) })),
    })
    await calendars.refreshNow()
    const mail = {
      subject: 'Abgesagt: Mentoring | Mila x Tomas',
      messageId: '<cancel@outlook.com>',
      text: 'Microsoft Outlook Web Access: https://outlook.office365.com/owa/northwind.test/?itemid=AAMk&path=/calendar/item',
      from: { value: [{ name: 'Tomas Lindqvist', address: 'tomas@northwind.test' }] },
      headers: new Map([['thread-topic', 'Mentoring | Mila x Tomas']]),
      attachments: [],
    }
    const ask = new CalendarMail(outlook, mail).ask()
    expect(ask).toEqual({
      subject: mail.subject,
      topic: 'Mentoring | Mila x Tomas',
      organizer: 'tomas@northwind.test',
      name: 'Tomas Lindqvist',
      messageId: '<cancel@outlook.com>',
    })
    exchange.meetings['<cancel@outlook.com>'] = {
      type: 'meetingCancelled',
      subject: mail.subject,
      start: new Date(soon + 2 * HOUR).toISOString(),
      end: new Date(soon + 3 * HOUR).toISOString(),
      allDay: false,
      location: 'Teams',
    }
    const id = calendars.occurrenceOf(sources.list()[0].id, 'mentoring').id
    expect(await meetingIn(outlook, ask)).toMatchObject({
      method: 'CANCEL',
      summary: 'Mentoring | Mila x Tomas',
      location: 'Teams',
      start: new Date(soon + 2 * HOUR).toISOString(),
      organizer: { name: 'Tomas Lindqvist', address: 'tomas@northwind.test' },
      event: id,
    })

    events = [meeting('earlier', -20)]
    await calendars.refreshNow()
    const left = await meetingIn(outlook, ask)
    expect(left).toMatchObject({ cancelled: true, start: new Date(soon + 2 * HOUR).toISOString() })
    expect(left).not.toHaveProperty('event')

    exchange.meetings['<cancel@outlook.com>'] = {
      type: 'meetingRequest',
      start: new Date(soon + 2 * HOUR).toISOString(),
    }
    expect(await meetingIn(outlook, ask)).toBeNull()
    delete exchange.meetings['<cancel@outlook.com>']
    events = [meeting('mentoring', 2)]
    await calendars.refreshNow()
    expect(await meetingIn(outlook, ask)).toBeNull()
  })

  it('takes an Outlook mail inviting to a meeting as the invitation in the calendar', async () => {
    const outlook = { ...account, kind: 'microsoft' }
    saveAccount(outlook)
    listed = [{ remote: '/cal/work/', name: 'Work', writable: true }]
    const meeting = (uid, h) => [
      `UID:${uid}`,
      `DTSTART:${stamp(soon + h * HOUR)}`,
      `DTEND:${stamp(soon + (h + 1) * HOUR)}`,
      'SUMMARY:Team Weekly',
      'LOCATION:Teams',
      'ORGANIZER;CN=Dorian:mailto:dorian@northwind.test',
      'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:me@example.com',
      'ATTENDEE;PARTSTAT=ACCEPTED:mailto:nora@northwind.test',
    ]
    changes = () => ({
      cursor: '1',
      all: [
        { href: '/now.ics', ics: ics([meeting('now', 2)], []) },
        { href: '/later.ics', ics: ics([meeting('later', 170)], []) },
      ],
    })
    await calendars.refreshNow()
    const mail = (from = 'jonas@northwind.test') => ({
      subject: 'WG: Team Weekly',
      messageId: '<forward@outlook.com>',
      text: 'Microsoft Outlook Web Access: https://outlook.office365.com/owa/northwind.test/?itemid=AAMk&exvsurl=1&path=/calendar/item',
      from: { value: [{ name: 'Jan', address: from }] },
      headers: new Map([['thread-topic', 'Team Weekly']]),
      attachments: [],
    })
    exchange.meetings['<forward@outlook.com>'] = {
      type: 'meetingRequest',
      subject: 'Team Weekly',
      eventId: '/now.ics',
      start: new Date(soon + 2 * HOUR).toISOString(),
      end: new Date(soon + 3 * HOUR).toISOString(),
      allDay: false,
      location: 'Teams',
    }
    const id = calendars.occurrenceOf(sources.list()[0].id, 'now').id
    expect(await meetingIn(outlook, new CalendarMail(outlook, mail()).ask())).toMatchObject({
      method: 'REQUEST',
      uid: 'now',
      summary: 'Team Weekly',
      location: 'Teams',
      cancelled: false,
      organizer: { address: 'dorian@northwind.test' },
      attendees: expect.arrayContaining([expect.objectContaining({ address: 'nora@northwind.test' })]),
      answer: null,
      event: id,
    })
    exchange.meetings['<forward@outlook.com>'].eventId = null
    expect(await meetingIn(outlook, new CalendarMail(outlook, mail()).ask())).toBeNull()
    delete exchange.meetings['<forward@outlook.com>']
    expect(await meetingIn(outlook, new CalendarMail(outlook, mail('dorian@northwind.test')).ask())).toBeNull()
  })

  it('finds an Outlook invitation by its series and occurrence time', async () => {
    const outlook = { ...account, kind: 'microsoft' }
    saveAccount(outlook)
    listed = [{ remote: '/cal/work/', name: 'Work', writable: true }]
    const event = (uid) => [
      `UID:${uid}`,
      `DTSTART:${stamp(soon)}`,
      `DTEND:${stamp(soon + HOUR)}`,
      'SUMMARY:Townhall Meeting',
      'ORGANIZER:mailto:organizer@example.com',
      'ATTENDEE;PARTSTAT=TENTATIVE:mailto:me@example.com',
    ]
    changes = () => ({
      cursor: '1',
      all: [
        { href: '/occurrence.ics', ics: ics([[...event('townhall'), `RECURRENCE-ID:${stamp(soon)}`, 'X-DISPATCH-SERIES:series', 'X-DISPATCH-RRULE:FREQ=WEEKLY;INTERVAL=4']], []) },
        { href: '/other.ics', ics: ics([event('other')], []) },
      ],
    })
    await calendars.refreshNow()
    const ask = { topic: 'Townhall Meeting', messageId: '<townhall@example.com>' }
    exchange.meetings[ask.messageId] = { type: 'meetingRequest', eventId: 'series', start: new Date(soon).toISOString() }
    expect(await meetingIn(outlook, ask)).toMatchObject({ uid: 'townhall', summary: 'Townhall Meeting', repeat: 'FREQ=WEEKLY;INTERVAL=4' })
    const start = new Date(soon).toISOString()
    const end = new Date(soon + HOUR).toISOString()
    expect(calendars.clashes(start, end, { uid: 'townhall' })).toHaveLength(1)
    exchange.meetings[ask.messageId].eventId = null
    expect(await meetingIn(outlook, ask)).toBeNull()
    expect(calendars.clashes(start, end, { uid: 'another-invitation' })).toHaveLength(2)
  })

  it('names the event an invitation calls off', async () => {
    saveAccount(account)
    listed = [{ remote: '/cal/work/', name: 'Work', writable: true }]
    const called = (status) => [
      ...lunch,
      'ORGANIZER:mailto:anna@example.com',
      'ATTENDEE;PARTSTAT=ACCEPTED:mailto:me@example.com',
      `STATUS:${status}`,
    ]
    const message = {
      attachments: [
        { contentType: 'text/calendar', content: Buffer.from(ics([called('CANCELLED')], ['METHOD:CANCEL'])) },
      ],
    }
    changes = () => ({ cursor: '1', all: [{ href: '/lunch.ics', ics: ics([called('CONFIRMED')], []) }] })
    await calendars.refreshNow()
    const ask = new CalendarMail(account, message).ask()
    expect(ask).toEqual({ uid: 'lunch', start: expect.any(String) })
    expect(await meetingIn(account, ask)).toBeNull()
    changes = () => ({ cursor: '2', all: [{ href: '/lunch.ics', ics: ics([called('CANCELLED')], []) }] })
    await calendars.refreshNow()
    expect(await meetingIn(account, ask)).toMatchObject({
      cancelled: true,
      event: calendars.occurrenceOf(sources.list()[0].id, 'lunch').id,
    })
  })

  it('drops a calendar deleted at the account’s host', async () => {
    saveAccount(account)
    listed = [
      { remote: '/cal/work/', name: 'Work' },
      { remote: '/cal/trip/', name: 'Trip' },
    ]
    changes = () => ({ cursor: '1', all: [{ href: '/lunch.ics', ics: ics([lunch], []) }] })
    await calendars.refreshNow()
    const trip = () => sources.list().find((c) => c.name === 'Trip')
    const id = trip().id

    listed = [{ remote: '/cal/work/', name: 'Work' }]
    expect(await calendars.fetchNow(id)).toBe(true)
    expect(trip()).toBeUndefined()

    listed = [
      { remote: '/cal/work/', name: 'Work' },
      { remote: '/cal/trip/', name: 'Trip' },
    ]
    await calendars.refreshNow()
    listed = [{ remote: '/cal/work/', name: 'Work' }]
    changes = (calendar) => {
      if (calendar.remote === '/cal/trip/') throw Object.assign(new Error('Not Found'), { status: 404 })
      return { cursor: '2' }
    }
    expect(await calendars.refresh(trip().id)).toBe(true)
    expect(trip()).toBeUndefined()
    expect(sources.list().map((c) => [c.name, c.error])).toEqual([['Work', null]])

    listed = [
      { remote: '/cal/work/', name: 'Work' },
      { remote: '/cal/trip/', name: 'Trip' },
    ]
    changes = () => ({ cursor: '3' })
    await calendars.refreshNow()
    listed = [{ remote: '/cal/work/', name: 'Work' }]
    expect(await calendars.refreshNow()).toBe(true)
  })

  it('forgets what was kept for a calendar deleted at the account’s host', async () => {
    saveAccount(account)
    listed = [
      { remote: '/cal/work/', name: 'Work' },
      { remote: '/cal/trip/', name: 'Trip' },
    ]
    changes = () => ({ cursor: '1' })
    await calendars.refreshNow()
    const id = sources.list().find((c) => c.name === 'Trip').id
    calendars.update(id, { name: 'Holiday', hidden: true })
    copy.data().prepare('INSERT INTO waiting (calendar, action) VALUES (?, ?)').run(id, JSON.stringify({ kind: 'remove' }))

    listed = [{ remote: '/cal/work/', name: 'Work' }]
    await calendars.refreshNow()
    expect(writing.waitsIn(id)).toBe(false)
    expect(calendarChoices()).toMatchObject({ names: {}, hidden: [] })
  })

  it('takes in changes and removals since its cursor', async () => {
    saveAccount(account)
    listed = [{ remote: '/cal/work/', name: 'Work', writable: true }]
    changes = () => ({
      cursor: '1',
      all: [
        { href: '/a.ics', ics: ics([lunch], []) },
        { href: '/b.ics', ics: ics([standup], []) },
      ],
    })
    await calendars.refreshNow()
    const seen = []
    changes = (calendar) => (seen.push(calendar.cursor), { cursor: '2', removed: ['/b.ics'] })
    await calendars.refreshNow('acc')
    expect(seen).toEqual(['1'])
    expect(summaries(calendars.between(soon, soon + 24 * HOUR))).toEqual(['Lunch'])
    listed = []
    await calendars.refreshNow()
    expect(sources.list()).toEqual([])
    expect(calendars.between(soon, soon + 24 * HOUR, { hidden: true })).toEqual([])
  })

  it('fetches a failing calendar again once its account is reachable', async () => {
    vi.useFakeTimers()
    try {
      saveAccount(account)
      listed = [{ remote: '/cal/work/', name: 'Work' }]
      changes = () => {
        throw Object.assign(new Error('Internal Server Error'), { status: 500 })
      }
      for (let i = 0; i < 8; i++) await calendars.refreshNow()
      changes = () => ({ cursor: '1', all: [{ href: '/lunch.ics', ics: ics([lunch], []) }] })
      const changed = vi.fn()
      calendars.onCalendarsChanged({ changed })
      calendars.start()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(changed).not.toHaveBeenCalled()

      reach.wentDown('acc')
      reach.cameBack('acc')
      await vi.advanceTimersByTimeAsync(60_000)
      expect(changed).toHaveBeenCalled()
      expect(sources.list().map((c) => c.error)).toEqual([null])
    } finally {
      listed = []
      calendars.stop()
      calendars.onCalendarsChanged({ changed: () => {} })
      reach.reset()
      vi.useRealTimers()
    }
  })
})

describe('writing to an account’s calendar', () => {
  const account = { id: 'writer', kind: 'password', email: 'writer@example.com', name: 'Writer', imap: {}, smtp: {} }
  let stored
  let done
  beforeAll(() => {
    sources.addSource('writing', (a) => a?.id === 'writer', {
      calendars: async () => [{ remote: '/cal/home/', name: 'Home', writable: true }],
      changes: async () => ({
        cursor: null,
        all: Object.entries(stored).map(([href, text]) => ({ href, etag: null, ics: text })),
      }),
      create: async (owner, calendar, draft) => {
        done.push(['create', draft])
        stored[`/cal/home/${draft.summary}.ics`] = ics(
          [
            [
              `UID:${draft.summary}`,
              `DTSTART:${stamp(Date.parse(draft.start))}`,
              `DTEND:${stamp(Date.parse(draft.end))}`,
              `SUMMARY:${draft.summary}`,
            ],
          ],
          [],
        )
      },
      update: async (owner, calendar, resource, patch, { which }) => {
        done.push(['update', resource.href, resource.key, resource.was, patch, which])
        if (which === 'following' && patch.summary === 'Split') {
          stored['/cal/home/split.ics'] = ics(
            [
              [
                'UID:split',
                `DTSTART:${stamp(Date.parse(resource.key))}`,
                `DTEND:${stamp(Date.parse(resource.key) + HOUR)}`,
                'SUMMARY:Split',
              ],
            ],
            [],
          )
          return { made: { href: '/cal/home/split.ics' } }
        }
      },
      remove: async (owner, calendar, resource, { which }) => (
        done.push(['remove', resource.href, which]),
        delete stored[resource.href]
      ),
      respond: async (owner, calendar, resource, answer, { tell }) => {
        done.push(['respond', resource.uid, answer, ...(tell ? [] : ['untold'])])
        stored[resource.href] = stored[resource.href].replace(/PARTSTAT=[A-Z-]+(?=:mailto:writer@)/, `PARTSTAT=${answer.toUpperCase()}`)
      },
    })
  })
  beforeEach(async () => {
    saveAccount(account)
    stored = {
      '/cal/home/standup.ics': ics([standup], []),
      '/cal/home/lunch.ics': ics(
        [[...lunch, 'ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:writer@example.com', 'ORGANIZER:mailto:anna@example.com']],
        [],
      ),
    }
    done = []
    await calendars.refreshNow()
  })

  it('makes an event in a calendar that can have them', async () => {
    const [home] = sources.writableCalendars()
    expect(home).toMatchObject({ name: 'Home', writable: true })
    await writing.create(home.id, {
      summary: 'Dentist',
      start: new Date(soon + 6 * HOUR).toISOString(),
      end: new Date(soon + 7 * HOUR).toISOString(),
    })
    expect(done).toEqual([['create', expect.objectContaining({ summary: 'Dentist' })]])
    expect(summaries(calendars.between(soon, soon + 24 * HOUR))).toEqual(['Standup', 'Lunch', 'Dentist'])
  })

  it('changes an occurrence with what it is', async () => {
    const [first, , secondStandup] = calendars.between(soon, soon + 48 * HOUR)
    expect(reading.event(first.id)).toMatchObject({
      writable: true,
      mine: true,
      answer: null,
      reminders: null,
      kind: 'writing',
    })
    await writing.change(secondStandup.id, { summary: 'Later' }, { which: 'one' })
    expect(done).toEqual([
      [
        'update',
        '/cal/home/standup.ics',
        secondStandup.start,
        { start: secondStandup.start, end: secondStandup.end },
        { summary: 'Later' },
        'one',
      ],
    ])
    await writing.remove(first.id, { which: 'all' })
    await writing.settled()
    expect(done.at(-1)).toEqual(['remove', '/cal/home/standup.ics', 'all'])
    expect(summaries(calendars.between(soon, soon + 48 * HOUR))).toEqual(['Lunch'])
  })

  it('says how an event repeats', async () => {
    const [first, lunchShown] = calendars.between(soon, soon + 24 * HOUR)
    expect(reading.event(first.id)).toMatchObject({ repeats: true, repeat: 'FREQ=DAILY;COUNT=3' })
    expect(reading.event(lunchShown.id)).toMatchObject({ repeats: false, repeat: null })
    await writing.change(first.id, { summary: 'Later' }, { which: 'following' })
    await writing.create(sources.writableCalendars()[0].id, {
      summary: 'Dentist',
      start: new Date(soon + 6 * HOUR).toISOString(),
      end: new Date(soon + 7 * HOUR).toISOString(),
      repeat: 'FREQ=WEEKLY;UNTIL=20991231',
    })
    await writing.settled()
    const dentist = calendars.between(soon, soon + 24 * HOUR).find((o) => o.summary === 'Dentist')
    await writing.change(dentist.id, { repeat: 'FREQ=MONTHLY;UNTIL=20991231' }, { which: 'following' })
    await writing.settled()
    expect(done).toEqual([
      ['update', '/cal/home/standup.ics', first.start, expect.anything(), { summary: 'Later' }, 'following'],
      [
        'create',
        expect.objectContaining({
          timeZone: 'Europe/Berlin',
          repeat: expect.stringMatching(/^FREQ=WEEKLY;UNTIL=20991231T\d{6}Z$/),
        }),
      ],
      [
        'update',
        '/cal/home/Dentist.ics',
        dentist.start,
        expect.anything(),
        { repeat: expect.stringMatching(/^FREQ=MONTHLY;UNTIL=20991231T\d{6}Z(;BYMONTHDAY=(-1|[\d,]+;BYSETPOS=-1))?$/) },
        'all',
      ],
    ])
  })

  it('gives an event that repeats in UTC the zone UTC', async () => {
    const [first, lunchShown] = calendars.between(soon, soon + 24 * HOUR)
    expect(reading.event(first.id).timeZone).toBe('UTC')
    expect(reading.event(lunchShown.id).timeZone).toBeNull()
    await writing.change(first.id, { repeat: 'FREQ=DAILY;UNTIL=20991231' }, { which: 'all' })
    expect(done.at(-1)[4]).toEqual({ repeat: 'FREQ=DAILY;UNTIL=20991231T235959Z' })
  })

  it('gives the reminders Dispatch keeps to the event that takes over', async () => {
    const [home] = sources.writableCalendars()
    saveCalendarChoices({ reminders: { [home.id]: { standup: [60] } } })
    const [, , second] = calendars.between(soon, soon + 48 * HOUR)
    await writing.change(second.id, { summary: 'Split' }, { which: 'following' })
    await writing.settled()
    expect(calendarChoices().reminders[home.id]).toEqual({ standup: [60], split: [60] })
  })

  it('answers an invitation in the calendar by its UID', async () => {
    const id = calendars.invitedOccurrence('writer', 'lunch')
    expect(reading.event(id)).toMatchObject({ summary: 'Lunch', mine: false, answer: 'needs-action' })
    expect(calendars.invitedOccurrence('writer', 'standup')).toBeNull()
    await writing.respond(id, 'accepted')
    expect(done).toEqual([['respond', 'lunch', 'accepted']])
    await expect(writing.respond(id, 'perhaps')).rejects.toThrow('not an answer')
  })

  it('gives an answer the invitation already has no more', async () => {
    const id = calendars.invitedOccurrence('writer', 'lunch')
    await (await writing.respond(id, 'accepted')).done
    await (await writing.respond(id, 'accepted')).done
    await (await writing.respond(id, 'declined', { tell: false })).done
    expect(done).toEqual([
      ['respond', 'lunch', 'accepted'],
      ['respond', 'lunch', 'declined', 'untold'],
    ])
  })

  it('leaves changing an invitation to its organizer', async () => {
    const [, lunchShown] = calendars.between(soon, soon + 24 * HOUR)
    expect(lunchShown).toMatchObject({ summary: 'Lunch', mine: false })
    expect(calendars.between(soon, soon + HOUR)[0]).toMatchObject({ summary: 'Standup', mine: true })
    await expect(writing.change(lunchShown.id, { summary: 'Mine now' })).rejects.toThrow('Only its organizer can change more than its reminders.')
    await expect(writing.remove(lunchShown.id)).rejects.toThrow('Answer No to decline it')
    expect(done).toEqual([])
    await (await writing.change(lunchShown.id, { reminders: [30] })).done
    expect(done).toEqual([['update', '/cal/home/lunch.ics', expect.anything(), expect.anything(), { reminders: [30] }, 'all']])
    done.length = 0
    stored['/cal/home/lunch.ics'] = stored['/cal/home/lunch.ics'].replace(
      'SUMMARY:Lunch',
      'SUMMARY:Lunch\r\nSTATUS:CANCELLED',
    )
    await calendars.refreshNow()
    const [, cancelled] = calendars.between(soon, soon + 24 * HOUR)
    await writing.remove(cancelled.id)
    expect(done).toEqual([['remove', '/cal/home/lunch.ics', 'all']])
  })

  it('refuses to write to a subscription', async () => {
    pages['/team.ics'] = { body: ics([lunch]) }
    const team = await calendars.subscribe(`${base}/team.ics`)
    expect(sources.writableCalendars().map((c) => c.name)).toEqual(['Home'])
    await expect(writing.create(team.id, { summary: 'No' })).rejects.toThrow('cannot be changed from Dispatch')
  })
})

describe('reminders', () => {
  it('are kept by Google, Microsoft and CalDAV as each allows', () => {
    expect(keptBy(writerOf('google')?.REMINDERS, [-540, 900, 10, 0, 5, 15, 30])).toEqual({
      theirs: [0, 5, 10, 15, 30],
      ours: [-540, 900],
    })
    expect(keptBy(writerOf('microsoft')?.REMINDERS, [1440, 10, -540])).toEqual({ theirs: [10], ours: [1440, -540] })
    expect(keptBy(writerOf('caldav')?.REMINDERS, [-540, 10])).toEqual({ theirs: [-540, 10], ours: [] })
  })

  const at = (minutes) => soon + minutes * 60_000
  const alarm = ['BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT30M', 'END:VALARM']
  const quiet = [
    'UID:quiet',
    `DTSTART:${stamp(at(60))}`,
    `DTEND:${stamp(at(90))}`,
    'SUMMARY:Quiet',
    'X-DISPATCH-NO-ALARM:TRUE',
  ]
  const early = ['UID:early', `DTSTART:${stamp(at(120))}`, `DTEND:${stamp(at(150))}`, 'SUMMARY:Early', ...alarm]
  const day = ['UID:day', `DTSTART;VALUE=DATE:${stamp(soon).slice(0, 8)}`, 'SUMMARY:Day']
  let held
  const from = (source, list) =>
    summaries(list.filter((o) => sources.list().find((c) => c.id === o.calendar)?.source === source))
  beforeAll(() => {
    sources.addSource('reminding', (a) => a?.id === 'reminded', {
      calendars: async () => [{ remote: '/cal/home/', name: 'Home', writable: true }],
      changes: async () => ({ cursor: null, all: [{ href: '/cal/home/all.ics', etag: null, ics: held }] }),
    })
  })

  it('come ten minutes before a timed event', async () => {
    saveAccount({
      id: 'reminded',
      kind: 'password',
      email: 'reminded@example.com',
      name: 'Reminded',
      imap: {},
      smtp: {},
    })
    held = ics([standup, quiet, early, day], [])
    await calendars.refreshNow()
    expect(from('reminded', calendars.due(at(-11), at(-10)))).toEqual(['Standup'])
    expect(from('reminded', calendars.due(at(-10), at(89)))).toEqual([])
    expect(from('reminded', calendars.due(at(89), at(90)))).toEqual(['Early'])
    expect(from('reminded', calendars.due(at(24 * 60 - 11), at(24 * 60 - 10)))).toEqual(['Standup'])
  })

  it('are not told of a meeting over by the time they would show', async () => {
    saveAccount({
      id: 'reminded',
      kind: 'password',
      email: 'reminded@example.com',
      name: 'Reminded',
      imap: {},
      smtp: {},
    })
    held = ics([standup], [])
    await calendars.refreshNow()
    expect(from('reminded', calendars.due(at(-11), at(16)))).toEqual([])
    expect(from('reminded', calendars.due(at(-11), at(5)))).toEqual(['Standup'])
  })

  it('come for a subscription’s event only when the feed gives it a VALARM', async () => {
    pages['/team.ics'] = { body: ics([standup, quiet, early, day]) }
    await calendars.subscribe(`${base}/team.ics`)
    expect(from('subscription', calendars.due(at(-11), at(0)))).toEqual([])
    expect(from('subscription', calendars.due(at(89), at(90)))).toEqual(['Early'])
    const standupShown = calendars
      .between(soon, soon + HOUR)
      .find(
        (o) => o.summary === 'Standup' && sources.list().find((c) => c.id === o.calendar)?.source === 'subscription',
      )
    expect(reading.event(standupShown.id)).toMatchObject({ summary: 'Standup', reminders: [] })
  })

  it('come as long before an event as each of its VALARMs says', async () => {
    saveAccount({
      id: 'reminded',
      kind: 'password',
      email: 'reminded@example.com',
      name: 'Reminded',
      imap: {},
      smtp: {},
    })
    const twice = [
      'UID:twice',
      `DTSTART:${stamp(at(120))}`,
      `DTEND:${stamp(at(150))}`,
      'SUMMARY:Twice',
      ...alarm,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:-P1D',
      'END:VALARM',
    ]
    const nineOn = [
      'UID:nine',
      `DTSTART;VALUE=DATE:${stamp(soon).slice(0, 8)}`,
      'SUMMARY:Day at nine',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'TRIGGER:PT540M',
      'END:VALARM',
    ]
    held = ics([twice, day, nineOn], [])
    await calendars.refreshNow()
    expect(from('reminded', calendars.due(at(89), at(90)))).toEqual(['Twice'])
    expect(from('reminded', calendars.due(at(120 - 24 * 60 - 1), at(120 - 24 * 60)))).toEqual(['Twice'])
    expect(
      reading.event(calendars.between(at(119), at(121)).find((o) => o.summary === 'Twice').id).reminders,
    ).toEqual([1440, 30])
    const nine = new Date(
      `${calendars.between(soon - 86_400_000, soon + 86_400_000).find((o) => o.summary === 'Day').start}T09:00:00`,
    ).getTime()
    expect(from('reminded', calendars.due(nine - 1, nine))).toEqual(['Day at nine'])
  })

  it('come at the start of an event without a length', async () => {
    saveAccount({ id: 'reminded', kind: 'password', email: 'reminded@example.com', name: 'Reminded', imap: {}, smtp: {} })
    const alarmAtStart = ['BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:PT0M', 'END:VALARM']
    held = ics([['UID:tablet', `DTSTART:${stamp(at(60))}`, 'SUMMARY:Take tablet', ...alarmAtStart], ['UID:water', `DTSTART:${stamp(at(90))}`, 'SUMMARY:Drink water', 'X-DISPATCH-NO-ALARM:TRUE']], [])
    await calendars.refreshNow()
    const water = calendars.between(at(89), at(91)).find((o) => o.summary === 'Drink water')
    saveCalendarChoices({ reminders: { [water.calendar]: { water: [0] } } })
    const twentySecondsAround = (minutes) => [at(minutes) - 5000, at(minutes) + 15_000]
    expect(from('reminded', calendars.due(...twentySecondsAround(60)))).toEqual(['Take tablet'])
    expect(from('reminded', calendars.due(...twentySecondsAround(90)))).toEqual(['Drink water'])
    expect(from('reminded', calendars.due(at(59), at(75)))).toEqual([])
    saveCalendarChoices({ reminders: {} })
  })

  it('come at the time an alarm names, as a task’s do', async () => {
    saveAccount({ id: 'reminded', kind: 'password', email: 'reminded@example.com', name: 'Reminded', imap: {}, smtp: {} })
    const named = ['UID:named', `DTSTART:${stamp(at(120))}`, `DTEND:${stamp(at(150))}`, 'SUMMARY:Named', 'BEGIN:VALARM', 'ACTION:DISPLAY', `TRIGGER;VALUE=DATE-TIME:${stamp(at(45))}`, 'END:VALARM']
    held = ics([named], [])
    await calendars.refreshNow()
    expect(from('reminded', calendars.due(at(44), at(45)))).toEqual(['Named'])
    expect(from('reminded', calendars.due(at(109), at(110)))).toEqual([])
    expect(reading.event(calendars.between(at(119), at(121)).find((o) => o.summary === 'Named').id).reminders).toEqual([75])
  })
})
