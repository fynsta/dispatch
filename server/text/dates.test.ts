import { afterEach, describe, expect, it, vi } from 'vitest'
import { dayKey, startOfWeek, thisMonth } from './dates.ts'

afterEach(() => vi.useRealTimers())

describe('a day here', () => {
  it('is written as YYYY-MM-DD', () => {
    expect(dayKey(new Date(2026, 9, 22, 13))).toBe('2026-10-22')
    expect(dayKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
  })
})

describe('the month it is', () => {
  it('is this clock’s month just after midnight on the 1st', () => {
    // Berlin (the tests' zone) is an hour ahead of UTC, where it is still 30 November.
    vi.useFakeTimers({ now: new Date(2026, 11, 1, 0, 30) })
    expect(thisMonth()).toBe('2026-12')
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
