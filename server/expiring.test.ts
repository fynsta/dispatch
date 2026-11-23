import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { expiring } from './expiring.ts'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('expiring', () => {
  it('forgets an entry once its time is up', () => {
    const kept = expiring<string, { failed: boolean }>((value) => (value.failed ? 1000 : 5000))
    kept.set('ok', { failed: false })
    kept.set('failed', { failed: true })
    vi.advanceTimersByTime(2000)
    expect(kept.get('ok')).toEqual({ failed: false })
    expect(kept.get('failed')).toBeUndefined()
  })

  it('keeps the last value while stale ones are kept', () => {
    const kept = expiring<string, number>(1000, { stale: true })
    kept.set('a', 1)
    vi.advanceTimersByTime(2000)
    kept.set('b', 2)
    expect(kept.get('a')).toBeUndefined()
    expect(kept.last('a')).toBe(1)
  })

  it('drops the oldest past its most', () => {
    const kept = expiring<string, number>(Infinity, { most: 2 })
    kept.set('a', 1)
    kept.set('b', 2)
    kept.set('c', 3)
    expect([kept.get('a'), kept.get('b'), kept.get('c')]).toEqual([undefined, 2, 3])
  })
})
