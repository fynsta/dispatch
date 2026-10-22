import { describe, expect, it } from 'vitest'
import { answerIn, changeEvent, draftOf, guestsOf, newEvent, organizes, withoutOccurrence } from './events.js'
import { calendarOf, readEvent } from './ical.js'
import { requestFor } from './invite.js'
import { expand } from './recur.js'

const crlf = (lines) => lines.join('\r\n') + '\r\n'
const me = { name: 'Fynn Starke', address: 'fynn@example.com' }

/** The occurrences a resource makes in October and November 2026, as { key, start, end, summary }. */
function occurrences(ics) {
  const { events, zones } = calendarOf(ics)
  return expand(events, zones, Date.parse('2026-10-01T00:00:00Z'), Date.parse('2026-12-01T00:00:00Z')).map((o) => ({
    key: o.key,
    start: o.start,
    end: o.end,
    summary: readEvent(o.event, zones).summary,
  }))
}

// Weekly on Thursdays at 10:00 in Berlin, four times from 22 October; summer time ends between the first and the second.
const weekly = crlf([
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//Test//EN',
  'BEGIN:VEVENT',
  'UID:standup@example.com',
  'DTSTAMP:20261001T000000Z',
  'SEQUENCE:2',
  'DTSTART;TZID=Europe/Berlin:20261022T100000',
  'DTEND;TZID=Europe/Berlin:20261022T103000',
  'RRULE:FREQ=WEEKLY;COUNT=4',
  'SUMMARY:Standup',
  'X-UNKNOWN-TO-DISPATCH:kept',
  'ORGANIZER;CN=Fynn Starke:mailto:fynn@example.com',
  'ATTENDEE;PARTSTAT=ACCEPTED:mailto:fynn@example.com',
  'ATTENDEE;PARTSTAT=TENTATIVE;CN=Anna:mailto:anna@example.com',
  'END:VEVENT',
  'END:VCALENDAR',
])
const second = { uid: 'standup@example.com', key: '2026-10-29T09:00:00.000Z', was: { start: '2026-10-29T09:00:00.000Z', end: '2026-10-29T09:30:00.000Z' } }

describe('a new event', () => {
  it('is written with its time in the zone it was given in, a VTIMEZONE for that zone, its guests and its reminder', () => {
    const { uid, ics } = newEvent(
      { summary: 'Lunch, with Anna', location: 'Café Rosa', start: '2026-10-23T10:30:00.000Z', end: '2026-10-23T11:30:00.000Z', timeZone: 'Europe/Berlin', guests: [{ name: 'Anna', address: 'anna@example.com' }], reminder: 15 },
      { organizer: me },
    )
    expect(ics).toContain('DTSTART;TZID=Europe/Berlin:20261023T123000')
    expect(ics).toContain('SUMMARY:Lunch\\, with Anna')
    expect(ics).toContain('SEQUENCE:0')
    expect(ics).toMatch(/BEGIN:VTIMEZONE\r\nTZID:Europe\/Berlin/)
    expect(ics.indexOf('BEGIN:VTIMEZONE')).toBeLessThan(ics.indexOf('BEGIN:VEVENT'))
    const read = calendarOf(ics)
    const event = readEvent(read.events[0], read.zones)
    expect(event).toMatchObject({ uid, summary: 'Lunch, with Anna', location: 'Café Rosa', start: '2026-10-23T10:30:00.000Z', end: '2026-10-23T11:30:00.000Z', organizer: { address: 'fynn@example.com' } })
    expect(event.attendees).toEqual([
      { name: 'Fynn Starke', address: 'fynn@example.com', status: 'accepted' },
      { name: 'Anna', address: 'anna@example.com', status: 'needs-action' },
    ])
    expect(ics).toMatch(/BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:Reminder\r\nTRIGGER:-PT15M\r\nEND:VALARM/)
    expect(guestsOf(ics, uid, me.address)).toEqual([{ name: 'Anna', address: 'anna@example.com' }])
  })

  it('is in UTC without a zone, has neither organizer nor guests alone, and an all-day one has days', () => {
    const timed = newEvent({ summary: 'Alone', start: '2026-10-23T10:30:00.000Z', end: '2026-10-23T11:00:00.000Z', guests: [] }, { organizer: me }).ics
    expect(timed).toContain('DTSTART:20261023T103000Z')
    expect(timed).not.toMatch(/ORGANIZER|ATTENDEE|VTIMEZONE/)
    const day = newEvent({ summary: 'Holiday', start: '2026-11-03', end: '2026-11-05', allDay: true, reminder: 'none' }).ics
    expect(day).toContain('DTSTART;VALUE=DATE:20261103')
    expect(day).toContain('DTEND;VALUE=DATE:20261105')
    expect(day).toContain('X-DISPATCH-NO-ALARM:TRUE')
  })
})

