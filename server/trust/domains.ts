import { domainToASCII } from 'node:url'
import { getDomain, getDomainWithoutSuffix } from 'tldts'
import { sameIdentity } from './identity.ts'

// Registrable domain that treats tenants of shared hosts (blogspot.com) as separate sites.
// Mail authentication uses the ICANN organizational domain instead (`home` in phishing.ts).
export const siteOf = (host: string | null | undefined) => {
  const ascii = domainToASCII((host ?? '').toLowerCase().replace(/\.$/, ''))
  return ascii ? getDomain(ascii, { allowPrivateDomains: true }) ?? ascii : ''
}
export const labelOf = (host: string | null | undefined) => getDomainWithoutSuffix(siteOf(host), { allowPrivateDomains: true }) ?? ''

/** Whether two hosts share a site or an identity. Only avoids flagging a mismatch; never authenticates a message or trusts an address. */
export function related(a: string, b: string) {
  const left = siteOf(a), right = siteOf(b)
  // These government portals host distinct agencies, so the portal's root domain is not any one agency's identity.
  const scoped = ['admin.ch', 'gv.at', 'gov.uk'].includes(left)
  const hosts = [a, b].map((h) => domainToASCII((h ?? '').toLowerCase().replace(/\.$/, '')))
  const sameScope = !scoped || (hosts.every((h) => h !== left) && (hosts[0] === hosts[1] || hosts[0].endsWith(`.${hosts[1]}`) || hosts[1].endsWith(`.${hosts[0]}`)))
  return !!left && !!right && ((left === right && sameScope) || sameIdentity(a, b))
}
