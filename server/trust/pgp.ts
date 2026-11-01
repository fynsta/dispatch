import { randomBytes } from 'node:crypto'
import libqp from 'libqp'
import addressparser from 'nodemailer/lib/addressparser'
import { parseHeaderValue } from 'nodemailer/lib/mime-funcs'
import * as openpgp from 'openpgp'
import { contentOf, crlf as crlfBytes, decoded, entity, nameOf, partsOf, signedParts, valueOf, withContent } from './mime.ts'
import { t } from '../words.ts'

/**
 * OpenPGP: the user's own key, made here or brought from another app, which signs what they send and opens mail
 * encrypted to it; and other people's keys, which check what they sign and encrypt what goes to them. Mail is written as
 * PGP/MIME (RFC 3156), and read so or inline, the armoured blocks in a plain text body that some apps still send.
 *
 * A key is kept armoured; the user's own unlocked, as Dispatch seals it with the passwords. Whose a key is comes from
 * where it came from, as Autocrypt has it: the key mail from an address carries, or one looked up for it, is that
 * address's (see keys.ts). Nobody's key is signed or certified here.
 */

export type Signatures = Awaited<ReturnType<typeof openpgp.verify>>['signatures']

export type Carried = { address: string; key: string }

export type Security = import('../api/trust.js').Security

const addressesIn = (key: openpgp.Key) => ([...new Set(key.users.map((u) => u.userID?.email?.toLowerCase()).filter(Boolean))] as string[])
const nameIn = (key: openpgp.Key) => key.users.map((u) => u.userID?.name).find(Boolean) ?? null
const crlf = (text: string) => text.replace(/\r?\n/g, '\r\n')

/**
 * What a key says: its fingerprint, the addresses and name in it, when it was made and when it expires (null: never).
 */
async function describe(key: openpgp.Key) {
  const expires = await key.getExpirationTime().catch(() => null)
  return {
    fingerprint: key.getFingerprint().toUpperCase(),
    addresses: addressesIn(key),
    name: nameIn(key),
    created: key.getCreationTime().toISOString(),
    expires: expires instanceof Date ? expires.toISOString() : null,
  }
}

/**
 * A new key for `address`, with `name` in it: Ed25519 to sign, Curve25519 to encrypt to, as every current app reads.
 */
export async function generate({ name, address }: { name?: string | null; address: string }) {
  const { privateKey } = await openpgp.generateKey({ type: 'ecc', curve: 'curve25519Legacy', userIDs: [{ name: name || undefined, email: address }], format: 'object' })
  return identityOf(privateKey)
}

/**
 * The user's own key in `armored`, as another app exports it, unlocked with `passphrase` where it is locked.
 */
export async function readIdentity(armored: string, passphrase?: string) {
  let key
  try {
    key = await openpgp.readPrivateKey({ armoredKey: armored.trim() })
  } catch {
    if (/BEGIN PGP PUBLIC KEY/.test(armored)) throw new Error(t('This is a public key: it can’t sign or open mail. Export the secret key from your other app.'))
    throw new Error(t('This isn’t a PGP secret key Dispatch can read.'))
  }
  if (!key.isDecrypted()) {
    try {
      key = await openpgp.decryptKey({ privateKey: key, passphrase: passphrase ?? '' })
    } catch {
      throw new Error(t('That passphrase doesn’t unlock this key.'))
    }
  }
  return identityOf(key)
}

async function identityOf(key: openpgp.PrivateKey) {
  return { ...(await describe(key)), key: key.armor(), publicKey: key.toPublic().armor() }
}

/**
 * Another person's key, armoured or as bytes, with what it says; null if it isn't one, or is a secret key.
 */
export async function readPublicKey(data: string | Buffer) {
  try {
    const key = Buffer.isBuffer(data) ? await openpgp.readKey({ binaryKey: data }) : await openpgp.readKey({ armoredKey: data })
    if (key.isPrivate()) return null
    return { ...(await describe(key)), key: key.armor() }
  } catch {
    return null
  }
}

/**
 * Every key in `bytes`, as a Web Key Directory serves them, each as `readPublicKey` gives it.
 */
export async function readPublicKeys(bytes: Buffer) {
  try {
    const keys = await openpgp.readKeys({ binaryKeys: bytes })
    return Promise.all(keys.filter((k) => !k.isPrivate()).map(async (k) => ({ ...(await describe(k)), key: k.armor() })))
  } catch {
    return []
  }
}

/**
 * Why mail can't be encrypted to the key `armored` now, as what follows "The PGP key", or null when it can.
 */
export async function unusable(armored: string) {
  try {
    const key = await openpgp.readKey({ armoredKey: armored })
    await key.getEncryptionKey()
    return null
  } catch (error) {
    const { message } = (error as Error)
    return /expired/i.test(message) ? t('has expired') : /revoked/i.test(message) ? t('was revoked') : t('can’t be encrypted to')
  }
}

