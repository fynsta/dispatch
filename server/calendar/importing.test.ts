import { beforeEach, describe, expect, it, vi } from 'vitest'
import { standIn } from '../../test/stand-in.ts'
import * as calendars from './calendars.ts'
import * as copy from './copy.ts'
import * as writing from './writing.ts'
import { eventsToImport, importEvents } from './importing.ts'
import { msOf } from '../text/dates.ts'

vi.mock('./calendars.ts', { spy: true })
vi.mock('./copy.ts', { spy: true })
vi.mock('./writing.ts', { spy: true })

const ics = (...events) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...events.flatMap((e) => ['BEGIN:VEVENT', ...e, 'END:VEVENT']), 'END:VCALENDAR', ''].join('\r\n')
const concert = ['UID:concert', 'DTSTART;TZID=Europe/Berlin:20270115T200000', 'DTEND;TZID=Europe/Berlin:20270115T223000', 'SUMMARY:Concert', 'LOCATION:Alte Oper', 'BEGIN:VALARM', 'TRIGGER:-PT1H', 'ACTION:DISPLAY', 'END:VALARM']
const holiday = ['UID:holiday', 'DTSTART;VALUE=DATE:20270201', 'DTEND;VALUE=DATE:20270203', 'SUMMARY:Holiday']
const weekly = ['UID:yoga', 'DTSTART:20270104T180000Z', 'DURATION:PT1H', 'RRULE:FREQ=WEEKLY;COUNT=4', 'SUMMARY:Yoga']
const moved = ['UID:yoga', 'RECURRENCE-ID:20270111T180000Z', 'DTSTART:20270111T190000Z', 'DURATION:PT1H', 'SUMMARY:Yoga']
const cancelled = ['UID:off', 'DTSTART:20270105T180000Z', 'SUMMARY:Off', 'STATUS:CANCELLED']

describe('eventsToImport', () => {
  it('reads times, places, reminders and repeats', () => {
    expect(eventsToImport(ics(concert, holiday, weekly))).toEqual([
      { uid: 'concert', draft: { summary: 'Concert', location: 'Alte Oper', description: '', allDay: false, start: '2027-01-15T19:00:00.000Z', end: '2027-01-15T21:30:00.000Z', timeZone: 'Europe/Berlin', reminders: [60] } },
      { uid: 'holiday', draft: { summary: 'Holiday', location: '', description: '', allDay: true, start: '2027-02-01', end: '2027-02-03' } },
      { uid: 'yoga', draft: { summary: 'Yoga', location: '', description: '', allDay: false, start: '2027-01-04T18:00:00.000Z', end: '2027-01-04T19:00:00.000Z', repeat: 'FREQ=WEEKLY;COUNT=4' } },
    ])
  })

  it('leaves out moved occurrences and canceled events', () => {
    expect(eventsToImport(ics(weekly, moved, cancelled)).map((e) => e.draft.summary)).toEqual(['Yoga'])
  })
})

describe('importEvents', () => {
  let made
  let held
  beforeEach(() => {
    made = []
    held = []
    standIn(copy, { keptSpan: () => ({ from: Date.parse('2027-01-10'), to: Date.parse('2027-03-01') }) })
    standIn(calendars, { holds: (calendar, summary, startMs) => held.some(([title, start]) => title === summary && msOf(start) === startMs) })
    standIn(writing, { create: async (calendar, draft) => (made.push([calendar, draft.summary]), { id: null, done: Promise.resolve({ uid: null, mail: [] }) }) })
  })

  it('adds the events the calendar does not hold yet', async () => {
    held = [['Holiday', '2027-02-01']]
    expect(await importEvents('home', ics(concert, holiday))).toEqual({ added: 1, known: 1 })
    expect(made).toEqual([['home', 'Concert']])
  })

  it('knows a repeating event begun before the days kept by an occurrence among them', async () => {
    held = [['Yoga', '2027-01-18T18:00:00.000Z']]
    expect(await importEvents('home', ics(weekly))).toEqual({ added: 0, known: 1 })
    expect(made).toEqual([])
  })

  it('refuses a file without events', async () => {
    await expect(importEvents('home', ics())).rejects.toThrow('There are no events in this file.')
  })
})
