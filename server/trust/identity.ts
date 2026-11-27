import { asciiHost, siteOf } from '../net/hosts.ts'
import { identities, identitySource } from './data/identity-data.js'
import { identityOverrides } from './identity-overrides.ts'
import { ownersAt, ownershipAssertions } from './ownership.ts'
import { DAY_MS } from '../text/dates.ts'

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
const covers = (assertion: Assertion, host: string, now = Date.now()) =>
  (host === assertion.host || (assertion.subdomains && host.endsWith(`.${assertion.host}`) && siteOf(host) === siteOf(assertion.host))) && fresh(assertion.observed, now)
export const matchesHost = (assertion: Assertion, value: string, now?: number) => covers(assertion, asciiHost(value), now)
export function represents(entity: Entity, host: string, now?: number): boolean {
  const ascii = asciiHost(host)
  return [...entity.assertions, ...ownershipAssertions(entity.id)].some((a) => covers(a, ascii, now))
}
const sitesOf = (entity: Entity) => [...new Set(entity.assertions.map((a) => siteOf(a.host)))]
const catalogueBySite = new Map<string, Entity[]>()
for (const entity of catalogue) for (const site of sitesOf(entity)) catalogueBySite.set(site, [...(catalogueBySite.get(site) ?? []), entity])
const byId = new Map(catalogue.map((entity) => [entity.id, entity]))
const entitiesAt = (site: string) => new Set([...(catalogueBySite.get(site) ?? []), ...ownersAt(site).flatMap((id) => byId.get(id) ?? [])])
export function sameIdentity(left: string, right: string, now?: number): boolean {
  return catalogueCurrent(now) && [...entitiesAt(siteOf(left))].some((e) => represents(e, left, now) && represents(e, right, now))
}