/**
 * The key an Autocrypt header carries, for the address it names: { address, key } (armoured), or null.
 */
export async function autocryptOf(value: string): Promise<Carried | null> {
  const fields = Object.fromEntries(
    value.split(';').map((f) => f.trim()).filter(Boolean).map((f) => [f.slice(0, f.indexOf('=')).trim().toLowerCase(), f.slice(f.indexOf('=') + 1).trim()]),
  )
  // Attributes it doesn't know that don't start with _ mean the header isn't for this version of Autocrypt.
  if (!fields.addr || !fields.keydata || Object.keys(fields).some((k) => !['addr', 'keydata', 'prefer-encrypt'].includes(k) && !k.startsWith('_'))) return null
  const read = await readPublicKey(Buffer.from(fields.keydata.replace(/\s/g, ''), 'base64'))
  const address = fields.addr.toLowerCase()
  return read && read.addresses.includes(address) ? { address, key: read.key } : null
}

/**
 * The value of an Autocrypt header for `address` carrying the public key `armored`, folded as headers are.
 */
async function keyHeader(address: string, armored: string, attributes: string) {
  const key = await openpgp.readKey({ armoredKey: armored })
  const data = Buffer.from(key.toPacketList().write()).toString('base64')
  return `addr=${address};${attributes} keydata=\r\n ${(data.match(/.{1,76}/g) ?? []).join('\r\n ')}`
}

/** The Autocrypt header for mail from `address`, carrying the public key `armored`. */
export const autocryptHeader = (address: string, armored: string) => keyHeader(address, armored, ' prefer-encrypt=mutual;')

/** The Autocrypt-Gossip header that tells the others a message is for the key `armored` of `address`. */
export const gossipHeader = (address: string, armored: string) => keyHeader(address, armored, '')

/**
 * The keys the Autocrypt-Gossip headers among `headers` carry, each { address, key }; those that don't read are left out.
 */
async function gossipOf(headers: string[]) {
  const lines = headers.filter((l) => nameOf(l) === 'autocrypt-gossip').map((l) => l.slice(l.indexOf(':') + 1).replace(/\r\n[ \t]+/g, ' ').trim())
  const found = await Promise.all(lines.map((line) => autocryptOf(line).catch(() => null)))
  return found.filter((g) => g !== null)
}

/**
 * What a signature says, against the keys of the address the mail is from: { result, key }, `key` the one that held.
 */
async function checked(signatures: Signatures, from: string | undefined, senders: openpgp.Key[]) {
  const signature = signatures[0]
  try {
    await signature.verified
  } catch (error) {
    const { message } = (error as Error)
    const problem = /signing key|no key|Could not find/i.test(message)
      ? from
        ? t('It was signed with a PGP key Dispatch doesn’t have for {from}.', { from })
        : t('It was signed with a PGP key Dispatch doesn’t have.')
      : /expired/i.test(message)
        ? t('Its key had expired when it was signed.')
        : /revoked/i.test(message)
          ? t('Its key has been revoked.')
          : t('It was changed after it was signed.')
    return { result: { address: from ?? null, name: null, ok: false, problem } }
  }
  const id = signature.keyID.toHex()
  const key = senders.find((k) => k.getKeyIDs().some((k2) => k2.toHex() === id))
  return { result: { address: from ?? null, name: key ? nameIn(key) : null, ok: true }, key }
}

const parsed = (armored: string[]) => Promise.all(armored.map((a) => openpgp.readKey({ armoredKey: a }).catch(() => null))).then((keys) => keys.filter((k) => k !== null))

const ARMOURED = /-----BEGIN PGP (MESSAGE|SIGNED MESSAGE)-----[\s\S]*?-----END PGP (?:MESSAGE|SIGNATURE)-----/

/**
 * The text of a plain text body, undoing its transfer encoding; mail with inline PGP is mostly UTF-8 or ASCII.
 */
function textOf(headers: string[], body: Buffer) {
  const encoding = valueOf(headers, 'content-transfer-encoding').toLowerCase()
  return encoding === 'quoted-printable' ? libqp.decode(body.toString('latin1')).toString('utf8') : decoded(headers, body).toString('utf8')
}

/** A text/plain part with `text`, to stand where a plain body with inline PGP stood. */
const plainPart = (text: string) => Buffer.from(`Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n${crlf(text)}`, 'utf8')

/**
 * Opens the PGP layers of the message `source`: decrypts with `keys`, the user's own (armoured), and checks signatures
 * with the keys `keysFor` gives for the address it is from, or else the key its own Autocrypt header carries. Returns the
 * message as it reads inside, with the outer headers; `security` as smime.js has it, null for mail with no PGP;
 * `autocrypt`, the key the header carried for its sender, to keep; and `gossip`, the keys the sender says the others it
 * wrote to have, [{ address, key }], from the Autocrypt-Gossip headers inside what was encrypted, for those among its
 * recipients only, and never the sender's own or that of anyone whose key `keysFor` has.
 */
