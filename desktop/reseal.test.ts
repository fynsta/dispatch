import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sealer } from '../server/sealing.ts'
import { resealOld } from './reseal.ts'

// The Keychain as safeStorage sealed with it on a Mac: "v10" and the text, here not encrypted; what another Mac sealed doesn't open.
const keychain = {
  seal: (text: string) => Buffer.from(`v10${text}`),
  open: (sealed: Buffer) => {
    const text = sealed.toString()
    if (!text.startsWith('v10') || text.includes('other mac')) throw new Error('Error while decrypting the ciphertext provided to safeStorage.decryptString.')
    return text.slice(3)
  },
}
const server = sealer(Buffer.alloc(32, 7))
const old = (text: string) => keychain.seal(text).toString('base64')
const read = (name: string) => JSON.parse(readFileSync(join(dir, name), 'utf8'))

let dir: string
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'dispatch-reseal-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('sealing again what the Keychain sealed', () => {
  it('seals passwords and private keys again with the server’s key, leaving what it sealed already', () => {
    const current = server.encryptString('already new').toString('base64')
    writeFileSync(join(dir, 'secrets.json'), JSON.stringify({ a: old('hunter2'), b: current, ai: old('sk-key') }))
    writeFileSync(join(dir, 'smime.json'), JSON.stringify({ a: { name: 'Me', key: old('smime-key') }, b: { name: 'Keychain', keychain: true } }))
    writeFileSync(join(dir, 'pgp.json'), JSON.stringify({ a: { fingerprint: 'F', key: old('pgp-key') } }))
    expect(resealOld(dir, { open: keychain.open, seal: server.encryptString })).toEqual({ resealed: 4, unopened: [] })
    const secrets = read('secrets.json')
    expect(server.decryptString(Buffer.from(secrets.a, 'base64'))).toBe('hunter2')
    expect(server.decryptString(Buffer.from(secrets.ai, 'base64'))).toBe('sk-key')
    expect(secrets.b).toBe(current)
    expect(server.decryptString(Buffer.from(read('smime.json').a.key, 'base64'))).toBe('smime-key')
    expect(read('smime.json').b).toEqual({ name: 'Keychain', keychain: true })
    expect(read('pgp.json').a).toMatchObject({ fingerprint: 'F' })
    expect(server.decryptString(Buffer.from(read('pgp.json').a.key, 'base64'))).toBe('pgp-key')
    // The user's alone, as the server writes its files.
    if (process.platform !== 'win32') expect(statSync(join(dir, 'secrets.json')).mode & 0o777).toBe(0o600)
  })

  it('leaves what the Keychain doesn’t open either, and says which', () => {
    writeFileSync(join(dir, 'secrets.json'), JSON.stringify({ a: old('from the other mac'), b: old('fine') }))
    expect(resealOld(dir, { open: keychain.open, seal: server.encryptString })).toEqual({ resealed: 1, unopened: ['a'] })
    expect(read('secrets.json').a).toBe(old('from the other mac'))
  })

  it('touches nothing where everything is sealed the new way, or nothing is saved', () => {
    const current = { a: server.encryptString('new').toString('base64') }
    writeFileSync(join(dir, 'secrets.json'), JSON.stringify(current))
    const before = statSync(join(dir, 'secrets.json')).mtimeMs
    expect(resealOld(dir, { open: keychain.open, seal: server.encryptString })).toEqual({ resealed: 0, unopened: [] })
    expect(statSync(join(dir, 'secrets.json')).mtimeMs).toBe(before)
    rmSync(join(dir, 'secrets.json'))
    expect(resealOld(dir, { open: keychain.open, seal: server.encryptString })).toEqual({ resealed: 0, unopened: [] })
  })
})
