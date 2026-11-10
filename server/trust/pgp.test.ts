import libqp from 'libqp'
import { simpleParser } from 'mailparser'
import * as openpgp from 'openpgp'
import { describe, expect, it } from 'vitest'
import { autocryptHeader, autocryptOf, encrypt, generate, open, readIdentity, readPublicKey, sign, unusable } from './pgp.ts'

const alice = await generate({ name: 'Alice Example', address: 'alice@example.test' })
const bob = await generate({ name: 'Bob Example', address: 'bob@example.test' })
const carol = await generate({ name: 'Carol', address: 'carol@example.test' })
const dave = await generate({ name: 'Dave', address: 'dave@example.test' })

const headers = 'From: Alice Example <alice@example.test>\r\nTo: bob@example.test\r\nSubject: Hello\r\nMIME-Version: 1.0'
const content = Buffer.from('Content-Type: text/plain; charset=utf-8\r\n\r\nHi Bob,\r\nthis is private.\r\n')
const plain = Buffer.concat([Buffer.from(`${headers}\r\n`), content])
const textOf = async (source) => (await simpleParser(source)).text
const alices = (address) => (address === 'alice@example.test' ? [alice.publicKey] : [])

describe('keys', () => {
  it('makes a key for an address, which says whose it is', () => {
    expect(alice).toMatchObject({ addresses: ['alice@example.test'], name: 'Alice Example', expires: null })
    expect(alice.fingerprint).toMatch(/^[0-9A-F]{40}$/)
    expect(alice.key).toContain('BEGIN PGP PRIVATE KEY BLOCK')
    expect(alice.publicKey).toContain('BEGIN PGP PUBLIC KEY BLOCK')
  })

  it('reads a secret key another app exports, unlocking it with its passphrase', async () => {
    const locked = await openpgp.encryptKey({ privateKey: await openpgp.readPrivateKey({ armoredKey: alice.key }), passphrase: 'open sesame' })
    expect((await readIdentity(locked.armor(), 'open sesame')).fingerprint).toBe(alice.fingerprint)
    await expect(readIdentity(locked.armor(), 'wrong')).rejects.toThrow('That passphrase doesn’t unlock this key.')
    await expect(readIdentity(alice.publicKey, '')).rejects.toThrow('This is a public key: it can’t sign or open mail.')
    await expect(readIdentity('nonsense', '')).rejects.toThrow('This isn’t a PGP secret key Dispatch can read.')
  })

  it('reads other people’s public keys, and never a secret one as theirs', async () => {
    expect(await readPublicKey(bob.publicKey)).toMatchObject({ addresses: ['bob@example.test'], fingerprint: bob.fingerprint })
    expect(await readPublicKey(bob.key)).toBeNull()
    expect(await unusable(bob.publicKey)).toBeNull()
  })

  it('carries the public key in an Autocrypt header, which gives it back for its address', async () => {
    const value = await autocryptHeader('alice@example.test', alice.publicKey)
    expect(value).toMatch(/^addr=alice@example.test; prefer-encrypt=mutual; keydata=\r\n [A-Za-z0-9+/=]{76}\r\n /)
    const carried = await autocryptOf(value.replace(/\r\n/g, ''))
    expect(carried.address).toBe('alice@example.test')
    expect((await readPublicKey(carried.key)).fingerprint).toBe(alice.fingerprint)
    expect(await autocryptOf(value.replace('alice@', 'mallory@'))).toBeNull()
    expect(await autocryptOf(`${value}; unknown=1`)).toBeNull()
  })
})

describe('sign', () => {
  it('signs as PGP/MIME, which opens signed by the sender, with its headers outside', async () => {
    const raw = await sign(plain, alice.key)
    expect(raw.toString()).toMatch(/^From: Alice Example <alice@example.test>\r\nTo: bob@example.test\r\nSubject: Hello\r\nMIME-Version: 1.0\r\nContent-Type: multipart\/signed; micalg=pgp-sha\d+; protocol="application\/pgp-signature";/)
    const { source, security } = await open(raw, { keysFor: alices })
    expect(security).toEqual({ signed: { address: 'alice@example.test', name: 'Alice Example', ok: true } })
    expect(await textOf(source)).toBe('Hi Bob,\nthis is private.\n')
    expect((await simpleParser(source)).attachments).toEqual([])
  })

  it('says when it was changed after it was signed, or signed with a key Dispatch doesn’t have for the sender', async () => {
    const raw = await sign(plain, alice.key)
    const changed = Buffer.from(raw.toString().replace('this is private', 'this is forged'))
    expect((await open(changed, { keysFor: alices })).security.signed).toMatchObject({ ok: false, problem: 'It was changed after it was signed.' })
    const byCarol = await sign(plain, carol.key)
    expect((await open(byCarol, { keysFor: alices })).security.signed).toMatchObject({ ok: false, problem: 'It was signed with a PGP key Dispatch doesn’t have for alice@example.test.' })
  })

  it('checks a first message with the key its Autocrypt header carries, but not one that comes after another is known', async () => {
    const withHeader = (key) => async (raw) => Buffer.from(raw.toString().replace('MIME-Version: 1.0', `Autocrypt: ${await autocryptHeader('alice@example.test', key)}\r\nMIME-Version: 1.0`))
    const first = await withHeader(alice.publicKey)(await sign(plain, alice.key))
    const opened = await open(first)
    expect(opened.security.signed.ok).toBe(true)
    expect(opened.autocrypt.address).toBe('alice@example.test')
    // Mallory, saying he is Alice, with a key of his own.
    const forged = await withHeader(carol.publicKey)(await sign(plain, carol.key))
    expect((await open(forged, { keysFor: alices })).security.signed.ok).toBe(false)
  })
})

