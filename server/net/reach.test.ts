import { afterEach, describe, expect, it, vi } from 'vitest'
import { isDown, missed, reset } from './reach.ts'

const unreached = Object.assign(new Error('Failed to establish connection in required time'), { code: 'CONNECT_TIMEOUT' })

afterEach(() => {
  reset()
  vi.useRealTimers()
})

describe('missed', () => {
  it('marks an account offline when its server could not be reached', () => {
    missed('acc', unreached, Date.now())
    expect(isDown('acc')).toBe(true)
  })

  it('leaves it online when the server answered with a refusal', () => {
    missed('acc', new Error('Invalid credentials'), Date.now())
    expect(isDown('acc')).toBe(false)
  })

  it('leaves it online when the Mac slept while it connected, as a connection begun in a dark wake times out at the next', () => {
    vi.useFakeTimers()
    const from = Date.now()
    vi.setSystemTime(from + 15 * 60_000)
    missed('acc', unreached, from)
    expect(isDown('acc')).toBe(false)
  })
})
