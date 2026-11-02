import { describe, expect, it } from 'vitest'
import { clockIn, daysOf, dayKey, endOf, firstDayOfWeek, instantIn, isAllDay, keyOf, layoutDay, movableIn, onDay, repeatChoices, ruleText, sameRule, step, titleOf, wallOf, whenOf, withoutEnd, withStayTimes, type Occurrence } from './calendar'

// The tests keep this Mac in Berlin.
const at = (local: string) => new Date(local).toISOString()
const occurrence = (start: string, end: string, extra: Partial<Occurrence> = {}): Occurrence => ({
  id: `${start}-${end}`,
  calendar: 'c',
  uid: `${start}`,
  start,
  end,
  allDay: start.length === 10,
  summary: 'Event',
  location: '',
  status: 'confirmed',
  busy: true,
  answer: null,
  repeats: false,
  mine: true,
  ...extra,
})
const day = new Date(2026, 9, 22)

describe('days', () => {
  it('shows a day, its week from the day weeks start on, or the fortnight from it', () => {
    expect(daysOf('day', day).map(dayKey)).toEqual(['2026-10-22'])
    expect(daysOf('week', day, 1).map(dayKey)).toEqual(['2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23', '2026-10-24', '2026-10-25'])
    expect(daysOf('week', day, 0)[0]).toEqual(new Date(2026, 9, 18))
    expect(daysOf('agenda', day)).toHaveLength(14)
  })

  it('moves by the view’s period, also over the change to winter time', () => {
    expect(dayKey(step('day', day, 1))).toBe('2026-10-23')
    expect(dayKey(step('week', day, 1))).toBe('2026-10-29')
    expect(step('week', new Date(2026, 9, 19), 1)).toEqual(new Date(2026, 9, 26))
    expect(dayKey(step('agenda', day, -1))).toBe('2026-10-08')
  })

  it('starts weeks where the locale does', () => {
    expect(firstDayOfWeek('de-DE')).toBe(1)
    expect(firstDayOfWeek('en-US')).toBe(0)
  })

  it('titles each view', () => {
    expect(titleOf('day', [day])).toMatch(/Thursday, (22 October|October 22), 2026/)
    expect(titleOf('week', daysOf('week', day, 1))).toMatch(/19.*25.*2026/)
  })
})

describe('months', () => {
  it('shows the whole weeks a month is in, and moves a month at a time, keeping the day or the month’s last', () => {
    const october = daysOf('month', day, 1)
    expect(october).toHaveLength(35)
    expect([dayKey(october[0]), dayKey(october.at(-1)!)]).toEqual(['2026-09-28', '2026-11-01'])
    // February 2027 starts on a Monday and has four whole weeks.
    expect(daysOf('month', new Date(2027, 1, 10), 1)).toHaveLength(28)
    expect(daysOf('month', new Date(2026, 7, 10), 1)).toHaveLength(42)
    expect(dayKey(step('month', new Date(2027, 0, 31), 1))).toBe('2027-02-28')
    expect(dayKey(step('month', day, -1))).toBe('2026-09-22')
    // Stepping on from a short month goes back to the day the user began on: 31 January, 28 February, 31 March.
    expect(dayKey(step('month', new Date(2027, 1, 28), 1, 31))).toBe('2027-03-31')
    expect(dayKey(step('month', new Date(2027, 2, 31), -1, 31))).toBe('2027-02-28')
    expect(titleOf('month', october)).toBe('October 2026')
  })
})

