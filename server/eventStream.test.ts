import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { eventStream } from './eventStream.ts'

let gone
let events

beforeEach(() => {
  vi.useFakeTimers()
  gone = vi.fn()
  events = eventStream(gone)
})
afterEach(() => vi.useRealTimers())

function opened(from) {
  const closers = []
  events.listen({ write: vi.fn() }, from, (closed) => closers.push(closed))
  return () => closers.forEach((close) => close())
}

describe('a page whose stream closes', () => {
  it.each([{ page: 'p1' }, { page: 'p1', main: 'm1' }, { page: 'p1', window: 'w1' }])('is gone once it stays away (%o)', (from) => {
    const close = opened(from)
    vi.advanceTimersByTime(60_000)
    expect(gone).not.toHaveBeenCalled()
    close()
    vi.advanceTimersByTime(3000)
    expect(gone).not.toHaveBeenCalled()
    vi.advanceTimersByTime(3000)
    expect(gone.mock.calls).toEqual([['p1']])
  })

  it('is not gone when it reconnects', () => {
    opened({ page: 'p1' })()
    vi.advanceTimersByTime(3000)
    opened({ page: 'p1' })
    vi.advanceTimersByTime(60_000)
    expect(gone).not.toHaveBeenCalled()
  })

  it('is not gone when its earlier stream closes late', () => {
    const closeEarlier = opened({ page: 'p1' })
    opened({ page: 'p1' })
    closeEarlier()
    vi.advanceTimersByTime(60_000)
    expect(gone).not.toHaveBeenCalled()
  })

  it('is gone although its window loaded another', () => {
    opened({ page: 'p1', main: 'm1' })()
    opened({ page: 'p2', main: 'm1' })
    vi.advanceTimersByTime(60_000)
    expect(gone.mock.calls).toEqual([['p1']])
  })
})