export async function open(source: Buffer, { keys = [], keysFor = () => [] }: { keys?: string[]; keysFor?: (address: string) => string[] } = {}) {
  let raw = source
  const security: Security = {}
  const outer = entity(source).headers
  const from = addressparser(valueOf(outer, 'from'), { flatten: true })[0]?.address?.toLowerCase()
  const header = valueOf(outer, 'autocrypt')
  const autocrypt = header ? await autocryptOf(header).catch(() => null) : null
  const carried = autocrypt && autocrypt.address === from ? autocrypt : null
  // The key the message carries checks its signature only where none was known for its sender: another, in mail that
  // says it is from someone whose key Dispatch has, could be anyone's.
  const known = from ? keysFor(from) : []
  const senders = await parsed(known.length ? known : carried ? [carried.key] : [])
  const own = await Promise.all(keys.map((k) => openpgp.readPrivateKey({ armoredKey: k })))
  const recipients = new Set(['to', 'cc'].flatMap((name) => addressparser(valueOf(outer, name), { flatten: true })).map((a) => a.address?.toLowerCase()))
  let gossip: Carried[] = []

  /**
   * Decrypts `armored`, checking the signature inside it, if any: the content, or why there is none.
   */
  async function decrypt(armored: string, format: 'binary' | 'utf8'): Promise<{ content?: string | Uint8Array; problem?: string }> {
    if (!own.length) return { problem: t('It was encrypted with PGP, for a key Dispatch doesn’t have: add yours in Settings → Advanced.') }
    let message
    try {
      message = await openpgp.readMessage({ armoredMessage: armored })
    } catch {
      return { problem: t('It couldn’t be decrypted.') }
    }
    try {
      const opened = await openpgp.decrypt({ message, decryptionKeys: own, verificationKeys: senders, format, expectSigned: false })
      if (opened.signatures.length) security.signed ??= (await checked(opened.signatures, from, senders)).result
      return { content: opened.data }
    } catch (error) {
      return { problem: /decryption key|Session key decryption failed|No decryption key/i.test((error as Error).message) ? t('It was encrypted for a PGP key that isn’t in Dispatch.') : t('It couldn’t be decrypted.') }
    }
  }

  for (let layer = 0; layer < 4; layer++) {
    const { headers, body } = entity(raw)
    const type = parseHeaderValue(valueOf(headers, 'content-type') || 'text/plain')
    const kind = type.value.toLowerCase()
    if (kind === 'multipart/encrypted' && /pgp-encrypted/i.test(type.params.protocol ?? '')) {
      if (security.encrypted) break
      const part = type.params.boundary && partsOf(body, type.params.boundary)[1]
      if (!part) break
      const { headers: partHeaders, body: partBody } = entity(part)
      const opened = await decrypt(decoded(partHeaders, partBody).toString('latin1'), 'binary')
      security.encrypted = opened.content ? { ok: true } : { ok: false, problem: opened.problem }
      if (!opened.content) break
      gossip = await gossipOf(entity(crlfBytes(Buffer.from(opened.content))).headers)
      raw = withContent(headers, Buffer.from(opened.content))
    } else if (kind === 'multipart/signed' && /pgp-signature/i.test(type.params.protocol ?? '')) {
      const parts = type.params.boundary && signedParts(body, type.params.boundary)
      if (!parts) break
      if (!security.signed) {
        const signature = entity(parts.signature)
        try {
          const verified = await openpgp.verify({
            message: await openpgp.createMessage({ binary: parts.content }),
            signature: await openpgp.readSignature({ armoredSignature: decoded(signature.headers, signature.body).toString('latin1') }),
            verificationKeys: senders,
          })
          security.signed = (await checked(verified.signatures, from, senders)).result
        } catch {
          security.signed = { address: from ?? null, name: null, ok: false, problem: t('Its signature can’t be read.') }
        }
      }
      raw = withContent(headers, parts.content)
    } else if (kind === 'text/plain') {
      const text = textOf(headers, body)
      const block = text.match(ARMOURED)
      if (!block) break
      if (block[1] === 'MESSAGE') {
        if (security.encrypted) break
        const opened = await decrypt(block[0], 'utf8')
        security.encrypted = opened.content ? { ok: true } : { ok: false, problem: opened.problem }
        if (!opened.content) break
        raw = withContent(headers, plainPart(text.replace(block[0], () => opened.content as string)))
      } else {
        try {
          const message = await openpgp.readCleartextMessage({ cleartextMessage: block[0] })
          const verified = await openpgp.verify({ message, verificationKeys: senders })
          const { result } = await checked(verified.signatures, from, senders)
          // Words around the block are not what was signed, whoever added them: it is only partly signed, and so is not shown as good.
          security.signed ??= result.ok && text.replace(block[0], '').trim() ? { ...result, ok: false, problem: t('Only part of it is signed: the words around the signed block are not.') } : result
          raw = withContent(headers, plainPart(text.replace(block[0], () => message.getText())))
        } catch {
          security.signed ??= { address: from ?? null, name: null, ok: false, problem: t('Its signature can’t be read.') }
        }
      }
      // What was inline was the whole of its part; nothing in it is opened again.
      break
    } else break
  }
  // Only the keys of those it was written to count: it could be said of anyone otherwise.
  gossip = gossip.filter((g) => g.address !== from && recipients.has(g.address) && !keysFor(g.address).length)
  return { source: raw, security: Object.keys(security).length ? security : null, autocrypt: carried, gossip: security.encrypted?.ok ? gossip : [] }
}

