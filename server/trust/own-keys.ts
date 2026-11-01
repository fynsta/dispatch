import { readData, writeData } from '../files.ts'
import { onForget } from '../forget.ts'
import { seal, unseal } from '../secrets.ts'
import { t } from '../words.ts'

// The accounts' own certificates and PGP keys, at most one of each per account, which their mail is signed and opened with.

// S/MIME certificates, as smime.js reads them from a .p12 file: { [account id]: { certificates: [base64 DER, its own first],
// addresses, name, issuer, expires, sign (whether new mail from it is signed), key: its private key, sealed as the passwords
// are; or, for a certificate whose key stays in the macOS Keychain, keychain: true and no key) } }.
export type Certificate = import('../api/accounts.js').Certificate

export type PgpKey = import('../api/accounts.js').PgpKey

export type SavedCertificate = Certificate & { certificates: string[]; key?: string }

export type SmimeIdentity = Omit<SavedCertificate, 'certificates' | 'key'> & { certificates: Buffer[]; key: Buffer | null }

export type PgpIdentity = PgpKey & { publicKey: string; key: string }
const certificates = (): Record<string, SavedCertificate> => readData('smime.json', {})

/**
 * What the account's certificate says, and whether its mail is signed, without the certificate and key; null without one.
 */
export function smimeInfo(id: string): Certificate | null {
  const saved = certificates()[id]
  if (!saved) return null
  const { certificates: _, key, ...info } = saved
  return { ...info, keychain: Boolean(saved.keychain) }
}

/**
 * The account's certificates and private key, as smime.js signs and decrypts with them, or null.
 */
export function smimeIdentity(id: string): SmimeIdentity | null {
  const saved = certificates()[id]
  if (!saved) return null
  return {
    ...saved,
    certificates: saved.certificates.map((c) => Buffer.from(c, 'base64')),
    key: saved.key ? Buffer.from(unseal(saved.key), 'base64') : null,
  }
}

/** Every account's identity, which mail encrypted to any of them opens with. */
export const smimeIdentities = () => Object.keys(certificates()).flatMap((id) => smimeIdentity(id) ?? [])

/**
 * Keeps the identity, its key sealed here, or left in the Keychain where `key` is null.
 */
export function saveSmime(id: string, { certificates: certs, key, addresses, name, issuer, expires }: Omit<SmimeIdentity, 'sign' | 'keychain'>) {
  const saved = { addresses, name, issuer, expires, sign: true, certificates: certs.map((c) => c.toString('base64')), ...(key ? { key: seal(key.toString('base64')) } : { keychain: true }) }
  writeData('smime.json', { ...certificates(), [id]: saved })
  // Just saved, it is there.
  return (smimeInfo(id) as Certificate)
}

export function setSmimeSigning(id: string, sign: boolean) {
  const all = certificates()
  if (!all[id]) throw new Error(t('This account has no certificate.'))
  writeData('smime.json', { ...all, [id]: { ...all[id], sign: Boolean(sign) } })
  return (smimeInfo(id) as Certificate)
}

export function removeSmime(id: string) {
  const { [id]: _, ...rest } = certificates()
  writeData('smime.json', rest)
}

// PGP keys, as pgp.js makes or reads them: { [account id]: { fingerprint, addresses, name, created, expires, sign (whether
// new mail from it is signed), publicKey: armoured, key: the private key, armoured and unlocked, sealed as the passwords are } }.
const pgpKeys = (): Record<string, PgpIdentity> => readData('pgp.json', {})

/**
 * What the account's PGP key says, and whether its mail is signed, as Settings shows it: without the private key, nor the
 * public one, which /api/accounts/:id/pgp/public gives; null without one.
 */
export function pgpInfo(id: string): PgpKey | null {
  const saved = pgpKeys()[id]
  if (!saved) return null
  const { key, publicKey, ...info } = saved
  return info
}

/**
 * The account's PGP key, with its private key unsealed, as pgp.js signs and decrypts with it, or null.
 */
export function pgpIdentity(id: string): PgpIdentity | null {
  const saved = pgpKeys()[id]
  return saved ? { ...saved, key: unseal(saved.key) } : null
}

/** Every account's PGP key, which mail encrypted to any of them opens with. */
export const pgpIdentities = () => Object.keys(pgpKeys()).flatMap((id) => pgpIdentity(id) ?? [])

export function savePgp(id: string, { fingerprint, addresses, name, created, expires, publicKey, key }: Omit<PgpIdentity, 'sign'>) {
  const saved = { fingerprint, addresses, name, created, expires, sign: true, publicKey, key: seal(key) }
  writeData('pgp.json', { ...pgpKeys(), [id]: saved })
  // Just saved, it is there.
  return (pgpInfo(id) as PgpKey)
}

export function setPgpSigning(id: string, sign: boolean) {
  const all = pgpKeys()
  if (!all[id]) throw new Error(t('This account has no PGP key.'))
  writeData('pgp.json', { ...all, [id]: { ...all[id], sign: Boolean(sign) } })
  return (pgpInfo(id) as PgpKey)
}

export function removePgp(id: string) {
  const { [id]: _, ...rest } = pgpKeys()
  writeData('pgp.json', rest)
}

onForget((id: string) => (removeSmime(id), removePgp(id)))
