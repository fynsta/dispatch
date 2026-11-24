import { describe, expect, it } from 'vitest'
import { byDayOf, clamped, endOf, repeatOf, ruleOfParts, ruleParts, validRule, weekdayPosition, withEnd, withoutEnd } from './rrule.ts'

describe('a rule', () => {
  it('is read into its parts in capitals', () => {
    expect(ruleParts('RRULE:freq=weekly; byday=mo,we ;;Interval=2;')).toEqual({ FREQ: 'WEEKLY', BYDAY: 'MO,WE', INTERVAL: '2' })
    expect(Object.keys(ruleParts('UNTIL=20261231T235959Z;FREQ=DAILY'))).toEqual(['UNTIL', 'FREQ'])
  })

  it('keeps a malformed part for a check to refuse', () => {
    expect(ruleParts('FREQ=DAILY;GARBAGE;COUNT=1=2')).toEqual({ FREQ: 'DAILY', GARBAGE: '', COUNT: '1=2' })
  })

  it('reads nothing as no parts', () => {
    expect(ruleParts('')).toEqual({})
    expect(ruleParts(null)).toEqual({})
  })

  it('is written back from its parts as it was read', () => {
    const rule = 'FREQ=MONTHLY;BYDAY=-1FR;UNTIL=20270101'
    expect(ruleOfParts(ruleParts(rule))).toBe(rule)
  })

  it('is kept whole only when every part is one Dispatch knows', () => {
    expect(validRule('count=10;freq=weekly;byday=MO,WE')).toBe('FREQ=WEEKLY;BYDAY=MO,WE;COUNT=10')
    for (const bad of ['FREQ=HOURLY', 'FREQ=DAILY;COUNT=2;UNTIL=20261231', 'FREQ=DAILY;X-NAME=1', 'FREQ=WEEKLY;BYDAY=XX', 'INTERVAL=2']) expect(validRule(bad)).toBeNull()
  })

  it('keeps for a task the parts it can, without an interval of one', () => {
    expect(repeatOf('FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,XX;X-NAME=1;COUNT=3')).toBe('FREQ=WEEKLY;COUNT=3')
    expect(repeatOf('FREQ=MONTHLY;BYSETPOS=-1;INTERVAL=2;BYMONTHDAY=28,29')).toBe('FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=28,29;BYSETPOS=-1')
    expect(repeatOf('FREQ=YEARLY;UNTIL=20261231;BYDAY=4TH;WKST=MO;BYMONTH=11')).toBe('FREQ=YEARLY;BYMONTH=11;BYDAY=4TH;WKST=MO;UNTIL=20261231')
    expect(repeatOf('FREQ=DAILY;INTERVAL=0')).toBeNull()
    expect(repeatOf(null)).toBeNull()
  })

  it('repeating on a day short months lack, falls on their last day instead', () => {
    expect(clamped('FREQ=MONTHLY', '2027-01-31')).toBe('FREQ=MONTHLY;BYMONTHDAY=-1')
    expect(clamped('FREQ=MONTHLY;INTERVAL=2', '2027-01-30')).toBe('FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=28,29,30;BYSETPOS=-1')
    expect(clamped('FREQ=YEARLY', '2028-02-29')).toBe('FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1')
    for (const [rule, day] of [['FREQ=MONTHLY', '2027-01-28'], ['FREQ=MONTHLY;BYDAY=-1FR', '2027-01-29'], ['FREQ=MONTHLY;BYMONTHDAY=-1', '2027-01-31'], ['FREQ=YEARLY', '2027-01-31'], ['FREQ=WEEKLY', '2027-01-31']]) expect(clamped(rule, day)).toBe(rule)
  })

  it('reads its days with their place in the month', () => {
    expect(byDayOf('MO,-1FR,2SU,XX')).toEqual([{ nth: 0, weekday: 1 }, { nth: -1, weekday: 5 }, { nth: 2, weekday: 0 }])
  })

  it('says where a day falls among its month’s same weekdays', () => {
    expect([weekdayPosition('2026-02-01'), weekdayPosition('2026-02-22'), weekdayPosition('2026-03-25')]).toEqual([
      { nth: 1, last: false },
      { nth: 4, last: true },
      { nth: 4, last: true },
    ])
  })

  it('reads how it ends, a time in UTC as its day on the clock of the event’s zone', () => {
    // "Until 31 December" in Los Angeles is the end of that day there, 1 January in UTC and in Berlin.
    expect(endOf('FREQ=WEEKLY;UNTIL=20270101T075959Z', 'America/Los_Angeles')).toEqual({ until: '2026-12-31' })
    expect(endOf('FREQ=WEEKLY;UNTIL=20270101T075959Z')).toEqual({ until: '2027-01-01' })
    expect(endOf('FREQ=WEEKLY;UNTIL=20261231T225959Z', 'Not/AZone')).toEqual({ until: '2026-12-31' })
    expect(endOf('FREQ=DAILY;COUNT=3')).toEqual({ count: 3 })
    expect(endOf('FREQ=DAILY;UNTIL=20261231')).toEqual({ until: '2026-12-31' })
    expect(endOf('FREQ=DAILY')).toBeNull()
  })

  it('takes its end away and gives it another', () => {
    expect(withoutEnd('FREQ=DAILY;UNTIL=20261231;INTERVAL=2')).toBe('FREQ=DAILY;INTERVAL=2')
    expect(withEnd('FREQ=DAILY;INTERVAL=2', { until: '2026-12-31' })).toBe('FREQ=DAILY;INTERVAL=2;UNTIL=20261231')
    expect(withEnd('FREQ=DAILY', { count: 3 })).toBe('FREQ=DAILY;COUNT=3')
    expect(withEnd('FREQ=DAILY', null)).toBe('FREQ=DAILY')
  })
})
