import { execFileSync } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { anchor, authority, der, encrypted } from '../../test/smime.ts'
import { keychainFile } from '../../test/fake-keychain.ts'
import * as keychain from './keychain.ts'
import { chainFrom, describe as describeCertificate, encrypt, keychainProblem, open, readIdentity, sign } from './smime.ts'

const ca = authority()
const alice = ca.person('Alice Example', 'alice@example.test')
const { certificates, key, addresses } = readIdentity(alice.p12('secret'), 'secret')
// What the account keeps of an identity that stays in the Keychain: its certificates, and no key.
const inKeychain = { certificates, key: null, keychain: true, addresses }
const anchors = [anchor(ca)]

const headers = 'From: Alice Example <alice@example.test>\r\nTo: bob@example.test\r\nSubject: Hello'
const content = Buffer.from('Content-Type: text/plain; charset=utf-8\r\n\r\nHi Bob,\r\nthis is signed.\r\n')
const plain = Buffer.concat([Buffer.from(`${headers}\r\nMIME-Version: 1.0\r\n`), content])

const folder = mkdtempSync(join(tmpdir(), 'dispatch-keychain-test-'))
const file = join(folder, 'keychain.json')
const uses = () => JSON.parse(readFileSync(file, 'utf8')).uses
afterAll(() => rmSync(folder, { recursive: true, force: true }))

describe('with the Keychain’s stand-in', () => {
  beforeAll(() => {
    keychainFile(file, [{ certificate: certificates[0], key }], { others: [certificates[1]] })
    process.env.DISPATCH_KEYCHAIN_HELPER = join(import.meta.dirname, '..', '..', 'test', 'fake-keychain.ts')
    process.env.DISPATCH_FAKE_KEYCHAIN = file
  })
  afterAll(() => {
    delete process.env.DISPATCH_KEYCHAIN_HELPER
    delete process.env.DISPATCH_FAKE_KEYCHAIN
  })

  it('lists the identities, and every certificate the Keychain has', async () => {
    expect(await keychain.identities()).toEqual([certificates[0]])
    expect((await keychain.certificates()).map((c) => c.toString('base64'))).toEqual([certificates[0], certificates[1]].map((c) => c.toString('base64')))
  })

  it('signs mail with a key that stays in the Keychain, which other apps check as any signature', async () => {
    const before = uses()
    const { source, security } = await open(await sign(plain, inKeychain), { anchors })
    expect(security).toEqual({ signed: { address: 'alice@example.test', name: 'Alice Example', ok: true } })
    expect(source.toString()).toContain('this is signed.')
    expect(uses()).toBe(before + 1)
  })

  it('opens mail encrypted to a certificate whose key is in the Keychain', async () => {
    const mine = { certificates, key: null }
    const sent = encrypt(plain, [certificates[0]])
    const opened = await open(sent, { keys: [mine] })
    expect(opened.security).toEqual({ encrypted: { ok: true } })
    expect(opened.source.toString()).toContain('this is signed.')
    // As other apps encrypt it too, with a key wrapped by RSAES-PKCS1-v1_5 as above, or with OAEP.
    expect((await open(encrypted(headers, content, alice.cert), { keys: [mine] })).security).toEqual({ encrypted: { ok: true } })
  })

  it('asks the Keychain only for mail that is encrypted to its certificate', async () => {
    const other = ca.person('Carol Example', 'carol@example.test')
    const before = uses()
    const opened = await open(encrypted(headers, content, other.cert), { keys: [{ certificates, key: null }] })
    expect(opened.security.encrypted.ok).toBe(false)
    expect(uses()).toBe(before)
  })

  it('says so when macOS doesn’t let it use the key', async () => {
    keychainFile(file, [{ certificate: certificates[0], key }], { deny: true })
    await expect(sign(plain, inKeychain)).rejects.toThrow('macOS didn’t let Dispatch use this certificate’s key.')
    expect((await open(encrypt(plain, [certificates[0]]), { keys: [{ certificates, key: null }] })).security.encrypted).toEqual({ ok: false, problem: 'macOS didn’t let Dispatch use this certificate’s key.' })
  })
})

describe('what an identity is for', () => {
  it('describes a certificate, and says why one can’t be used', () => {
    expect(describeCertificate(certificates[0])).toMatchObject({ addresses: ['alice@example.test'], name: 'Alice Example', issuer: 'Test Authority' })
    expect(keychainProblem(certificates[0])).toBeNull()
    const expired = ca.person('Old', 'old@example.test', { from: new Date(Date.now() - 400 * 86400_000), to: new Date(Date.now() - 86400_000) })
    expect(keychainProblem(der(expired.cert))).toMatch(/^expired on /)
    expect(keychainProblem(certificates[1])).toBe('isn’t for an email address')
  })

  it('makes the chain from the authorities found, up to the root', () => {
    expect(chainFrom(certificates[0], [certificates[1]])).toEqual([certificates[1]])
    expect(chainFrom(certificates[0], [certificates[0], certificates[1]])).toEqual([certificates[1]])
    expect(chainFrom(certificates[0], [])).toEqual([])
    expect(chainFrom(certificates[1], [certificates[1]])).toEqual([])
    expect(new X509Certificate(certificates[1]).subject).toContain('Root')
  })
})

// The real helper, against a keychain of its own in a temporary folder: never the user's.
// The test build, which alone can look in a keychain file of its own; the app's has no such branch.
const built = join(import.meta.dirname, '..', '..', 'dist', 'helper', 'dispatch-keychain-test')
describe.skipIf(process.platform !== 'darwin' || !existsSync(built))('with the macOS Keychain', () => {
  const store = join(folder, 'scratch.keychain-db')
  beforeAll(() => {
    const security = (...args) => execFileSync('/usr/bin/security', args, { stdio: 'pipe' })
    security('create-keychain', '-p', 'scratch', store)
    security('unlock-keychain', '-p', 'scratch', store)
    writeFileSync(join(folder, 'alice.p12'), alice.p12('secret', '3des'))
    security('import', join(folder, 'alice.p12'), '-k', store, '-P', 'secret', '-A')
    security('set-key-partition-list', '-S', 'apple-tool:,apple:,unsigned:', '-s', '-k', 'scratch', store)
    process.env.DISPATCH_KEYCHAIN_HELPER = built
    process.env.DISPATCH_KEYCHAIN = store
  })
  afterAll(() => {
    delete process.env.DISPATCH_KEYCHAIN_HELPER
    delete process.env.DISPATCH_KEYCHAIN
    try {
      execFileSync('/usr/bin/security', ['delete-keychain', store], { stdio: 'pipe' })
    } catch {}
  })

  it('finds the identity, signs with its key and opens mail encrypted to it', async () => {
    expect(await keychain.identities()).toEqual([certificates[0]])
    const { security } = await open(await sign(plain, inKeychain), { anchors })
    expect(security.signed).toEqual({ address: 'alice@example.test', name: 'Alice Example', ok: true })
    const opened = await open(encrypt(plain, [certificates[0]]), { keys: [{ certificates, key: null }] })
    expect(opened.security).toEqual({ encrypted: { ok: true } })
    expect(opened.source.toString()).toContain('this is signed.')
  })

  it('says when the certificate isn’t there', async () => {
    const other = ca.person('Carol Example', 'carol@example.test')
    await expect(keychain.sign(der(other.cert), Buffer.from('x'), 'rsa-sha256')).rejects.toThrow('That certificate isn’t in the Keychain.')
  })
})
