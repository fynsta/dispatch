import { describe, expect, it } from 'vitest'
import { calendarOf, time } from './ical.js'
import { expand, occurrencesOf } from './recur.js'

const crlf = (lines) => lines.join('\r\n') + '\r\n'
const calendar = (...events) => calendarOf(crlf(['BEGIN:VCALENDAR', ...events.flatMap((e) => ['BEGIN:VEVENT', ...e, 'END:VEVENT']), 'END:VCALENDAR']))
const at = (iso) => Date.parse(iso)

// RFC 5545's examples are in New York; each gives its start and rule, and the occurrences it lists.
const NY = 'America/New_York'
const ny = (wall) => time({ name: 'DTSTART', params: { TZID: NY }, value: wall }).at
const starts = (start, rule, { from = '1997-01-01', to = '2001-01-01', extra = [] } = {}) => {
  const { events, zones } = calendar(['UID:x', `DTSTART;TZID=${NY}:${start}`, `RRULE:${rule}`, ...extra])
  return occurrencesOf(events[0], zones, at(from), at(to)).map((o) => o.start)
}
const days = (...walls) => walls.map((w) => ny(w.length === 8 ? `${w}T090000` : w))

describe('occurrencesOf, by RFC 5545’s examples', () => {
  it('daily for 10 occurrences', () => {
    expect(starts('19970902T090000', 'FREQ=DAILY;COUNT=10')).toEqual(days('19970902', '19970903', '19970904', '19970905', '19970906', '19970907', '19970908', '19970909', '19970910', '19970911'))
  })

  it('every 10 days, 5 occurrences', () => {
    expect(starts('19970902T090000', 'FREQ=DAILY;INTERVAL=10;COUNT=5')).toEqual(days('19970902', '19970912', '19970922', '19971002', '19971012'))
  })

  it('weekly for 10 occurrences, keeping 9:00 when winter time begins', () => {
    expect(starts('19970902T090000', 'FREQ=WEEKLY;COUNT=10')).toEqual(days('19970902', '19970909', '19970916', '19970923', '19970930', '19971007', '19971014', '19971021', '19971028', '19971104'))
    // 28 October is after the change: 9:00 is 14:00 UTC there, not 13:00.
    expect(ny('19971028T090000')).toBe('1997-10-28T14:00:00.000Z')
  })

  it('weekly on Tuesday and Thursday for five weeks', () => {
    expect(starts('19970902T090000', 'FREQ=WEEKLY;UNTIL=19971007T000000Z;WKST=SU;BYDAY=TU,TH')).toEqual(
      days('19970902', '19970904', '19970909', '19970911', '19970916', '19970918', '19970923', '19970925', '19970930', '19971002'),
    )
  })

  it('every other week on Monday, Wednesday and Friday', () => {
    expect(starts('19970901T090000', 'FREQ=WEEKLY;INTERVAL=2;UNTIL=19971224T000000Z;WKST=SU;BYDAY=MO,WE,FR').slice(0, 10)).toEqual(
      days('19970901', '19970903', '19970905', '19970915', '19970917', '19970919', '19970929', '19971001', '19971003', '19971013'),
    )
    expect(starts('19970901T090000', 'FREQ=WEEKLY;INTERVAL=2;UNTIL=19971224T000000Z;WKST=SU;BYDAY=MO,WE,FR')).toHaveLength(25)
  })

  it('monthly on the first Friday for 10 occurrences', () => {
    expect(starts('19970905T090000', 'FREQ=MONTHLY;COUNT=10;BYDAY=1FR')).toEqual(days('19970905', '19971003', '19971107', '19971205', '19980102', '19980206', '19980306', '19980403', '19980501', '19980605'))
  })

  it('monthly on the second-to-last Monday for 6 months', () => {
    expect(starts('19970922T090000', 'FREQ=MONTHLY;COUNT=6;BYDAY=-2MO')).toEqual(days('19970922', '19971020', '19971117', '19971222', '19980119', '19980216'))
  })

  it('monthly on the third-to-last day of the month', () => {
    expect(starts('19970928T090000', 'FREQ=MONTHLY;BYMONTHDAY=-3', { to: '1998-03-01' })).toEqual(days('19970928', '19971029', '19971128', '19971229', '19980129', '19980226'))
  })

  it('monthly on the 2nd and 15th for 10 occurrences', () => {
    expect(starts('19970902T090000', 'FREQ=MONTHLY;COUNT=10;BYMONTHDAY=2,15')).toEqual(days('19970902', '19970915', '19971002', '19971015', '19971102', '19971115', '19971202', '19971215', '19980102', '19980115'))
  })

  it('skips the months that lack a day it names', () => {
    const { events, zones } = calendar(['UID:x', `DTSTART;TZID=${NY}:20070115T090000`, 'RRULE:FREQ=MONTHLY;BYMONTHDAY=15,30;COUNT=5'])
    expect(occurrencesOf(events[0], zones, at('2007-01-01'), at('2008-01-01')).map((o) => o.start)).toEqual(days('20070115', '20070130', '20070215', '20070315', '20070330'))
  })

  it('yearly in June and July for 10 occurrences', () => {
    expect(starts('19970610T090000', 'FREQ=YEARLY;COUNT=10;BYMONTH=6,7', { to: '2002-01-01' })).toEqual(
      days('19970610', '19970710', '19980610', '19980710', '19990610', '19990710', '20000610', '20000710', '20010610', '20010710'),
    )
  })

  it('the 20th Monday of the year', () => {
    expect(starts('19970519T090000', 'FREQ=YEARLY;BYDAY=20MO', { to: '2000-01-01' })).toEqual(days('19970519', '19980518', '19990517'))
  })

  it('the last weekday of the month', () => {
    expect(starts('19970930T090000', 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1', { to: '1998-04-01' })).toEqual(
      days('19970930', '19971031', '19971128', '19971231', '19980130', '19980227', '19980331'),
    )
  })

  it('every Friday the 13th, but for the start, which an EXDATE takes away', () => {
    expect(starts('19970902T090000', 'FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13', { extra: [`EXDATE;TZID=${NY}:19970902T090000`] })).toEqual(
      days('19980213', '19980313', '19981113', '19990813', '20001013'),
    )
  })
})

describe('occurrencesOf', () => {
  const window = (event, from, to) => {
    const { events, zones } = calendar(event)
    return occurrencesOf(events[0], zones, at(from), at(to))
  }

  it('keeps a Berlin meeting at ten across the change to winter time, an hour later in UTC', () => {
    const found = window(['UID:x', 'DTSTART;TZID=Europe/Berlin:20261020T100000', 'DTEND;TZID=Europe/Berlin:20261020T110000', 'RRULE:FREQ=WEEKLY'], '2026-10-19', '2026-11-01')
    expect(found.map((o) => [o.start, o.end])).toEqual([
      ['2026-10-20T08:00:00.000Z', '2026-10-20T09:00:00.000Z'],
      ['2026-10-27T09:00:00.000Z', '2026-10-27T10:00:00.000Z'],
    ])
  })

  it('lists only the occurrences in the window, also of a rule that began long ago', () => {
    const found = window(['UID:x', 'DTSTART:20000103T090000Z', 'DURATION:PT30M', 'RRULE:FREQ=DAILY'], '2026-10-22', '2026-10-24')
    expect(found.map((o) => o.start)).toEqual(['2026-10-22T09:00:00.000Z', '2026-10-23T09:00:00.000Z'])
  })

  it('counts an event that began before the window and ends in it', () => {
    const found = window(['UID:x', 'DTSTART:20261021T230000Z', 'DTEND:20261022T010000Z'], '2026-10-22', '2026-10-23')
    expect(found.map((o) => o.key)).toEqual(['2026-10-21T23:00:00.000Z'])
  })

  it('repeats a birthday on 29 February in leap years alone', () => {
    const found = window(['UID:x', 'DTSTART;VALUE=DATE:20240229', 'RRULE:FREQ=YEARLY'], '2024-01-01', '2033-01-01')
    expect(found.map((o) => [o.start, o.end, o.allDay])).toEqual([
      ['2024-02-29', '2024-03-01', true],
      ['2028-02-29', '2028-03-01', true],
      ['2032-02-29', '2032-03-01', true],
    ])
  })

  it('ends at an UNTIL that is a day, that day included', () => {
    const found = window(['UID:x', 'DTSTART;VALUE=DATE:20261019', 'RRULE:FREQ=DAILY;UNTIL=20261021'], '2026-10-01', '2026-11-01')
    expect(found.map((o) => o.start)).toEqual(['2026-10-19', '2026-10-20', '2026-10-21'])
  })

  it('adds what RDATE lists and takes away what EXDATE does, also by its day alone', () => {
    const found = window(
      ['UID:x', 'DTSTART;TZID=Europe/Berlin:20261019T100000', 'RRULE:FREQ=DAILY;COUNT=4', 'RDATE;TZID=Europe/Berlin:20261025T150000', 'EXDATE;VALUE=DATE:20261021'],
      '2026-10-01',
      '2026-11-01',
    )
    expect(found.map((o) => o.start)).toEqual(['2026-10-19T08:00:00.000Z', '2026-10-20T08:00:00.000Z', '2026-10-22T08:00:00.000Z', '2026-10-25T14:00:00.000Z'])
  })

  it('gives the first occurrence alone of a rule it cannot work out', () => {
    const found = window(['UID:x', 'DTSTART:20261019T100000Z', 'RRULE:FREQ=HOURLY;COUNT=5'], '2026-10-01', '2026-11-01')
    expect(found.map((o) => o.start)).toEqual(['2026-10-19T10:00:00.000Z'])
  })

  it('is empty for an event without a start', () => {
    expect(window(['UID:x', 'SUMMARY:When?'], '2026-10-01', '2026-11-01')).toEqual([])
  })
})

describe('expand', () => {
  const weekly = ['UID:standup', 'DTSTART:20261019T080000Z', 'DTEND:20261019T081500Z', 'RRULE:FREQ=WEEKLY;COUNT=4', 'SUMMARY:Standup']

  it('takes a changed occurrence’s time and what it says from the event that changes it', () => {
    const { events, zones } = calendar(weekly, ['UID:standup', 'RECURRENCE-ID:20261026T080000Z', 'DTSTART:20261026T120000Z', 'DTEND:20261026T121500Z', 'SUMMARY:Standup, later'])
    const found = expand(events, zones, at('2026-10-01'), at('2026-12-01'))
    expect(found.map((o) => [o.key, o.start])).toEqual([
      ['2026-10-19T08:00:00.000Z', '2026-10-19T08:00:00.000Z'],
      ['2026-10-26T08:00:00.000Z', '2026-10-26T12:00:00.000Z'],
      ['2026-11-02T08:00:00.000Z', '2026-11-02T08:00:00.000Z'],
      ['2026-11-09T08:00:00.000Z', '2026-11-09T08:00:00.000Z'],
    ])
    expect(found[1].event).toBe(events[1])
  })

  it('leaves out an occurrence that is cancelled', () => {
    const { events, zones } = calendar(weekly, ['UID:standup', 'RECURRENCE-ID:20261026T080000Z', 'DTSTART:20261026T080000Z', 'STATUS:CANCELLED'])
    expect(expand(events, zones, at('2026-10-01'), at('2026-12-01'))).toHaveLength(3)
  })

  it('keeps a cancelled occurrence without its series beside it, as Outlook gives one', () => {
    const { events, zones } = calendar(['UID:standup', 'RECURRENCE-ID:20261026T080000Z', 'DTSTART:20261026T080000Z', 'DTEND:20261026T081500Z', 'STATUS:CANCELLED'])
    expect(expand(events, zones, at('2026-10-01'), at('2026-12-01')).map((o) => o.start)).toEqual(['2026-10-26T08:00:00.000Z'])
  })

  it('finds an occurrence moved into the window from outside it, and not one moved out', () => {
    const { events, zones } = calendar(
      weekly,
      ['UID:standup', 'RECURRENCE-ID:20261102T080000Z', 'DTSTART:20261028T080000Z', 'DTEND:20261028T081500Z'],
      ['UID:standup', 'RECURRENCE-ID:20261026T080000Z', 'DTSTART:20261104T080000Z', 'DTEND:20261104T081500Z'],
    )
    expect(expand(events, zones, at('2026-10-25'), at('2026-11-01')).map((o) => [o.key, o.start])).toEqual([['2026-11-02T08:00:00.000Z', '2026-10-28T08:00:00.000Z']])
  })

  it('lists a changed occurrence that comes without its event, as an invitation to one of them does', () => {
    const { events, zones } = calendar(['UID:standup', 'RECURRENCE-ID:20261026T080000Z', 'DTSTART:20261026T120000Z', 'DTEND:20261026T121500Z'])
    expect(expand(events, zones, at('2026-10-01'), at('2026-12-01')).map((o) => o.start)).toEqual(['2026-10-26T12:00:00.000Z'])
  })

  it('keeps events apart by their UID', () => {
    const { events, zones } = calendar(weekly, ['UID:lunch', 'DTSTART:20261021T110000Z', 'DTEND:20261021T120000Z'])
    expect(expand(events, zones, at('2026-10-19'), at('2026-10-26')).map((o) => o.uid)).toEqual(['standup', 'lunch'])
  })
})
