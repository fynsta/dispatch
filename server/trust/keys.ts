import { createHash, X509Certificate } from 'node:crypto'
import { readData, writeData } from '../files.ts'
import { expiring } from '../expiring.ts'
import * as log from '../log.ts'
import { fetchPublic } from '../net/public-only.ts'
import { followed } from '../net/http.ts'
import { readPublicKey, readPublicKeys, unusable as unusableKey } from './pgp.ts'
import { addressesOf, unusable } from './smime.ts'
import * as keychain from './keychain.ts'
import { locale, t } from '../text/words.ts'
import { joined } from '../text/i18n.ts'
import { domainOf, localOf } from '../text/addresses.ts'
import type { Attachment } from 'mailparser'

export type KeyFrom = 'mail' | 'attachment' | 'gossip' | 'directory' | 'keys.openpgp.org'

export type PeopleKeys = { smime: Record<string, string[]>; pgp: Record<string, { key: string; from: KeyFrom; at: string }> }

export const peopleKeys = (): PeopleKeys => ({ smime: {}, pgp: {}, ...readData('keys.json', {}) })
const savePeopleKeys = (keys: PeopleKeys) => writeData('keys.json', keys)

const KEPT = 3

export function learn(der: Buffer) {
  const keys = peopleKeys()
  const encoded = der.toString('base64')
  const smime = { ...keys.smime }
  let changed = false
  for (const address of addressesOf(der)) {
    const known = smime[address] ?? []
    if (known.includes(encoded)) continue
    smime[address] = [...known, encoded].slice(-KEPT)
    changed = true
  }
  if (changed) savePeopleKeys({ ...keys, smime })
}

export async function learnKey(address: string, key: string, from: KeyFrom = 'mail') {
  const known = peopleKeys().pgp[address]
  if (known && known.from !== 'gossip' && (known.key === key || !(await unusableKey(known.key)))) return
  savePgp(address, key, from)
}

export async function learnGossip(address: string, key: string) {
  const known = peopleKeys().pgp[address]
  if ((known && !(await unusableKey(known.key))) || (await unusableKey(key))) return
  savePgp(address, key, 'gossip')
}

const KEY_FILE = /\.(asc|gpg|pgp)$/i
const KEY_FILE_MAX = 256 * 1024

export async function learnKeyFiles(address: string | undefined, attachments: Attachment[] | undefined) {
  if (!address) return
  for (const file of attachments ?? []) {
    if (!(KEY_FILE.test(file.filename ?? '') || /^application\/pgp-keys/i.test(file.contentType ?? '')) || !file.content?.length || file.content.length > KEY_FILE_MAX) continue
    const armoured = file.content.subarray(0, 40).toString('latin1').includes('-----BEGIN')
    const read = await readPublicKey(armoured ? file.content.toString('utf8') : file.content)
    if (read?.addresses.includes(address)) return learnKey(address, read.key, 'attachment')
  }
}

function savePgp(address: string, key: string, from: KeyFrom) {
  const keys = peopleKeys()
  savePeopleKeys({ ...keys, pgp: { ...keys.pgp, [address]: { key, from, at: new Date().toISOString() } } })
}

export const keysOf = (address: string) => ([peopleKeys().pgp[address]?.key].filter(Boolean) as string[])

const keychainCache = expiring<'all', Buffer[]>(60_000)

async function inKeychain(): Promise<Buffer[]> {
  if (!keychain.available()) return []
  const cached = keychainCache.get('all')
  if (cached) return cached
  const certificates = await keychain.certificates().catch(() => [])
  keychainCache.set('all', certificates)
  return certificates
}

type Reach = { problem?: string | null; certificate?: Buffer; key?: string }
type Found = Reach & { address: string }
type Way = { method: 'smime' | 'pgp'; noun: string; find: (address: string) => Promise<Reach>; pick: (f: Found) => Buffer | string | undefined }
type Tried = Way & { found: Found[]; missing: Found[] }

export async function certificateFor(address: string): Promise<Reach> {
  const known = (peopleKeys().smime[address] ?? []).map((c) => Buffer.from(c, 'base64'))
  const all = [...known, ...(await inKeychain())].filter((der) => addressesOf(der).includes(address))
  if (!all.length) return { problem: null }
  const usable = all.filter((der) => !unusable(der))
  if (!usable.length) return { problem: unusable((all.at(-1) as Buffer)) }
  return { certificate: usable.sort((a, b) => Date.parse(new X509Certificate(a).validTo) - Date.parse(new X509Certificate(b).validTo)).at(-1) }
}

async function keyFor(address: string): Promise<Reach> {
  const known = peopleKeys().pgp[address]
  if (!known) return { problem: null }
  const problem = await unusableKey(known.key)
  return problem ? { problem } : { key: known.key }
}

const listed = (items: string[]) => joined(items, locale())