describe('changing an event', () => {
  it('changes one occurrence of a repeating event apart, as a VEVENT with its RECURRENCE-ID, and leaves the others', () => {
    const { ics, moved } = changeEvent(weekly, second, { summary: 'Standup, later', start: '2026-10-29T13:00:00.000Z', end: '2026-10-29T13:30:00.000Z' }, { which: 'one', organizer: me })
    expect(moved).toBe(true)
    expect(ics).toContain('RECURRENCE-ID;TZID=Europe/Berlin:20261029T100000')
    expect(occurrences(ics)).toEqual([
      { key: '2026-10-22T08:00:00.000Z', start: '2026-10-22T08:00:00.000Z', end: '2026-10-22T08:30:00.000Z', summary: 'Standup' },
      { key: '2026-10-29T09:00:00.000Z', start: '2026-10-29T13:00:00.000Z', end: '2026-10-29T13:30:00.000Z', summary: 'Standup, later' },
      { key: '2026-11-05T09:00:00.000Z', start: '2026-11-05T09:00:00.000Z', end: '2026-11-05T09:30:00.000Z', summary: 'Standup' },
      { key: '2026-11-12T09:00:00.000Z', start: '2026-11-12T09:00:00.000Z', end: '2026-11-12T09:30:00.000Z', summary: 'Standup' },
    ])
    // What Dispatch does not know of the event, it keeps.
    expect(ics.match(/X-UNKNOWN-TO-DISPATCH:kept/g)).toHaveLength(2)
  })

  it('changes that occurrence again where it was changed before', () => {
    const once = changeEvent(weekly, second, { summary: 'Once' }, { which: 'one' }).ics
    const twice = changeEvent(once, second, { summary: 'Twice' }, { which: 'one' }).ics
    expect(twice.match(/RECURRENCE-ID/g)).toHaveLength(1)
    expect(occurrences(twice)[1].summary).toBe('Twice')
  })

  it('moves every occurrence by as much as one is moved, keeping the time of day across the change to winter time', () => {
    const changed = changeEvent(weekly, second, { summary: 'Once' }, { which: 'one' }).ics
    const { ics } = changeEvent(changed, { ...second, key: '2026-11-05T09:00:00.000Z', was: { start: '2026-11-05T09:00:00.000Z', end: '2026-11-05T09:30:00.000Z' } }, { start: '2026-11-06T10:00:00.000Z', end: '2026-11-06T11:00:00.000Z' }, { which: 'all' })
    expect(ics).toContain('DTSTART;TZID=Europe/Berlin:20261023T110000')
    expect(ics).toContain('SEQUENCE:3')
    // From Friday at 11:00 for an hour, the occurrence changed apart a day and an hour later too.
    expect(occurrences(ics).map((o) => [o.start, o.end, o.summary])).toEqual([
      ['2026-10-23T09:00:00.000Z', '2026-10-23T10:00:00.000Z', 'Standup'],
      ['2026-10-30T10:00:00.000Z', '2026-10-30T10:30:00.000Z', 'Once'],
      ['2026-11-06T10:00:00.000Z', '2026-11-06T11:00:00.000Z', 'Standup'],
      ['2026-11-13T10:00:00.000Z', '2026-11-13T11:00:00.000Z', 'Standup'],
    ])
  })

  it('keeps the occurrences left out and changed apart when every occurrence goes from a time of day to all day, and back', () => {
    const at = (start, end) => ({ uid: 'standup@example.com', key: start, was: { start, end } })
    const without = withoutOccurrence(weekly, second)
    const changed = changeEvent(without, at('2026-11-05T09:00:00.000Z', '2026-11-05T09:30:00.000Z'), { summary: 'Once' }, { which: 'one' }).ics
    const allDay = changeEvent(changed, at('2026-11-12T09:00:00.000Z', '2026-11-12T09:30:00.000Z'), { start: '2026-11-12', end: '2026-11-13', allDay: true }, { which: 'all' }).ics
    expect(allDay).toContain('DTSTART;VALUE=DATE:20261022')
    expect(allDay).toContain('EXDATE;VALUE=DATE:20261029')
    expect(allDay).toContain('RECURRENCE-ID;VALUE=DATE:20261105')
    expect(occurrences(allDay).map((o) => [o.start, o.end, o.summary])).toEqual([
      ['2026-10-22', '2026-10-23', 'Standup'],
      ['2026-11-05', '2026-11-06', 'Once'],
      ['2026-11-12', '2026-11-13', 'Standup'],
    ])
    // Back to 15:00 in Berlin, from the last one, a day later.
    const timed = changeEvent(allDay, at('2026-11-12', '2026-11-13'), { start: '2026-11-13T14:00:00.000Z', end: '2026-11-13T15:00:00.000Z', allDay: false, timeZone: 'Europe/Berlin' }, { which: 'all' }).ics
    expect(timed).toContain('EXDATE;TZID=Europe/Berlin:20261030T150000')
    expect(occurrences(timed).map((o) => [o.start, o.end, o.summary])).toEqual([
      ['2026-10-23T13:00:00.000Z', '2026-10-23T14:00:00.000Z', 'Standup'],
      ['2026-11-06T14:00:00.000Z', '2026-11-06T15:00:00.000Z', 'Once'],
      ['2026-11-13T14:00:00.000Z', '2026-11-13T15:00:00.000Z', 'Standup'],
    ])
  })

  it('says what every occurrence says, from one changed apart, when all of them change', () => {
    const changed = changeEvent(weekly, second, { start: '2026-10-29T13:00:00.000Z', end: '2026-10-29T13:30:00.000Z' }, { which: 'one' }).ics
    const { ics } = changeEvent(changed, second, { location: 'Room 4' }, { which: 'all' })
    const { events, zones } = calendarOf(ics)
    expect(events.map((e) => readEvent(e, zones).location)).toEqual(['Room 4', 'Room 4'])
  })

  it('keeps the answers of guests already asked, and asks the new ones', () => {
    const { ics } = changeEvent(weekly, second, { guests: [{ name: 'Anna', address: 'anna@example.com' }, { name: '', address: 'ben@example.com' }] }, { which: 'all', organizer: me })
    const { events, zones } = calendarOf(ics)
    expect(readEvent(events[0], zones).attendees.map((a) => [a.address, a.status])).toEqual([
      ['fynn@example.com', 'accepted'],
      ['anna@example.com', 'tentative'],
      ['ben@example.com', 'needs-action'],
    ])
  })
})

