import { execFile } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { promisify } from 'node:util'
import { readData, writeData } from '../files.ts'
import * as log from '../log.ts'
import { fetchPublic } from '../net/public-only.ts'
import { readPublicKey, readPublicKeys, unusable as unusableKey } from './pgp.ts'
import { addressesOf, unusable } from './smime.ts'
import { t } from '../text/words.ts'
import type { Attachment } from 'mailparser'

/**
 * Other people's certificates and PGP keys, used to encrypt mail to them.
 *
 * Certificates come from signed mail whose signature verified, and from the macOS Keychain (where Apple Mail keeps the
 * ones it has seen). A PGP key comes from the Autocrypt header of mail from its address, or is looked up on request in
 * the Web Key Directory of the address's domain and then at keys.openpgp.org, which only serves keys whose address was
 * confirmed. The first key seen for an address is kept, since mail can claim any sender: a later one replaces it only
 * once the kept one no longer works, while an explicit lookup always replaces it. The same applies to a key attached as
 * `.asc`. A key that a sender of mail encrypted to several people reports for another recipient (Autocrypt-Gossip header)
 * is kept only where nothing better is known, and a key from that person's own mail replaces it.
 *
 * Stored as { smime: { [address]: [base64 DER, newest last] }, pgp: { [address]: { key: armored, from: KeyFrom, at } } }.
 */

export type KeyFrom = 'mail' | 'attachment' | 'gossip' | 'directory' | 'keys.openpgp.org'

export type PeopleKeys = { smime: Record<string, string[]>; pgp: Record<string, { key: string; from: KeyFrom; at: string }> }

export const peopleKeys = (): PeopleKeys => ({ smime: {}, pgp: {}, ...readData('keys.json', {}) })
const savePeopleKeys = (keys: PeopleKeys) => writeData('keys.json', keys)

const KEPT = 3

/** Stores the DER certificate of a verified signature for each address it covers (the newest KEPT per address). */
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

/** Stores the armored PGP key that mail from `address` carried (Autocrypt header, or an attached file with `from` 'attachment'). Keeps an existing working key, except one that came as gossip. */
export async function learnKey(address: string, key: string, from: KeyFrom = 'mail') {
  const known = peopleKeys().pgp[address]
  if (known && known.from !== 'gossip' && (known.key === key || !(await unusableKey(known.key)))) return
  savePgp(address, key, from)
}

/** Stores the armored PGP key reported for `address` in an Autocrypt-Gossip header, unless a working key is already kept. */
export async function learnGossip(address: string, key: string) {
  const known = peopleKeys().pgp[address]
  if ((known && !(await unusableKey(known.key))) || (await unusableKey(key))) return
  savePgp(address, key, 'gossip')
}

const KEY_FILE = /\.(asc|gpg|pgp)$/i
const KEY_FILE_MAX = 256 * 1024

/** Stores a PGP key attached to mail from `address` (.asc/.gpg/.pgp) when the key is for that address. */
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

/** The armored PGP keys kept for `address`, for verifying its signatures. */
export const keysOf = (address: string) => ([peopleKeys().pgp[address]?.key].filter(Boolean) as string[])

const pems = (text: string) => [...text.matchAll(/-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/g)].map((m) => Buffer.from(m[1].replace(/\s/g, ''), 'base64'))

// Keychain answers are cached for a minute because the composer asks repeatedly while recipients are typed.
const keychainCache: Map<string, { at: number; certificates: Buffer[] }> = new Map()

/** The Keychain's certificates for `address`. Reading certificates needs no permission prompt. */
async function keychain(address: string): Promise<Buffer[]> {
  if (process.platform !== 'darwin') return []
  const cached = keychainCache.get(address)
  if (cached && Date.now() - cached.at < 60_000) return cached.certificates
  const certificates = await promisify(execFile)('/usr/bin/security', ['find-certificate', '-a', '-p', '-e', address]).then(
    ({ stdout }) => pems(stdout),
    // `security` exits with 44 when nothing matches.
    () => [],
  )
  keychainCache.set(address, { at: Date.now(), certificates })
  return certificates
}

