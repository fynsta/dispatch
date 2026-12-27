import { describe, expect, it } from 'vitest'
import { matchingTitles, patternOf, rangeOf, statistics, type Asked } from './statistics'

const now = new Date(2026, 9, 21, 10, 15)
const on = (month: number, day: number, hour = 18, minute = 0) => ({ startMs: new Date(2026, month - 1, day, hour, minute).getTime() })
const counted = (events: ReturnType<typeof on>[], asked: Asked, at = now) => statistics(events, rangeOf(asked, at)!, asked)
const startOf = (asked: Asked, at: Date) => rangeOf(asked, at)!.start

describe('a search term', () => {
  it('is a pattern for a title, whatever its case', () => {
    const pattern = patternOf('^gym|climb')!
    expect(pattern.test('Climbing with Tom')).toBe(true)
    expect(pattern.test('GYM')).toBe(true)
    expect(pattern.test('Buy a gym bag')).toBe(false)
  })

  it('reads an emoji as one character', () => {
    expect(patternOf('[🏋🏃]')!.test('🎉 Party')).toBe(false)
    expect(patternOf('^.Gym')!.test('🏋Gym')).toBe(true)
  })

  it('is none when it is no pattern', () => {
    expect(patternOf('gym(')).toBeNull()
    expect(patternOf('[a-')).toBeNull()
    expect(patternOf('\\AGym')).toBeNull()
  })

  it('matches titles by their place in the list', () => {
    expect(matchingTitles({ term: '^gym', titles: ['Gym', 'Lunch', 'GYM with Tom', 'Buy a gym bag'] })).toEqual([0, 2])
  })

  it('matches no title when it is no pattern', () => {
    expect(matchingTitles({ term: 'gym(', titles: ['gym(', 'Gym'] })).toEqual([])
  })

  it('reads no further into a title than its first 300 characters', () => {
    expect(matchingTitles({ term: 'gym', titles: [`${'x'.repeat(297)}gym`, `${'x'.repeat(298)}gym`] })).toEqual([0])
  })
})

describe('the range', () => {
  it('is the last 365 days up to now when nothing else is said', () => {
    expect(rangeOf({}, now)).toEqual({ start: new Date(2025, 9, 21, 10, 15), end: now })
  })

  it('takes a first day over months, and months over days', () => {
    expect(rangeOf({ days: 30, months: 2, from: '2026-01-01' }, now)).toEqual({ start: new Date(2026, 0, 1), end: now })
    expect(rangeOf({ days: 30, months: 2 }, now)).toEqual({ start: new Date(2026, 7, 21, 10, 15), end: now })
    expect(rangeOf({ days: 30 }, now)).toEqual({ start: new Date(2026, 8, 21, 10, 15), end: now })
  })

  it('ends with the whole of its last day', () => {
    expect(rangeOf({ from: '2026-01-01', to: '2026-06-30' }, now)).toEqual({ start: new Date(2026, 0, 1), end: new Date(2026, 6, 1) })
    expect(rangeOf({ days: 7, to: '2026-06-30' }, now)).toEqual({ start: new Date(2026, 5, 24), end: new Date(2026, 6, 1) })
  })

  it('goes back whole months, to the last day of a shorter one', () => {
    expect(startOf({ months: 1 }, new Date(2026, 2, 31, 12))).toEqual(new Date(2026, 1, 28, 12))
    expect(startOf({ months: 1 }, new Date(2028, 2, 31, 12))).toEqual(new Date(2028, 1, 29, 12))
    expect(startOf({ months: 13 }, new Date(2026, 0, 31, 12))).toEqual(new Date(2024, 11, 31, 12))
    expect(rangeOf({ months: 1, to: '2026-03-31' }, now)).toEqual({ start: new Date(2026, 2, 1), end: new Date(2026, 3, 1) })
  })

  it('keeps the time of day across a change of the clocks', () => {
    expect(startOf({ days: 30 }, new Date(2026, 3, 10, 10, 15))).toEqual(new Date(2026, 2, 11, 10, 15))
  })

  it('is none unless its start is before its end', () => {
    expect(rangeOf({ from: '2026-07-01', to: '2026-06-30' }, now)).toBeNull()
    expect(rangeOf({ from: '2026-10-22' }, now)).toBeNull()
  })

  it('is none unless its days and months are whole numbers from 1 to a hundred years', () => {
    for (const n of [0, -3, 1.5, NaN, 1e9]) {
      expect(rangeOf({ days: n }, now)).toBeNull()
      expect(rangeOf({ months: n }, now)).toBeNull()
    }
    expect(rangeOf({ days: 36_500 }, now)).not.toBeNull()
    expect(rangeOf({ days: 36_501 }, now)).toBeNull()
    expect(rangeOf({ months: 1200 }, now)).not.toBeNull()
    expect(rangeOf({ months: 1201 }, now)).toBeNull()
  })

  it('is none with a day that is none', () => {
    expect(rangeOf({ from: '2026-02-30' }, now)).toBeNull()
    expect(rangeOf({ from: '2026-01-01', to: 'soon' }, now)).toBeNull()
  })
})

