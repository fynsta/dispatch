import { describe, expect, it } from 'vitest'
import { calendarOf, duration, instantOf, readEvent, time, wallTime, zoneBlock } from './ical.ts'
import { components } from '../text/contentlines.ts'

const crlf = (lines) => lines.join('\r\n') + '\r\n'

// As Outlook sends one: a Windows zone name, which only the calendar's own VTIMEZONE explains.
const OUTLOOK_ZONE = [
  'BEGIN:VTIMEZONE',
  'TZID:W. Europe Standard Time',
  'BEGIN:STANDARD',
  'DTSTART:16010101T030000',
  'TZOFFSETFROM:+0200',
  'TZOFFSETTO:+0100',
  'RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=10',
  'END:STANDARD',
  'BEGIN:DAYLIGHT',
  'DTSTART:16010101T020000',
  'TZOFFSETFROM:+0100',
  'TZOFFSETTO:+0200',
  'RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=3',
  'END:DAYLIGHT',
  'END:VTIMEZONE',
]
const zones = components(crlf(['BEGIN:VCALENDAR', ...OUTLOOK_ZONE, 'END:VCALENDAR']))[0].children
const line = (value, params = {}) => ({ name: 'DTSTART', params, value })

describe('the text of a calendar', () => {
  const lines = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:a', 'SUMMARY:Long', ' name', 'DTSTART:20261101T100000Z', 'END:VEVENT', 'END:VCALENDAR']

  it('reads one that begins with a byte order mark', () => {
    expect(calendarOf(`﻿${crlf(lines)}`)?.events).toHaveLength(1)
  })

  it('reads one whose lines end with a carriage return alone, folded ones too', () => {
    const read = calendarOf(lines.join('\r'))
    expect(read?.events).toHaveLength(1)
    expect(readEvent(read.events[0]).summary).toBe('Longname')
  })
})

describe('the time zone written beside an event', () => {
  it('gives the offsets of every year by its yearly rules, as the zone has them, read by what it defines alone', () => {
    for (const zone of ['Europe/Berlin', 'America/New_York', 'Pacific/Auckland', 'Australia/Lord_Howe', 'Asia/Kolkata']) {
      // Under a name no system knows, so that only its own parts say what it is.
      const block = zoneBlock(zone, Date.UTC(2026, 5, 1)).map((l) => (l === `TZID:${zone}` ? 'TZID:Custom' : l))
      const read = calendarOf(['BEGIN:VCALENDAR', ...block, 'END:VCALENDAR'].join('\r\n'))
      for (const wall of ['20260115T120000', '20260701T120000', '20271201T120000', '20280701T120000', '20310115T120000', '20350701T120000']) {
        const defined = wallTime({ name: 'DTSTART', params: { TZID: 'Custom' }, value: wall }, read.zones)
        const named = wallTime({ name: 'DTSTART', params: { TZID: zone }, value: wall })
        expect([zone, wall, defined.instant(defined.wall)]).toEqual([zone, wall, named.instant(named.wall)])
      }
    }
  })
})

describe('a wall time the clocks make twice or never', () => {
  const at = (wall) => time({ name: 'DTSTART', params: { TZID: 'Europe/Berlin' }, value: wall }).at

  it('is the first time it happens when the clocks are put back, and the time after the gap when put forward', () => {
    // 25 October 2026, 02:30, is 00:30 UTC in summer time and 01:30 UTC in winter time.
    expect(at('20261025T023000')).toBe('2026-10-25T00:30:00.000Z')
    expect(at('20261025T033000')).toBe('2026-10-25T02:30:00.000Z')
    expect(at('20261025T013000')).toBe('2026-10-24T23:30:00.000Z')
    // 29 March 2026, 02:30, does not happen.
    expect(at('20260329T023000')).toBe('2026-03-29T01:30:00.000Z')
    expect(at('20260329T033000')).toBe('2026-03-29T01:30:00.000Z')
    expect(at('20260329T013000')).toBe('2026-03-29T00:30:00.000Z')
  })
})

