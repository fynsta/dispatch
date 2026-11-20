import { readFileSync, statSync } from 'node:fs'
import { domainToASCII } from 'node:url'
import { getDomain } from 'tldts'
import type { Assertion } from './identity.ts'
import { DAY_MS } from '../text/dates.ts'

// How long an ownership file holds after the day it was observed.
const HOLDS = 90 * DAY_MS

type Ownership = { assertions: Map<string, Assertion[]>; source: { observed: string; url: string } }

/** Reads the optional operator-supplied ownership file (rights and entity mappings reviewed outside the app); null when missing or invalid. Makes no network calls. */
export function readOwnership(file: string | undefined, now = Date.now()): Ownership | null {
  try {
    if (!file || statSync(file).size > 10_000_000) return null
    const data = JSON.parse(readFileSync(file, 'utf8')), source = data.source
    const observed = Date.parse(source?.observed)
    if (data.version !== 1 || !Number.isFinite(observed) || now - observed > HOLDS || observed > now + DAY_MS ||
      !['licensed', 'noncommercial'].includes(source.permission) || source.license !== 'CC-BY-NC-SA-4.0' || !/^[a-f0-9]{64}$/.test(source.sha256) ||
      !Array.isArray(data.entities) || data.entities.length > 10_000) return null
    const assertions = new Map()
    for (const entity of data.entities) {
      if (!/^Q\d+$/.test(entity.id) || typeof entity.owner !== 'string' || !Array.isArray(entity.domains)) return null
      if (entity.domains.some((d: unknown) => typeof d !== 'string' || domainToASCII(d) !== d || getDomain(d, { allowPrivateDomains: true }) !== d)) return null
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
