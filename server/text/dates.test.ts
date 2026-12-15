import { afterEach, describe, expect, it, vi } from 'vitest'
import { DAY_MS, dayKey, daysIn, isDay, isDayOf, later, minutesOfWall, minutesUntil, roundedToDays, startOfDayMs, startOfWeek, thisMonth, wallOfMinutes } from './dates.ts'

afterEach(() => vi.useRealTimers())

describe('the minutes until a time', () => {
  it('count a started minute as a whole one', () => {
    const now = new Date('2026-10-22T10:00:00Z')
    expect(['2026-10-22T10:09:20Z', '2026-10-22T10:10:00Z', '2026-10-22T09:58:30Z'].map((at) => minutesUntil(at, now))).toEqual([10, 10, -1])
  })
})

describe('a day here', () => {
  it('is written as YYYY-MM-DD', () => {
    expect(dayKey(new Date(2026, 9, 22, 13))).toBe('2026-10-22')
    expect(dayKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
  })
})

describe('a time of day', () => {
  it('is written as HH:MM and read back', () => {
    expect(wallOfMinutes(0)).toBe('00:00')
    expect(wallOfMinutes(9 * 60 + 5)).toBe('09:05')
    expect(minutesOfWall(wallOfMinutes(23 * 60 + 45))).toBe(23 * 60 + 45)
  })
})

describe('the month it is', () => {
  it('is this clock’s month just after midnight on the 1st', () => {
    vi.useFakeTimers({ now: new Date(2026, 11, 1, 0, 30) })
    expect(thisMonth()).toBe('2026-12')
  })
})

describe('day arithmetic', () => {
  it('moves a day or an instant, keeping its form', () => {
    expect(later('2026-03-30', 2 * 86_400_000)).toBe('2026-04-01')
    expect(later('2026-03-30T10:00:00.000Z', 3_600_000)).toBe('2026-03-30T11:00:00.000Z')
  })

  it('rounds a length to whole days and finds a day’s start', () => {
    expect(roundedToDays(DAY_MS + 11 * 3_600_000)).toBe(DAY_MS)
    expect(roundedToDays(DAY_MS + 13 * 3_600_000)).toBe(2 * DAY_MS)
    expect(startOfDayMs(Date.UTC(2026, 11, 15, 23, 59))).toBe(Date.UTC(2026, 11, 15))
  })

  it('counts a month’s days', () => {
    expect([daysIn(2028, 1), daysIn(2026, 1), daysIn(2026, 11)]).toEqual([29, 28, 31])
  })

  it('takes only days a month has', () => {
    expect([isDayOf(2026, 2, 28), isDayOf(null, 2, 29), isDayOf(2028, 2, 29)]).toEqual([true, true, true])
    expect([isDayOf(2026, 2, 29), isDayOf(2026, 13, 1), isDayOf(2026, 4, 0), isDay('2026-02-30')]).toEqual([false, false, false, false])
  })
})

describe('the start of a week', () => {
  it('is its first day as set', () => {
    const friday = new Date(2026, 10, 20, 15)
    expect(dayKey(startOfWeek(friday))).toBe('2026-11-16')
    expect(dayKey(startOfWeek(friday, 0))).toBe('2026-11-15')
    expect(dayKey(startOfWeek(friday, 6))).toBe('2026-11-14')
  })
})
