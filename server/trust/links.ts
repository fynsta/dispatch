import { siteOf } from '../net/hosts.ts'
import { home, labelOf } from './domains.ts'
import { catalogue, represents } from './identity.ts'
import { clicksThrough } from './trackers.ts'

const PLATFORM_CLICKS = /^(?:substack\.com\/redirect\/|[\w-]+\.mg[\w-]*\.substack\.com\/|link\.mail\.beehiiv\.com\/)/

const GOOGLE = catalogue.find((e) => e.id === 'Q95')!

export function isTracker(href: string) {
  if (!URL.canParse(href)) return false
  const { hostname, pathname } = new URL(href)
  return clicksThrough(hostname) || PLATFORM_CLICKS.test(hostname + pathname)
}

export const throughTracker = (href: string) => hopsOf(href).some(isTracker)

export const destinationOf = (href: string) => hopsOf(href).at(-1)!

export function hopsOf(href: string) {
  const hops = [href]
  while (hops.length <= 8 && URL.canParse(hops.at(-1)!)) {
    const inner = innerOf(new URL(hops.at(-1)!))
    if (!inner || !/^https?:\/\//i.test(inner) || !URL.canParse(inner)) break
    hops.push(inner)
  }
  return hops
}

function innerOf(url: URL) {
  const host = url.hostname, site = siteOf(host)
  if (host === 'safelinks.protection.outlook.com' || host.endsWith('.safelinks.protection.outlook.com')) return url.searchParams.get('url')
  if (labelOf(host) === 'google' && (host === site || host === `www.${site}`) && represents(GOOGLE, host))
    return url.pathname === '/url' ? url.searchParams.get('q') ?? url.searchParams.get('url') : null
  return home(host) === 'inflection.io' && url.pathname.endsWith('/redirect') ? url.searchParams.get('redirect') : null
}
