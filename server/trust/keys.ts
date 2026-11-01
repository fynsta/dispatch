import { execFile } from 'node:child_process'
import { createHash, X509Certificate } from 'node:crypto'
import { promisify } from 'node:util'
import { readData, writeData } from '../files.ts'
import * as log from '../log.ts'
import { fetchPublic } from '../public-only.ts'
import { readPublicKey, readPublicKeys, unusable as unusableKey } from './pgp.ts'
import { addressesOf, unusable } from './smime.ts'
import { t } from '../words.ts'

/**
 * Other people's certificates and PGP keys, which mail to them is encrypted with.
 *
 * Certificates come from signed mail whose signature held, and from the macOS Keychain, where Mail keeps those it has
 * seen. A PGP key comes from the Autocrypt header of mail from its address, or is looked up when the user asks: in the
 * Web Key Directory of the address's domain, then at keys.openpgp.org, which gives keys only for addresses that confirmed
 * them. The first key an address brings is kept: another in later mail is taken only once that one no longer works, as
 * mail can say it is from anyone; looking one up replaces it. The same goes for a key mail carries as a file, `.asc`.
 * A key the sender of mail encrypted to several says another of them has, in an Autocrypt-Gossip header, is kept only
 * where nothing better is known, and a key from that person's own mail replaces it.
 *
 * Kept as { smime: { [address]: [base64 DER, the newest last] }, pgp: { [address]: { key: armoured, from: 'mail' |
 * 'attachment' | 'gossip' | 'directory' | 'keys.openpgp.org', at } } }.
 */

export type KeyFrom = 'mail' | 'attachment' | 'gossip' | 'directory' | 'keys.openpgp.org'

export type PeopleKeys = { smime: Record<string, string[]>; pgp: Record<string, { key: string; from: KeyFrom; at: string }> }

export const peopleKeys = (): PeopleKeys => ({ smime: {}, pgp: {}, ...readData('keys.json', {}) })
const savePeopleKeys = (keys: PeopleKeys) => writeData('keys.json', keys)

const KEPT = 3

/**
 * Keeps the certificate `der` (DER) of a signature that held, for each address it is for.
 */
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

/**
 * Keeps the PGP key (armoured) mail from `address` carried, in an Autocrypt header or as a file (`from` 'attachment'),
 * unless one that works is kept already, but for one that came as gossip, which it replaces.
 */
export async function learnKey(address: string, key: string, from: KeyFrom = 'mail') {
  const known = peopleKeys().pgp[address]
  if (known && known.from !== 'gossip' && (known.key === key || !(await unusableKey(known.key)))) return
  savePgp(address, key, from)
}

/**
 * Keeps the PGP key (armoured) that mail encrypted to several said `address` has, if there is none that works already.
 */
export async function learnGossip(address: string, key: string) {
  const known = peopleKeys().pgp[address]
  if ((known && !(await unusableKey(known.key))) || (await unusableKey(key))) return
  savePgp(address, key, 'gossip')
}

const KEY_FILE = /\.(asc|gpg|pgp)$/i
const KEY_FILE_MAX = 256 * 1024

/**
 * Keeps the PGP key that mail from `address` carries as a file, a .asc one, when it is for that address.
 */
