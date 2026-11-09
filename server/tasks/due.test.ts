import { describe, expect, it } from 'vitest'
import { isDueBy } from './due.ts'

describe('what is due', () => {
  const task = (due: string | null, fields: { done?: string; parent?: string } = {}) => ({ due, done: fields.done ?? null, parent: fields.parent ?? null })
  const today = '2026-10-22'

  it('takes what is due today or before, on a day or at a time, and not done', () => {
    expect(isDueBy(task('2026-10-20'), today)).toBe(true)
    expect(isDueBy(task('2026-10-22'), today)).toBe(true)
    expect(isDueBy(task(new Date(2026, 9, 22, 23).toISOString()), today)).toBe(true)
    expect(isDueBy(task('2026-10-23'), today)).toBe(false)
    expect(isDueBy(task(null), today)).toBe(false)
    expect(isDueBy(task('2026-10-20', { done: '2026-10-21T09:00:00.000Z' }), today)).toBe(false)
  })

  it('counts no step on its own', () => {
    expect(isDueBy(task('2026-10-20', { parent: 'offsite' }), today)).toBe(false)
  })
})
