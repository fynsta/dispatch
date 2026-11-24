import { getDomain, getDomainWithoutSuffix } from 'tldts'
import { asciiHost, SHARED_PORTALS, siteOf } from '../net/hosts.ts'
import { sameIdentity } from './identity.ts'

export const home = (domain?: string | null) => (domain ? (getDomain(domain, { allowPrivateDomains: false }) ?? domain).toLowerCase() : '')

export const labelOf = (host: string | null | undefined) => getDomainWithoutSuffix(siteOf(host), { allowPrivateDomains: true }) ?? ''

export function related(a: string, b: string) {
  const left = siteOf(a), right = siteOf(b)
  const scoped = SHARED_PORTALS.includes(left)
  const hosts = [a, b].map(asciiHost)
  const sameScope = !scoped || (hosts.every((h) => h !== left) && (hosts[0] === hosts[1] || hosts[0].endsWith(`.${hosts[1]}`) || hosts[1].endsWith(`.${hosts[0]}`)))
  return !!left && !!right && ((left === right && sameScope) || sameIdentity(a, b))
}
