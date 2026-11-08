import * as openpgp from 'openpgp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetData } from '../../test/platform.ts'
import { standIn } from '../../test/stand-in.ts'
import * as publicOnly from '../net/public-only.ts'
import { peopleKeys } from './keys.ts'
import { authority } from '../../test/smime.ts'
import { certificateFor, directoryUrls, encryptionTo, keysOf, learn, learnGossip, learnKey, learnKeyFiles, lookUpKeys } from './keys.ts'
import { generate } from './pgp.ts'
import { readIdentity } from './smime.ts'

// The names of the tests' addresses (example.test) lead nowhere in DNS, so the tests answer them from a stand-in for fetch; an address by number is still judged as it is.
vi.mock('../net/public-only.ts', { spy: true })

beforeEach(() => {
  standIn(publicOnly, { fetchPublic: async (url, init) => (publicOnly.pointsInside(url) ? Promise.reject(Object.assign(new Error(), { code: 'PRIVATE' })) : fetch(url, init)) })
})

const ca = authority()
const certificateOf = (name, address, dates) => readIdentity(ca.person(name, address, dates).p12(''), '').certificates[0]

afterEach(() => (resetData(), vi.unstubAllGlobals()))

describe('keys', () => {
  it('keeps the certificates signed mail brings, and encrypts with the one valid longest', async () => {
    const soon = certificateOf('Anna', 'anna@example.test', { to: new Date(Date.now() + 30 * 24 * 3600_000) })
    const later = certificateOf('Anna', 'anna@example.test')
    learn(later)
    learn(soon)
    learn(soon)
    expect((await certificateFor('anna@example.test')).certificate.equals(later)).toBe(true)
  })

  it('says for whom it has no certificate, and whose can’t be used', async () => {
    learn(certificateOf('Anna', 'anna@example.test'))
    learn(certificateOf('Ben', 'ben@example.test', { from: new Date('2020-01-01'), to: new Date('2021-01-01') }))
    const { method, keys, missing, problem } = await encryptionTo(['Anna@example.test', 'ben@example.test', 'carl@example.test', 'dora@example.test'])
    expect(method).toBe('smime')
    expect(keys).toHaveLength(1)
    expect(missing).toEqual(['ben@example.test', 'carl@example.test', 'dora@example.test'])
    expect(problem).toBe(
      'Dispatch has no certificate for carl@example.test and dora@example.test: it keeps the one signed mail from them comes with. The certificate for ben@example.test expired on 1 January 2021.',
    )
    expect((await encryptionTo(['anna@example.test'])).problem).toBeNull()
  })
})

const anna = await generate({ name: 'Anna', address: 'anna@example.test' })
const other = await generate({ name: 'Not Anna', address: 'anna@example.test' })
const ben = await generate({ name: 'Ben', address: 'ben@example.test' })

