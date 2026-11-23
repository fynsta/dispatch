// What a link in a feed's item leads to, for the card shown while the pointer is on it: its page's title, description
// and picture. A feed is the same for everyone who follows it, so its links carry no one's key to sign in or unsubscribe;
// mail's do, and its links are never loaded.
import { parseHtml } from '../text/html.ts'
import { get } from '../net/http.ts'
import { expiring } from '../expiring.ts'
import { pointsInside } from '../net/public-only.ts'
import { shownHost } from '../net/hosts.ts'
import { absolute, iconLinks } from './pages.ts'
import { throughTracker } from '../trust/links.ts'
import type { LinkPreview } from '../api/feeds.js'

const KEPT = 60 * 60_000
const LARGEST = 2 * 1024 * 1024

const known = expiring<string, Promise<LinkPreview | null>>(KEPT)

/** Whether a link may be loaded to preview it: a web page, not through a tracker that would count it as a click. */
export function mayLoad(link: string) {
  if (!URL.canParse(link)) return false
  const url = new URL(link)
  return /^https?:$/.test(url.protocol) && !url.username && !url.password && !throughTracker(link)
}

/** A picture's address on the public web; none inside the user's network, as the window loads it as it is. */
function outside(href: string | null | undefined, base: string) {
  const at = absolute(href, base)
  return at && !pointsInside(at) ? at : null
}

/** What a page's head says of it, or null when it has no title. */
function headOf(html: string, url: string): LinkPreview | null {
  const document = parseHtml(html)
  const meta = (...names: string[]) => names.map((name) => document.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute('content')?.trim()).find(Boolean) ?? null
  const title = meta('og:title', 'twitter:title') ?? document.querySelector('title')?.textContent?.trim()
  if (!title) return null
  return {
    title,
    description: meta('og:description', 'twitter:description', 'description'),
    image: outside(meta('og:image', 'twitter:image'), url),
    site: meta('og:site_name') ?? shownHost(url),
    icon: outside(iconLinks(html, url)[0], url),
  }
}

/** A Wikipedia article as Wikipedia sums it up: its opening and picture, which its page doesn't say for sharing. */
async function article(url: URL): Promise<LinkPreview | null> {
  const title = url.pathname.slice('/wiki/'.length)
  const summary = await get(`${url.origin}/api/rest_v1/page/summary/${title}`, { accept: 'application/json', largest: LARGEST })
  const { title: shown, extract, thumbnail } = JSON.parse(summary.body)
  return shown ? { title: shown, description: extract || null, image: outside(thumbnail?.source, url.href), site: 'Wikipedia', icon: `${url.origin}/favicon.ico` } : null
}

const isArticle = (url: URL) => /(^|\.)wikipedia\.org$/.test(url.hostname) && /^\/wiki\/[^/:]+$/.test(url.pathname)

async function load(link: string): Promise<LinkPreview | null> {
  if (!mayLoad(link)) return null
  const url = new URL(link)
  if (isArticle(url)) return article(url).catch(() => null)
  const page = await get(link, { accept: 'text/html,application/xhtml+xml', largest: LARGEST }).catch(() => null)
  return page && headOf(page.body, page.url)
}

/** A link's preview, kept a while. */
export function preview(link: string) {
  const kept = known.get(link)
  if (kept) return kept
  const loading = load(link)
  known.set(link, loading)
  return loading
}
