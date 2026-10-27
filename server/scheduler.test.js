import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { every, stopAll } from './scheduler.js'

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  stopAll()
  vi.useRealTimers()
})

describe('scheduler', () => {
  it('calls a loop at its interval until it is stopped', () => {
    const fn = vi.fn()
    const loop = every(1000, fn)
    vi.advanceTimersByTime(3000)
    expect(fn).toHaveBeenCalledTimes(3)
    expect(loop.running).toBe(true)
    loop.stop()
    loop.stop()
    expect(loop.running).toBe(false)
    vi.advanceTimersByTime(3000)
    expect(fn).toHaveBeenCalledTimes(3)
  })

  it('stops every loop at once', () => {
    const a = vi.fn()
    const b = vi.fn()
    const loops = [every(1000, a), every(5000, b)]
    stopAll()
    expect(loops.some((l) => l.running)).toBe(false)
    vi.advanceTimersByTime(10_000)
    expect(a).not.toHaveBeenCalled()
    expect(b).not.toHaveBeenCalled()
  })

  it('starts again after stopAll', () => {
    const fn = vi.fn()
    every(1000, fn)
    stopAll()
    every(1000, fn)
    vi.advanceTimersByTime(1000)
    expect(fn).toHaveBeenCalledTimes(1)
  })
})
