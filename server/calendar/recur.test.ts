import { describe, expect, it } from 'vitest'
import { calendarOf, time } from './ical.ts'
import { expand, lastEnd, movedRule, occurrencesOf } from './recur.ts'

const crlf = (lines) => lines.join('\r\n') + '\r\n'
const calendar = (...events) => calendarOf(crlf(['BEGIN:VCALENDAR', ...events.flatMap((e) => ['BEGIN:VEVENT', ...e, 'END:VEVENT']), 'END:VCALENDAR']))
const at = (iso) => Date.parse(iso)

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

  it('keeps 9:00 when winter time begins', () => {
    expect(starts('19970902T090000', 'FREQ=WEEKLY;COUNT=10')).toEqual(days('19970902', '19970909', '19970916', '19970923', '19970930', '19971007', '19971014', '19971021', '19971028', '19971104'))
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

  it('takes the start away with an EXDATE', () => {
    expect(starts('19970902T090000', 'FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13', { extra: [`EXDATE;TZID=${NY}:19970902T090000`] })).toEqual(
      days('19980213', '19980313', '19981113', '19990813', '20001013'),
    )
  })

  it('every Friday the 13th as a yearly rule without a month', () => {
    expect(starts('19980213T090000', 'FREQ=YEARLY;BYMONTHDAY=13;BYDAY=FR;COUNT=4')).toEqual(days('19980213', '19980313', '19981113', '19990813'))
  })
})

