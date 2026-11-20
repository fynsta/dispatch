import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { after, every, expiring, oneAtATime, pause, pool, retrying, stopAll } from './scheduler.ts'

describe('oneAtATime', () => {
  it('runs once more for calls made while it ran, and gives them that run', async () => {
    let runs = 0
    const run = oneAtATime(async () => (await Promise.resolve(), ++runs))
    const first = run()
    const second = run()
    run()
    expect(await first).toBe(2)
    expect(await second).toBe(2)
    expect(await run()).toBe(3)
  })
})

describe('pool', () => {
  it('runs no more than it may at once', async () => {
    const limit = pool(2)
    let busy = 0
    let most = 0
    const work = () => limit(async () => ((busy++, (most = Math.max(most, busy))), await Promise.resolve(), await Promise.resolve(), busy--))
    await Promise.all([work(), work(), work(), work(), work()])
    expect(most).toBe(2)
  })
})

describe('expiring', () => {
  it('forgets an entry once its time is up', () => {
    vi.useFakeTimers()
    const kept = expiring<string, { failed: boolean }>((value) => (value.failed ? 1000 : 5000))
    kept.set('ok', { failed: false })
    kept.set('failed', { failed: true })
    vi.advanceTimersByTime(2000)
    expect(kept.get('ok')).toEqual({ failed: false })
    expect(kept.get('failed')).toBeUndefined()
    vi.useRealTimers()
  })
})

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

  it('waits as long as a loop says each time', () => {
    const waits = [1000, 4000]
    const signals = []
    const fn = vi.fn((again, signal) => {
      signals.push(signal)
      if (waits.length) again(waits.shift())
    })
    retrying(fn)
    expect(fn).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1000)
    expect(fn).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(3999)
    expect(fn).toHaveBeenCalledTimes(2)
    // Stopped while it waits, and once its step under way asks for another.
    const again = fn.mock.calls[0][0]
    stopAll()
    expect(signals.every((s) => s.aborted)).toBe(true)
    again(10)
    vi.advanceTimersByTime(10_000)
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('calls a one-shot once, after its wait, unless stopped first', () => {
    const fn = vi.fn()
    const once = after(1000, fn)
    vi.advanceTimersByTime(999)
    expect(fn).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(fn).toHaveBeenCalledTimes(1)
    expect(once.running).toBe(false)
    vi.advanceTimersByTime(5000)
    expect(fn).toHaveBeenCalledTimes(1)
    const stopped = vi.fn()
    after(1000, stopped)
    stopAll()
    vi.advanceTimersByTime(5000)
    expect(stopped).not.toHaveBeenCalled()
  })

  it('ends a pause when its time is up or everything stops', async () => {
    const ended = vi.fn()
    pause(1000).then(ended)
    await vi.advanceTimersByTimeAsync(1000)
    expect(ended).toHaveBeenCalledTimes(1)
    const cut = vi.fn()
    pause(60_000).then(cut)
    stopAll()
    await Promise.resolve()
    expect(cut).toHaveBeenCalledTimes(1)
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
