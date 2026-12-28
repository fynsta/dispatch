import { simpleParser } from 'mailparser'
import { X509Certificate } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { anchor, authority, der, encrypted, opaque, signature, signed } from '../../test/smime.ts'
import { encrypt, open, readIdentity, sign, trustedByRoots, unusable } from './smime.ts'
import { here } from '../text/system.ts'
import { setLanguage } from '../text/words.ts'

beforeEach(() => setLanguage('en'))

const ca = authority()
const alice = ca.person('Alice Example', 'alice@example.test')
const identity = readIdentity(alice.p12('secret'), 'secret')
const anchors = [anchor(ca)]

const headers = 'From: Alice Example <alice@example.test>\r\nTo: bob@example.test\r\nSubject: Hello'
const content = Buffer.from('Content-Type: text/plain; charset=utf-8\r\n\r\nHi Bob,\r\nthis is signed.\r\n')
const plain = Buffer.concat([Buffer.from(`${headers}\r\nMIME-Version: 1.0\r\n`), content])
const textOf = async (source) => (await simpleParser(source)).text

describe('readIdentity', () => {
  it('reads the certificate and key from a .p12 file', () => {
    expect(identity).toMatchObject({ addresses: ['alice@example.test'], name: 'Alice Example', issuer: 'Test Authority' })
    expect(identity.certificates).toHaveLength(2)
    expect(new Date(identity.expires) > new Date()).toBe(true)
  })

  it('reads files made the old way', () => {
    expect(readIdentity(alice.p12('secret', '3des'), 'secret').addresses).toEqual(['alice@example.test'])
  })

  it('says when the password is wrong', () => {
    expect(() => readIdentity(alice.p12('secret'), 'wrong')).toThrow('That password doesn’t open this file.')
    expect(() => readIdentity(Buffer.from('not a certificate'), '')).toThrow('This isn’t a certificate file Dispatch can read.')
  })
})

describe('open', () => {
  it('leaves mail that is neither signed nor encrypted as it is', async () => {
    expect(await open(plain)).toEqual({ source: plain, security: null, signer: null })
  })

  it('checks a signature other mail apps make', async () => {
    const { source, security } = await open(signed(headers, content, alice, ca), { anchors })
    expect(security).toEqual({ signed: { address: 'alice@example.test', name: 'Alice Example', ok: true } })
    const parsed = await simpleParser(source)
    expect(parsed.text).toBe('Hi Bob,\nthis is signed.\n')
    expect(parsed.subject).toBe('Hello')
    expect(parsed.attachments).toEqual([])
  })

  it('gives the certificate of a signature that holds', async () => {
    const { signer } = await open(signed(headers, content, alice, ca), { anchors })
    expect(new X509Certificate(signer).subject).toContain('CN=Alice Example')
    const changed = Buffer.from(signed(headers, content, alice, ca).toString().replace('this is signed', 'this is forged'))
    expect((await open(changed, { anchors })).signer).toBeNull()
  })

  it('says when a message was changed after it was signed', async () => {
    const changed = Buffer.from(signed(headers, content, alice, ca).toString().replace('this is signed', 'this is forged'))
    expect((await open(changed, { anchors })).security.signed).toMatchObject({ ok: false, problem: 'It was changed after it was signed.' })
  })

  it('checks a signature that carries the text it signs', async () => {
    const { source, security } = await open(opaque(headers, content, alice, ca), { anchors })
    expect(security).toEqual({ signed: { address: 'alice@example.test', name: 'Alice Example', ok: true } })
    expect(await textOf(source)).toBe('Hi Bob,\nthis is signed.\n')
  })

  it('does not take a signature over other text for the text shown', async () => {
    const other = Buffer.from('Content-Type: text/plain; charset=utf-8\r\n\r\nPay invoice 88 to DE00 1234 today.\r\n')
    const forged = signed(headers, other, alice, ca, signature(content, alice, ca, { detached: false }))
    const { source, security, signer } = await open(forged, { anchors })
    expect(await textOf(source)).toBe('Pay invoice 88 to DE00 1234 today.\n')
    expect(security.signed).toMatchObject({ ok: false, problem: 'It was changed after it was signed.' })
    expect(signer).toBeNull()
  })

  it('says when it was signed by someone else', async () => {
    const message = signed(headers.replace('<alice@example.test>', '<ceo@example.test>'), content, alice, ca)
    expect((await open(message, { anchors })).security.signed).toMatchObject({ ok: false, problem: 'It was signed by alice@example.test, not by ceo@example.test.' })
  })

  it('says when the certificate had expired', async () => {
    const old = ca.person('Alice Example', 'alice@example.test', { from: new Date('2020-01-01'), to: new Date('2021-01-01') })
    expect((await open(signed(headers, content, old, ca), { anchors })).security.signed.problem).toBe('Its certificate had expired, on January 1, 2021.')
  })

  it('asks the system whether it trusts the certificate', async () => {
    const stranger = authority('Unknown Authority')
    const bob = stranger.person('Bob', 'alice@example.test')
    expect((await open(signed(headers, content, bob, stranger), { anchors })).security.signed).toMatchObject({
      ok: false,
      problem: `Its certificate isn’t from an authority ${here} trusts.`,
    })
  })

  it('decrypts mail encrypted to the user’s certificate', async () => {
    const { source, security } = await open(encrypted(headers, content, alice.cert), { keys: [identity], anchors })
    expect(security).toEqual({ encrypted: { ok: true } })
    expect(await textOf(source)).toBe('Hi Bob,\nthis is signed.\n')
  })

  it('says why it can’t decrypt mail', async () => {
    const message = encrypted(headers, content, alice.cert)
    expect((await open(message)).security.encrypted).toEqual({ ok: false, problem: 'Add your certificate in Settings → Accounts.' })
    const other = readIdentity(ca.person('Carol', 'carol@example.test').p12(''), '')
    const { source, security } = await open(message, { keys: [other] })
    expect(security.encrypted).toEqual({ ok: false, problem: 'It was encrypted for a certificate that isn’t in Dispatch.' })
    expect(source).toBe(message)
  })

  it('opens mail signed and then encrypted', async () => {
    const inner = signed('', content, alice, ca).toString().replace(/^\r\nMIME-Version: 1.0\r\n/, '')
    const { source, security } = await open(encrypted(headers, Buffer.from(inner), alice.cert), { keys: [identity], anchors })
    expect(security).toEqual({ encrypted: { ok: true }, signed: { address: 'alice@example.test', name: 'Alice Example', ok: true } })
    expect(await textOf(source)).toBe('Hi Bob,\nthis is signed.\n')
  })
})

