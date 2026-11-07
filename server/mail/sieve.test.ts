import { createServer } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import * as reach from '../net/reach.ts'
import { available, forget, parseResponse } from './sieve.ts'

const parse = (text) => parseResponse(Buffer.from(text))

describe('available', () => {
  afterEach(() => reach.reset())

  /** A port on this Mac that nothing listens on, as a host without ManageSieve, or one out of reach, has. */
  const closed = () =>
    new Promise((resolve) => {
      const server = createServer().listen(0, '127.0.0.1', () => {
        const { port } = server.address()
        server.close(() => resolve(port))
      })
    })

  it('takes a host whose port is closed to have no Sieve, but not while the account can’t be reached at all', async () => {
    const account = { id: 'a1', kind: 'password', imap: { host: '127.0.0.1' }, sieve: { host: '127.0.0.1', port: await closed() } }
    // Blocking someone then would make a filter of Dispatch's own, never the host's.
    reach.wentDown('a1')
    await expect(available(account)).rejects.toMatchObject({ code: 'ECONNREFUSED' })
    reach.cameBack('a1')
    expect(await available(account)).toBeNull()
    forget('a1')
  })
})

describe('parseResponse', () => {
  it('reads lines of strings and atoms up to OK', () => {
    expect(parse('"IMPLEMENTATION" "Dovecot Pigeonhole"\r\n"SIEVE" "fileinto vacation"\r\nOK "Ready."\r\n')).toEqual({
      lines: [
        ['IMPLEMENTATION', 'Dovecot Pigeonhole'],
        ['SIEVE', 'fileinto vacation'],
      ],
      status: 'OK',
      code: null,
      text: 'Ready.',
      length: 81,
    })
  })

  it('reads literals, also with line breaks and UTF-8 in them', () => {
    const script = 'require "fileinto";\r\n# Grüße\r\n'
    const parsed = parse(`{${Buffer.byteLength(script)}}\r\n${script}\r\nOK "Getscript completed."\r\n`)
    expect(parsed.lines).toEqual([[script]])
    expect(parsed.status).toBe('OK')
  })

  it('reads a refusal with its code and text, and escaped quotes', () => {
    expect(parse('NO (NONEXISTENT) "Script \\"x\\" does not exist."\r\n')).toMatchObject({ lines: [], status: 'NO', code: 'NONEXISTENT', text: 'Script "x" does not exist.' })
    expect(parse('"dispatch" ACTIVE\r\n"other"\r\nOK\r\n').lines).toEqual([['dispatch', 'ACTIVE'], ['other']])
  })

  it('waits for the rest of a response', () => {
    expect(parse('"SIEVE" "fileinto"\r\nOK "Re')).toBeNull()
    expect(parse('{20}\r\nrequire')).toBeNull()
    expect(parse('"dispatch" ACTIVE\r\n')).toBeNull()
  })
})
