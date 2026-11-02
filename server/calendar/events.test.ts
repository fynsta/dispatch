import { describe, expect, it } from 'vitest'
import { answerIn, changeEvent, draftOf, endingBefore, guestsOf, newEvent, organizes, ruleOf, splitEvent, untilFor, withoutOccurrence } from './events.ts'
import { calendarOf, readEvent } from './ical.ts'
import { requestFor } from './invite.ts'
import { expand } from './recur.ts'

const crlf = (lines) => lines.join('\r\n') + '\r\n'
const me = { name: 'Fynn Klein', address: 'fynn@example.com' }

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
  'ORGANIZER;CN=Fynn Klein:mailto:fynn@example.com',
  'ATTENDEE;PARTSTAT=ACCEPTED:mailto:fynn@example.com',
  'ATTENDEE;PARTSTAT=TENTATIVE;CN=Anna:mailto:anna@example.com',
  'END:VEVENT',
  'END:VCALENDAR',
])
const second = { uid: 'standup@example.com', key: '2026-10-29T09:00:00.000Z', was: { start: '2026-10-29T09:00:00.000Z', end: '2026-10-29T09:30:00.000Z' } }

describe('a new event', () => {
  it('is written with its time in the zone it was given in, a VTIMEZONE for that zone, its guests and its reminder', () => {
    const { uid, ics } = newEvent(
      { summary: 'Lunch, with Anna', location: 'Café Rosa', start: '2026-10-23T10:30:00.000Z', end: '2026-10-23T11:30:00.000Z', timeZone: 'Europe/Berlin', guests: [{ name: 'Anna', address: 'anna@example.com' }], reminders: [15] },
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
      { name: 'Fynn Klein', address: 'fynn@example.com', status: 'accepted' },
      { name: 'Anna', address: 'anna@example.com', status: 'needs-action' },
    ])
    expect(ics).toMatch(/BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:Reminder\r\nTRIGGER:-PT15M\r\nEND:VALARM/)
    expect(guestsOf(ics, uid, me.address)).toEqual([{ name: 'Anna', address: 'anna@example.com' }])
  })

  it('is in UTC without a zone, has neither organizer nor guests alone, and an all-day one has days', () => {
    const timed = newEvent({ summary: 'Alone', start: '2026-10-23T10:30:00.000Z', end: '2026-10-23T11:00:00.000Z', guests: [] }, { organizer: me }).ics
    expect(timed).toContain('DTSTART:20261023T103000Z')
    expect(timed).not.toMatch(/ORGANIZER|ATTENDEE|VTIMEZONE/)
    const day = newEvent({ summary: 'Holiday', start: '2026-11-03', end: '2026-11-05', allDay: true, reminders: [] }).ics
    expect(day).toContain('DTSTART;VALUE=DATE:20261103')
    expect(day).toContain('DTEND;VALUE=DATE:20261105')
    expect(day).toContain('X-DISPATCH-NO-ALARM:TRUE')
  })

  it('ends on another zone’s clock where the draft gives one, as a flight lands, with a VTIMEZONE for each', () => {
    const { ics } = newEvent({ summary: 'Flight to Hong Kong (QR 306)', start: '2026-11-11T22:55:00.000Z', end: '2026-11-12T06:50:00.000Z', timeZone: 'Asia/Qatar', endTimeZone: 'Asia/Hong_Kong' })
    expect(ics).toContain('DTSTART;TZID=Asia/Qatar:20261112T015500')
    expect(ics).toContain('DTEND;TZID=Asia/Hong_Kong:20261112T145000')
    expect(ics).toMatch(/TZID:Asia\/Qatar\r\n/)
    expect(ics).toMatch(/TZID:Asia\/Hong_Kong\r\n/)
    const read = calendarOf(ics)
    expect(readEvent(read.events[0], read.zones)).toMatchObject({ start: '2026-11-11T22:55:00.000Z', end: '2026-11-12T06:50:00.000Z' })
  })

  it('has a VALARM for each reminder, an all-day one’s on the day after its start', () => {
    const day = newEvent({ summary: 'Holiday', start: '2026-11-03', end: '2026-11-05', allDay: true, reminders: [-540, 900] }).ics
    expect(day.match(/TRIGGER:.*/g)).toEqual(['TRIGGER:PT540M', 'TRIGGER:-PT900M'])
    expect(day).not.toContain('X-DISPATCH-NO-ALARM')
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

  it('moves every occurrence a day on across the night the clocks go back without moving their time of day', () => {
    // Saturdays at 10:00 from 3 Oct; Sat 24 Oct 10:00 (08:00Z) is dragged to Sun 25 Oct 10:00 (09:00Z, after the change).
    const saturdays = crlf([
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//t//t//EN',
      'BEGIN:VEVENT', 'UID:run@example.com', 'SEQUENCE:0', 'SUMMARY:Run',
      'DTSTART;TZID=Europe/Berlin:20261003T100000', 'DTEND;TZID=Europe/Berlin:20261003T110000',
      'RRULE:FREQ=WEEKLY;BYDAY=SA', 'EXDATE;TZID=Europe/Berlin:20261010T100000', 'EXDATE:20261017T080000Z',
      'END:VEVENT', 'END:VCALENDAR',
    ])
    const was = { start: '2026-10-24T08:00:00.000Z', end: '2026-10-24T09:00:00.000Z' }
    const { ics } = changeEvent(saturdays, { uid: 'run@example.com', key: was.start, was }, { start: '2026-10-25T09:00:00.000Z', end: '2026-10-25T10:00:00.000Z', allDay: false, timeZone: 'Europe/Berlin' }, { which: 'all' })
    expect(ics).toContain('DTSTART;TZID=Europe/Berlin:20261004T100000')
    expect(ics).toContain('EXDATE;TZID=Europe/Berlin:20261011T100000')
    // The skipped time in UTC is the same wall time a day on, summer time still.
    expect(ics).toContain('EXDATE:20261018T080000Z')
    expect(occurrences(ics).map((o) => o.start)).toEqual([
      '2026-10-04T08:00:00.000Z', '2026-10-25T09:00:00.000Z', '2026-11-01T09:00:00.000Z', '2026-11-08T09:00:00.000Z',
      '2026-11-15T09:00:00.000Z', '2026-11-22T09:00:00.000Z', '2026-11-29T09:00:00.000Z',
    ])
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

  it('moves the weekdays and days of the month a rule picks when every occurrence moves to another day', () => {
    const event = (rule, start) => crlf(['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:review@example.com', `DTSTART;TZID=Europe/Berlin:${start}T100000`, `DTEND;TZID=Europe/Berlin:${start}T110000`, `RRULE:${rule}`, 'SUMMARY:Review', 'END:VEVENT', 'END:VCALENDAR'])
    const at = (start, end) => ({ uid: 'review@example.com', key: start, was: { start, end } })
    // Mondays, from the second, moved to Tuesday: every one is on a Tuesday, not only the first.
    const weekly = changeEvent(event('FREQ=WEEKLY;BYDAY=MO;COUNT=3', '20261026'), at('2026-11-02T09:00:00.000Z', '2026-11-02T10:00:00.000Z'), { start: '2026-11-03T09:00:00.000Z', end: '2026-11-03T10:00:00.000Z' }, { which: 'all' }).ics
    expect(weekly).toContain('RRULE:FREQ=WEEKLY;BYDAY=TU;COUNT=3')
    expect(occurrences(weekly).map((o) => o.start)).toEqual(['2026-10-27T09:00:00.000Z', '2026-11-03T09:00:00.000Z', '2026-11-10T09:00:00.000Z'])
    // The 31st of each month, a day later, is the first; and a series made all day moves its days as well.
    const monthly = changeEvent(event('FREQ=MONTHLY;BYMONTHDAY=31', '20261031'), at('2026-10-31T09:00:00.000Z', '2026-10-31T10:00:00.000Z'), { start: '2026-11-01T09:00:00.000Z', end: '2026-11-01T10:00:00.000Z' }, { which: 'all' }).ics
    expect(monthly).toContain('RRULE:FREQ=MONTHLY;BYMONTHDAY=1')
    expect(occurrences(monthly).map((o) => o.start)).toEqual(['2026-11-01T09:00:00.000Z'])
    const allDay = changeEvent(event('FREQ=WEEKLY;BYDAY=MO;COUNT=3', '20261026'), at('2026-11-02T09:00:00.000Z', '2026-11-02T10:00:00.000Z'), { start: '2026-11-04', end: '2026-11-05', allDay: true }, { which: 'all' }).ics
    expect(occurrences(allDay).map((o) => o.start)).toEqual(['2026-10-28', '2026-11-04', '2026-11-11'])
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

  it('moves every occurrence from one changed apart, that one to the time and length it was given', () => {
    const renamed = changeEvent(weekly, second, { summary: 'Standup, renamed' }, { which: 'one' }).ics
    const { ics } = changeEvent(renamed, second, { start: '2026-10-29T10:00:00.000Z', end: '2026-10-29T11:00:00.000Z' }, { which: 'all' })
    expect(ics.match(/RECURRENCE-ID/g)).toHaveLength(1)
    expect(occurrences(ics).map((o) => [o.start, o.end, o.summary])).toEqual([
      ['2026-10-22T09:00:00.000Z', '2026-10-22T10:00:00.000Z', 'Standup'],
      ['2026-10-29T10:00:00.000Z', '2026-10-29T11:00:00.000Z', 'Standup, renamed'],
      ['2026-11-05T10:00:00.000Z', '2026-11-05T11:00:00.000Z', 'Standup'],
      ['2026-11-12T10:00:00.000Z', '2026-11-12T11:00:00.000Z', 'Standup'],
    ])
  })

  it('says what every occurrence says, from one changed apart, when all of them change', () => {
    const changed = changeEvent(weekly, second, { start: '2026-10-29T13:00:00.000Z', end: '2026-10-29T13:30:00.000Z' }, { which: 'one' }).ics
    const { ics } = changeEvent(changed, second, { location: 'Room 4' }, { which: 'all' })
    const { events, zones } = calendarOf(ics)
    expect(events.map((e) => readEvent(e, zones).location)).toEqual(['Room 4', 'Room 4'])
  })

  it('links to the files it is given in place of those it linked to, keeping files it holds', () => {
    const held = 'ATTACH;ENCODING=BASE64;VALUE=BINARY;FILENAME=a.txt:aGk='
    const { ics: made } = newEvent({ summary: 'Review', start: '2026-10-22T08:00:00.000Z', end: '2026-10-22T09:00:00.000Z', files: [{ name: 'Old.pdf', url: 'https://drive.google.com/file/d/old/view', type: 'application/pdf' }] })
    const withHeld = made.replace('SUMMARY:Review', `SUMMARY:Review\r\n${held}`)
    const uid = readEvent(calendarOf(withHeld).events[0]).uid
    const { ics } = changeEvent(withHeld, { uid, key: '2026-10-22T08:00:00.000Z' }, { files: [{ name: 'Plan "v2".docx', url: 'https://contoso.sharepoint.com/:w:/g/plan', type: null }] })
    const [event] = calendarOf(ics).events
    expect(readEvent(event).files).toEqual([{ name: "Plan 'v2'.docx", url: 'https://contoso.sharepoint.com/:w:/g/plan', type: null }])
    expect(ics).toContain(held)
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

// 02:30 in Berlin on 25 October 2026 happens twice: at 00:30Z in summer time, and at 01:30Z after the clocks go back.
describe('the second 02:30 the night the clocks go back', () => {
  const berlin = { timeZone: 'Europe/Berlin', allDay: false }
  const second = { start: '2026-10-25T01:30:00.000Z', end: '2026-10-25T02:30:00.000Z' }
  const starts = (ics) => occurrences(ics).map((o) => o.start)

  it('keeps a new event there, which a time in Berlin would put at the first', () => {
    const { ics } = newEvent({ summary: 'Night shift', ...berlin, ...second })
    expect(ics).toContain('DTSTART:20261025T013000Z')
    expect(occurrences(ics)).toMatchObject([{ start: second.start, end: second.end }])
  })

  it('keeps an occurrence moved there apart', () => {
    const daily = newEvent({ summary: 'Backup', ...berlin, start: '2026-10-24T00:00:00.000Z', end: '2026-10-24T00:30:00.000Z', repeat: 'FREQ=DAILY;COUNT=3' }).ics
    const was = { start: '2026-10-25T01:00:00.000Z', end: '2026-10-25T01:30:00.000Z' }
    const uid = calendarOf(daily).events[0].lines.find((l) => l.name === 'UID').value
    const { ics } = changeEvent(daily, { uid, key: was.start, was }, { ...berlin, start: second.start, end: '2026-10-25T02:00:00.000Z' }, { which: 'one' })
    expect(starts(ics)).toEqual(['2026-10-24T00:00:00.000Z', second.start, '2026-10-26T01:00:00.000Z'])
  })

  it('starts a series there, which keeps its time of day in Berlin after it', () => {
    const { ics } = newEvent({ summary: 'Night shift', ...berlin, ...second, repeat: 'FREQ=WEEKLY;COUNT=3' })
    expect(ics).toContain('DTSTART;TZID=Europe/Berlin:20261025T023000')
    expect(starts(ics)).toEqual([second.start, '2026-11-01T01:30:00.000Z', '2026-11-08T01:30:00.000Z'])
    expect(occurrences(ics)[0]).toMatchObject({ end: second.end, summary: 'Night shift' })
  })

  it('starts a series there when its first occurrence is moved there with all of them', () => {
    const weekly = newEvent({ summary: 'Night shift', ...berlin, start: '2026-10-18T00:30:00.000Z', end: '2026-10-18T01:30:00.000Z', repeat: 'FREQ=WEEKLY;COUNT=3' }).ics
    const uid = calendarOf(weekly).events[0].lines.find((l) => l.name === 'UID').value
    const was = { start: '2026-10-18T00:30:00.000Z', end: '2026-10-18T01:30:00.000Z' }
    const { ics } = changeEvent(weekly, { uid, key: was.start, was }, { ...berlin, ...second }, { which: 'all' })
    expect(starts(ics)).toEqual([second.start, '2026-11-01T01:30:00.000Z', '2026-11-08T01:30:00.000Z'])
  })

  it('leaves no change apart once a series that started there moves away, but one that says something else of its own', () => {
    const series = newEvent({ summary: 'Night shift', ...berlin, ...second, repeat: 'FREQ=WEEKLY;COUNT=3' })
    // The first occurrence is named by when the rule has it start, the first 02:30.
    const at = { uid: series.uid, key: '2026-10-25T00:30:00.000Z', was: second }
    const later = { ...berlin, start: '2026-10-25T09:00:00.000Z', end: '2026-10-25T10:00:00.000Z' }
    const { ics } = changeEvent(series.ics, at, later, { which: 'all' })
    expect(ics).not.toContain('RECURRENCE-ID')
    expect(starts(ics)).toEqual(['2026-10-25T09:00:00.000Z', '2026-11-01T09:00:00.000Z', '2026-11-08T09:00:00.000Z'])

    // Renamed apart, the first is kept when all of them move with the second.
    const renamed = changeEvent(series.ics, at, { summary: 'First shift' }, { which: 'one' }).ics
    const next = { start: '2026-11-01T01:30:00.000Z', end: '2026-11-01T02:30:00.000Z' }
    const moved = changeEvent(renamed, { uid: series.uid, key: next.start, was: next }, { ...berlin, start: '2026-11-01T09:00:00.000Z', end: '2026-11-01T10:00:00.000Z' }, { which: 'all' }).ics
    expect(occurrences(moved).map((o) => [o.start, o.summary])).toEqual([
      ['2026-10-25T09:00:00.000Z', 'First shift'], ['2026-11-01T09:00:00.000Z', 'Night shift'], ['2026-11-08T09:00:00.000Z', 'Night shift'],
    ])
  })

  it('starts a series there when an event there comes to repeat', () => {
    const once = newEvent({ summary: 'Night shift', ...berlin, ...second })
    const { ics } = changeEvent(once.ics, { uid: once.uid, key: second.start, was: second }, { repeat: 'FREQ=WEEKLY;COUNT=2' }, { which: 'all' })
    expect(starts(ics)).toEqual([second.start, '2026-11-01T01:30:00.000Z'])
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
  const anna = new Set(['anna@example.com'])
  const standup = { uid: 'standup@example.com' }
  const answers = (ics) => {
    const { events, zones } = calendarOf(ics)
    return expand(events, zones, Date.parse('2026-10-01T00:00:00Z'), Date.parse('2026-12-01T00:00:00Z')).map((o) => readEvent(o.event, zones).attendees.find((a) => a.address === 'anna@example.com').status)
  }

  it('sets the attendee’s PARTSTAT, and is null for someone not invited', () => {
    const ics = answerIn(weekly, standup, anna, 'declined')
    expect(ics).toContain('ATTENDEE;PARTSTAT=DECLINED;CN=Anna:mailto:anna@example.com')
    expect(answerIn(weekly, standup, new Set(['carla@example.com']), 'accepted')).toBeNull()
  })

  it('answers without the server telling the organizer, and lets it tell them again with the next answer', () => {
    const quiet = answerIn(weekly, standup, anna, 'declined', { tell: false })
    expect(quiet).toMatch(/^ORGANIZER;[^\r\n]*SCHEDULE-AGENT=CLIENT/m)
    expect(answerIn(quiet, standup, anna, 'accepted')).not.toContain('SCHEDULE-AGENT')
  })

  it('answers one occurrence alone, changed apart from its event', () => {
    expect(answers(answerIn(weekly, second, anna, 'declined', { which: 'one' }))).toEqual(['tentative', 'declined', 'tentative', 'tentative'])
  })

  it('answers all of an event and the occurrences changed apart that say what it did, but not those answered apart', () => {
    const fourth = { uid: 'standup@example.com', key: '2026-11-12T09:00:00.000Z', was: { start: '2026-11-12T09:00:00.000Z', end: '2026-11-12T09:30:00.000Z' } }
    const moved = changeEvent(weekly, fourth, { start: '2026-11-13T09:00:00.000Z', end: '2026-11-13T09:30:00.000Z', allDay: false }, { which: 'one' }).ics
    const apart = answerIn(moved, second, anna, 'declined', { which: 'one' })
    expect(answers(apart)).toEqual(['tentative', 'declined', 'tentative', 'tentative'])
    expect(answers(answerIn(apart, standup, anna, 'accepted', { which: 'all' }))).toEqual(['accepted', 'declined', 'accepted', 'accepted'])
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
    expect(draftOf({ summary: 'Lunch', start: '2026-10-23T12:30:00+02:00', end: '2026-10-23T13:30:00+02:00', timeZone: 'Europe/Berlin', guests: [{ address: ' Anna@Example.com ' }, { address: 'nobody' }], reminders: [10], extra: 1 })).toEqual({
      summary: 'Lunch',
      allDay: false,
      start: '2026-10-23T10:30:00.000Z',
      end: '2026-10-23T11:30:00.000Z',
      timeZone: 'Europe/Berlin',
      guests: [{ name: '', address: 'anna@example.com' }],
      reminders: [10],
    })
    expect(draftOf({ start: '2026-11-03', end: '2026-11-04', allDay: true, reminders: [] })).toEqual({ allDay: true, start: '2026-11-03', end: '2026-11-04', reminders: [] })
    expect(draftOf({ start: '2026-11-11T22:55:00Z', end: '2026-11-12T06:50:00Z', timeZone: 'Asia/Qatar', endTimeZone: 'Asia/Hong_Kong' }).endTimeZone).toBe('Asia/Hong_Kong')
    expect(draftOf({ start: '2026-11-11T22:55:00Z', endTimeZone: 'Mars/Olympus' }).endTimeZone).toBeUndefined()
    expect(draftOf({ start: '2026-11-03', allDay: true, endTimeZone: 'Asia/Hong_Kong' }).endTimeZone).toBeUndefined()
    // Five at most, each once, from a day after it starts to four weeks before.
    expect(draftOf({ reminders: [10, 10, 5, 'x', -2000, 50000, 0, 60, 1440, -540, 30] }).reminders).toEqual([-540, 0, 5, 10, 30])
    // Files linked to on the web alone.
    expect(draftOf({ files: [{ name: ' Agenda.pdf ', url: 'https://drive.google.com/file/d/a/view', type: 'application/pdf' }, { name: 'x', url: 'javascript:alert(1)' }, { url: 'https://1drv.ms/x', type: 'bad type' }] }).files).toEqual([
      { name: 'Agenda.pdf', url: 'https://drive.google.com/file/d/a/view', type: 'application/pdf' },
      { name: '', url: 'https://1drv.ms/x', type: null },
    ])
    expect(() => draftOf({ start: 'soon' })).toThrow('That is not a time')
    expect(() => draftOf({ start: '2026-11-03T10:00:00Z', end: '2026-11-03T09:00:00Z' })).toThrow('cannot end before')
  })
})

describe('repeating', () => {
  const third = { uid: 'standup@example.com', key: '2026-11-05T09:00:00.000Z', was: { start: '2026-11-05T09:00:00.000Z', end: '2026-11-05T09:30:00.000Z' } }
  const starts = (ics) => occurrences(ics).map((o) => [o.start, o.summary])

  it('makes a new event repeat as its rule says, after its times', () => {
    const { ics } = newEvent({ summary: 'Yoga', start: '2026-10-21T16:00:00.000Z', end: '2026-10-21T17:00:00.000Z', timeZone: 'Europe/Berlin', repeat: 'FREQ=WEEKLY;COUNT=3' })
    expect(ics).toMatch(/DTEND;TZID=Europe\/Berlin:20261021T190000\r\nRRULE:FREQ=WEEKLY;COUNT=3\r\n/)
    expect(occurrences(ics).map((o) => o.start)).toEqual(['2026-10-21T16:00:00.000Z', '2026-10-28T17:00:00.000Z', '2026-11-04T17:00:00.000Z'])
  })

  it('gives a new event that repeats this Mac’s zone when the draft names none, so that it keeps its time of day through the change to winter time', () => {
    const { ics } = newEvent({ summary: 'Standup', start: '2026-10-22T08:00:00.000Z', end: '2026-10-22T08:30:00.000Z', repeat: 'FREQ=WEEKLY;COUNT=3' })
    expect(ics).toContain('DTSTART;TZID=Europe/Berlin:20261022T100000')
    expect(occurrences(ics).map((o) => o.start)).toEqual(['2026-10-22T08:00:00.000Z', '2026-10-29T09:00:00.000Z', '2026-11-05T09:00:00.000Z'])
  })

  it('writes an event in UTC in a zone when it comes to repeat, but leaves one that has a zone of its own', () => {
    const once = newEvent({ summary: 'Review', start: '2026-10-22T08:00:00.000Z', end: '2026-10-22T09:00:00.000Z' }, { uid: 'review@dispatch' }).ics
    expect(once).toContain('DTSTART:20261022T080000Z')
    const at = { uid: 'review@dispatch', key: '2026-10-22T08:00:00.000Z', was: { start: '2026-10-22T08:00:00.000Z', end: '2026-10-22T09:00:00.000Z' } }
    const daily = changeEvent(once, at, { repeat: 'FREQ=WEEKLY;COUNT=2' }).ics
    expect(daily).toContain('DTSTART;TZID=Europe/Berlin:20261022T100000')
    expect(daily).toContain('DTEND;TZID=Europe/Berlin:20261022T110000')
    expect(occurrences(daily).map((o) => o.start)).toEqual(['2026-10-22T08:00:00.000Z', '2026-10-29T09:00:00.000Z'])
    const zoned = newEvent({ summary: 'Call', start: '2026-10-22T08:00:00.000Z', end: '2026-10-22T09:00:00.000Z', timeZone: 'America/New_York' }, { uid: 'call@dispatch' }).ics
    const kept = changeEvent(zoned, { ...at, uid: 'call@dispatch' }, { repeat: 'FREQ=WEEKLY;COUNT=2' }).ics
    expect(kept).toContain('DTSTART;TZID=America/New_York:20261022T040000')
  })

  it('reads a rule from a draft in its usual order, and refuses what is not one', () => {
    expect(draftOf({ repeat: 'rrule:count=10;freq=weekly;byday=MO,WE' })).toEqual({ repeat: 'FREQ=WEEKLY;BYDAY=MO,WE;COUNT=10' })
    expect(draftOf({ repeat: null })).toEqual({ repeat: null })
    expect(ruleOf('')).toBeNull()
    for (const bad of ['FREQ=HOURLY', 'FREQ=DAILY;COUNT=2;UNTIL=20261231', 'FREQ=DAILY;X-NAME=1', 'FREQ=DAILY;INTERVAL=0', 'FREQ=DAILY;UNTIL=soon', 'FREQ=DAILY\r\nSUMMARY:x']) {
      expect(() => ruleOf(bad)).toThrow('not a way an event can repeat')
    }
  })

  it('ends a rule on a day as the event gives times: a day for one all day, else the end of that day where it is, in UTC', () => {
    expect(untilFor('FREQ=DAILY;UNTIL=20261231', { allDay: false, zone: 'Europe/Berlin' })).toBe('FREQ=DAILY;UNTIL=20261231T225959Z')
    expect(untilFor('FREQ=DAILY;UNTIL=20261231T225959Z', { allDay: true })).toBe('FREQ=DAILY;UNTIL=20261231')
    expect(untilFor('FREQ=DAILY;COUNT=3', { allDay: false, zone: 'Europe/Berlin' })).toBe('FREQ=DAILY;COUNT=3')
  })

  it('makes an event repeat, changes its rule, and makes it happen once, without the occurrences changed apart', () => {
    const once = newEvent({ summary: 'Review', start: '2026-10-22T08:00:00.000Z', end: '2026-10-22T09:00:00.000Z', timeZone: 'Europe/Berlin' }, { uid: 'review@dispatch' }).ics
    const at = { uid: 'review@dispatch', key: '2026-10-22T08:00:00.000Z', was: { start: '2026-10-22T08:00:00.000Z', end: '2026-10-22T09:00:00.000Z' } }
    const daily = changeEvent(once, at, { repeat: 'FREQ=DAILY;COUNT=2' }).ics
    expect(occurrences(daily).map((o) => o.start)).toEqual(['2026-10-22T08:00:00.000Z', '2026-10-23T08:00:00.000Z'])
    const fortnightly = changeEvent(weekly, second, { repeat: 'FREQ=WEEKLY;INTERVAL=2' }, { which: 'all' }).ics
    expect(fortnightly).toContain('RRULE:FREQ=WEEKLY;INTERVAL=2')
    expect(fortnightly).toContain('SEQUENCE:3')
    const changed = changeEvent(weekly, second, { summary: 'Once' }, { which: 'one' }).ics
    const single = changeEvent(changed, second, { summary: 'Standup, once', repeat: null }, { which: 'all' }).ics
    // (Its time zone has yearly rules of its own, before the event.)
    expect(single.slice(single.indexOf('BEGIN:VEVENT'))).not.toContain('RRULE')
    expect(single).not.toContain('RECURRENCE-ID')
    expect(starts(single)).toEqual([['2026-10-22T08:00:00.000Z', 'Standup, once']])
    // Asked of one occurrence, how it repeats stays the event's.
    expect(changeEvent(weekly, second, { summary: 'Once', repeat: null }, { which: 'one' }).ics).toContain('RRULE:FREQ=WEEKLY;COUNT=4')
  })

  it('changes an occurrence and those after it as an event of their own, which the event ends before', () => {
    const changed = changeEvent(weekly, { ...second, key: '2026-11-12T09:00:00.000Z', was: { start: '2026-11-12T09:00:00.000Z', end: '2026-11-12T09:30:00.000Z' } }, { summary: 'Last' }, { which: 'one' }).ics
    const split = splitEvent(changed, third, { summary: 'Standup, later', start: '2026-11-05T10:00:00.000Z', end: '2026-11-05T10:30:00.000Z' }, { organizer: me, newUid: 'later@dispatch' })
    // It ends with the day before, on the clock of its zone, so that the editor's last day is the day before too.
    expect(split.ics).toContain('RRULE:FREQ=WEEKLY;UNTIL=20261104T225959Z')
    expect(split.ics).toContain('SEQUENCE:3')
    expect(starts(split.ics)).toEqual([
      ['2026-10-22T08:00:00.000Z', 'Standup'],
      ['2026-10-29T09:00:00.000Z', 'Standup'],
    ])
    // Of four, two are left, from the third on an hour later, the one changed apart with them; guests and all else it said go too.
    expect(split.made.uid).toBe('later@dispatch')
    expect(split.made.ics).toContain('RRULE:FREQ=WEEKLY;COUNT=2')
    expect(split.made.ics).toContain('DTSTART;TZID=Europe/Berlin:20261105T110000')
    expect(split.made.ics).toContain('ATTENDEE;PARTSTAT=TENTATIVE;CN=Anna:mailto:anna@example.com')
    expect(split.made.ics).toContain('X-UNKNOWN-TO-DISPATCH:kept')
    expect(split.made.ics).not.toContain('standup@example.com')
    expect(starts(split.made.ics)).toEqual([
      ['2026-11-05T10:00:00.000Z', 'Standup, later'],
      ['2026-11-12T10:00:00.000Z', 'Standup, later'],
    ])
    expect(splitEvent(weekly, { ...second, key: '2026-10-22T08:00:00.000Z' }, { summary: 'All' })).toBeNull()
  })

  it('ends an event given in UTC with the day before in UTC, the day its rule counts in', () => {
    const late = crlf(['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:late@example.com', 'DTSTAMP:20261001T000000Z', 'DTSTART:20261021T233000Z', 'DTEND:20261022T000000Z', 'RRULE:FREQ=WEEKLY;COUNT=4', 'SUMMARY:Late', 'END:VEVENT', 'END:VCALENDAR'])
    // The third is on 4 November in UTC, though already the 5th on this Mac's clock.
    const split = splitEvent(late, { uid: 'late@example.com', key: '2026-11-04T23:30:00.000Z', was: { start: '2026-11-04T23:30:00.000Z', end: '2026-11-05T00:00:00.000Z' } }, { summary: 'Later' }, { newUid: 'later@dispatch' })
    expect(split.ics).toContain('RRULE:FREQ=WEEKLY;UNTIL=20261103T235959Z')
    expect(starts(split.ics)).toEqual([
      ['2026-10-21T23:30:00.000Z', 'Late'],
      ['2026-10-28T23:30:00.000Z', 'Late'],
    ])
  })

  it('keeps the occurrences left out after the split with the event that takes them on', () => {
    const left = withoutOccurrence(weekly, { uid: 'standup@example.com', key: '2026-11-12T09:00:00.000Z' })
    const split = splitEvent(left, third, { summary: 'Later' }, { newUid: 'later@dispatch' })
    expect(split.ics).not.toContain('EXDATE')
    expect(starts(split.made.ics)).toEqual([['2026-11-05T09:00:00.000Z', 'Later']])
  })

  it('ends an event before an occurrence, taking away those after it, and leaves nothing from its first', () => {
    const ended = endingBefore(weekly, third)
    expect(starts(ended)).toEqual([
      ['2026-10-22T08:00:00.000Z', 'Standup'],
      ['2026-10-29T09:00:00.000Z', 'Standup'],
    ])
    expect(endingBefore(weekly, { ...third, key: '2026-10-22T08:00:00.000Z' })).toBeNull()
  })

  it('splits an event all day at a day', () => {
    const { ics } = newEvent({ summary: 'Trip', start: '2026-10-23', end: '2026-10-24', allDay: true, repeat: 'FREQ=DAILY;COUNT=5' }, { uid: 'trip@dispatch' })
    const split = splitEvent(ics, { uid: 'trip@dispatch', key: '2026-10-25', was: { start: '2026-10-25', end: '2026-10-26' } }, { summary: 'Trip, on' }, { newUid: 'on@dispatch' })
    expect(split.ics).toContain('UNTIL=20261024')
    expect(split.made.ics).toContain('DTSTART;VALUE=DATE:20261025')
    expect(starts(split.made.ics)).toEqual([
      ['2026-10-25', 'Trip, on'],
      ['2026-10-26', 'Trip, on'],
      ['2026-10-27', 'Trip, on'],
    ])
  })
})
