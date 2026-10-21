import { describe, expect, it } from 'vitest'
import { parseResponse } from './sieve.js'

const parse = (text) => parseResponse(Buffer.from(text))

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
