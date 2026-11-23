import { afterEach, describe, expect, it, vi } from 'vitest'
import { cameBack, isDown, missed, nobodysFault, passing, reset } from './reach.ts'

describe('passing', () => {
  it('holds what any server says it can’t do just now', () => {
    const refused = (fields) => Object.assign(new Error('No.'), fields)
    expect(passing(refused({ serverResponseCode: 'UNAVAILABLE' }))).toBe(true)
    expect(passing(refused({ status: 429 }))).toBe(true)
    expect(passing(refused({ status: 503 }))).toBe(true)
    expect(passing(refused({ status: 403, reasons: ['userRateLimitExceeded'] }))).toBe(true)
    expect(passing(refused({ responseCode: 451, command: 'DATA' }))).toBe(true)
    expect(passing(refused({ status: 403, reasons: ['forbidden'] }))).toBe(false)
    expect(passing(refused({ responseCode: 550 }))).toBe(false)
    expect(passing(refused({ status: 404 }))).toBe(false)
  })
})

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

  it('leaves it online when the Mac slept while it connected', () => {
    vi.useFakeTimers()
    const from = Date.now()
    vi.setSystemTime(from + 15 * 60_000)
    missed('acc', unreached, from)
    expect(isDown('acc')).toBe(false)
  })
})

describe('nobodysFault', () => {
  it('blames no server while none answers, until a mail server comes back', () => {
    expect(nobodysFault(unreached, Date.now())).toBe(true)
    cameBack('acc')
    expect(nobodysFault(unreached, Date.now())).toBe(false)
  })
})