describe('encrypt', () => {
  it('encrypts to each key as PGP/MIME, with its headers outside and its text unreadable', async () => {
    const raw = await encrypt(plain, [alice.publicKey, bob.publicKey])
    expect(raw.toString()).toContain('Content-Type: multipart/encrypted; protocol="application/pgp-encrypted";')
    expect(raw.toString()).not.toContain('Hi Bob')
    for (const own of [alice, bob]) {
      const { source, security } = await open(raw, { keys: [own.key] })
      expect(security).toEqual({ encrypted: { ok: true } })
      expect(await textOf(source)).toBe('Hi Bob,\nthis is private.\n')
    }
    expect((await open(raw, { keys: [carol.key] })).security.encrypted).toEqual({ ok: false, problem: 'It was encrypted for a PGP key that isn’t in Dispatch.' })
    expect((await open(raw)).security.encrypted.problem).toBe('It was encrypted with PGP, for a key Dispatch doesn’t have: add yours in Settings → Accounts.')
  })

  it('signs inside what it encrypts', async () => {
    const raw = await encrypt(plain, [bob.publicKey], alice.key)
    const { source, security } = await open(raw, { keys: [bob.key], keysFor: alices })
    expect(security).toEqual({ encrypted: { ok: true }, signed: { address: 'alice@example.test', name: 'Alice Example', ok: true } })
    expect(await textOf(source)).toBe('Hi Bob,\nthis is private.\n')
  })
})

describe('Autocrypt-Gossip', () => {
  const group = Buffer.concat([Buffer.from('From: Alice Example <alice@example.test>\r\nTo: Bob <bob@example.test>\r\nCc: carol@example.test\r\nSubject: Hello\r\nMIME-Version: 1.0\r\n'), content])
  const told = [{ address: 'bob@example.test', key: bob.publicKey }, { address: 'carol@example.test', key: carol.publicKey }]
  const addressesOf = (gossip) => gossip.map((g) => g.address)

  it('carries the keys of the others a message goes to inside what is encrypted, and gives them to those who open it', async () => {
    const raw = await encrypt(group, [alice.publicKey, bob.publicKey, carol.publicKey], alice.key, told)
    expect(raw.toString()).not.toContain('Autocrypt-Gossip')
    const { source, gossip } = await open(raw, { keys: [bob.key], keysFor: alices })
    expect(addressesOf(gossip)).toEqual(['bob@example.test', 'carol@example.test'])
    expect(gossip[1].key).toBe((await readPublicKey(carol.publicKey)).key)
    expect(await textOf(source)).toBe('Hi Bob,\nthis is private.\n')
  })

  it('writes no gossip where there is none to tell', async () => {
    expect((await open(await encrypt(group, [bob.publicKey]), { keys: [bob.key] })).gossip).toEqual([])
  })

  it('takes none for people it wasn’t written to, for its sender, or for those whose keys are known', async () => {
    const said = [...told, { address: 'dave@example.test', key: dave.publicKey }, { address: 'alice@example.test', key: dave.publicKey }]
    const raw = await encrypt(group, [bob.publicKey], undefined, said)
    expect(addressesOf((await open(raw, { keys: [bob.key] })).gossip)).toEqual(['bob@example.test', 'carol@example.test'])
    const known = (address) => (address === 'carol@example.test' ? [carol.publicKey] : [])
    expect(addressesOf((await open(raw, { keys: [bob.key], keysFor: known })).gossip)).toEqual(['bob@example.test'])
  })

  it('takes none from mail that could not be opened', async () => {
    const raw = await encrypt(group, [bob.publicKey], undefined, told)
    expect((await open(raw, { keys: [carol.key] })).gossip).toEqual([])
  })
})

describe('inline PGP', () => {
  const inline = (body, encoding = '8bit') => Buffer.from(`${headers}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: ${encoding}\r\n\r\n${body.replace(/\r?\n/g, '\r\n')}`)

  it('opens a block encrypted into a plain text body, as older apps send it', async () => {
    const block = await openpgp.encrypt({ message: await openpgp.createMessage({ text: 'Grüße, the code is 4711.' }), encryptionKeys: await openpgp.readKey({ armoredKey: bob.publicKey }) })
    const { source, security } = await open(inline(`Hi,\n\n${block}\n`), { keys: [bob.key] })
    expect(security).toEqual({ encrypted: { ok: true } })
    expect(await textOf(source)).toContain('Hi,\n\nGrüße, the code is 4711.')
  })

  it('checks text signed in the clear, and shows it without the signature', async () => {
    const block = await openpgp.sign({ message: await openpgp.createCleartextMessage({ text: 'Meet at noon.' }), signingKeys: await openpgp.readPrivateKey({ armoredKey: alice.key }) })
    const { source, security } = await open(inline(libqp.wrap(libqp.encode(Buffer.from(block))), 'quoted-printable'), { keysFor: alices })
    expect(security.signed).toEqual({ address: 'alice@example.test', name: 'Alice Example', ok: true })
    expect((await textOf(source)).trim()).toBe('Meet at noon.')
  })

  it('does not call a message good whose words around the signed block were added', async () => {
    const block = await openpgp.sign({ message: await openpgp.createCleartextMessage({ text: 'Meet at noon.' }), signingKeys: await openpgp.readPrivateKey({ armoredKey: alice.key }) })
    const { security } = await open(inline(`New bank account: DE00 1234.\n\n${block}\n\nPlease pay today.\n`), { keysFor: alices })
    expect(security.signed).toMatchObject({ address: 'alice@example.test', ok: false, problem: 'Only part of it is signed: the words around the signed block are not.' })
  })
})

it('leaves mail without PGP as it is', async () => {
  expect(await open(plain)).toEqual({ source: plain, security: null, autocrypt: null, gossip: [] })
})
