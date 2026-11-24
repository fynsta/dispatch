import { readData, writeData } from '../files.ts'
import { onForget } from '../forget.ts'
import { seal, unseal } from '../secrets.ts'
import { t } from '../text/words.ts'
import type { Certificate, PgpKey } from '../api/accounts.js'

export type SavedCertificate = Certificate & { certificates: string[]; key?: string }

export type SmimeIdentity = Omit<SavedCertificate, 'certificates' | 'key'> & { certificates: Buffer[]; key: Buffer | null }

export type PgpIdentity = PgpKey & { publicKey: string; key: string }
const certificates = (): Record<string, SavedCertificate> => readData('smime.json', {})

export function smimeInfo(id: string): Certificate | null {
  const saved = certificates()[id]
  if (!saved) return null
  const { certificates: _, key, ...info } = saved
  return { ...info, keychain: Boolean(saved.keychain) }
}

export function smimeIdentity(id: string): SmimeIdentity | null {
  const saved = certificates()[id]
  if (!saved) return null
  return {
    ...saved,
    certificates: saved.certificates.map((c) => Buffer.from(c, 'base64')),
    key: saved.key ? Buffer.from(unseal(saved.key), 'base64') : null,
  }
}

export const smimeIdentities = () => Object.keys(certificates()).flatMap((id) => smimeIdentity(id) ?? [])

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

const pgpKeys = (): Record<string, PgpIdentity> => readData('pgp.json', {})

export function pgpInfo(id: string): PgpKey | null {
  const saved = pgpKeys()[id]
  if (!saved) return null
  const { key, publicKey, ...info } = saved
  return info
}

export function pgpIdentity(id: string): PgpIdentity | null {
  const saved = pgpKeys()[id]
  return saved ? { ...saved, key: unseal(saved.key) } : null
}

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
