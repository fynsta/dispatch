import { readFileSync, statSync } from 'node:fs'
import { getDomain } from 'tldts'
import { asciiHost } from '../net/hosts.ts'
import type { Assertion } from './identity.ts'
import { DAY_MS, MINUTE_MS } from '../text/dates.ts'

const HOLDS = 90 * DAY_MS

type Ownership = { assertions: Map<string, Assertion[]>; owners: Map<string, string[]>; source: { observed: string; url: string } }

export const OWNERSHIP_FILE = { version: 1, permissions: ['licensed', 'noncommercial'], license: 'CC-BY-NC-SA-4.0' }
export const isEntityId = (id: unknown) => typeof id === 'string' && /^Q\d+$/.test(id)

export function readOwnership(file: string | undefined, now = Date.now()): Ownership | null {
  try {
    if (!file || statSync(file).size > 10_000_000) return null
    const data = JSON.parse(readFileSync(file, 'utf8')), source = data.source
    const observed = Date.parse(source?.observed)
    if (data.version !== OWNERSHIP_FILE.version || !Number.isFinite(observed) || now - observed > HOLDS || observed > now + DAY_MS ||
      !OWNERSHIP_FILE.permissions.includes(source.permission) || source.license !== OWNERSHIP_FILE.license || !/^[a-f0-9]{64}$/.test(source.sha256) ||
      !Array.isArray(data.entities) || data.entities.length > 10_000) return null
    const assertions = new Map(), owners = new Map<string, string[]>()
    for (const entity of data.entities) {
      if (!isEntityId(entity.id) || typeof entity.owner !== 'string' || !Array.isArray(entity.domains)) return null
      if (entity.domains.some((d: unknown) => typeof d !== 'string' || asciiHost(d) !== d || getDomain(d, { allowPrivateDomains: true }) !== d)) return null
      assertions.set(entity.id, entity.domains.map((host: string) => ({ host, subdomains: true, observed: source.observed, relationship: 'reported-owner', source: source.url })))
      for (const site of entity.domains as string[]) owners.set(site, [...(owners.get(site) ?? []), entity.id])
    }
    return { assertions, owners, source }
  } catch { return null }
}

let cached: Ownership | null = null
let checked = 0
let path: string | undefined
function currentOwnership(): Ownership | null {
  const file = process.env.DISPATCH_OWNERSHIP_FILE
  if (!file) return null
  if (file !== path || Date.now() - checked > MINUTE_MS) {
    path = file
    checked = Date.now()
    cached = readOwnership(file)
  }
  return cached && Date.now() - Date.parse(cached.source.observed) <= HOLDS ? cached : null
}

export const ownershipAssertions = (id: string): Assertion[] => currentOwnership()?.assertions.get(id) ?? []

export const ownersAt = (site: string): string[] => currentOwnership()?.owners.get(site) ?? []
