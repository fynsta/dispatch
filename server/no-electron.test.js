import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

process.env.DISPATCH_KEY = randomBytes(32).toString('base64')
const { keyOf, safeStorage } = await import('./no-electron.js')

describe('the key', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dispatch-key-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('is read from DISPATCH_KEY_FILE before DISPATCH_KEY', () => {
    const key = randomBytes(32)
    writeFileSync(join(dir, 'key'), `${key.toString('base64')}\n`)
    expect(keyOf({ DISPATCH_KEY_FILE: join(dir, 'key'), DISPATCH_KEY: randomBytes(32).toString('base64') })).toEqual(key)
  })

  it('must be there, and 32 bytes', () => {
    expect(() => keyOf({})).toThrow(/openssl rand -base64 32/)
    expect(() => keyOf({ DISPATCH_KEY: randomBytes(16).toString('base64') })).toThrow(/16 bytes/)
  })
})

describe('sealing', () => {
  it('opens what it sealed, and differently each time', () => {
    const one = safeStorage.encryptString('pass wörd')
    expect(one.toString()).not.toContain('pass')
    expect(safeStorage.encryptString('pass wörd')).not.toEqual(one)
    expect(safeStorage.decryptString(one)).toBe('pass wörd')
  })

  it('refuses what was changed, or sealed elsewhere', () => {
    const sealed = safeStorage.encryptString('pass')
    sealed[sealed.length - 1] ^= 1
    expect(() => safeStorage.decryptString(sealed)).toThrow()
    expect(() => safeStorage.decryptString(Buffer.from('v10' + 'x'.repeat(40)))).toThrow(/sealed elsewhere/)
  })
})