/** What to encrypt to an address with: a certificate (DER) or an armored key; else `problem` says why there is none (null when nothing is known about the address). */
type Reach = { problem?: string | null; certificate?: Buffer; key?: string }
type Found = Reach & { address: string }
type Way = { method: 'smime' | 'pgp'; noun: string; find: (address: string) => Promise<Reach>; pick: (f: Found) => Buffer | string | undefined }
type Tried = Way & { found: Found[]; missing: Found[] }

/** The usable certificate for `address` that expires last; else why there is none. */
export async function certificateFor(address: string): Promise<Reach> {
  const known = (peopleKeys().smime[address] ?? []).map((c) => Buffer.from(c, 'base64'))
  const all = [...known, ...(await keychain(address))].filter((der) => addressesOf(der).includes(address))
  if (!all.length) return { problem: null }
  const usable = all.filter((der) => !unusable(der))
  if (!usable.length) return { problem: unusable((all.at(-1) as Buffer)) }
  return { certificate: usable.sort((a, b) => Date.parse(new X509Certificate(a).validTo) - Date.parse(new X509Certificate(b).validTo)).at(-1) }
}

/** The kept PGP key for `address`; else why there is none. */
async function keyFor(address: string): Promise<Reach> {
  const known = peopleKeys().pgp[address]
  if (!known) return { problem: null }
  const problem = await unusableKey(known.key)
  return problem ? { problem } : { key: known.key }
}

const listed = (items: string[]) => (items.length < 2 ? items.join('') : t('{list} and {last}', { list: items.slice(0, -1).join(', '), last: items.at(-1) }))

/**
 * How mail to `addresses` can be encrypted, with S/MIME and/or PGP depending on what the account has.
 * Returns { method, keys (DER certificates or armored keys), found: [{ address, key }], missing: addresses without a
 * key, problem: a sentence saying why }.
 * Picks the method that reaches everyone, preferring S/MIME; if none does, the one that reaches most, and `problem`
 * names who it misses.
 */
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

/** Sentences saying why `best` can't encrypt to the addresses it misses; null when it misses nobody. */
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

/** z-base-32 encoding of `bytes`, the form Web Key Directory uses for key file names. */
function zbase32(bytes: Buffer) {
  let bits = ''
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0')
  return (bits.match(/.{1,5}/g) ?? []).map((chunk) => ZBASE32[parseInt(chunk.padEnd(5, '0'), 2)]).join('')
}

/** Web Key Directory URLs that may serve the key for `address`: the advanced method, then the direct one. */
export function directoryUrls(address: string) {
  const [local, domain] = [address.slice(0, address.lastIndexOf('@')), address.slice(address.lastIndexOf('@') + 1).toLowerCase()]
  const hash = zbase32(createHash('sha1').update(local.toLowerCase()).digest())
  const query = `?l=${encodeURIComponent(local)}`
  return [`https://openpgpkey.${domain}/.well-known/openpgpkey/${domain}/hu/${hash}${query}`, `https://${domain}/.well-known/openpgpkey/hu/${hash}${query}`]
}

/** Fetches `url`, following up to 5 redirects. The URL derives from an address in mail, so it and each redirect target must be public (`fetchPublic`). Returns the body, or null on failure. */
async function fetched(url: string) {
  for (let hops = 0; hops < 5; hops++) {
    const response = await fetchPublic(url, { signal: AbortSignal.timeout(8000) }).catch(() => null)
    const location = response?.headers.get('location')
    if (response && [301, 302, 303, 307, 308].includes(response.status) && location && URL.canParse(location, url)) {
      url = new URL(location, url).href
      continue
    }
    return response?.ok ? Buffer.from(await response.arrayBuffer()) : null
  }
  return null
}

/** Looks up and stores the PGP key of `address`; returns whether one was found. */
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

/** Looks up the PGP keys of `addresses` on the user's request; returns the addresses it found one for. */
export async function lookUpKeys(addresses: string[]) {
  const unique = [...new Set(addresses.map((a) => a.toLowerCase()))].slice(0, 20)
  const found = await Promise.all(unique.map((a) => lookUp(a).catch(() => false)))
  log.info('keys: looked up', { asked: unique.length, found: found.filter(Boolean).length })
  return unique.filter((_, i) => found[i])
}
