import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { saveAccount } from '../accounts/accounts.ts'
import * as calendars from './calendars.ts'
import * as copy from './copy.ts'
import * as reading from './reading.ts'
import * as sources from './sources.ts'
import * as writing from './writing.ts'
import { saveCalendarChoices } from './choices.ts'
import { newEvent } from './events.ts'
import { eventsToImport, importEvents, restoreEvent } from './importing.ts'

const ics = (...events) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events.flatMap((e) => ['BEGIN:VEVENT', ...e, 'END:VEVENT']), 'END:VCALENDAR', ''].join('\r\n')
const concert = ['UID:concert', 'DTSTART;TZID=Europe/Berlin:20270115T200000', 'DTEND;TZID=Europe/Berlin:20270115T223000', 'SUMMARY:Concert', 'LOCATION:Alte Oper', 'BEGIN:VALARM', 'TRIGGER:-PT1H', 'ACTION:DISPLAY', 'END:VALARM']
const holiday = ['UID:holiday', 'DTSTART;VALUE=DATE:20270201', 'DTEND;VALUE=DATE:20270203', 'SUMMARY:Holiday']
const weekly = ['UID:yoga', 'DTSTART:20270104T180000Z', 'DURATION:PT1H', 'RRULE:FREQ=WEEKLY;COUNT=4', 'SUMMARY:Yoga']
const moved = ['UID:yoga', 'RECURRENCE-ID:20270111T180000Z', 'DTSTART:20270111T190000Z', 'DURATION:PT1H', 'SUMMARY:Yoga']
const cancelled = ['UID:off', 'DTSTART:20270105T180000Z', 'SUMMARY:Off', 'STATUS:CANCELLED']

const drafts = (...args) => eventsToImport(...args).events.map((e) => e.draft)

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-01T12:00:00Z') })
  sources.addSource('importing', (a) => a?.id === 'importing', {
    calendars: async () => [{ remote: '/cal/home/', name: 'Home', writable: true }],
    changes: async () => ({ cursor: null, all: stored }),
    create: () => gate.promise,
    remove: () => gate.promise,
    colors: () => [{ id: '11', color: 'red', name: 'Tomato' }],
  })
  saveAccount({ id: 'importing', kind: 'password', email: 'me@example.com', name: 'Me', imap: {}, smtp: {} })
})
afterAll(() => vi.useRealTimers())

let stored
let home
let gate
async function holding(...events) {
  stored = events.map((event, i) => ({ href: `/cal/home/${i}.ics`, etag: null, ics: ics(event) }))
  await calendars.refreshNow()
  home = sources.list().find((c) => c.source === 'importing').id
}
beforeEach(async () => {
  gate = Promise.withResolvers()
  gate.promise.catch(() => {})
  saveCalendarChoices({ subscriptions: [], names: {}, colors: {}, hidden: [] })
  copy.open(mkdtempSync(join(tmpdir(), 'dispatch-importing-')))
  await holding()
})
afterEach(async () => {
  gate.reject(new Error('Refused'))
  await writing.settled()
  copy.close()
})
const shown = (from = '2027-01-01', to = '2027-03-01') => calendars.between(Date.parse(from), Date.parse(to)).filter((o) => o.calendar === home).map((o) => `${o.start} ${o.summary}`)

