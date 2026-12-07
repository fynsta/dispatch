import { once } from 'node:events'
import { createServer } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { connectTo, failToConnect, resetOnHandshake } from '../../test/connections.ts'
import { cameBack, isDown, mailCutOff, missed, nobodysFault, refusedForNow, reset } from './reach.ts'

describe('refusedForNow', () => {
  it('holds what any server says it can’t do just now', () => {
    const refused = (fields) => Object.assign(new Error('No.'), fields)
    expect(refusedForNow(refused({ serverResponseCode: 'UNAVAILABLE' }))).toBe(true)
    expect(refusedForNow(refused({ status: 429 }))).toBe(true)
    expect(refusedForNow(refused({ status: 503 }))).toBe(true)
    expect(refusedForNow(refused({ status: 403, reasons: ['userRateLimitExceeded'] }))).toBe(true)
    expect(refusedForNow(refused({ responseCode: 451, command: 'DATA' }))).toBe(true)
    expect(refusedForNow(refused({ status: 403, reasons: ['forbidden'] }))).toBe(false)
    expect(refusedForNow(refused({ responseCode: 550 }))).toBe(false)
    expect(refusedForNow(refused({ status: 404 }))).toBe(false)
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
  it('blames a server once this Mac connects to any other on the web', () => {
    connectTo('192.168.1.20')
    connectTo('fd00::1', 'IPv6')
    cameBack('acc')
    expect(nobodysFault(unreached, Date.now())).toBe(true)
    connectTo('93.184.215.14')
    expect(nobodysFault(unreached, Date.now())).toBe(false)
  })

  it('takes a connection to a server on this Mac as no answer from the web', async () => {
    const server = createServer((_, res) => res.end('hi')).listen(0, '127.0.0.1')
    await once(server, 'listening')
    await (await fetch(`http://localhost:${server.address().port}/`)).text()
    server.close()
    expect(nobodysFault(unreached, Date.now())).toBe(true)
  })

  it('takes no failure as an answer', () => {
    expect(nobodysFault(Object.assign(new Error('Not Found'), { status: 404 }), Date.now())).toBe(false)
    expect(nobodysFault(unreached, Date.now())).toBe(true)
  })

  it('takes a connection reset before its handshake as no answer', () => {
    resetOnHandshake('142.250.1.108')
    expect(nobodysFault(unreached, Date.now())).toBe(true)
  })
})

describe('mailCutOff', () => {
  const cutOff = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })

  it('tells a network that lets the web through but not mail', () => {
    connectTo('93.184.215.14')
    expect(mailCutOff()).toBe(false)
    resetOnHandshake('142.250.1.108')
    missed('acc', cutOff, Date.now())
    expect(mailCutOff()).toBe(true)
  })

  it('takes the web failing since as offline', () => {
    connectTo('93.184.215.14')
    missed('acc', cutOff, Date.now())
    failToConnect()
    expect(mailCutOff()).toBe(false)
    connectTo('93.184.215.14')
    expect(mailCutOff()).toBe(true)
  })
})
