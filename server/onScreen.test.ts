import { afterEach, describe, expect, it, vi } from 'vitest'
import { mayRead, whenShownAgain, windowsShown } from './onScreen.ts'

const MINUTE = 60_000

afterEach(() => {
  windowsShown(true)
  vi.useRealTimers()
})

describe('reading in the background', () => {
  it('goes ahead each round while a window shows, and for a few minutes after the last hid', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    expect([mayRead('a'), mayRead('a')]).toEqual([true, true])
    windowsShown(false)
    vi.advanceTimersByTime(4 * MINUTE)
    expect(mayRead('a')).toBe(true)
  })

  it('goes ahead every half hour at most once no window has shown for five minutes, each area by itself', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    mayRead('a')
    windowsShown(false)
    vi.advanceTimersByTime(6 * MINUTE)
    expect([mayRead('a'), mayRead('b')]).toEqual([false, true])
    vi.advanceTimersByTime(24 * MINUTE)
    expect(mayRead('a')).toBe(true)
    expect(mayRead('a')).toBe(false)
  })

  it('catches up as a window shows again after that, and not after a moment hidden', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const round = vi.fn()
    whenShownAgain('a', round)
    windowsShown(false)
    vi.advanceTimersByTime(MINUTE)
    windowsShown(true)
    expect(round).not.toHaveBeenCalled()
    windowsShown(false)
    vi.advanceTimersByTime(10 * MINUTE)
    windowsShown(true)
    expect(round).toHaveBeenCalledOnce()
    expect(mayRead('a')).toBe(true)
  })
})
