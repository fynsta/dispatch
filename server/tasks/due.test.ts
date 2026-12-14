import { describe, expect, it } from 'vitest'
import { Task } from '../api/tasks.ts'

describe('what is due', () => {
  const task = (due: string | null, fields: { done?: string; parent?: string } = {}) =>
    new Task({ id: 't1', list: 'local', title: 'Receipts', notes: '', due, remind: null, repeat: null, important: false, done: fields.done ?? null, parent: fields.parent ?? null, created: '2026-10-01T09:00:00.000Z', attachments: [], mail: null })
  const today = '2026-10-22'

  it('takes what is due today or before and not done', () => {
    expect(task('2026-10-20').isDueBy(today)).toBe(true)
    expect(task('2026-10-22').isDueBy(today)).toBe(true)
    expect(task(new Date(2026, 9, 22, 23).toISOString()).isDueBy(today)).toBe(true)
    expect(task('2026-10-23').isDueBy(today)).toBe(false)
    expect(task(null).isDueBy(today)).toBe(false)
    expect(task('2026-10-20', { done: '2026-10-21T09:00:00.000Z' }).isDueBy(today)).toBe(false)
  })

  it('counts no step on its own', () => {
    expect(task('2026-10-20', { parent: 'offsite' }).isDueBy(today)).toBe(false)
  })
})
