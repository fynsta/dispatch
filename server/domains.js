import { domainToASCII } from 'node:url'
import { getDomain, getDomainWithoutSuffix } from 'tldts'
import { relatedSites } from './domain-data.js'

// Security comparisons respect tenants of shared hosts, such as blogspot.com, as separate sites.
// Mail authentication uses the ICANN organizational domain instead (phishing.js's `home`).
export const siteOf = (host) => {
  const ascii = domainToASCII((host ?? '').toLowerCase().replace(/\.$/, ''))
  return ascii ? getDomain(ascii, { allowPrivateDomains: true }) ?? ascii : ''
}
export const labelOf = (host) => getDomainWithoutSuffix(siteOf(host), { allowPrivateDomains: true }) ?? ''

const owners = new Map(relatedSites.flatMap((group, i) => group.map((domain) => [domain, i])))

// A relationship avoids an identity mismatch; it never authenticates a message or trusts an address.
export function related(a, b) {
  const left = siteOf(a), right = siteOf(b)
  return !!left && !!right && (left === right || (owners.has(left) && owners.get(left) === owners.get(right)))
}
