import { readData, writeData } from '../files.ts'
import { onForget } from '../forget.ts'
import { seal, unseal } from '../secrets.ts'
import { t } from '../words.ts'

// Each account's own S/MIME certificate and PGP key (at most one of each), used to sign its mail and to decrypt mail sent to it.

// smime.json maps account id to the certificate read from a .p12 file (see smime.ts): `certificates` (base64 DER, the
// account's own first), addresses, name, issuer, expires, `sign` (whether new mail is signed) and `key`, the private key
// sealed like passwords. A certificate whose key stays in the macOS Keychain has `keychain: true` and no key.
export type Certificate = import('../api/accounts.js').Certificate

export type PgpKey = import('../api/accounts.js').PgpKey

export type SavedCertificate = Certificate & { certificates: string[]; key?: string }

export type SmimeIdentity = Omit<SavedCertificate, 'certificates' | 'key'> & { certificates: Buffer[]; key: Buffer | null }

export type PgpIdentity = PgpKey & { publicKey: string; key: string }
const certificates = (): Record<string, SavedCertificate> => readData('smime.json', {})

/** The account's certificate details and signing setting, without the certificate itself or the key; null when it has none. */
export function smimeInfo(id: string): Certificate | null {
  const saved = certificates()[id]
  if (!saved) return null
  const { certificates: _, key, ...info } = saved
  return { ...info, keychain: Boolean(saved.keychain) }
}

/** The account's certificates and unsealed private key for smime.ts, or null. */
export function smimeIdentity(id: string): SmimeIdentity | null {
  const saved = certificates()[id]
  if (!saved) return null
  return {
    ...saved,
    certificates: saved.certificates.map((c) => Buffer.from(c, 'base64')),
    key: saved.key ? Buffer.from(unseal(saved.key), 'base64') : null,
  }
}

/** Every account's S/MIME identity, tried when decrypting mail. */
export const smimeIdentities = () => Object.keys(certificates()).flatMap((id) => smimeIdentity(id) ?? [])

/** Saves the identity with its key sealed, or with no key when `key` is null (it stays in the Keychain). */
export function saveSmime(id: string, { certificates: certs, key, addresses, name, issuer, expires }: Omit<SmimeIdentity, 'sign' | 'keychain'>) {
  const saved = { addresses, name, issuer, expires, sign: true, certificates: certs.map((c) => c.toString('base64')), ...(key ? { key: seal(key.toString('base64')) } : { keychain: true }) }
  writeData('smime.json', { ...certificates(), [id]: saved })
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

// pgp.json maps account id to a key made or read by pgp.ts: fingerprint, addresses, name, created, expires, `sign` (whether
// new mail is signed), `publicKey` (armored) and `key`, the unlocked armored private key sealed like passwords.
const pgpKeys = (): Record<string, PgpIdentity> => readData('pgp.json', {})

/** The account's PGP key details and signing setting as Settings shows them, without the private or public key (the public key is served by /api/accounts/:id/pgp/public); null when it has none. */
export function pgpInfo(id: string): PgpKey | null {
  const saved = pgpKeys()[id]
  if (!saved) return null
  const { key, publicKey, ...info } = saved
  return info
}

/** The account's PGP key with the private key unsealed, for pgp.ts, or null. */
export function pgpIdentity(id: string): PgpIdentity | null {
  const saved = pgpKeys()[id]
  return saved ? { ...saved, key: unseal(saved.key) } : null
}

/** Every account's PGP key, tried when decrypting mail. */
export const pgpIdentities = () => Object.keys(pgpKeys()).flatMap((id) => pgpIdentity(id) ?? [])

export function savePgp(id: string, { fingerprint, addresses, name, created, expires, publicKey, key }: Omit<PgpIdentity, 'sign'>) {
  const saved = { fingerprint, addresses, name, created, expires, sign: true, publicKey, key: seal(key) }
  writeData('pgp.json', { ...pgpKeys(), [id]: saved })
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
