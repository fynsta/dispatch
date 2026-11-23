// Where a link in mail goes: through provider wrappers and click trackers to the address it ends at.

import { siteOf } from '../net/hosts.ts'
import { home, labelOf } from './domains.ts'
import { catalogue, represents } from './identity.ts'

// Click-tracking domains used by newsletters; a link through one doesn't reveal its final destination.
const TRACKERS = new Set(
  'list-manage.com mailchimp.com sendgrid.net mandrillapp.com mailgun.org mailgun.net sparkpostmail.com hubspotlinks.com hs-analytics.net exacttarget.com mailjet.com mjt.lu sendibt2.com sendibt3.com brevo.com klclick.com klclick1.com klclick2.com klclick3.com rs6.net awstrack.me cmail19.com cmail20.com createsend.com convertkit-mail.com convertkit-mail2.com inflection.io mlsend.com urldefense.com mimecast.com mimecastprotect.com'.split(' '),
)
// Newsletter platforms where anyone can publish a page: only their click addresses count as trackers.
const PLATFORM_CLICKS = /^(?:substack\.com\/redirect\/|[\w-]+\.mg[\w-]*\.substack\.com\/|link\.mail\.beehiiv\.com\/)/

const GOOGLE = catalogue.find((e) => e.id === 'Q95')!

/** Whether a link is a click tracker's own address. */
export function isTracker(href: string) {
  if (!URL.canParse(href)) return false
  const { hostname, pathname } = new URL(href)
  return TRACKERS.has(home(hostname)) || PLATFORM_CLICKS.test(hostname + pathname)
}

/** Whether a link goes through a known click tracker, which counts the visit. */
export const throughTracker = (href: string) => hopsOf(href).some(isTracker)

/** Where a link ends up once provider wrappers and click trackers that show their destination are unwrapped. */
export const destinationOf = (href: string) => hopsOf(href).at(-1)!

/** The addresses a link passes through: itself, then each address a wrapper or tracker carries in its query. */
export function hopsOf(href: string) {
  const hops = [href]
  while (hops.length <= 8 && URL.canParse(hops.at(-1)!)) {
    const inner = innerOf(new URL(hops.at(-1)!))
    if (!inner || !/^https?:\/\//i.test(inner) || !URL.canParse(inner)) break
    hops.push(inner)
  }
  return hops
}

/** The address a Microsoft Safe Link, Google's /url redirect or Inflection's click tracker carries in its query. */
function innerOf(url: URL) {
  const host = url.hostname, site = siteOf(host)
  if (host === 'safelinks.protection.outlook.com' || host.endsWith('.safelinks.protection.outlook.com')) return url.searchParams.get('url')
  if (labelOf(host) === 'google' && (host === site || host === `www.${site}`) && represents(GOOGLE, host))
    return url.pathname === '/url' ? url.searchParams.get('q') ?? url.searchParams.get('url') : null
  return home(host) === 'inflection.io' && url.pathname.endsWith('/redirect') ? url.searchParams.get('redirect') : null
}