describe('time', () => {
  it('reads UTC, all-day and floating times', () => {
    expect(time(line('20261022T080000Z'))).toEqual({ at: '2026-10-22T08:00:00.000Z', allDay: false })
    expect(time(line('20261022', { VALUE: 'DATE' }))).toEqual({ at: '2026-10-22', allDay: true })
    // Floating is this Mac's time, which the tests keep in Berlin.
    expect(time(line('20261022T100000'))).toEqual({ at: '2026-10-22T08:00:00.000Z', allDay: false })
  })

  it('reads IANA zones on both sides of a change to winter time', () => {
    expect(time(line('20261024T100000', { TZID: 'Europe/Berlin' })).at).toBe('2026-10-24T08:00:00.000Z')
    expect(time(line('20261026T100000', { TZID: 'Europe/Berlin' })).at).toBe('2026-10-26T09:00:00.000Z')
    expect(time(line('20261022T100000', { TZID: 'America/New_York' })).at).toBe('2026-10-22T14:00:00.000Z')
  })

  it('reads a zone the calendar defines, by its own rules for summer and winter', () => {
    const tz = { TZID: 'W. Europe Standard Time' }
    expect(time(line('20261024T100000', tz), zones).at).toBe('2026-10-24T08:00:00.000Z')
    expect(time(line('20261026T100000', tz), zones).at).toBe('2026-10-26T09:00:00.000Z')
    expect(time(line('20260328T100000', tz), zones).at).toBe('2026-03-28T09:00:00.000Z')
    expect(time(line('20260330T100000', tz), zones).at).toBe('2026-03-30T08:00:00.000Z')
    expect(time(line('20260115T100000', tz), zones).at).toBe('2026-01-15T09:00:00.000Z')
  })

  it('reads a zone without summer time, which Outlook gives one STANDARD part from 1601 and no RRULE', () => {
    const fixed = (tzid, offset) => ['BEGIN:VTIMEZONE', `TZID:${tzid}`, 'BEGIN:STANDARD', 'DTSTART:16010101T000000', `TZOFFSETFROM:${offset}`, `TZOFFSETTO:${offset}`, 'END:STANDARD', 'END:VTIMEZONE']
    const outlook = components(crlf(['BEGIN:VCALENDAR', ...fixed('India Standard Time', '+0530'), ...fixed('Tokyo Standard Time', '+0900'), 'END:VCALENDAR']))[0].children
    expect(time(line('20261024T100000', { TZID: 'India Standard Time' }), outlook).at).toBe('2026-10-24T04:30:00.000Z')
    expect(time(line('20260115T100000', { TZID: 'India Standard Time' }), outlook).at).toBe('2026-01-15T04:30:00.000Z')
    expect(time(line('20261024T100000', { TZID: 'Tokyo Standard Time' }), outlook).at).toBe('2026-10-24T01:00:00.000Z')
  })

  it('reads a zone that lists its old rules too only by the rules in force, which end at their UNTIL', () => {
    // Eastern time as older calendars give it: the rules until 2006 (April to October), and those from 2007 (March to November).
    const eastern = components(crlf([
      'BEGIN:VCALENDAR', 'BEGIN:VTIMEZONE', 'TZID:Eastern Standard Time',
      'BEGIN:STANDARD', 'DTSTART:19671029T020000', 'RRULE:FREQ=YEARLY;UNTIL=20061029T060000Z;BYMONTH=10;BYDAY=-1SU', 'TZOFFSETFROM:-0400', 'TZOFFSETTO:-0500', 'END:STANDARD',
      'BEGIN:DAYLIGHT', 'DTSTART:19870405T020000', 'RRULE:FREQ=YEARLY;UNTIL=20060402T070000Z;BYMONTH=4;BYDAY=1SU', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0400', 'END:DAYLIGHT',
      'BEGIN:STANDARD', 'DTSTART:20071104T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'TZOFFSETFROM:-0400', 'TZOFFSETTO:-0500', 'END:STANDARD',
      'BEGIN:DAYLIGHT', 'DTSTART:20070311T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0400', 'END:DAYLIGHT',
      'END:VTIMEZONE', 'END:VCALENDAR',
    ]))[0].children
    const at = (wall) => time(line(wall, { TZID: 'Eastern Standard Time' }), eastern).at
    // The last Sunday of October is no longer when summer time ends: it is still summer time on the 30th.
    expect(at('20261030T120000')).toBe('2026-10-30T16:00:00.000Z')
    expect(at('20261102T120000')).toBe('2026-11-02T17:00:00.000Z')
    expect(at('20260320T120000')).toBe('2026-03-20T16:00:00.000Z')
    // Before the new rules, the old ones.
    expect(at('20050405T120000')).toBe('2005-04-05T16:00:00.000Z')
    expect(at('20051030T120000')).toBe('2005-10-30T17:00:00.000Z')
  })

  it('is null for what is not a time', () => {
    expect(time(undefined)).toBeNull()
    expect(time(line('tomorrow'))).toBeNull()
  })
})

