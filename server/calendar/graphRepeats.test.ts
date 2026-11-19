import { describe, expect, it } from 'vitest'

import { recurrenceOf, ruleFrom } from './graphRepeats.ts'

describe('Graph recurrence', () => {
  it('makes a series from a rule and gives a series’ rule back', () => {
    expect(recurrenceOf('FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261231T225959Z', '2026-11-02', 'Europe/Berlin')).toEqual({
      pattern: { type: 'weekly', interval: 1, daysOfWeek: ['monday', 'wednesday'], firstDayOfWeek: 'monday' },
      range: { type: 'endDate', startDate: '2026-11-02', endDate: '2026-12-31', recurrenceTimeZone: 'Europe/Berlin' },
    })
    expect(recurrenceOf('FREQ=MONTHLY;BYDAY=-1FR;COUNT=6', '2026-11-27', 'UTC')).toEqual({
      pattern: { type: 'relativeMonthly', interval: 1, daysOfWeek: ['friday'], index: 'last' },
      range: { type: 'numbered', startDate: '2026-11-27', numberOfOccurrences: 6, recurrenceTimeZone: 'UTC' },
    })
    // The last day of the month is the last of any day of the week: Graph has no day number below 1.
    expect(recurrenceOf('FREQ=MONTHLY;BYMONTHDAY=-1', '2026-11-30', 'UTC').pattern).toEqual({
      type: 'relativeMonthly',
      interval: 1,
      daysOfWeek: ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'],
      index: 'last',
    })
    expect(recurrenceOf('FREQ=YEARLY;INTERVAL=2', '2026-03-14', 'UTC').pattern).toEqual({ type: 'absoluteYearly', interval: 2, dayOfMonth: 14, month: 3 })
    expect(ruleFrom({ pattern: { type: 'weekly', interval: 2, daysOfWeek: ['monday'] }, range: { type: 'noEnd', startDate: '2026-11-02' } })).toBe('FREQ=WEEKLY;INTERVAL=2')
    expect(ruleFrom({ pattern: { type: 'weekly', interval: 1, daysOfWeek: ['monday', 'friday'] }, range: { type: 'numbered', startDate: '2026-11-02', numberOfOccurrences: 8 } })).toBe('FREQ=WEEKLY;BYDAY=MO,FR;COUNT=8')
    expect(ruleFrom({ pattern: { type: 'relativeMonthly', interval: 1, daysOfWeek: ['tuesday'], index: 'second' }, range: { type: 'endDate', startDate: '2026-11-10', endDate: '2027-06-30' } })).toBe('FREQ=MONTHLY;BYDAY=2TU;UNTIL=20270630')
    expect(ruleFrom({ pattern: { type: 'absoluteMonthly', interval: 1, dayOfMonth: 10 }, range: { type: 'noEnd', startDate: '2026-11-10' } })).toBe('FREQ=MONTHLY')
  })

  it('keeps the day a week starts on of a series every other week', () => {
    const weekends = { pattern: { type: 'weekly', interval: 2, daysOfWeek: ['saturday', 'sunday'], firstDayOfWeek: 'sunday' }, range: { type: 'noEnd', startDate: '2026-10-24', recurrenceTimeZone: 'Europe/Berlin' } }
    const rule = ruleFrom(weekends)
    expect(rule).toBe('FREQ=WEEKLY;INTERVAL=2;BYDAY=SA,SU;WKST=SU')
    expect(recurrenceOf(rule as string, '2026-10-24', 'Europe/Berlin')).toEqual(weekends)
  })
})
