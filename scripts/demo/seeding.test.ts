import { afterEach, expect, it, vi } from 'vitest'
import { dayKey } from '../../server/text/dates.ts'
import { dayZero } from '../../tools/demo/seeding.mjs'

afterEach(() => void vi.useRealTimers())

const zeroOn = (today: string, seed: { midweek?: boolean }) => {
  vi.useFakeTimers({ now: new Date(`${today}T12:00:00`) })
  return dayKey(dayZero(seed))
}

it('counts a midweek seed’s days from the Wednesday of the week the calendar shows', () => {
  expect(zeroOn('2026-12-14', { midweek: true })).toBe('2026-12-16')
  expect(zeroOn('2026-12-19', { midweek: true })).toBe('2026-12-16')
  expect(zeroOn('2026-12-13', { midweek: true })).toBe('2026-12-09')
})

it('counts any other seed’s days from today', () => {
  expect(zeroOn('2026-12-13', {})).toBe('2026-12-13')
})
