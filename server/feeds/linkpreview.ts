// What a link in a feed's item leads to, for the card shown while the pointer is on it: its page's title, description
// and picture. A feed is the same for everyone who follows it, so its links carry no one's key to sign in or unsubscribe;
// mail's do, and its links are never loaded.
import { parseHTML } from 'linkedom'
import { get } from '../net/http.ts'
import { pointsInside } from '../net/public-only.ts'
import { throughTracker } from '../trust/phishing.ts'
import type { LinkPreview } from '../api/feeds.js'

const KEPT = 60 * 60_000
const LARGEST = 2 * 1024 * 1024

const known = new Map<string, { preview: Promise<LinkPreview | null>; at: number }>()

/** Whether a link may be loaded to preview it: a web page, not through a tracker that would count it as a click. */
export function mayLoad(link: string) {
  if (!URL.canParse(link)) return false
  const url = new URL(link)
  return /^https?:$/.test(url.protocol) && !url.username && !url.password && !throughTracker(link)
}

/** A picture's address on the public web; none inside the user's network, as the window loads it as it is. */
function absolute(href: string | null | undefined, base: string) {
  if (!href || !URL.canParse(href, base)) return null
  const url = new URL(href, base)
  return /^https?:$/.test(url.protocol) && !pointsInside(url) ? url.href : null
}

/** What a page's head says of it, or null when it has no title. */
function headOf(html: string, url: string): LinkPreview | null {
  const { document } = parseHTML(html)
  const meta = (...names: string[]) => names.map((name) => document.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute('content')?.trim()).find(Boolean) ?? null
  const title = meta('og:title', 'twitter:title') ?? document.querySelector('title')?.textContent?.trim()
  if (!title) return null
  return {
    title,
    description: meta('og:description', 'twitter:description', 'description'),
    image: absolute(meta('og:image', 'twitter:image'), url),
    site: meta('og:site_name') ?? new URL(url).hostname.replace(/^www\./, ''),
    icon: absolute(document.querySelector('link[rel~="icon"]')?.getAttribute('href') ?? '/favicon.ico', url),
  }
}

/** A Wikipedia article as Wikipedia sums it up: its opening and picture, which its page doesn't say for sharing. */
async function article(url: URL): Promise<LinkPreview | null> {
  const title = url.pathname.slice('/wiki/'.length)
  const summary = await get(`${url.origin}/api/rest_v1/page/summary/${title}`, { accept: 'application/json', largest: LARGEST })
  const { title: shown, extract, thumbnail } = JSON.parse(summary.body)
  return shown ? { title: shown, description: extract || null, image: absolute(thumbnail?.source, url.href), site: 'Wikipedia', icon: `${url.origin}/favicon.ico` } : null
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
  if (kept && kept.at > Date.now() - KEPT) return kept.preview
  const loading = load(link)
  known.set(link, { preview: loading, at: Date.now() })
  return loading
}