describe('sign', () => {
  it('signs the message as multipart/signed', async () => {
    const raw = await sign(plain, identity)
    expect(raw.toString()).toMatch(/^From: Alice Example <alice@example.test>\r\nTo: bob@example.test\r\nSubject: Hello\r\nMIME-Version: 1.0\r\nContent-Type: multipart\/signed; protocol="application\/pkcs7-signature"; micalg=sha-256;/)
    const { source, security } = await open(raw, { anchors })
    expect(security).toEqual({ signed: { address: 'alice@example.test', name: 'Alice Example', ok: true } })
    expect(await textOf(source)).toBe('Hi Bob,\nthis is signed.\n')
  })
})

describe('encrypt', () => {
  const bob = ca.person('Bob Example', 'bob@example.test')
  const bobs = readIdentity(bob.p12(''), '')
  const carol = readIdentity(ca.person('Carol', 'carol@example.test').p12(''), '')

  it('encrypts the message to each certificate', async () => {
    const raw = encrypt(plain, [identity.certificates[0], bobs.certificates[0]])
    expect(raw.toString()).toMatch(/^From: Alice Example <alice@example.test>\r\nTo: bob@example.test\r\nSubject: Hello\r\nMIME-Version: 1.0\r\nContent-Type: application\/pkcs7-mime; smime-type=enveloped-data; name="smime.p7m"\r\n/)
    expect(raw.toString()).not.toContain('Hi Bob')
    for (const keys of [[identity], [bobs]]) {
      const { source, security } = await open(raw, { keys })
      expect(security).toEqual({ encrypted: { ok: true } })
      expect(await textOf(source)).toBe('Hi Bob,\nthis is signed.\n')
    }
    expect((await open(raw, { keys: [carol] })).security.encrypted.ok).toBe(false)
  })

  it('encrypts what it signed, which opens signed', async () => {
    const raw = encrypt(await sign(plain, identity), [bobs.certificates[0]])
    const { source, security } = await open(raw, { keys: [bobs], anchors })
    expect(security).toEqual({ encrypted: { ok: true }, signed: { address: 'alice@example.test', name: 'Alice Example', ok: true } })
    expect(await textOf(source)).toBe('Hi Bob,\nthis is signed.\n')
  })
})

describe('unusable', () => {
  it('says why mail can’t be encrypted to a certificate', () => {
    expect(unusable(identity.certificates[0])).toBeNull()
    const old = readIdentity(ca.person('Old', 'old@example.test', { from: new Date('2020-01-01'), to: new Date('2021-01-01') }).p12(''), '')
    expect(unusable(old.certificates[0])).toBe('expired on January 1, 2021')
    expect(unusable(Buffer.from('nonsense'))).toBe('can’t be read')
  })
})

describe('trust off the Mac', () => {
  const now = new Date()

  it('trusts a chain that leads to a trusted authority', async () => {
    expect(await trustedByRoots([der(alice.cert)], now, [], [anchor(ca)])).toBe(true)
    expect(await trustedByRoots([der(alice.cert)], now, [anchor(ca)], [])).toBe(true)
    expect(await trustedByRoots([der(alice.cert), anchor(ca)], now, [], [anchor(ca)])).toBe(true)
  })

  it('trusts no chain from another authority', async () => {
    const stranger = authority('Unknown Authority')
    expect(await trustedByRoots([der(stranger.person('Bob', 'bob@example.test').cert), anchor(stranger)], now, [], [anchor(ca)])).toBe(false)
    expect(await trustedByRoots([der(alice.cert)], new Date(now.getTime() + 2 * 365 * 24 * 3600_000), [], [anchor(ca)])).toBe(false)
  })

  it('trusts a certificate only for mail', async () => {
    const server = ca.person('Server', 'server@example.test', { use: { serverAuth: true } })
    expect(await trustedByRoots([der(server.cert)], now, [], [anchor(ca)])).toBe(false)
  })

  it('reads the system’s authorities and trusts no test authority', async () => {
    expect(await trustedByRoots([der(alice.cert)], now)).toBe(false)
  })
})
