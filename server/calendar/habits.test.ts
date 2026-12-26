import { describe, expect, it } from 'vitest'
import { isDue, streak } from './habits.ts'

const everyThirdDay = { repeat: 'FREQ=DAILY;INTERVAL=3', from: '2026-12-01' }

describe('a habit', () => {
  it('is due on the days its rule gives from its first day on', () => {
    expect(isDue(everyThirdDay, '2026-12-01')).toBe(true)
    expect(isDue(everyThirdDay, '2026-12-02')).toBe(false)
    expect(isDue(everyThirdDay, '2026-12-04')).toBe(true)
    expect(isDue(everyThirdDay, '2026-11-28')).toBe(false)
    expect(isDue({ repeat: 'FREQ=WEEKLY;BYDAY=MO,TH', from: '2026-12-07' }, '2026-12-10')).toBe(true)
  })

  it('counts the due days ticked in a row, up to the last one', () => {
    expect(streak({ ...everyThirdDay, done: ['2026-12-01', '2026-12-04', '2026-12-07'] }, '2026-12-07')).toBe(3)
    expect(streak({ ...everyThirdDay, done: ['2026-12-01', '2026-12-07'] }, '2026-12-07')).toBe(1)
    expect(streak({ ...everyThirdDay, done: [] }, '2026-12-07')).toBe(0)
  })

  it('keeps its streak through a due day not ticked yet, and between due days', () => {
    expect(streak({ ...everyThirdDay, done: ['2026-12-01', '2026-12-04'] }, '2026-12-07')).toBe(2)
    expect(streak({ ...everyThirdDay, done: ['2026-12-01', '2026-12-04'] }, '2026-12-06')).toBe(2)
  })

  it('loses its streak with a due day missed', () => {
    expect(streak({ ...everyThirdDay, done: ['2026-12-01'] }, '2026-12-08')).toBe(0)
  })
})
