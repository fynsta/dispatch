import { domainToASCII } from 'node:url'
import { getDomain } from 'tldts'
import { identities, identitySource } from './data/identity-data.js'
import { identityOverrides } from './identity-overrides.ts'
import { ownershipAssertions } from './ownership.ts'
import { DAY_MS } from '../text/dates.ts'

/** An entity is reached at `host` (and at its subdomains when `subdomains`), as observed on the day `observed`. */
export type Assertion = { host: string; subdomains: boolean; observed: string; source?: string; relationship?: string }

export type Entity = (typeof catalogue)[number]

const fresh = (day: string, now: number) => now - Date.parse(day) < 180 * DAY_MS
export const catalogue = identities.map((entity) => {
  const overrides = identityOverrides.filter((o) => o.id === entity.id)
  return { ...entity, names: [...new Set([...entity.names, ...overrides.flatMap((o) => o.names ?? [])])],
    assertions: [...entity.assertions.map((a) => ({ ...a, observed: identitySource.retrieved })),
      ...overrides.flatMap((o) => (o.hosts ?? []).map((host) => ({ host, subdomains: true, observed: o.reviewed, source: o.source })))] }
})
export const catalogueCurrent = (now = Date.now()) => fresh(identitySource.retrieved, now)
export function matchesHost(assertion: Assertion, value: string, now = Date.now()) {
  const host = domainToASCII(value.toLowerCase().replace(/\.$/, ''))
  return fresh(assertion.observed, now) && (host === assertion.host || (assertion.subdomains && host.endsWith(`.${assertion.host}`) &&
    getDomain(host, { allowPrivateDomains: true }) === getDomain(assertion.host, { allowPrivateDomains: true })))
}
export const represents: (entity: Entity, host: string, now?: number) => boolean = (entity, host, now): boolean => [...entity.assertions, ...ownershipAssertions(entity.id)].some((a) => matchesHost(a, host, now))
// Never infer identity through a shared parent, subsidiary, historical Related Website Set or shared hosting provider.
export const sameIdentity: (left: string, right: string, now?: number) => boolean = (left, right, now): boolean => catalogueCurrent(now) && catalogue.some((e) => represents(e, left, now) && represents(e, right, now))