describe('repeating', () => {
  const thursday = new Date(2026, 9, 22)

  it('offers the usual ways from the start: its weekday, its day of the month, its weekday that month', () => {
    expect(repeatChoices(thursday)).toEqual([
      ['FREQ=DAILY', 'Every day'],
      ['FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', 'Every weekday'],
      ['FREQ=WEEKLY', 'Every week on Thursday'],
      ['FREQ=WEEKLY;INTERVAL=2', 'Every 2 weeks on Thursday'],
      ['FREQ=MONTHLY', 'Every month on day 22'],
      ['FREQ=MONTHLY;BYDAY=4TH', 'Every month on the fourth Thursday'],
      ['FREQ=YEARLY', 'Every year on October 22'],
    ])
    expect(repeatChoices(new Date(2026, 9, 29))[5]).toEqual(['FREQ=MONTHLY;BYDAY=-1TH', 'Every month on the last Thursday'])
  })

  it('knows a rule that says what the start says already, however it ends', () => {
    expect(sameRule('FREQ=WEEKLY', 'FREQ=WEEKLY;BYDAY=TH;INTERVAL=1;WKST=MO;COUNT=4', thursday)).toBe(true)
    expect(sameRule('FREQ=WEEKLY', 'FREQ=WEEKLY;BYDAY=MO', thursday)).toBe(false)
    expect(sameRule('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', 'FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR', thursday)).toBe(true)
    expect(sameRule('FREQ=MONTHLY', 'FREQ=MONTHLY;BYMONTHDAY=22', thursday)).toBe(true)
  })

  it('says a rule in words, with how it ends', () => {
    expect(ruleText('FREQ=WEEKLY;COUNT=10', thursday)).toBe('Every week on Thursday, 10 times')
    expect(ruleText('FREQ=WEEKLY;BYDAY=MO,WE', thursday)).toBe('Every week on Monday and Wednesday')
    expect(ruleText('FREQ=WEEKLY;INTERVAL=3;BYDAY=FR', thursday)).toBe('Every 3 weeks on Friday')
    expect(ruleText('FREQ=MONTHLY;BYDAY=2TU;UNTIL=20270630', thursday)).toBe('Every month on the second Tuesday, until Jun 30, 2027')
    expect(ruleText('FREQ=MONTHLY;INTERVAL=2;BYDAY=-1FR', thursday)).toBe('Every 2 months on the last Friday')
    expect(ruleText('FREQ=DAILY;INTERVAL=2;COUNT=1', thursday)).toBe('Every 2 days, once')
    expect(ruleText('FREQ=YEARLY;INTERVAL=2', thursday)).toBe('Every 2 years')
  })

  it('reads the day a rule ends on by the clock of the event’s zone, not this Mac’s', () => {
    // "Until 31 December" in Los Angeles is the end of that day there, 1 January in UTC and in Berlin.
    expect(endOf('FREQ=WEEKLY;UNTIL=20270101T075959Z', 'America/Los_Angeles')).toEqual({ until: '2026-12-31' })
    expect(endOf('FREQ=WEEKLY;UNTIL=20270101T075959Z')).toEqual({ until: '2027-01-01' })
    expect(endOf('FREQ=WEEKLY;UNTIL=20261231T225959Z', 'Not/AZone')).toEqual({ until: '2026-12-31' })
    expect(ruleText('FREQ=WEEKLY;UNTIL=20270101T075959Z', new Date(2026, 9, 22), 'America/Los_Angeles')).toBe('Every week on Thursday, until Dec 31, 2026')
  })

  it('reads how a rule ends, a time in UTC as its day here', () => {
    expect(endOf('FREQ=DAILY;COUNT=3')).toEqual({ count: 3 })
    expect(endOf('FREQ=DAILY;UNTIL=20261231')).toEqual({ until: '2026-12-31' })
    expect(endOf('FREQ=DAILY;UNTIL=20261231T225959Z')).toEqual({ until: '2026-12-31' })
    expect(endOf('FREQ=DAILY')).toBeNull()
    expect(withoutEnd('FREQ=DAILY;UNTIL=20261231;INTERVAL=2')).toBe('FREQ=DAILY;INTERVAL=2')
  })
})

describe('onDay and isAllDay', () => {
  it('puts an all-day event on each of its days, its end not included', () => {
    const trip = occurrence('2026-10-22', '2026-10-24')
    expect([21, 22, 23, 24].map((d) => onDay(trip, new Date(2026, 9, d)))).toEqual([false, true, true, false])
  })

  it('puts a timed event on the days it touches, and one lasting a whole day at the top', () => {
    const late = occurrence(at('2026-10-22T23:00'), at('2026-10-23T01:00'))
    expect([22, 23].map((d) => onDay(late, new Date(2026, 9, d)))).toEqual([true, true])
    expect(isAllDay(late, day)).toBe(false)
    const conference = occurrence(at('2026-10-21T09:00'), at('2026-10-24T17:00'))
    expect(isAllDay(conference, day)).toBe(true)
    expect(isAllDay(conference, new Date(2026, 9, 21))).toBe(false)
  })
})

