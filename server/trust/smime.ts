import { execFile } from 'node:child_process'
import { constants, createDecipheriv, createHash, createPrivateKey, createPublicKey, privateDecrypt, randomBytes, X509Certificate } from 'node:crypto'
import type { KeyObject } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getCACertificates } from 'node:tls'
import { promisify } from 'node:util'
import * as asn1js from 'asn1js'
import forge from 'node-forge'
import type { Asn1 } from 'node-forge'
import addressparser from 'nodemailer/lib/addressparser'
import { parseHeaderValue } from 'nodemailer/lib/mime-funcs'
import * as pkijs from 'pkijs'
import type { Security } from '../api/trust.js'
import * as keychain from './keychain.ts'
import { contentOf, decoded, entity, signedParts, valueOf, withContent } from './mime.ts'
import { computer } from '../system.ts'
import { language, t } from '../words.ts'

/**
 * S/MIME: checking the signature of mail that comes signed, opening mail encrypted to a certificate the user has given
 * Dispatch, and signing what they send with it and encrypting it to the people it goes to.
 *
 * An identity is a certificate with its private key, as a .p12 file holds them: { certificates: [DER, leaf first],
 * key: PKCS#8 DER }; or a certificate whose key stays in the macOS Keychain, { certificates, key: null, keychain: true },
 * which signs and opens through keychain.js. Whether a signer's certificate is to be trusted is for macOS to say, as it does for Mail, with
 * the authorities of the user's own certificates trusted too: colleagues' certificates mostly come from the same one.
 */

pkijs.setEngine('node', new pkijs.CryptoEngine({ name: 'node', crypto }))

/** Signs with a private key that is in the Keychain, a stand-in `{ algorithm, certificate }`, and otherwise as the engine does. */
class KeychainEngine extends pkijs.CryptoEngine {
  async signWithPrivateKey(data: BufferSource, key: CryptoKey & { certificate?: Buffer }, parameters: pkijs.CryptoEngineSignWithPrivateKeyParams) {
    if (!key.certificate) return super.signWithPrivateKey(data, key, parameters)
    const hash = (parameters.algorithm as Algorithm & { hash: Algorithm }).hash.name.replace('-', '').toLowerCase()
    return arrayBuffer(await keychain.sign(key.certificate, Buffer.from((data as ArrayBuffer)), `${key.algorithm.name === 'ECDSA' ? 'ecdsa' : 'rsa'}-${hash}`))
  }
}
const keychainEngine = new KeychainEngine({ name: 'node', crypto })

const OID = {
  data: '1.2.840.113549.1.7.1',
  signedData: '1.2.840.113549.1.7.2',
  envelopedData: '1.2.840.113549.1.7.3',
  authEnvelopedData: '1.2.840.113549.1.9.16.1.23',
  contentType: '1.2.840.113549.1.9.3',
  messageDigest: '1.2.840.113549.1.9.4',
  signingTime: '1.2.840.113549.1.9.5',
  rsaEncryption: '1.2.840.113549.1.1.1',
  rsaesOaep: '1.2.840.113549.1.1.7',
}

const CIPHERS: Record<string, string | undefined> = {
  '2.16.840.1.101.3.4.1.2': 'aes-128-cbc',
  '2.16.840.1.101.3.4.1.22': 'aes-192-cbc',
  '2.16.840.1.101.3.4.1.42': 'aes-256-cbc',
  '1.2.840.113549.3.7': 'des-ede3-cbc',
}

const CURVES: Record<string, string | undefined> = { prime256v1: 'P-256', secp384r1: 'P-384', secp521r1: 'P-521' }

const HASHES: Record<string, string | undefined> = { '1.3.14.3.2.26': 'sha1', '2.16.840.1.101.3.4.2.1': 'sha256', '2.16.840.1.101.3.4.2.2': 'sha384', '2.16.840.1.101.3.4.2.3': 'sha512' }

const arrayBuffer = (buffer: Buffer) => (buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer)

/**
 * The addresses a certificate is for, from its subject alternative names and the email address in its subject.
 */
