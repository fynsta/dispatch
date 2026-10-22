import { execFile } from 'node:child_process'
import { X509Certificate } from 'node:crypto'
import { promisify } from 'node:util'
import { peopleKeys, savePeopleKeys } from './accounts.js'
import * as log from './log.js'
import { addressesOf, unusable } from './smime.js'

/**
 * Other people's certificates, which mail to them is encrypted with: those their signed mail brought, once the signature
 * held, and those in the macOS Keychain, where Mail keeps the ones it has seen. Nothing is looked up on the network.
 */

const KEPT = 3

/** Keeps the certificate `der` (DER) of a signature that held, for each address it is for. */
export function learn(der) {
  const keys = peopleKeys()
  const encoded = der.toString('base64')
  let changed = false
  for (const address of addressesOf(der)) {
    const known = keys.smime[address] ?? []
    if (known.includes(encoded)) continue
    keys.smime[address] = [...known, encoded].slice(-KEPT)
    changed = true
  }
  if (changed) savePeopleKeys(keys)
}

const pems = (text) => [...text.matchAll(/-----BEGIN CERTIFICATE-----([\s\S]+?)-----END CERTIFICATE-----/g)].map((m) => Buffer.from(m[1].replace(/\s/g, ''), 'base64'))

// The Keychain's answers for a minute, as the composer asks again while recipients are typed.
const fromKeychain = new Map()

/** The Keychain's certificates for `address`, which reading needs no permission for. */
async function keychain(address) {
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

/** The certificate to encrypt to `address` with, the one valid longest of those known; else why there is none. */
export async function certificateFor(address) {
  const known = (peopleKeys().smime[address] ?? []).map((c) => Buffer.from(c, 'base64'))
  const all = [...known, ...(await keychain(address))].filter((der) => addressesOf(der).includes(address))
  if (!all.length) return { problem: null }
  const usable = all.filter((der) => !unusable(der))
  if (!usable.length) return { problem: unusable(all.at(-1)) }
  return { certificate: usable.sort((a, b) => new Date(new X509Certificate(a).validTo) - new Date(new X509Certificate(b).validTo)).at(-1) }
}

/**
 * The certificates to encrypt mail to `addresses` with, and in a sentence, `problem`, why it can't be for those it can't
 * be: { certificates, missing: addresses, problem }.
 */
export async function encryptionTo(addresses) {
  const unique = [...new Set(addresses.map((a) => a.toLowerCase()))]
  const found = await Promise.all(unique.map(async (address) => ({ address, ...(await certificateFor(address)) })))
  const missing = found.filter((f) => !f.certificate)
  const unknown = missing.filter((m) => !m.problem).map((m) => m.address)
  const sentences = [
    unknown.length && `Dispatch has no certificate for ${listed(unknown)}: it keeps the one signed mail from them comes with.`,
    ...missing.filter((m) => m.problem).map((m) => `The certificate for ${m.address} ${m.problem}.`),
  ].filter(Boolean)
  if (missing.length) log.info('keys: cannot encrypt', { recipients: unique.length, missing: missing.length })
  return { certificates: found.filter((f) => f.certificate).map((f) => f.certificate), missing: missing.map((m) => m.address), problem: sentences.join(' ') || null }
}

const listed = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`)