describe('PGP keys', () => {
  it('keeps the first key mail from an address brings, not another while that one works', async () => {
    await learnKey('anna@example.test', anna.publicKey)
    await learnKey('anna@example.test', other.publicKey)
    expect(keysOf('anna@example.test')).toEqual([anna.publicKey])
  })

  it('keeps a key said to be someone’s by mail to several only where there is none better, and replaces it by their own', async () => {
    await learnGossip('anna@example.test', anna.publicKey)
    await learnGossip('anna@example.test', other.publicKey)
    expect(keysOf('anna@example.test')).toEqual([anna.publicKey])
    expect(peopleKeys().pgp['anna@example.test'].from).toBe('gossip')
    await learnKey('anna@example.test', other.publicKey)
    expect(keysOf('anna@example.test')).toEqual([other.publicKey])
    expect(peopleKeys().pgp['anna@example.test'].from).toBe('mail')
    await learnGossip('anna@example.test', anna.publicKey)
    expect(keysOf('anna@example.test')).toEqual([other.publicKey])
  })

  it('learns the key of a gossip that is the same as the key mail brought, as its own', async () => {
    await learnGossip('anna@example.test', anna.publicKey)
    await learnKey('anna@example.test', anna.publicKey)
    expect(peopleKeys().pgp['anna@example.test'].from).toBe('mail')
  })

  it('learns the key a file attached to mail from its address carries, armoured or not, and no other', async () => {
    const file = (filename, content) => ({ filename, contentType: 'application/pgp-keys', content: Buffer.isBuffer(content) ? content : Buffer.from(content) })
    await learnKeyFiles('anna@example.test', [file('signature.asc', 'not a key'), file('Ben.asc', ben.publicKey)])
    expect(keysOf('anna@example.test')).toEqual([])
    await learnKeyFiles('ben@example.test', [file('Anna.asc', anna.publicKey)])
    expect(keysOf('ben@example.test')).toEqual([])
    await learnKeyFiles('anna@example.test', [file('Anna.asc', anna.publicKey)])
    expect(keysOf('anna@example.test')).toEqual([anna.publicKey])
    expect(peopleKeys().pgp['anna@example.test'].from).toBe('attachment')
  })

  it('reads a key file in binary, too', async () => {
    const binary = Buffer.from((await openpgp.readKey({ armoredKey: anna.publicKey })).toPacketList().write())
    await learnKeyFiles('anna@example.test', [{ filename: 'anna.gpg', content: binary }])
    expect(keysOf('anna@example.test')).toHaveLength(1)
  })

  it('encrypts with S/MIME where every recipient has a certificate, else with PGP, and says who neither reaches', async () => {
    learn(certificateOf('Ben', 'ben@example.test'))
    await learnKey('anna@example.test', anna.publicKey)
    expect((await encryptionTo(['ben@example.test'], { smime: true, pgp: true })).method).toBe('smime')
    const pgp = await encryptionTo(['anna@example.test'], { smime: true, pgp: true })
    expect(pgp).toMatchObject({ method: 'pgp', keys: [anna.publicKey], problem: null })
    expect((await encryptionTo(['anna@example.test', 'ben@example.test'], { smime: true, pgp: true })).problem).toBe(
      'It can’t be encrypted the same way to everyone: anna@example.test has only a PGP key.',
    )
    expect((await encryptionTo(['carl@example.test'], { pgp: true, smime: false })).problem).toBe(
      'Dispatch has no PGP key for carl@example.test: it keeps the ones their mail comes with, and can look for theirs.',
    )
  })

  it('names the places of a Web Key Directory as the standard does', () => {
    expect(directoryUrls('Joe.Doe@Example.ORG')).toEqual([
      'https://openpgpkey.example.org/.well-known/openpgpkey/example.org/hu/iy9q119eutrkn8s1mk4r39qejnbu3n5q?l=Joe.Doe',
      'https://example.org/.well-known/openpgpkey/hu/iy9q119eutrkn8s1mk4r39qejnbu3n5q?l=Joe.Doe',
    ])
  })

  it('looks keys up in the Web Key Directory, then at keys.openpgp.org, and keeps what it finds', async () => {
    const dora = await generate({ name: 'Dora', address: 'dora@example.test' })
    const binary = Buffer.from((await openpgp.readKey({ armoredKey: anna.publicKey })).write())
    const asked = []
    vi.stubGlobal('fetch', async (url) => {
      asked.push(String(url))
      if (String(url).startsWith('https://openpgpkey.example.test/') && String(url).endsWith('?l=anna')) return new Response(binary)
      if (String(url) === 'https://keys.openpgp.org/vks/v1/by-email/dora%40example.test') return new Response(dora.publicKey)
      return new Response('', { status: 404 })
    })
    expect(await lookUpKeys(['anna@example.test', 'dora@example.test', 'nobody@example.test'])).toEqual(['anna@example.test', 'dora@example.test'])
    expect(keysOf('dora@example.test')).toEqual([dora.publicKey])
    expect((await encryptionTo(['anna@example.test'], { smime: false, pgp: true })).problem).toBeNull()
    expect(asked).toContain('https://keys.openpgp.org/vks/v1/by-email/nobody%40example.test')
  })

  it('looks only on the internet, though an address in mail names a place inside the network or a directory sends it there', async () => {
    const asked = []
    vi.stubGlobal('fetch', async (url) => {
      asked.push(String(url))
      if (String(url).startsWith('https://openpgpkey.example.test/')) return new Response('', { status: 302, headers: { location: 'https://192.168.0.1/key' } })
      return new Response('', { status: 404 })
    })
    expect(await lookUpKeys(['anna@192.168.0.1', 'anna@example.test'])).toEqual([])
    expect(asked.map((url) => new URL(url).hostname)).not.toContain('192.168.0.1')
    // keys.openpgp.org is on the internet, whatever the address it is asked about.
    expect(asked).toContain('https://keys.openpgp.org/vks/v1/by-email/anna%40192.168.0.1')
  })
})
