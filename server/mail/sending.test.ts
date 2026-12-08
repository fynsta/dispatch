import { describe, expect, it } from 'vitest'
import { failureOf, mayHaveGone, sentNotice } from './sending.ts'

describe('sending', () => {
  it('tells a connection that broke from one that never came', () => {
    expect(mayHaveGone(Object.assign(new Error('Connection closed unexpectedly'), { code: 'ECONNECTION' }))).toBe(true)
    expect(mayHaveGone(Object.assign(new Error('read ECONNRESET'), { code: 'ESOCKET', originalCode: 'ECONNRESET' }))).toBe(true)
    expect(mayHaveGone(Object.assign(new Error('Timeout'), { code: 'ETIMEDOUT', timeoutType: 'SOCKET_TIMEOUT' }))).toBe(true)
    expect(mayHaveGone(Object.assign(new Error('Timeout'), { code: 'ETIMEDOUT', timeoutType: 'CONNECTION_TIMEOUT' }))).toBe(false)
    expect(mayHaveGone(Object.assign(new Error('Greeting never received'), { code: 'ETIMEDOUT', timeoutType: 'GREETING_TIMEOUT' }))).toBe(false)
    expect(mayHaveGone(Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ESOCKET', originalCode: 'ENOTFOUND' }))).toBe(false)
    expect(mayHaveGone(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ESOCKET', originalCode: 'ECONNREFUSED' }))).toBe(false)
    expect(mayHaveGone(Object.assign(new Error('Message failed: 554 rejected'), { code: 'EMESSAGE', responseCode: 554, command: 'DATA' }))).toBe(false)
    expect(mayHaveGone(new Error('Connection refused'))).toBe(false)
    const fetchFailed = (code: string) => new TypeError('fetch failed', { cause: Object.assign(new Error(code), { code }) })
    expect(mayHaveGone(fetchFailed('UND_ERR_SOCKET'))).toBe(true)
    expect(mayHaveGone(fetchFailed('ECONNRESET'))).toBe(true)
    expect(mayHaveGone(fetchFailed('UND_ERR_HEADERS_TIMEOUT'))).toBe(true)
    expect(mayHaveGone(new Error('Gmail took too long to answer.', { cause: new DOMException('The operation timed out.', 'TimeoutError') }))).toBe(true)
    expect(mayHaveGone(fetchFailed('UND_ERR_CONNECT_TIMEOUT'))).toBe(false)
    expect(mayHaveGone(fetchFailed('ENOTFOUND'))).toBe(false)
    expect(mayHaveGone(fetchFailed('ECONNREFUSED'))).toBe(false)
  })

  it('says what a failed send means', () => {
    expect(failureOf(Object.assign(new Error('read ECONNRESET'), { code: 'ESOCKET', originalCode: 'ECONNRESET' }))).toBe('mayHaveGone')
    expect(failureOf(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }))).toBe('later')
    expect(failureOf(Object.assign(new Error('Message failed: 451 try again later'), { responseCode: 451 }))).toBe('later')
    expect(failureOf(Object.assign(new Error('Too many requests.'), { status: 429 }))).toBe('later')
    expect(failureOf(Object.assign(new Error('Message failed: 554 rejected'), { responseCode: 554 }))).toBe('refused')
  })

  it('says the same of a message sent now as of a scheduled one', () => {
    expect(sentNotice({ subject: 'Hi' })).toBe('Sent “Hi”')
    expect(sentNotice({ subject: 'Hi' }, Object.assign(new Error('550 No such mailbox'), { refused: ['bad@example.com'] }))).toBe('Sent “Hi”, but not to bad@example.com: the server refused them (550 No such mailbox).')
    expect(sentNotice({ subject: 'Hi' }, Object.assign(new Error('550'), { refused: ['a@example.com', 'b@example.com'] }))).toBe('Sent “Hi”, but not to a@example.com and b@example.com: the server refused them (550).')
    expect(sentNotice({ subject: 'Hi' }, new Error('Sent is full'))).toBe('Sent “Hi”, but its copy could not be saved to Sent (Sent is full).')
  })
})