const boundaryOf = (what: string) => `----=_pgp_${what}_${randomBytes(12).toString('hex')}`

/**
 * Signs the message `raw`, as MailComposer builds it, with the user's key `armored`: its content goes, as it is, into the
 * first part of a multipart/signed, with the detached signature as the second, and its other headers stay outside.
 */
export async function sign(raw: Buffer, armored: string) {
  const { outer, content } = contentOf(raw)
  const key = await openpgp.readPrivateKey({ armoredKey: armored })
  const signature = await openpgp.sign({ message: await openpgp.createMessage({ binary: content }), signingKeys: key, detached: true, format: 'object' })
  const hash = openpgp.enums.read(openpgp.enums.hash, ((signature.packets[0] as openpgp.SignaturePacket).hashAlgorithm as openpgp.enums.hash)).toLowerCase()
  const boundary = boundaryOf('signed')
  return Buffer.concat([
    Buffer.from(
      [...outer, `Content-Type: multipart/signed; micalg=pgp-${hash}; protocol="application/pgp-signature";\r\n boundary="${boundary}"`, '', 'This is an OpenPGP/MIME signed message (RFC 4880 and 3156)', `--${boundary}`, ''].join('\r\n'),
      'latin1',
    ),
    content,
    Buffer.from(
      [
        '',
        `--${boundary}`,
        'Content-Type: application/pgp-signature; name="signature.asc"',
        'Content-Description: OpenPGP digital signature',
        'Content-Disposition: attachment; filename="signature.asc"',
        '',
        crlf(signature.armor()).trimEnd(),
        `--${boundary}--`,
        '',
      ].join('\r\n'),
      'latin1',
    ),
  ])
}

/**
 * Encrypts the message `raw` to each of the keys `recipients` (armoured), signed inside with the user's key `signing`
 * where given, as PGP/MIME: its content, as it is, is what is encrypted, and its other headers stay outside. `gossip`,
 * [{ address, key }], are the keys of the others it goes to, which go with it as Autocrypt-Gossip headers inside, for
 * the apps of those it goes to to encrypt a reply to everyone.
 */
export async function encrypt(raw: Buffer, recipients: string[], signing?: string | null, gossip: Carried[] = []) {
  const { outer, content: written } = contentOf(raw)
  const headers = await Promise.all(gossip.map(async (g) => `Autocrypt-Gossip: ${await gossipHeader(g.address, g.key)}\r\n`))
  const content = headers.length ? Buffer.concat([Buffer.from(headers.join(''), 'latin1'), written]) : written
  const encrypted = await openpgp.encrypt({
    message: await openpgp.createMessage({ binary: content }),
    encryptionKeys: await Promise.all(recipients.map((armoredKey) => openpgp.readKey({ armoredKey }))),
    ...(signing && { signingKeys: await openpgp.readPrivateKey({ armoredKey: signing }) }),
  })
  const boundary = boundaryOf('encrypted')
  return Buffer.from(
    [
      ...outer,
      `Content-Type: multipart/encrypted; protocol="application/pgp-encrypted";\r\n boundary="${boundary}"`,
      '',
      'This is an OpenPGP/MIME encrypted message (RFC 4880 and 3156)',
      `--${boundary}`,
      'Content-Type: application/pgp-encrypted',
      'Content-Description: PGP/MIME version identification',
      '',
      'Version: 1',
      '',
      `--${boundary}`,
      'Content-Type: application/octet-stream; name="encrypted.asc"',
      'Content-Description: OpenPGP encrypted message',
      'Content-Disposition: inline; filename="encrypted.asc"',
      '',
      crlf(encrypted).trimEnd(),
      `--${boundary}--`,
      '',
    ].join('\r\n'),
    'latin1',
  )
}