export async function encryptionTo(addresses: string[], { smime = true, pgp = false } = {}) {
  const unique = [...new Set(addresses.map((a) => a.toLowerCase()))]
  const ways: Way[] = []
  if (smime) ways.push({ method: 'smime', noun: 'certificate', find: certificateFor, pick: (f) => f.certificate })
  if (pgp) ways.push({ method: 'pgp', noun: 'PGP key', find: keyFor, pick: (f) => f.key })
  const tried: Tried[] = await Promise.all(
    ways.map(async (way) => {
      const found = await Promise.all(unique.map(async (address) => ({ address, ...(await way.find(address)) })))
      return { ...way, found: found.filter(way.pick), missing: found.filter((f) => !way.pick(f)) }
    }),
  )
  const best = tried.find((way) => !way.missing.length) ?? [...tried].sort((a, b) => a.missing.length - b.missing.length)[0]
  if (!best) return { method: null, keys: [], found: [], missing: unique, problem: t('There is no certificate or PGP key to encrypt with.') }
  if (best.missing.length) log.info('keys: cannot encrypt', { method: best.method, recipients: unique.length, missing: best.missing.length })
  return { method: best.method, keys: best.found.map(best.pick), found: best.found.map((f) => ({ address: f.address, key: best.pick(f) })), missing: best.missing.map((m) => m.address), problem: problemOf(best, tried) }
}

function problemOf(best: Tried, tried: Tried[]) {
  if (!best.missing.length) return null
  const reachedOtherwise = (address: string) => tried.some((way) => way !== best && way.found.some((f) => f.address === address))
  const unknown = best.missing.filter((m) => !m.problem && !reachedOtherwise(m.address)).map((m) => m.address)
  const people = listed(unknown)
  const none =
    tried.length > 1
      ? t('Dispatch has no certificate or PGP key for {people}: it keeps the ones their mail comes with, and can look for theirs.', { people })
      : best.method === 'pgp'
        ? t('Dispatch has no PGP key for {people}: it keeps the ones their mail comes with, and can look for theirs.', { people })
        : t('Dispatch has no certificate for {people}: it keeps the one signed mail from them comes with.', { people })
  const elsewhere = best.missing.filter((m) => reachedOtherwise(m.address)).map((m) => m.address)
  const other = { people: listed(elsewhere) }
  const onlyOther =
    tried.find((w) => w !== best)?.method === 'pgp'
      ? elsewhere.length > 1
        ? t('It can’t be encrypted the same way to everyone: {people} have only a PGP key.', other)
        : t('It can’t be encrypted the same way to everyone: {people} has only a PGP key.', other)
      : elsewhere.length > 1
        ? t('It can’t be encrypted the same way to everyone: {people} have only a certificate.', other)
        : t('It can’t be encrypted the same way to everyone: {people} has only a certificate.', other)
  return [
    unknown.length && none,
    ...best.missing
      .filter((m) => m.problem && !reachedOtherwise(m.address))
      .map((m) =>
        best.method === 'pgp'
          ? t('The PGP key for {address} {problem}.', { address: m.address, problem: m.problem })
          : t('The certificate for {address} {problem}.', { address: m.address, problem: m.problem }),
      ),
    elsewhere.length && onlyOther,
  ]
    .filter(Boolean)
    .join(' ')
}

const ZBASE32 = 'ybndrfg8ejkmcpqxot1uwisza345h769'

function zbase32(bytes: Buffer) {
  let bits = ''
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0')
  return (bits.match(/.{1,5}/g) ?? []).map((chunk) => ZBASE32[parseInt(chunk.padEnd(5, '0'), 2)]).join('')
}

export function directoryUrls(address: string) {
  const [local, domain] = [localOf(address), domainOf(address)]
  const hash = zbase32(createHash('sha1').update(local.toLowerCase()).digest())
  const query = `?l=${encodeURIComponent(local)}`
  return [`https://openpgpkey.${domain}/.well-known/openpgpkey/${domain}/hu/${hash}${query}`, `https://${domain}/.well-known/openpgpkey/hu/${hash}${query}`]
}

async function fetched(url: string) {
  const response = (await followed(url, 4, (address) => fetchPublic(address, { signal: AbortSignal.timeout(8000) })).catch(() => null))?.res
  return response?.ok ? Buffer.from(await response.arrayBuffer()) : null
}

async function lookUp(address: string) {
  for (const url of directoryUrls(address)) {
    const bytes = await fetched(url)
    const key = bytes && (await readPublicKeys(bytes)).find((k) => k.addresses.includes(address))
    if (key) return savePgp(address, key.key, 'directory'), true
  }
  const armored = await fetched(`https://keys.openpgp.org/vks/v1/by-email/${encodeURIComponent(address)}`)
  const key = armored && (await readPublicKey(armored.toString('utf8')))
  if (key?.addresses.includes(address)) return savePgp(address, key.key, 'keys.openpgp.org'), true
  return false
}

export async function lookUpKeys(addresses: string[]) {
  const unique = [...new Set(addresses.map((a) => a.toLowerCase()))].slice(0, 20)
  const found = await Promise.all(unique.map((a) => lookUp(a).catch(() => false)))
  log.info('keys: looked up', { asked: unique.length, found: found.filter(Boolean).length })
  return unique.filter((_, i) => found[i])
}
