import { readFileSync, statSync } from 'node:fs'
import { getDomain } from 'tldts'
import { asciiHost } from '../net/hosts.ts'
import type { Assertion } from './identity.ts'
import { DAY_MS } from '../text/dates.ts'

// How long an ownership file holds after the day it was observed.
const HOLDS = 90 * DAY_MS

type Ownership = { assertions: Map<string, Assertion[]>; source: { observed: string; url: string } }

/** What an ownership file (scripts/import-ownership.mjs) is: its version, the rights it may be used under, and its licence. */
export const OWNERSHIP_FILE = { version: 1, permissions: ['licensed', 'noncommercial'], license: 'CC-BY-NC-SA-4.0' }
/** Whether `id` is a Wikidata entity's, as the file's entities are keyed. */
export const isEntityId = (id: unknown) => typeof id === 'string' && /^Q\d+$/.test(id)

/** Reads the optional operator-supplied ownership file (rights and entity mappings reviewed outside the app); null when missing or invalid. Makes no network calls. */
export function readOwnership(file: string | undefined, now = Date.now()): Ownership | null {
  try {
    if (!file || statSync(file).size > 10_000_000) return null
    const data = JSON.parse(readFileSync(file, 'utf8')), source = data.source
    const observed = Date.parse(source?.observed)
    if (data.version !== OWNERSHIP_FILE.version || !Number.isFinite(observed) || now - observed > HOLDS || observed > now + DAY_MS ||
      !OWNERSHIP_FILE.permissions.includes(source.permission) || source.license !== OWNERSHIP_FILE.license || !/^[a-f0-9]{64}$/.test(source.sha256) ||
      !Array.isArray(data.entities) || data.entities.length > 10_000) return null
    const assertions = new Map()
    for (const entity of data.entities) {
      if (!isEntityId(entity.id) || typeof entity.owner !== 'string' || !Array.isArray(entity.domains)) return null
      if (entity.domains.some((d: unknown) => typeof d !== 'string' || asciiHost(d) !== d || getDomain(d, { allowPrivateDomains: true }) !== d)) return null
      assertions.set(entity.id, entity.domains.map((host: string) => ({ host, subdomains: true, observed: source.observed, relationship: 'reported-owner', source: source.url })))
    }
    return { assertions, source }
  } catch { return null }
}

let cached: Ownership | null = null
let checked = 0
let path: string | undefined
export function ownershipAssertions(id: string): Assertion[] {
  const file = process.env.DISPATCH_OWNERSHIP_FILE
  if (!file) return []
  if (file !== path || Date.now() - checked > 60_000) {
    path = file
    checked = Date.now()
    cached = readOwnership(file)
  }
  // Check expiry on every call, since the cached file is only reread once a minute.
  if (!cached || Date.now() - Date.parse(cached.source.observed) > HOLDS) return []
  return cached.assertions.get(id) ?? []
}