describe('a stay’s check-in and check-out', () => {
  it('draws them at their times, each the stay to open and none to move, besides its nights all day', () => {
    const stay = occurrence('2026-12-10', '2026-12-12', { kind: 'hotels', summary: 'Stay at Pinecrest Inn', stay: { checkIn: '2026-12-10T16:00', checkOut: '2026-12-12T11:00', hotel: 'Pinecrest Inn' } })
    const [nights, checkIn, checkOut] = withStayTimes([stay])
    expect(nights).toBe(stay)
    expect(checkIn).toMatchObject({ id: stay.id, part: 'checkIn', allDay: false, start: at('2026-12-10T16:00'), end: at('2026-12-10T16:30'), summary: 'Check-in · Pinecrest Inn' })
    expect(checkOut).toMatchObject({ id: stay.id, part: 'checkOut', start: at('2026-12-12T11:00'), summary: 'Check-out · Pinecrest Inn' })
    expect(new Set([nights, checkIn, checkOut].map(keyOf)).size).toBe(3)
    expect([nights, checkIn].map(movableIn(new Set(['c'])))).toEqual([true, false])
  })

  it('draws only the one the mail gives a time of', () => {
    const stay = occurrence('2026-12-10', '2026-12-12', { stay: { checkIn: '2026-12-10T15:00', hotel: 'Krone' } })
    expect(withStayTimes([stay]).map((o) => o.part ?? 'nights')).toEqual(['nights', 'checkIn'])
  })
})

describe('layoutDay', () => {
  it('places events by their minutes, at least a quarter of an hour tall', () => {
    const placed = layoutDay([occurrence(at('2026-10-22T09:30'), at('2026-10-22T11:00')), occurrence(at('2026-10-22T14:00'), at('2026-10-22T14:00'))], day)
    expect(placed.map((p) => [p.top, p.height, p.column, p.columns])).toEqual([
      [570, 90, 0, 1],
      [840, 15, 0, 1],
    ])
  })

  it('draws a quarter-hour event as long as it lasts, above the one right after it', () => {
    const placed = layoutDay([occurrence(at('2026-10-22T09:30'), at('2026-10-22T09:45')), occurrence(at('2026-10-22T09:45'), at('2026-10-22T10:30'))], day)
    expect(placed.map((p) => [p.top, p.height, p.column, p.columns])).toEqual([
      [570, 15, 0, 1],
      [585, 45, 0, 1],
    ])
  })

  it('sets overlapping events side by side, each group sharing its width', () => {
    const placed = layoutDay(
      [
        occurrence(at('2026-10-22T09:00'), at('2026-10-22T10:00'), { summary: 'A' }),
        occurrence(at('2026-10-22T09:30'), at('2026-10-22T11:00'), { summary: 'B' }),
        occurrence(at('2026-10-22T10:00'), at('2026-10-22T10:30'), { summary: 'C' }),
        occurrence(at('2026-10-22T12:00'), at('2026-10-22T13:00'), { summary: 'D' }),
      ],
      day,
    )
    expect(placed.map((p) => [p.occurrence.summary, p.column, p.columns])).toEqual([
      ['A', 0, 2],
      ['B', 1, 2],
      ['C', 0, 2],
      ['D', 0, 1],
    ])
  })

  it('cuts an event at the day’s edges, and leaves out all-day ones', () => {
    const placed = layoutDay([occurrence(at('2026-10-21T22:00'), at('2026-10-22T02:00')), occurrence('2026-10-22', '2026-10-23')], day)
    expect(placed.map((p) => [p.top, p.height])).toEqual([[0, 120]])
  })

  it('places events by the clock on the days it changes', () => {
    // Berlin's day of the change to winter time has 25 hours, that to summer time 23.
    for (const date of ['2026-10-25', '2026-03-29']) {
      const [placed] = layoutDay([occurrence(at(`${date}T10:00`), at(`${date}T11:00`))], new Date(date + 'T00:00'))
      expect([placed.top, placed.height]).toEqual([600, 60])
    }
  })

  it('draws an event in the hour the clocks show twice as long as it lasts', () => {
    // 02:30 summer time to 02:30 winter time, on the clock the same minute, is an hour.
    const [placed] = layoutDay([occurrence('2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z')], new Date('2026-10-25T00:00'))
    expect([placed.top, placed.height]).toEqual([150, 60])
  })
})