describe('occurrencesOf', () => {
  const window = (event, from, to) => {
    const { events, zones } = calendar(event)
    return occurrencesOf(events[0], zones, at(from), at(to))
  }

  it('keeps a Berlin meeting at ten across the change to winter time', () => {
    const found = window(['UID:x', 'DTSTART;TZID=Europe/Berlin:20261020T100000', 'DTEND;TZID=Europe/Berlin:20261020T110000', 'RRULE:FREQ=WEEKLY'], '2026-10-19', '2026-11-01')
    expect(found.map((o) => [o.start, o.end])).toEqual([
      ['2026-10-20T08:00:00.000Z', '2026-10-20T09:00:00.000Z'],
      ['2026-10-27T09:00:00.000Z', '2026-10-27T10:00:00.000Z'],
    ])
  })

  it('lists only the occurrences in the window', () => {
    const found = window(['UID:x', 'DTSTART:20000103T090000Z', 'DURATION:PT30M', 'RRULE:FREQ=DAILY'], '2026-10-22', '2026-10-24')
    expect(found.map((o) => o.start)).toEqual(['2026-10-22T09:00:00.000Z', '2026-10-23T09:00:00.000Z'])
  })

  it('counts an event that began before the window', () => {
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

  it('ends a series at an UNTIL in UTC on the day it names', () => {
    const found = window(['UID:x', 'DTSTART;VALUE=DATE:20261020', 'RRULE:FREQ=DAILY;UNTIL=20261022T235959Z'], '2026-10-01', '2026-11-01')
    expect(found.map((o) => o.start)).toEqual(['2026-10-20', '2026-10-21', '2026-10-22'])
  })

  it('adds what RDATE lists and takes away what EXDATE does', () => {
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

  it('takes a changed occurrence’s time and text from its event', () => {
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

  it('keeps a cancelled occurrence without its series', () => {
    const { events, zones } = calendar(['UID:standup', 'RECURRENCE-ID:20261026T080000Z', 'DTSTART:20261026T080000Z', 'DTEND:20261026T081500Z', 'STATUS:CANCELLED'])
    expect(expand(events, zones, at('2026-10-01'), at('2026-12-01')).map((o) => o.start)).toEqual(['2026-10-26T08:00:00.000Z'])
  })

  it('finds an occurrence moved into the window, not one moved out', () => {
    const { events, zones } = calendar(
      weekly,
      ['UID:standup', 'RECURRENCE-ID:20261102T080000Z', 'DTSTART:20261028T080000Z', 'DTEND:20261028T081500Z'],
      ['UID:standup', 'RECURRENCE-ID:20261026T080000Z', 'DTSTART:20261104T080000Z', 'DTEND:20261104T081500Z'],
    )
    expect(expand(events, zones, at('2026-10-25'), at('2026-11-01')).map((o) => [o.key, o.start])).toEqual([['2026-11-02T08:00:00.000Z', '2026-10-28T08:00:00.000Z']])
  })

  it('lists a changed occurrence that comes without its event', () => {
    const { events, zones } = calendar(['UID:standup', 'RECURRENCE-ID:20261026T080000Z', 'DTSTART:20261026T120000Z', 'DTEND:20261026T121500Z'])
    expect(expand(events, zones, at('2026-10-01'), at('2026-12-01')).map((o) => o.start)).toEqual(['2026-10-26T12:00:00.000Z'])
  })

  it('keeps events apart by their UID', () => {
    const { events, zones } = calendar(weekly, ['UID:lunch', 'DTSTART:20261021T110000Z', 'DTEND:20261021T120000Z'])
    expect(expand(events, zones, at('2026-10-19'), at('2026-10-26')).map((o) => o.uid)).toEqual(['standup', 'lunch'])
  })
})

describe('events without a UID', () => {
  it('are each their own, as a subscription may give them', () => {
    const { events, zones } = calendar(['DTSTART:20261101T100000Z', 'SUMMARY:One'], ['DTSTART:20261102T100000Z', 'SUMMARY:Two', 'RRULE:FREQ=DAILY;COUNT=2'])
    const found = expand(events, zones, at('2026-01-01'), at('2027-01-01'))
    expect(found.map((o) => o.start)).toEqual(['2026-11-01T10:00:00.000Z', '2026-11-02T10:00:00.000Z', '2026-11-03T10:00:00.000Z'])
    expect(found.every((o) => o.uid === '')).toBe(true)
  })
})

describe('a rule moved with its series', () => {
  const moved = (rule, from, to) => movedRule(rule, at(from), at(to))

  it('moves the weekdays it picks by as many days', () => {
    expect(moved('FREQ=WEEKLY;BYDAY=MO;COUNT=3', '2026-10-26', '2026-10-27')).toBe('FREQ=WEEKLY;BYDAY=TU;COUNT=3')
    expect(moved('FREQ=WEEKLY;BYDAY=MO,WE,FR', '2026-10-26', '2026-10-25')).toBe('FREQ=WEEKLY;BYDAY=SU,TU,TH')
    expect(moved('FREQ=WEEKLY;INTERVAL=2;BYDAY=SA,SU', '2026-10-24', '2026-10-25')).toBe('FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,MO;WKST=TU')
    const { events, zones } = calendar(['UID:x', 'DTSTART:20261025T090000Z', 'RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,MO;WKST=TU;COUNT=4'])
    expect(occurrencesOf(events[0], zones, at('2026-10-01'), at('2026-12-01')).map((o) => o.start.slice(0, 10))).toEqual(['2026-10-25', '2026-10-26', '2026-11-08', '2026-11-09'])
  })

  it('moves a day of the month into the next month', () => {
    expect(moved('FREQ=MONTHLY;BYMONTHDAY=31', '2026-10-31', '2026-11-01')).toBe('FREQ=MONTHLY;BYMONTHDAY=1')
    expect(moved('FREQ=MONTHLY;BYMONTHDAY=1,15', '2026-10-15', '2026-10-17')).toBe('FREQ=MONTHLY;BYMONTHDAY=3,17')
    expect(moved('FREQ=MONTHLY;BYMONTHDAY=-1', '2026-10-31', '2026-10-30')).toBe('FREQ=MONTHLY;BYMONTHDAY=-2')
    expect(moved('FREQ=MONTHLY;BYDAY=-1FR', '2026-10-30', '2026-10-29')).toBe('FREQ=MONTHLY;BYDAY=-1TH')
    expect(moved('FREQ=MONTHLY;BYDAY=1MO', '2026-10-05', '2026-10-04')).toBe('FREQ=MONTHLY;BYDAY=1SU')
    expect(moved('FREQ=MONTHLY;BYDAY=-1FR', '2026-10-30', '2026-11-02')).toBe('FREQ=MONTHLY;BYDAY=1MO')
    expect(moved('FREQ=YEARLY;BYMONTH=10;BYDAY=-1SA', '2026-10-31', '2026-11-01')).toBe('FREQ=YEARLY;BYMONTH=11;BYDAY=1SU')
  })

  it('leaves a rule that picks no days as it was', () => {
    expect(moved('FREQ=WEEKLY;COUNT=4', '2026-10-26', '2026-10-27')).toBe('FREQ=WEEKLY;COUNT=4')
    expect(moved('FREQ=WEEKLY;BYDAY=MO', '2026-10-26', '2026-10-26')).toBe('FREQ=WEEKLY;BYDAY=MO')
  })
})

describe('when a meeting last ends', () => {
  const meeting = { start: '2026-10-22T08:00:00.000Z', end: '2026-10-22T09:00:00.000Z', allDay: false }

  it('is its end when it does not repeat', () => {
    expect(lastEnd({ ...meeting, repeat: null })).toBe('2026-10-22T09:00:00.000Z')
  })

  it('is the end of the last time a series that ends meets', () => {
    expect(lastEnd({ ...meeting, repeat: 'FREQ=WEEKLY;COUNT=3' })).toBe('2026-11-05T09:00:00.000Z')
    expect(lastEnd({ ...meeting, repeat: 'FREQ=WEEKLY;UNTIL=20261030T000000Z' })).toBe('2026-10-29T09:00:00.000Z')
    expect(lastEnd({ ...meeting, repeat: 'FREQ=WEEKLY;UNTIL=20261022T080000Z' })).toBe('2026-10-22T09:00:00.000Z')
  })

  it('is null for a series without end', () => {
    expect(lastEnd({ ...meeting, repeat: 'FREQ=WEEKLY' })).toBeNull()
  })

  it('is null for a series that outlasts a century', () => {
    expect(lastEnd({ ...meeting, repeat: 'FREQ=DAILY;COUNT=999999999' })).toBeNull()
    expect(lastEnd({ ...meeting, repeat: 'FREQ=YEARLY;BYMONTHDAY=1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28;COUNT=99999999' })).toBeNull()
    expect(lastEnd({ ...meeting, repeat: 'FREQ=DAILY;UNTIL=99991231T000000Z' })).toBeNull()
    expect(lastEnd({ ...meeting, repeat: 'FREQ=MONTHLY;INTERVAL=999999999;COUNT=2' })).toBeNull()
  })

  it('gives the day after an all-day series’ last day', () => {
    expect(lastEnd({ start: '2026-10-22', end: '2026-10-23', allDay: true, repeat: 'FREQ=DAILY;COUNT=2' })).toBe('2026-10-24')
  })
})
