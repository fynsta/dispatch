// What web pages say for feeds: the feeds and icons a page names in its head, its addresses made absolute, and its
// embeds and srcsets as the reader shows them.
import { decodeEntities, parseHtmlFragment } from '../text/html.ts'
import { shownHost, webUrl } from '../net/hosts.ts'
import { escapeHtml as escape } from '../text/escape.ts'

/** `href` made absolute against `base`, when it is a web address. */
export const absolute = (href: unknown, base?: string) => (href ? (webUrl(href, base)?.href ?? null) : null)

/**
 * The feeds a page advertises in its head as <link rel="alternate" type="application/rss+xml" href="…">, with titles.
 * `subscribe` separately tries common paths for pages that advertise none.
 */
export function feedLinks(html: string, url: string) {
  const found: { url: string; title: string }[] = []
  for (const attribute of linkTags(html)) {
    if (!/\balternate\b/i.test(attribute('rel') ?? '')) continue
    if (!/^application\/(?:rss\+xml|atom\+xml|feed\+json|json)$/i.test(attribute('type')?.trim() ?? '')) continue
    const href = absolute(decodeEntities(attribute('href') ?? ''), url)
    if (href && !found.some((f) => f.url === href)) found.push({ url: href, title: decodeEntities(attribute('title') ?? '') })
  }
  return found
}

/**
 * The icons a page names in its head, best candidates first: apple-touch-icon, then other icons by size descending, then
 * /favicon.ico, where browsers look when a page names none.
 */
export function iconLinks(html: string, url: string) {
  const found = []
  for (const attribute of linkTags(html)) {
    const rel = (attribute('rel') ?? '').toLowerCase().split(/\s+/)
    if (!rel.includes('icon') && !rel.includes('apple-touch-icon')) continue
    const href = absolute(decodeEntities(attribute('href') ?? ''), url)
    const size = Math.max(0, ...(attribute('sizes') ?? '').split(/\s+/).map((s) => parseInt(s) || 0))
    if (href) found.push({ href, rank: rel.includes('apple-touch-icon') ? 10_000 : size })
  }
  const listed = found.sort((a, b) => b.rank - a.rank).map((f) => f.href)
  const fallback = absolute('/favicon.ico', url)
  return [...new Set([...listed, ...(fallback ? [fallback] : [])])]
}

/** Yields each <link> tag of a page as a function that reads an attribute by name. */
function* linkTags(html: string): Generator<(name: string) => string | undefined> {
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    yield (name) => tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))?.slice(1).find((v) => v !== undefined)
  }
}

/**
 * The HTML with each embed as a link, as the reader loads no embeds: a YouTube video as its thumbnail (the frame's
 * `dispatch-video` puts a play button on it), anything else as a card named by its title or host (`dispatch-embed`).
 */
export function withEmbedsLinked(html: string) {
  if (!/<iframe\b/i.test(html)) return html
  const document = parseHtmlFragment(html)
  for (const frame of document.querySelectorAll('iframe')) {
    const src = webAddress(frame.getAttribute('src') ?? '')
    if (src) frame.outerHTML = `<p>${embedLink(src, frame.getAttribute('title')?.trim())}</p>`
  }
  return document.body.innerHTML
}

function embedLink(src: URL, title?: string) {
  const video = /^(?:www\.)?youtube(?:-nocookie)?\.com$/.test(src.hostname) && /^\/embed\/([\w-]{11})$/.exec(src.pathname)?.[1]
  if (video) return `<a class="dispatch-video" href="https://www.youtube.com/watch?v=${video}"><img src="https://i.ytimg.com/vi/${video}/hqdefault.jpg" alt="${escape(title ?? '')}"></a>`
  return `<a class="dispatch-embed" href="${escape(src.href)}">${escape(title || shownHost(src))}</a>`
}

/** `src` as an http(s) URL, a protocol-relative one taken as https; null for anything else. */
function webAddress(src: string) {
  try {
    const url = new URL(src.startsWith('//') ? `https:${src}` : src)
    return /^https?:$/.test(url.protocol) ? url : null
  } catch {
    return null
  }
}

/**
 * Parses a srcset into [URL passed through `resolve`, descriptor (" 2x"), leading whitespace] entries. Like browsers, a
 * URL runs to the next whitespace, commas included (Substack's do), and only a comma after the URL or after its
 * descriptor starts the next entry.
 */
export function srcset(value: string, resolve: (address: string) => string) {
  const pictures: [ string, string, string ][] = []
  let rest = value
  while (rest) {
    // The pattern matches any string, including the empty one.
    const [, before, word] = (rest.match(/^,*(\s*),*(\S*)/) as RegExpMatchArray)
    if (!word) break
    // A URL ending in commas has no descriptor; otherwise the descriptor runs to the next comma.
    const address = word.replace(/,+$/, '')
    rest = rest.slice(rest.indexOf(word) + word.length)
    const size = address === word ? (rest.match(/^[^,]*/) as RegExpMatchArray)[0] : ''
    rest = rest.slice(size.length)
    pictures.push([resolve(address), size.replace(/\s+$/, ''), before])
  }
  return pictures
}
