import { getDomain, getDomainWithoutSuffix } from 'tldts'
import { asciiHost, siteOf } from '../net/hosts.ts'
import { sameIdentity } from './identity.ts'

/**
 * The ICANN registrable domain, "mail.paypal.co.uk" → "paypal.co.uk"; the input itself when it has none. Mail
 * authentication uses it instead of `siteOf`, which takes tenants of shared hosts (blogspot.com) for sites of their own.
 */
export const home = (domain?: string | null) => (domain ? (getDomain(domain, { allowPrivateDomains: false }) ?? domain).toLowerCase() : '')

export const labelOf = (host: string | null | undefined) => getDomainWithoutSuffix(siteOf(host), { allowPrivateDomains: true }) ?? ''

/** Whether two hosts share a site or an identity. Only avoids flagging a mismatch; never authenticates a message or trusts an address. */
export function related(a: string, b: string) {
  const left = siteOf(a), right = siteOf(b)
  // These government portals host distinct agencies, so the portal's root domain is not any one agency's identity.
  const scoped = ['admin.ch', 'gv.at', 'gov.uk'].includes(left)
  const hosts = [a, b].map(asciiHost)
  const sameScope = !scoped || (hosts.every((h) => h !== left) && (hosts[0] === hosts[1] || hosts[0].endsWith(`.${hosts[1]}`) || hosts[1].endsWith(`.${hosts[0]}`)))
  return !!left && !!right && ((left === right && sameScope) || sameIdentity(a, b))
}