describe('the statistics', () => {
  it('count what starts within the range', () => {
    const events = [on(9, 20, 18), on(10, 19, 7), on(10, 20), on(10, 21, 18), on(11, 2)]
    expect(counted(events, { days: 30 }).matches).toEqual([events[1], events[2]])
  })

  it('count what starts with the range, and not what starts as it ends', () => {
    const events = [on(9, 21, 10, 14), on(9, 21, 10, 15), on(10, 21, 10, 14), on(10, 21, 10, 15)]
    expect(counted(events, { days: 30 }).matches).toEqual([events[1], events[2]])
  })

  it('list the matches by their start', () => {
    const events = [on(10, 20), on(10, 5), on(10, 12)]
    expect(counted(events, { days: 30 }).matches).toEqual([events[1], events[2], events[0]])
  })

  it('say how many days the range has, and average a week over them', () => {
    const stats = counted([on(10, 2), on(10, 5), on(10, 9), on(10, 13)], { from: '2026-10-01', to: '2026-10-14' })
    expect(stats).toMatchObject({ start: new Date(2026, 9, 1), end: new Date(2026, 9, 15), days: 14, perWeek: 2 })
  })

  it('count the days by the clock on the wall across a change of the clocks', () => {
    expect(counted([], { from: '2026-03-23', to: '2026-04-05' }).days).toBe(14)
    expect(counted([], { from: '2026-10-19', to: '2026-11-01' }).days).toBe(14)
  })

  it('average a month by the months asked for', () => {
    const six = [on(8, 25), on(9, 1), on(9, 8), on(9, 15), on(10, 1), on(10, 8)]
    expect(counted(six, { months: 2 })).toMatchObject({ days: 61, perMonth: 3 })
  })

  it('average a month by 30.44 days with a first day, with days, or from the first match', () => {
    const six = [on(8, 25), on(9, 1), on(9, 8), on(9, 15), on(10, 1), on(10, 8)]
    expect(counted(six, { months: 2, from: '2026-08-21' }).perMonth).toBeCloseTo(2.9941, 4)
    expect(counted(six, { days: 61 }).perMonth).toBeCloseTo(2.9941, 4)
    expect(counted(six, { months: 2, sinceFirst: true })).toMatchObject({ days: 56 })
    expect(counted(six, { months: 2, sinceFirst: true }).perMonth).toBeCloseTo(3.2614, 4)
  })

  it('start at the first match when asked, with one day at least', () => {
    expect(counted([on(10, 10), on(10, 15)], { days: 30, sinceFirst: true })).toMatchObject({ start: new Date(2026, 9, 10, 18), days: 10 })
    expect(counted([on(10, 10), on(10, 15)], { days: 30, sinceFirst: true }).perWeek).toBeCloseTo(1.4, 5)
    expect(counted([on(10, 21, 9)], { days: 30, sinceFirst: true })).toMatchObject({ start: new Date(2026, 9, 21, 9), days: 1, perWeek: 7 })
  })

  it('with no match keep the range, and have nothing to average', () => {
    expect(counted([], { months: 2, sinceFirst: true })).toEqual({
      start: new Date(2026, 7, 21, 10, 15),
      end: now,
      days: 61,
      matches: [],
      perWeek: 0,
      perMonth: 0,
      months: [
        { year: 2026, month: 7, count: 0, perWeek: 0 },
        { year: 2026, month: 8, count: 0, perWeek: 0 },
        { year: 2026, month: 9, count: 0, perWeek: 0 },
      ],
      spansYears: false,
      weekdays: [1, 2, 3, 4, 5, 6, 0].map((weekday) => ({ weekday, count: 0 })),
    })
  })

  it('give each month the range touches its count and its average a week over its days in the range', () => {
    const events = [on(8, 22), on(8, 24), on(8, 26), on(8, 28), on(8, 30), on(10, 1), on(10, 3), on(10, 6)]
    expect(counted(events, { months: 3, from: '2026-08-22', to: '2026-10-07' }).months).toEqual([
      { year: 2026, month: 7, count: 5, perWeek: 3.5 },
      { year: 2026, month: 8, count: 0, perWeek: 0 },
      { year: 2026, month: 9, count: 3, perWeek: 3 },
    ])
  })

  it('count the part of a day a month has in the range', () => {
    const [september, october] = counted([on(9, 22), on(9, 23), on(10, 2)], { months: 1 }).months!
    expect(september.perWeek).toBeCloseTo(14 / 9.572917, 5)
    expect(october.perWeek).toBeCloseTo(7 / 20.427083, 5)
  })

  it('count a month by one day at least', () => {
    const early = new Date(2026, 9, 1, 0, 30)
    expect(counted([on(10, 1, 0, 10), on(10, 1, 0, 20)], { months: 1 }, early).months!.at(-1)).toEqual({ year: 2026, month: 9, count: 2, perWeek: 14 })
  })

  it('begin the months with the first match when counting from it', () => {
    expect(counted([on(9, 14), on(10, 5)], { months: 6, sinceFirst: true }).months!.map(({ month, count }) => [month, count])).toEqual([[8, 1], [9, 1]])
  })

  it('have no months unless months were asked for', () => {
    expect(counted([on(10, 20)], { days: 30 }).months).toBeNull()
    expect(counted([on(10, 20)], { from: '2026-10-01' }).months).toBeNull()
  })

  it('say when the months lie in two years, which a range ending with a year does not', () => {
    const over = counted([], { months: 2 }, new Date(2027, 0, 10, 9))
    expect(over.months!.map(({ year, month }) => [year, month])).toEqual([[2026, 10], [2026, 11], [2027, 0]])
    expect(over.spansYears).toBe(true)
    const within = counted([], { months: 2, to: '2026-12-31' })
    expect(within.months!.map(({ year, month }) => [year, month])).toEqual([[2026, 10], [2026, 11]])
    expect(within.spansYears).toBe(false)
  })

  it('count by weekday, Monday first', () => {
    const { weekdays } = counted([on(10, 19, 7), on(10, 19, 18), on(10, 21, 9), on(10, 18), on(10, 20, 0, 5)], { days: 30 })
    expect(weekdays.map(({ weekday }) => weekday)).toEqual([1, 2, 3, 4, 5, 6, 0])
    expect(weekdays.map(({ count }) => count)).toEqual([2, 1, 1, 0, 0, 0, 1])
  })
})