export function addressesOf(der: Buffer) {
  const cert = new X509Certificate(der)
  const fromNames = [...(cert.subjectAltName ?? '').matchAll(/email:([^,\s]+)/gi)].map((m) => m[1])
  const fromSubject = [...cert.subject.matchAll(/emailAddress=([^\n,]+)/gi)].map((m) => m[1])
  return [...new Set([...fromNames, ...fromSubject].map((a) => a.trim().toLowerCase()))]
}

const nameIn = (der: Buffer) => new X509Certificate(der).subject.match(/(?:^|\n)CN=([^\n]+)/)?.[1]?.trim() ?? null

const pem = (der: Buffer) => `-----BEGIN CERTIFICATE-----\n${(der.toString('base64').match(/.{1,64}/g) ?? []).join('\n')}\n-----END CERTIFICATE-----\n`

const trustedBefore: Map<string, boolean> = new Map()

/**
 * Whether the system trusts the certificate `chain` (DER, leaf first) for mail at the time `at`: with the authorities
 * it trusts, or else with those of the user's own certificates, `anchors`. On a Mac macOS says, as it would to Mail;
 * elsewhere `trustedByRoots` does. It fetches nothing from the network.
 */
export async function trusts(chain: Buffer[], at: Date, anchors: Buffer[] = []): Promise<boolean> {
  if (process.platform !== 'darwin') return trustedByRoots(chain, at, anchors)
  const key = `${chain.map((c) => createHash('sha256').update(c).digest('hex')).join()} ${at.toISOString().slice(0, 10)} ${anchors.length}`
  const before = trustedBefore.get(key)
  if (before !== undefined) return before
  const folder = await mkdtemp(join(tmpdir(), 'dispatch-smime-'))
  try {
    const files = async (prefix: string, list: Buffer[]) =>
      Promise.all(list.map(async (der, i) => {
        const path = join(folder, `${prefix}${i}.pem`)
        await writeFile(path, pem(der))
        return path
      }))
    const certs = (await files('c', chain)).flatMap((path) => ['-c', path])
    const date = ['-d', at.toISOString().slice(0, 19).replace('T', '-')]
    const run = (args: string[]) => promisify(execFile)('/usr/bin/security', ['verify-cert', '-p', 'smime', '-L', '-q', ...date, ...certs, ...args]).then(() => true, () => false)
    const trusted = (await run([])) || (anchors.length > 0 && (await run((await files('r', anchors)).flatMap((path) => ['-r', path]))))
    trustedBefore.set(key, trusted)
    return trusted
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
}

const certificate = (der: Buffer) => pkijs.Certificate.fromBER(arrayBuffer(der))
const derOf = (pem: string) => Buffer.from(pem.replace(/-----[^-]+-----|\s/g, ''), 'base64')

/**
 * The authorities Windows or Linux trusts, and those Node comes with, read once.
 */
let roots: pkijs.Certificate[] | undefined
function rootsHere() {
  if (roots) return roots
  const pems = (kind: 'system' | 'bundled') => {
    try {
      return getCACertificates(kind)
    } catch {
      return []
    }
  }
  roots = [...new Set([...pems('system'), ...pems('bundled')])].flatMap((pem) => {
    try {
      return [certificate(derOf(pem))]
    } catch {
      return []
    }
  })
  return roots
}

const EMAIL_PROTECTION = '1.3.6.1.5.5.7.3.4'
const ANY_USE = '2.5.29.37.0'

/**
 * Whether `chain` (DER, leaf first) leads to one of `trusted` (DER; else the system's authorities) or the user's own
 * `anchors` at the time `at`, every signature and date on the way good, and its leaf is for mail, as its extended key
 * usage says where it has one.
 */
export async function trustedByRoots(chain: Buffer[], at: Date, anchors: Buffer[] = [], trusted?: Buffer[]) {
  const uses = new X509Certificate(chain[0]).keyUsage
  if (uses && !uses.includes(EMAIL_PROTECTION) && !uses.includes(ANY_USE)) return false
  try {
    const engine = new pkijs.CertificateChainValidationEngine({
      trustedCerts: [...(trusted?.map(certificate) ?? rootsHere()), ...anchors.map(certificate)],
      // The engine takes the last for the leaf.
      certs: chain.map(certificate).reverse(),
      checkDate: at,
    })
    return (await engine.verify()).result === true
  } catch {
    return false
  }
}

const day = (date: Date) => date.toLocaleDateString(language() === 'de' ? 'de' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric' })

type Checked = { result: NonNullable<Security['signed']>; content?: Buffer; leaf?: Buffer }

/**
 * Checks the CMS signature `der` over `content`, or over the content it carries when that is not given, for mail from
 * `from`. Says who signed it, and what is wrong if anything is: { address, name, ok, problem }, and the signed content.
 */
async function checkSignature(der: Buffer, content: Buffer | null, from: string | undefined, anchors: Buffer[]): Promise<Checked> {
  let signed
  try {
    const info = pkijs.ContentInfo.fromBER(arrayBuffer(der))
    if (info.contentType !== OID.signedData) throw new Error('not signed data')
    signed = new pkijs.SignedData({ schema: info.content })
  } catch {
    return { result: { address: null, name: null, ok: false, problem: t('Its signature can’t be read.') } }
  }
  const carried = content ?? octets(signed.encapContentInfo.eContent)
  let verified: pkijs.SignedDataVerifyResult | undefined
  try {
    verified = await signed.verify({ signer: 0, data: content ? arrayBuffer(content) : undefined, extendedMode: true, checkChain: false })
  } catch (failure) {
    // pkijs throws a SignedDataVerifyError, which still says what it found.
    verified = (failure as pkijs.SignedDataVerifyError | undefined)
  }
  const signer = verified?.signerCertificate
  if (!verified || !signer) return { result: { address: null, name: null, ok: false, problem: t('It was signed with a certificate that isn’t in the message.') }, content: carried }
  const leaf = Buffer.from(signer.toSchema().toBER())
  const addresses = addressesOf(leaf)
  const result = { address: addresses[0] ?? null, name: nameIn(leaf), ok: false }
  const problem = (text: string) => ({ result: { ...result, problem: text }, content: carried })
  if (!verified.signatureVerified) return problem(t('It was changed after it was signed.'))
  const cert = new X509Certificate(leaf)
  const at = signingTime(signed.signerInfos[0]) ?? new Date()
  if (at > new Date(cert.validTo)) return problem(t('Its certificate had expired, on {day}.', { day: day(new Date(cert.validTo)) }))
  if (at < new Date(cert.validFrom)) return problem(t('Its certificate wasn’t valid yet when it was signed.'))
  if (from && !addresses.includes(from)) return problem(addresses[0] ? t('It was signed by {signer}, not by {from}.', { signer: addresses[0], from }) : t('It was signed by someone else, not by {from}.', { from }))
  const others = (signed.certificates ?? []).filter((c) => c instanceof pkijs.Certificate).map((c) => Buffer.from(c.toSchema().toBER())).filter((c) => !c.equals(leaf))
  if (!(await trusts([leaf, ...others], at, anchors))) return problem(computer(t('Its certificate isn’t from an authority this Mac trusts.')))
  return { result: { ...result, ok: true }, content: carried, leaf }
}

function signingTime(signerInfo: pkijs.SignerInfo | undefined): Date | null {
  const attribute = signerInfo?.signedAttrs?.attributes.find((a) => a.type === OID.signingTime)
  return attribute?.values[0]?.toDate?.() ?? null
}

/** An OCTET STRING as either copy of asn1js has it: pkijs brings its own beside the one Dispatch uses. */
type OctetString = { idBlock: { isConstructed: boolean }; valueBlock: { value?: unknown[]; valueHexView: Uint8Array } }

/**
 * The bytes of an OCTET STRING, which BER may split into pieces.
 */
function octets(value: OctetString | undefined): Buffer {
  if (!value) return Buffer.alloc(0)
  if (value.idBlock.isConstructed) return Buffer.concat((value.valueBlock.value as OctetString[]).map((piece) => octets(piece)))
  return Buffer.from(value.valueBlock.valueHexView)
}

const isOurs = (recipient: pkijs.KeyTransRecipientInfo, cert: pkijs.Certificate) => {
  const id = recipient.rid
  if (id instanceof pkijs.IssuerAndSerialNumber) return cert.issuer.isEqual(id.issuer) && cert.serialNumber.isEqual(id.serialNumber)
  const keyId = cert.extensions?.find((e) => e.extnID === '2.5.29.14')
  return Boolean(keyId) && octets(asn1js.fromBER((keyId as pkijs.Extension).extnValue.valueBlock.valueHexView).result as OctetString).equals(octets(id))
}

/** A certificate with its private key, as a .p12 file holds them, or one whose key stays in the Keychain. */
export type Identity = { certificates: Buffer[]; key: Buffer | null }

/**
 * The content of the CMS EnvelopedData `der`, opened with whichever of `keys` it was encrypted for, or why it can't be.
 */
async function decrypt(der: Buffer, keys: Identity[]): Promise<{ content?: Buffer; problem?: string }> {
  const info = pkijs.ContentInfo.fromBER(arrayBuffer(der))
  if (info.contentType === OID.authEnvelopedData) return { problem: t('It is encrypted in a way Dispatch can’t open yet.') }
  const enveloped = new pkijs.EnvelopedData({ schema: info.content })
  for (const { certificates, key } of keys) {
    const cert = pkijs.Certificate.fromBER(arrayBuffer(certificates[0]))
    const recipient = (enveloped.recipientInfos.find((r) => r.variant === 1 && isOurs(r.value as pkijs.KeyTransRecipientInfo, cert))?.value as pkijs.KeyTransRecipientInfo | undefined)
    if (!recipient) continue
    const wrapped = Buffer.from(recipient.encryptedKey.valueBlock.valueHexView)
    const algorithm = recipient.keyEncryptionAlgorithm.algorithmId
    let secret: Buffer
    if (!key) {
      // The key is in the Keychain, which opens what was wrapped with it.
      let how: string
      if (algorithm === OID.rsaEncryption) how = 'pkcs1'
      else if (algorithm === OID.rsaesOaep) {
        const params = recipient.keyEncryptionAlgorithm.algorithmParams
        how = `oaep-${params ? HASHES[new pkijs.RSAESOAEPParams({ schema: params }).hashAlgorithm.algorithmId] : 'sha1'}`
      } else return { problem: t('It is encrypted in a way Dispatch can’t open yet.') }
      try {
        secret = await keychain.decrypt(certificates[0], wrapped, how)
      } catch (error) {
        return { problem: (error as Error & { keychain?: string }).keychain ? (error as Error).message : t('It couldn’t be decrypted.') }
      }
    } else if (algorithm === OID.rsaEncryption) {
      // Node refuses PKCS #1 v1.5 decryption, which nearly all mail apps encrypt keys with, where its OpenSSL is old.
      const privateKey = forge.pki.privateKeyFromAsn1(forge.asn1.fromDer(forge.util.createBuffer(key.toString('binary'))))
      secret = Buffer.from(privateKey.decrypt(wrapped.toString('binary'), 'RSAES-PKCS1-V1_5'), 'binary')
    } else if (algorithm === OID.rsaesOaep) {
      const params = recipient.keyEncryptionAlgorithm.algorithmParams
      const hash = params ? HASHES[new pkijs.RSAESOAEPParams({ schema: params }).hashAlgorithm.algorithmId] : 'sha1'
      secret = privateDecrypt({ key: createPrivateKey({ key, format: 'der', type: 'pkcs8' }), padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: hash }, wrapped)
    } else return { problem: t('It is encrypted in a way Dispatch can’t open yet.') }
    const content = enveloped.encryptedContentInfo
    const cipher = CIPHERS[content.contentEncryptionAlgorithm.algorithmId]
    if (!cipher) return { problem: t('It is encrypted in a way Dispatch can’t open yet.') }
    const iv = octets(content.contentEncryptionAlgorithm.algorithmParams)
    const decipher = createDecipheriv(cipher, secret, iv)
    return { content: Buffer.concat([decipher.update(Buffer.from(content.getEncryptedContent())), decipher.final()]) }
  }
  return { problem: keys.length ? t('It was encrypted for a certificate that isn’t in Dispatch.') : t('It was encrypted for a certificate, which Dispatch doesn’t have: add yours in Settings → Advanced.') }
}

/**
 * Opens the S/MIME layers of the message `source`: checks a signature, and decrypts with `keys`, the user's identities.
 * Returns the message as it reads inside them, with the outer headers, and what was found: `security` is null for mail
 * neither signed nor encrypted, else { signed?: { address, name, ok, problem? }, encrypted?: { ok, problem? } }; `signer`
 * the certificate (DER) of a signature that holds, which mail to its signer can be encrypted with.
 */
export async function open(source: Buffer, { keys = [], anchors = [] }: { keys?: Identity[]; anchors?: Buffer[] } = {}) {
  let raw = source
  const security: Security = {}
  let signer: Buffer | null = null
  for (let layer = 0; layer < 4; layer++) {
    const { headers, body } = entity(raw)
    const type = parseHeaderValue(valueOf(headers, 'content-type') || 'text/plain')
    const kind = type.value.toLowerCase()
    const from = addressparser(valueOf(headers, 'from'), { flatten: true })[0]?.address?.toLowerCase()
    if (kind === 'multipart/signed' && /pkcs7-signature/i.test(type.params.protocol ?? '')) {
      const parts = type.params.boundary && signedParts(body, type.params.boundary)
      if (!parts) break
      const signature = entity(parts.signature)
      const { result, leaf } = await checkSignature(decoded(signature.headers, signature.body), parts.content, from, anchors)
      if (!security.signed) [security.signed, signer] = [result, leaf ?? null]
      raw = withContent(headers, parts.content)
    } else if (/^application\/(x-)?pkcs7-mime$/.test(kind)) {
      const der = decoded(headers, body)
      let contentType: string
      try {
        contentType = pkijs.ContentInfo.fromBER(arrayBuffer(der)).contentType
      } catch {
        break
      }
      if (contentType === OID.signedData) {
        const { result, content, leaf } = await checkSignature(der, null, from, anchors)
        if (!security.signed) [security.signed, signer] = [result, leaf ?? null]
        if (!content?.length) break
        raw = withContent(headers, content)
      } else {
        if (security.encrypted) break
        let opened: { content?: Buffer; problem?: string }
        try {
          opened = await decrypt(der, keys)
        } catch {
          opened = { problem: t('It couldn’t be decrypted.') }
        }
        security.encrypted = opened.content ? { ok: true } : { ok: false, problem: opened.problem }
        if (!opened.content) break
        raw = withContent(headers, opened.content)
      }
    } else break
  }
  return { source: raw, security: Object.keys(security).length ? security : null, signer }
}

/**
 * Signs the message `raw`, as MailComposer builds it, with `identity`: its content goes, as it is, into the first part
 * of a multipart/signed, with the signature as the second, and its other headers stay outside.
 */
export async function sign(raw: Buffer | string, { certificates, key }: Identity) {
  // MailComposer ends some lines with LF alone, which every server turns into CRLF: signed so, the signature would break.
  const { outer: headers, content } = contentOf(raw)
  const leaf = pkijs.Certificate.fromBER(arrayBuffer(certificates[0]))
  const attribute = (type: string, value: asn1js.BaseBlock) => new pkijs.Attribute({ type, values: [value] })
  const signed = new pkijs.SignedData({
    version: 1,
    encapContentInfo: new pkijs.EncapsulatedContentInfo({ eContentType: OID.data }),
    signerInfos: [
      new pkijs.SignerInfo({
        version: 1,
        sid: new pkijs.IssuerAndSerialNumber({ issuer: leaf.issuer, serialNumber: leaf.serialNumber }),
        signedAttrs: new pkijs.SignedAndUnsignedAttributes({
          type: 0,
          attributes: [
            attribute(OID.contentType, new asn1js.ObjectIdentifier({ value: OID.data })),
            attribute(OID.signingTime, new asn1js.UTCTime({ valueDate: new Date() })),
            attribute(OID.messageDigest, new asn1js.OctetString({ valueHex: arrayBuffer(createHash('sha256').update(content).digest()) })),
          ],
        }),
      }),
    ],
    certificates: certificates.map((der) => pkijs.Certificate.fromBER(arrayBuffer(der))),
  })
  const publicKey = new X509Certificate(certificates[0]).publicKey
  const algorithm = publicKey.asymmetricKeyType === 'ec'
    ? { name: 'ECDSA', namedCurve: CURVES[publicKey.asymmetricKeyDetails!.namedCurve!] }
    : { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
  // A key in the Keychain stays there, and signs through keychain.js.
  const privateKey = key ? await crypto.subtle.importKey('pkcs8', arrayBuffer(key), algorithm, false, ['sign']) : { algorithm: { ...algorithm, ...(algorithm.hash && { hash: { name: algorithm.hash } }) }, certificate: certificates[0] }
  await signed.sign((privateKey as CryptoKey), 0, 'SHA-256', arrayBuffer(content), key ? undefined : keychainEngine)
  const der = Buffer.from(new pkijs.ContentInfo({ contentType: OID.signedData, content: signed.toSchema(true) }).toSchema().toBER())
  const boundary = `----=_smime_${randomBytes(12).toString('hex')}`
  const outer = [
    ...headers,
    `Content-Type: multipart/signed; protocol="application/pkcs7-signature"; micalg=sha-256;\r\n boundary="${boundary}"`,
  ]
  return Buffer.concat([
    Buffer.from(`${outer.join('\r\n')}\r\n\r\nThis is a signed message.\r\n\r\n--${boundary}\r\n`, 'latin1'),
    content,
    Buffer.from(
      [
        `\r\n--${boundary}`,
        'Content-Type: application/pkcs7-signature; name="smime.p7s"',
        'Content-Transfer-Encoding: base64',
        'Content-Disposition: attachment; filename="smime.p7s"',
        'Content-Description: S/MIME Cryptographic Signature',
        '',
        der.toString('base64').match(/.{1,76}/g)!.join('\r\n'),
        `--${boundary}--`,
        '',
      ].join('\r\n'),
    ),
  ])
}

/**
 * Why mail can't be encrypted to the certificate `der` (DER) now, as what follows "The certificate", or null when it can:
 * it must be valid today, for mail, and have an RSA key, the kind nearly every mail app reads and Dispatch encrypts to.
 */
export function unusable(der: Buffer, at = new Date()) {
  let cert: X509Certificate
  try {
    cert = new X509Certificate(der)
  } catch {
    return t('can’t be read')
  }
  if (at > new Date(cert.validTo)) return t('expired on {day}', { day: day(new Date(cert.validTo)) })
  if (at < new Date(cert.validFrom)) return t('isn’t valid yet')
  if (cert.publicKey.asymmetricKeyType !== 'rsa') return t('has a kind of key Dispatch can’t encrypt to yet')
  if (cert.keyUsage && !cert.keyUsage.includes('1.3.6.1.5.5.7.3.4') && !cert.keyUsage.includes('2.5.29.37.0')) return t('isn’t for mail')
  return null
}

/**
 * Encrypts the message `raw` (as MailComposer builds it, or as `sign` signed it) to each of the certificates `recipients`
 * (DER): its content goes, as it is, into an enveloped-data part, with AES-256 and the key for each recipient wrapped with
 * RSA as every mail app reads it, and its other headers, the subject among them, stay outside.
 */
export function encrypt(raw: Buffer | string, recipients: Buffer[]) {
  const { outer, content } = contentOf(raw)
  const p7 = forge.pkcs7.createEnvelopedData()
  for (const der of recipients) p7.addRecipient(forge.pki.certificateFromAsn1(forge.asn1.fromDer(forge.util.createBuffer(der.toString('binary')))))
  p7.content = forge.util.createBuffer(content.toString('binary'))
  p7.encrypt(undefined, forge.pki.oids['aes256-CBC'])
  const der = Buffer.from(forge.asn1.toDer(p7.toAsn1()).getBytes(), 'binary')
  return Buffer.from(
    [
      ...outer,
      'Content-Type: application/pkcs7-mime; smime-type=enveloped-data; name="smime.p7m"',
      'Content-Transfer-Encoding: base64',
      'Content-Disposition: attachment; filename="smime.p7m"',
      'Content-Description: S/MIME Encrypted Message',
      '',
      der.toString('base64').match(/.{1,76}/g)!.join('\r\n'),
      '',
    ].join('\r\n'),
    'latin1',
  )
}

/**
 * The identity in the .p12 file `p12`, opened with `password`: its certificates (DER, the one for its key first), its
 * key (PKCS#8 DER), and what the certificate says: the addresses it is for, the name in it and when it expires.
 */
export function readIdentity(p12: Buffer, password?: string | null) {
  let pfx: ReturnType<typeof forge.pkcs12.pkcs12FromAsn1>
  try {
    pfx = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(forge.util.createBuffer(p12.toString('binary'))), false, password ?? '')
  } catch (error) {
    throw new Error(/password|MAC|Invalid/i.test((error as Error).message) ? t('That password doesn’t open this file.') : t('This isn’t a certificate file Dispatch can read.'))
  }
  const der = (asn1: Asn1) => Buffer.from(forge.asn1.toDer(asn1).getBytes(), 'binary')
  const bags = (type: string) => pfx.getBags({ bagType: type })[type] ?? []
  const keyBag = [...bags(forge.pki.oids.pkcs8ShroudedKeyBag), ...bags(forge.pki.oids.keyBag)][0]
  if (!keyBag) throw new Error(t('This file has a certificate but not its private key.'))
  const key = keyBag.key ? der(forge.pki.wrapRsaPrivateKey(forge.pki.privateKeyToAsn1(keyBag.key))) : der(keyBag.asn1)
  const certs = bags(forge.pki.oids.certBag).map((bag) => (bag.cert ? der(forge.pki.certificateToAsn1(bag.cert)) : der(bag.asn1)))
  const spki = (k: KeyObject) => k.export({ type: 'spki', format: 'der' })
  const ownKey = spki(createPublicKey(createPrivateKey({ key, format: 'der', type: 'pkcs8' })))
  const leaf = certs.find((c) => spki(new X509Certificate(c).publicKey).equals(ownKey))
  if (!leaf) throw new Error(t('This file’s private key doesn’t belong to any certificate in it.'))
  return { certificates: [leaf, ...certs.filter((c) => !c.equals(leaf))], key, ...describe(leaf) }
}

/** What the certificate `der` says: the addresses it is for, the name in it, who issued it and when it expires. */
export function describe(der: Buffer) {
  const cert = new X509Certificate(der)
  return {
    addresses: addressesOf(der),
    name: nameIn(der),
    issuer: cert.issuer.match(/(?:^|\n)(?:O|CN)=([^\n]+)/)?.[1]?.trim() ?? null,
    expires: new Date(cert.validTo).toISOString(),
  }
}

/** The certificates of `others` (DER) that lead from `leaf` up to a self-signed authority, which ends the chain, nearest first, as a .p12 file holds them. */
export function chainFrom(leaf: Buffer, others: Buffer[]) {
  const chain: Buffer[] = []
  let current = new X509Certificate(leaf)
  const parsed = others.map((der) => ({ der, cert: new X509Certificate(der) }))
  for (let i = 0; i < 6; i++) {
    const next = parsed.find((p) => current.checkIssued(p.cert) && current.verify(p.cert.publicKey) && !p.cert.raw.equals(current.raw))
    if (!next) break
    chain.push(next.der)
    if (next.cert.checkIssued(next.cert)) break
    current = next.cert
  }
  return chain
}

/** Why an identity in the Keychain with the certificate `der` can't sign or open mail now, in a sentence; null when it can. */
export function keychainProblem(der: Buffer, at = new Date()) {
  let cert: X509Certificate
  try {
    cert = new X509Certificate(der)
  } catch {
    return t('can’t be read')
  }
  if (!addressesOf(der).length) return t('isn’t for an email address')
  if (at > new Date(cert.validTo)) return t('expired on {day}', { day: day(new Date(cert.validTo)) })
  if (at < new Date(cert.validFrom)) return t('isn’t valid yet')
  if (cert.keyUsage && !cert.keyUsage.includes(EMAIL_PROTECTION) && !cert.keyUsage.includes(ANY_USE)) return t('isn’t for mail')
  return null
}