describe('eventsToImport', () => {
  it('writes no lines a file’s link smuggles in', () => {
    const [draft] = drafts(ics([...concert, 'ATTACH:https://example.com/a%0D%0AATTENDEE:mailto:eve@example.com']))
    expect(draft.files).toHaveLength(1)
    expect(newEvent(draft).ics).not.toMatch(/^ATTENDEE/m)
  })

  it('reads times, places, reminders and repeats', () => {
    expect(drafts(ics(concert, holiday, weekly))).toEqual([
      { summary: 'Concert', location: 'Alte Oper', description: '', allDay: false, start: '2027-01-15T19:00:00.000Z', end: '2027-01-15T21:30:00.000Z', timeZone: 'Europe/Berlin', reminders: [60], files: [] },
      { summary: 'Holiday', location: '', description: '', allDay: true, start: '2027-02-01', end: '2027-02-03', files: [] },
      { summary: 'Yoga', location: '', description: '', allDay: false, start: '2027-01-04T18:00:00.000Z', end: '2027-01-04T19:00:00.000Z', timeZone: 'UTC', repeat: 'FREQ=WEEKLY;COUNT=4', files: [] },
    ])
  })

  it('leaves out moved occurrences and canceled events', () => {
    expect(drafts(ics(weekly, moved, cancelled)).map((d) => d.summary)).toEqual(['Yoga'])
  })

  it('keeps links, linked files and the mail it came from', () => {
    const [linked, booked] = drafts(ics([...concert, 'DESCRIPTION:Doors at 7', 'URL:https://tickets.example/1', 'ATTACH;FILENAME="Plan.pdf":https://tickets.example/plan.pdf'], [...holiday, 'URL:mid:trip%40example.com']))
    expect(linked).toMatchObject({ description: 'Doors at 7\n\nhttps://tickets.example/1', files: [{ name: 'Plan.pdf', url: 'https://tickets.example/plan.pdf' }] })
    expect(booked).toMatchObject({ description: '', mail: { messageId: '<trip@example.com>', subject: 'Holiday' } })
  })

  it('counts the events it cannot read', () => {
    const backwards = ['UID:back', 'DTSTART:20270105T180000Z', 'DTEND:20270105T170000Z', 'SUMMARY:Backwards']
    const oddly = ['UID:odd', 'DTSTART:20270105T180000Z', 'RRULE:FREQ=SOMETIMES', 'SUMMARY:Oddly']
    const { events, failed } = eventsToImport(ics(backwards, concert, oddly, ['UID:none', 'SUMMARY:Timeless']))
    expect(events.map((e) => e.draft.summary)).toEqual(['Concert'])
    expect(failed).toBe(3)
  })
})

describe('importEvents', () => {
  it('adds the events the calendar does not hold yet', async () => {
    await holding(holiday)
    expect(await importEvents(home, [ics(concert), ics(holiday)])).toEqual({ added: 1, known: 1, failed: 0 })
    expect(shown()).toEqual(['2027-01-15T19:00:00.000Z Concert', '2027-02-01 Holiday'])
  })

  it('adds an event given in two files once', async () => {
    expect(await importEvents(home, [ics(concert), ics(concert)])).toEqual({ added: 1, known: 1, failed: 0 })
  })

  it('knows a repeating event begun before the days kept by an occurrence among them', async () => {
    const long = ['UID:long', 'DTSTART:20100104T180000Z', 'DURATION:PT1H', 'RRULE:FREQ=WEEKLY', 'SUMMARY:Choir']
    await holding(['UID:one', 'DTSTART:20270111T180000Z', 'DURATION:PT1H', 'SUMMARY:Choir'])
    expect(await importEvents(home, [ics(long)])).toEqual({ added: 0, known: 1, failed: 0 })
  })

  it('knows an event outside the days kept', async () => {
    const old = ['UID:old', 'DTSTART:20050104T180000Z', 'DURATION:PT1H', 'SUMMARY:Graduation']
    await holding(old)
    expect(await importEvents(home, [ics(old)])).toEqual({ added: 0, known: 1, failed: 0 })
  })

  it('leaves out the canceled dates of a series and moves the moved ones', async () => {
    const calledOff = ['UID:yoga', 'RECURRENCE-ID:20270125T180000Z', 'DTSTART:20270125T180000Z', 'STATUS:CANCELLED', 'SUMMARY:Yoga']
    const outside = [...moved.slice(0, -1), 'SUMMARY:Yoga outside']
    await importEvents(home, [ics([...weekly, 'EXDATE:20270104T180000Z'], outside, calledOff)])
    expect(shown()).toEqual(['2027-01-11T19:00:00.000Z Yoga outside', '2027-01-18T18:00:00.000Z Yoga'])
  })

  it('leaves out days canceled without a time', async () => {
    await importEvents(home, [ics([...weekly, 'EXDATE;VALUE=DATE:20270111,20270118'])])
    expect(shown()).toEqual(['2027-01-04T18:00:00.000Z Yoga', '2027-01-25T18:00:00.000Z Yoga'])
  })

  it('works out no dates up to one far off', () => {
    const since = performance.now()
    const { events } = eventsToImport(ics([...weekly.slice(0, 3), 'RRULE:FREQ=DAILY', 'SUMMARY:Yoga', 'EXDATE:99990101T180000Z', 'RDATE:99990102T180000Z']))
    expect(performance.now() - since).toBeLessThan(1000)
    expect(events[0]).toMatchObject({ removed: ['9999-01-01T18:00:00.000Z'], extra: [{ key: '9999-01-02T18:00:00.000Z' }] })
  })

  it('adds an extra date the series has already once', async () => {
    await importEvents(home, [ics([...weekly, 'RDATE:20270104T180000Z,20270111T180000Z'])])
    expect(shown('2027-01-01', '2027-01-12')).toEqual(['2027-01-04T18:00:00.000Z Yoga', '2027-01-11T18:00:00.000Z Yoga'])
  })

  it('adds the extra dates of a series', async () => {
    await importEvents(home, [ics([...weekly, 'RDATE:20270106T180000Z,20270107T180000Z', 'EXDATE:20270107T180000Z'])])
    expect(shown('2027-01-01', '2027-01-12')).toEqual(['2027-01-04T18:00:00.000Z Yoga', '2027-01-06T18:00:00.000Z Yoga', '2027-01-11T18:00:00.000Z Yoga'])
  })

  it('keeps a series given in UTC at its time across the clock change', async () => {
    await importEvents(home, [ics(['UID:call', 'DTSTART:20270322T090000Z', 'DURATION:PT1H', 'RRULE:FREQ=WEEKLY;COUNT=2', 'SUMMARY:Call'])])
    expect(shown('2027-03-01', '2027-04-10')).toEqual(['2027-03-22T09:00:00.000Z Call', '2027-03-29T09:00:00.000Z Call'])
  })

  it('gives an event the calendar’s own color of that kind', async () => {
    await importEvents(home, [ics([...concert, 'COLOR:red'])])
    expect(reading.event(calendars.between(Date.parse('2027-01-15'), Date.parse('2027-01-16'))[0].id).color).toBe('red')
  })

  it('refuses a file without events', async () => {
    await expect(importEvents(home, [ics()])).rejects.toThrow('There are no events in this file.')
  })
})