export async function learnKeyFiles(address: string | undefined, attachments: import('mailparser').Attachment[] | undefined) {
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

/** The PGP keys (armoured) kept for `address`, to check what it signs with. */
export const keysOf = (address: string) => ([peopleKeys().pgp[address]?.key].filter(Boolean) as string[])

const pems = (text: string) => [...text.matchAll(/-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/g)].map((m) => Buffer.from(m[1].replace(/\s/g, ''), 'base64'))

// The Keychain's answers for a minute, as the composer asks again while recipients are typed.
const fromKeychain: Map<string, { at: number; certificates: Buffer[] }> = new Map()

/**
 * The Keychain's certificates for `address`, which reading needs no permission for.
 */
async function keychain(address: string): Promise<Buffer[]> {
  if (process.platform !== 'darwin') return []
  const asked = fromKeychain.get(address)
  if (asked && Date.now() - asked.at < 60_000) return asked.certificates
  const certificates = await promisify(execFile)('/usr/bin/security', ['find-certificate', '-a', '-p', '-e', address]).then(
    ({ stdout }) => pems(stdout),
    // It exits with 44 when there are none.
    () => [],
  )
  fromKeychain.set(address, { at: Date.now(), certificates })
  return certificates
}

/**
 * What to encrypt to an address with, a certificate (DER) or a key (armoured); else why there is none, null where none is known.
 */
type Reach = { problem?: string | null; certificate?: Buffer; key?: string }
type Found = Reach & { address: string }
type Way = { method: 'smime' | 'pgp'; noun: string; find: (address: string) => Promise<Reach>; pick: (f: Found) => Buffer | string | undefined }
type Tried = Way & { found: Found[]; missing: Found[] }

/**
 * The certificate to encrypt to `address` with, the one valid longest of those known; else why there is none.
 */
export async function certificateFor(address: string): Promise<Reach> {
  const known = (peopleKeys().smime[address] ?? []).map((c) => Buffer.from(c, 'base64'))
  const all = [...known, ...(await keychain(address))].filter((der) => addressesOf(der).includes(address))
  if (!all.length) return { problem: null }
  const usable = all.filter((der) => !unusable(der))
  if (!usable.length) return { problem: unusable((all.at(-1) as Buffer)) }
  return { certificate: usable.sort((a, b) => Date.parse(new X509Certificate(a).validTo) - Date.parse(new X509Certificate(b).validTo)).at(-1) }
}

/**
 * The PGP key to encrypt to `address` with; else why there is none.
 */
async function keyFor(address: string): Promise<Reach> {
  const known = peopleKeys().pgp[address]
  if (!known) return { problem: null }
  const problem = await unusableKey(known.key)
  return problem ? { problem } : { key: known.key }
}

const listed = (items: string[]) => (items.length < 2 ? items.join('') : t('{list} and {last}', { list: items.slice(0, -1).join(', '), last: items.at(-1) }))

/**
 * How mail to `addresses` can be encrypted, with S/MIME, PGP or either, as the account has a certificate, a key or both:
 * { method, keys (DER certificates or armoured keys), found: [{ address, key }] the same by address, missing: addresses
 * it can't be for, problem: why, in a sentence }.
 * The way that reaches them all is taken, S/MIME first; where none does, the one that reaches most, and `problem` says
 * who it misses.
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
  const best = tried.find((t) => !t.missing.length) ?? [...tried].sort((a, b) => a.missing.length - b.missing.length)[0]
  if (!best) return { method: null, keys: [], found: [], missing: unique, problem: t('There is no certificate or PGP key to encrypt with.') }
  if (best.missing.length) log.info('keys: cannot encrypt', { method: best.method, recipients: unique.length, missing: best.missing.length })
  return { method: best.method, keys: best.found.map(best.pick), found: best.found.map((f) => ({ address: f.address, key: best.pick(f) })), missing: best.missing.map((m) => m.address), problem: problemOf(best, tried) }
}

/**
 * Why mail can't be encrypted the way `best` would, to those it misses, in sentences; null when it misses nobody.
 */
function problemOf(best: Tried, tried: Tried[]) {
  if (!best.missing.length) return null
  const reachedOtherwise = (address: string) => tried.some((t) => t !== best && t.found.some((f) => f.address === address))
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

/**
 * The z-base-32 of `bytes`, as Web Key Directories name keys by.
 */
function zbase32(bytes: Buffer) {
  let bits = ''
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0')
  return (bits.match(/.{1,5}/g) ?? []).map((chunk) => ZBASE32[parseInt(chunk.padEnd(5, '0'), 2)]).join('')
}

/**
 * The places a Web Key Directory may serve the key for `address` from: the advanced way, then the direct.
 */
export function directoryUrls(address: string) {
  const [local, domain] = [address.slice(0, address.lastIndexOf('@')), address.slice(address.lastIndexOf('@') + 1).toLowerCase()]
  const hash = zbase32(createHash('sha1').update(local.toLowerCase()).digest())
  const query = `?l=${encodeURIComponent(local)}`
  return [`https://openpgpkey.${domain}/.well-known/openpgpkey/${domain}/hu/${hash}${query}`, `https://${domain}/.well-known/openpgpkey/hu/${hash}${query}`]
}

/**
 * The place comes from an address in mail, so it may only be on the internet, and so may each place it sends on to.
 */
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

/**
 * Looks for the PGP key of `address`, keeps it, and says whether there was one.
 */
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

/**
 * Looks for the PGP keys of `addresses`, as the user asked, and says whose it found.
 */
export async function lookUpKeys(addresses: string[]) {
  const unique = [...new Set(addresses.map((a) => a.toLowerCase()))].slice(0, 20)
  const found = await Promise.all(unique.map((a) => lookUp(a).catch(() => false)))
  log.info('keys: looked up', { asked: unique.length, found: found.filter(Boolean).length })
  return unique.filter((_, i) => found[i])
}