describe('taking an occurrence away', () => {
  it('leaves it out by an EXDATE in the event’s zone, and takes away a change made to it', () => {
    const changed = changeEvent(weekly, second, { summary: 'Once' }, { which: 'one' }).ics
    const ics = withoutOccurrence(changed, second)
    expect(ics).toContain('EXDATE;TZID=Europe/Berlin:20261029T100000')
    expect(ics).not.toContain('RECURRENCE-ID')
    expect(occurrences(ics).map((o) => o.key)).toEqual(['2026-10-22T08:00:00.000Z', '2026-11-05T09:00:00.000Z', '2026-11-12T09:00:00.000Z'])
  })

  it('leaves nothing of an event that does not repeat', () => {
    const { uid, ics } = newEvent({ summary: 'Once', start: '2026-10-23T10:00:00.000Z', end: '2026-10-23T11:00:00.000Z' })
    expect(withoutOccurrence(ics, { uid, key: '2026-10-23T10:00:00.000Z' })).toBeNull()
  })
})

describe('answering', () => {
  it('sets the attendee’s PARTSTAT, and is null for someone not invited', () => {
    const ics = answerIn(weekly, 'standup@example.com', new Set(['anna@example.com']), 'declined')
    expect(ics).toContain('ATTENDEE;PARTSTAT=DECLINED;CN=Anna:mailto:anna@example.com')
    expect(answerIn(weekly, 'standup@example.com', new Set(['carla@example.com']), 'accepted')).toBeNull()
  })

  it('knows who organizes an event', () => {
    expect(organizes(weekly, 'standup@example.com', 'fynn@example.com')).toBe(true)
    expect(organizes(weekly, 'standup@example.com', 'anna@example.com')).toBe(false)
  })
})

describe('mailing guests', () => {
  it('invites with the whole event and calls one occurrence off alone', () => {
    const request = requestFor(weekly, 'standup@example.com')
    expect(request).toContain('METHOD:REQUEST')
    expect(request).toContain('RRULE:FREQ=WEEKLY;COUNT=4')
    const cancel = requestFor(weekly, 'standup@example.com', { method: 'CANCEL', key: second.key })
    expect(cancel).toContain('METHOD:CANCEL')
    expect(cancel).toContain('RECURRENCE-ID;TZID=Europe/Berlin:20261029T100000')
    expect(cancel).toContain('STATUS:CANCELLED')
    expect(cancel).toContain('SEQUENCE:3')
    expect(cancel).not.toContain('RRULE')
  })
})

describe('drafts', () => {
  it('takes what a draft has, and refuses times it cannot read', () => {
    expect(draftOf({ summary: 'Lunch', start: '2026-10-23T12:30:00+02:00', end: '2026-10-23T13:30:00+02:00', timeZone: 'Europe/Berlin', guests: [{ address: ' Anna@Example.com ' }, { address: 'nobody' }], reminder: 10, extra: 1 })).toEqual({
      summary: 'Lunch',
      allDay: false,
      start: '2026-10-23T10:30:00.000Z',
      end: '2026-10-23T11:30:00.000Z',
      timeZone: 'Europe/Berlin',
      guests: [{ name: '', address: 'anna@example.com' }],
      reminder: 10,
    })
    expect(draftOf({ start: '2026-11-03', end: '2026-11-04', allDay: true, reminder: 'none' })).toEqual({ allDay: true, start: '2026-11-03', end: '2026-11-04', reminder: 'none' })
    expect(() => draftOf({ start: 'soon' })).toThrow('That is not a time')
    expect(() => draftOf({ start: '2026-11-03T10:00:00Z', end: '2026-11-03T09:00:00Z' })).toThrow('cannot end before')
  })
})
