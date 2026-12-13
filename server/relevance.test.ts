import { describe, expect, it } from 'vitest'
import { relevance } from './relevance.ts'

const NOW = new Date('2026-10-21T10:00:00Z')

describe('relevance', () => {
  const at = (title: string, extra: Partial<Parameters<typeof relevance>[1]> = {}) => relevance('tap air', { title, date: '2026-10-20T10:00:00Z', ...extra }, NOW)

  it('weighs the words in order over all of them, over words they begin, over the text alone', () => {
    const order = [at('Tap Air refund'), at('Air miles on tap'), at('Tapas in the air'), at('Refund')]
    expect(order).toEqual(order.toSorted((a, b) => b - a))
    expect(new Set(order).size).toBe(order.length)
  })

  it('weighs the people as the title', () => {
    expect(at('Refund', { people: 'Tap Air Portugal' })).toBe(at('Tap Air refund'))
  })

  it('puts starred mail over the rest', () => {
    expect(at('Tap air', { starred: true })).toBeGreaterThan(at('Tap air'))
  })

  it('puts someone you wrote to over a stranger, and a newsletter last', () => {
    expect([at('Tap air', { known: 1 }), at('Tap air'), at('Tap air', { known: -1 })]).toEqual([at('Tap air', { known: 1 }), at('Tap air'), at('Tap air', { known: -1 })].toSorted((a, b) => b - a))
  })

  it('counts mail from someone you wrote to as a month newer', () => {
    expect(at('Tap air', { known: 1, date: '2026-08-22T10:00:00Z' })).toBeCloseTo(at('Tap air', { date: '2026-09-21T10:00:00Z' }))
    expect(at('Tap air', { date: '2026-05-21T10:00:00Z' })).toBeGreaterThan(at('Tap air', { known: 1, date: '2025-10-21T10:00:00Z' }))
  })

  it('fades with age, without letting a fresh weak match pass a strong one', () => {
    expect(at('Tap air', { date: '2026-10-20T10:00:00Z' })).toBeGreaterThan(at('Tap air', { date: '2025-10-20T10:00:00Z' }))
    expect(at('Tap air', { date: '2020-01-01T10:00:00Z' })).toBeGreaterThan(at('Refund', { known: 1, starred: true, date: '2026-10-21T09:00:00Z' }))
  })
})
