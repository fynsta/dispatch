import { readData, writeData } from '../files.js'
import { onForget } from '../forget.js'
import { seal, unseal } from '../secrets.js'
import { t } from '../words.js'

// The accounts' own certificates and PGP keys, at most one of each per account, which their mail is signed and opened with.

// S/MIME certificates, as smime.js reads them from a .p12 file: { [account id]: { certificates: [base64 DER, its own first],
// addresses, name, issuer, expires, sign (whether new mail from it is signed), key: its private key, sealed as the passwords
// are; or, for a certificate whose key stays in the macOS Keychain, keychain: true and no key) } }.
const certificates = () => readData('smime.json', {})

/** What the account's certificate says, and whether its mail is signed, without the certificate and key; null without one. */
export function smimeInfo(id) {
  const saved = certificates()[id]
  if (!saved) return null
  const { certificates: _, key, ...info } = saved
  return { ...info, keychain: Boolean(saved.keychain) }
}

/** The account's certificates and private key, as smime.js signs and decrypts with them, or null. */
export function smimeIdentity(id) {
  const saved = certificates()[id]
  if (!saved) return null
  return {
    ...saved,
    certificates: saved.certificates.map((c) => Buffer.from(c, 'base64')),
    key: saved.key ? Buffer.from(unseal(saved.key), 'base64') : null,
  }
}

/** Every account's identity, which mail encrypted to any of them opens with. */
export const smimeIdentities = () => Object.keys(certificates()).map(smimeIdentity)

/** Keeps the identity, its key sealed here, or left in the Keychain where `key` is null. */
export function saveSmime(id, { certificates: certs, key, addresses, name, issuer, expires }) {
  const saved = { addresses, name, issuer, expires, sign: true, certificates: certs.map((c) => c.toString('base64')), ...(key ? { key: seal(key.toString('base64')) } : { keychain: true }) }
  writeData('smime.json', { ...certificates(), [id]: saved })
  return smimeInfo(id)
}

export function setSmimeSigning(id, sign) {
  const all = certificates()
  if (!all[id]) throw new Error(t('This account has no certificate.'))
  writeData('smime.json', { ...all, [id]: { ...all[id], sign: Boolean(sign) } })
  return smimeInfo(id)
}

export function removeSmime(id) {
  const { [id]: _, ...rest } = certificates()
  writeData('smime.json', rest)
}

// PGP keys, as pgp.js makes or reads them: { [account id]: { fingerprint, addresses, name, created, expires, sign (whether
// new mail from it is signed), publicKey: armoured, key: the private key, armoured and unlocked, sealed as the passwords are } }.
const pgpKeys = () => readData('pgp.json', {})

/**
 * What the account's PGP key says, and whether its mail is signed, as Settings shows it: without the private key, nor the
 * public one, which /api/accounts/:id/pgp/public gives; null without one.
 * @returns {import('../api/accounts.js').PgpKey | null}
 */
export function pgpInfo(id) {
  const saved = pgpKeys()[id]
  if (!saved) return null
  const { key, publicKey, ...info } = saved
  return info
}

/** The account's PGP key, with its private key unsealed, as pgp.js signs and decrypts with it, or null. */
export function pgpIdentity(id) {
  const saved = pgpKeys()[id]
  return saved ? { ...saved, key: unseal(saved.key) } : null
}

/** Every account's PGP key, which mail encrypted to any of them opens with. */
export const pgpIdentities = () => Object.keys(pgpKeys()).map(pgpIdentity)

export function savePgp(id, { fingerprint, addresses, name, created, expires, publicKey, key }) {
  const saved = { fingerprint, addresses, name, created, expires, sign: true, publicKey, key: seal(key) }
  writeData('pgp.json', { ...pgpKeys(), [id]: saved })
  // Just saved, it is there.
  return /** @type {import('../api/accounts.js').PgpKey} */ (pgpInfo(id))
}

export function setPgpSigning(id, sign) {
  const all = pgpKeys()
  if (!all[id]) throw new Error(t('This account has no PGP key.'))
  writeData('pgp.json', { ...all, [id]: { ...all[id], sign: Boolean(sign) } })
  return /** @type {import('../api/accounts.js').PgpKey} */ (pgpInfo(id))
}

export function removePgp(id) {
  const { [id]: _, ...rest } = pgpKeys()
  writeData('pgp.json', rest)
}

onForget((id) => (removeSmime(id), removePgp(id)))