describe('wallTime', () => {
  it('turns wall times in its zone into instants, keeping the time of day over a change to winter time', () => {
    const read = wallTime(line('20261024T100000', { TZID: 'Europe/Berlin' }))
    expect(new Date(read.instant(read.wall)).toISOString()).toBe('2026-10-24T08:00:00.000Z')
    expect(new Date(read.instant(read.wall + 3 * 86_400_000)).toISOString()).toBe('2026-10-27T09:00:00.000Z')
  })

  it('reads one of a list, as EXDATE gives them', () => {
    const exdate = { name: 'EXDATE', params: { TZID: 'Europe/Berlin' }, value: '20261024T100000,20261031T100000' }
    expect(wallTime(exdate, [], '20261031T100000').wall).toBe(Date.UTC(2026, 9, 31, 10))
  })
})

describe('duration', () => {
  it('reads weeks, days and times', () => {
    expect(duration('PT1H30M')).toBe(90 * 60_000)
    expect(duration('P1D')).toBe(86_400_000)
    expect(duration('P2W')).toBe(14 * 86_400_000)
    expect(duration('-PT15M')).toBe(-15 * 60_000)
  })

  it('is null for what is not one', () => {
    expect(duration('')).toBeNull()
    expect(duration('P')).toBeNull()
    expect(duration('PT')).toBeNull()
    expect(duration('1 hour')).toBeNull()
  })
})

describe('readEvent', () => {
  const event = (...lines) => calendarOf(crlf(['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:a', ...lines, 'END:VEVENT', 'END:VCALENDAR'])).events[0]

  it('ends an event that gives a DURATION after it', () => {
    expect(readEvent(event('DTSTART:20261022T080000Z', 'DURATION:PT45M'))).toMatchObject({ start: '2026-10-22T08:00:00.000Z', end: '2026-10-22T08:45:00.000Z' })
    expect(readEvent(event('DTSTART;VALUE=DATE:20261022', 'DURATION:P2D'))).toMatchObject({ start: '2026-10-22', end: '2026-10-24', allDay: true })
  })

  it('leaves the end out when the event gives none', () => {
    expect(readEvent(event('DTSTART:20261022T080000Z')).end).toBeNull()
  })

  it('is null without a start', () => {
    expect(readEvent(event('SUMMARY:When?'))).toBeNull()
  })
})

describe('instantOf', () => {
  it('takes the first time of a wall time the clocks show twice, in zones ahead of UTC and behind it', () => {
    const wall = (iso) => Date.parse(`${iso}Z`)
    expect(new Date(instantOf(wall('2026-10-25T02:30:00'), 'Europe/Berlin')).toISOString()).toBe('2026-10-25T00:30:00.000Z')
    expect(new Date(instantOf(wall('2026-11-01T01:30:00'), 'America/New_York')).toISOString()).toBe('2026-11-01T05:30:00.000Z')
    expect(new Date(instantOf(wall('2026-10-26T09:00:00'), 'Europe/Berlin')).toISOString()).toBe('2026-10-26T08:00:00.000Z')
  })
})