describe('restoreEvent', () => {
  const at = (start) => calendars.between(Date.parse('2027-01-01'), Date.parse('2027-03-01')).find((o) => o.start.startsWith(start)).id
  const deleted = async (start, which) => (await writing.remove(at(start), { which })).gone

  it('brings an event back with its reminders and color', async () => {
    await holding([...concert, 'COLOR:red'])
    const gone = await deleted('2027-01-15', 'all')
    expect(shown()).toEqual([])
    await restoreEvent(gone)
    expect(reading.event(at('2027-01-15'))).toMatchObject({ summary: 'Concert', location: 'Alte Oper', reminders: [60], color: 'red' })
  })

  it('has nothing to bring back of an event with guests', async () => {
    const guest = ['ORGANIZER:mailto:me@example.com', 'ATTENDEE;CN=Anna:mailto:anna@example.com']
    await holding([...concert, ...guest])
    expect(await deleted('2027-01-15', 'all')).toBeNull()
  })

  it('has nothing to bring back of a series with guests at one of its times', async () => {
    stored = [{ href: '/cal/home/yoga.ics', etag: null, ics: ics(weekly, [...moved, 'ORGANIZER:mailto:me@example.com', 'ATTENDEE;CN=Anna:mailto:anna@example.com']) }]
    await calendars.refreshNow()
    expect(await deleted('2027-01-04', 'all')).toBeNull()
  })

  it('has nothing to bring back of part of a series', async () => {
    await holding(weekly)
    expect(await deleted('2027-01-11', 'one')).toBeNull()
    expect(await deleted('2027-01-18', 'following')).toBeNull()
  })

  it('brings a series back with the times it was moved to', async () => {
    stored = [{ href: '/cal/home/yoga.ics', etag: null, ics: ics([...weekly, 'EXDATE:20270118T180000Z'], moved) }]
    await calendars.refreshNow()
    const before = shown()
    expect(before).toEqual(['2027-01-04T18:00:00.000Z Yoga', '2027-01-11T19:00:00.000Z Yoga', '2027-01-25T18:00:00.000Z Yoga'])
    const gone = await deleted('2027-01-11', 'all')
    expect(shown()).toEqual([])
    await restoreEvent(gone)
    expect(shown()).toEqual(before)
  })

  it('has nothing to bring back of a canceled event', async () => {
    await holding(cancelled)
    expect(await deleted('2027-01-05', 'all')).toBeNull()
  })
})