describe('whenOf', () => {
  it('says when an event is', () => {
    expect(whenOf(occurrence(at('2026-10-22T09:30'), at('2026-10-22T11:00')))).toMatch(/9:30.*11:00/)
    expect(whenOf(occurrence('2026-10-22', '2026-10-23'))).toBe('All day')
    expect(whenOf(occurrence('2026-10-22', '2026-10-25'))).toMatch(/^All day, until (24 Oct|Oct 24)/)
  })
})

describe('wall times in a zone', () => {
  it('reads an instant on another zone’s clock, and back, across a change to winter time', () => {
    const at = new Date('2026-10-25T00:30:00Z')
    expect(wallOf(at, 'Europe/Berlin')).toEqual({ date: '2026-10-25', time: '02:30' })
    expect(wallOf(at, 'America/New_York')).toEqual({ date: '2026-10-24', time: '20:30' })
    expect(instantIn('2026-10-25', '12:00', 'Europe/Berlin').toISOString()).toBe('2026-10-25T11:00:00.000Z')
    expect(instantIn('2026-10-24', '12:00', 'Europe/Berlin').toISOString()).toBe('2026-10-24T10:00:00.000Z')
    expect(instantIn('2026-11-03', '09:15', 'Asia/Kolkata').toISOString()).toBe('2026-11-03T03:45:00.000Z')
  })

  it('takes the first time of a wall time the clocks show twice, in a zone ahead of UTC and one behind it alike', () => {
    expect(instantIn('2026-10-25', '02:30', 'Europe/Berlin').toISOString()).toBe('2026-10-25T00:30:00.000Z')
    expect(instantIn('2026-11-01', '01:30', 'America/New_York').toISOString()).toBe('2026-11-01T05:30:00.000Z')
    // One the clocks skip is the hour on, as before.
    expect(instantIn('2026-03-29', '02:30', 'Europe/Berlin').toISOString()).toBe('2026-03-29T01:30:00.000Z')
  })
})

describe('clockIn', () => {
  const at = new Date('2026-11-03T14:30:00Z')

  it('says what another zone’s clock shows and whether people are up then', () => {
    expect(clockIn(at, 'Europe/Berlin', 'Europe/Berlin')).toMatchObject({ up: true, days: 0 })
    expect(clockIn(at, 'Asia/Tokyo', 'Europe/Berlin')).toMatchObject({ up: false, days: 0 })
    expect(clockIn(new Date('2026-11-03T16:30:00Z'), 'Asia/Tokyo', 'Europe/Berlin')).toMatchObject({ up: false, days: 1 })
    expect(clockIn(new Date('2026-11-03T04:30:00Z'), 'America/Los_Angeles', 'Europe/Berlin')).toMatchObject({ up: false, days: -1 })
    expect(clockIn(at, 'America/New_York', 'Europe/Berlin')).toMatchObject({ up: true, days: 0 })
  })

  it('counts 8:00 and 20:00 as up, and a minute either side of them as not', () => {
    expect(clockIn(new Date('2026-11-03T07:00:00Z'), 'UTC').up).toBe(false)
    expect(clockIn(new Date('2026-11-03T08:00:00Z'), 'UTC').up).toBe(true)
    expect(clockIn(new Date('2026-11-03T20:00:00Z'), 'UTC').up).toBe(true)
    expect(clockIn(new Date('2026-11-03T20:01:00Z'), 'UTC').up).toBe(false)
  })
})
