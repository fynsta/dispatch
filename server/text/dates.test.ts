import { describe, expect, it } from 'vitest'
import { dayKey } from './dates.ts'

describe('a day here', () => {
  it('is written as YYYY-MM-DD', () => {
    expect(dayKey(new Date(2026, 9, 22, 13))).toBe('2026-10-22')
    expect(dayKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
  })
})
