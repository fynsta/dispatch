import { decodeEntities, parseHtmlFragment } from '../text/html.ts'
import { siteOf, webUrl } from '../net/hosts.ts'
import { escapeHtml as escape } from '../text/escape.ts'

export const absolute = (href: unknown, base?: string) => (href ? (webUrl(href, base)?.href ?? null) : null)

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

function* linkTags(html: string): Generator<(name: string) => string | undefined> {
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    yield (name) => tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))?.slice(1).find((v) => v !== undefined)
  }
}

export function readable(html: string) {
  if (!/<iframe\b|data-expand-label/i.test(html)) return html
  const document = parseHtmlFragment(html)
  for (const frame of document.querySelectorAll('iframe')) {
    const src = webAddress(frame.getAttribute('src') ?? '')
    if (src) frame.outerHTML = `<p>${embedLink(src, frame.getAttribute('title')?.trim())}</p>`
  }
  // Substack's toggle holds both labels and shows one by its own stylesheet.
  for (const toggle of document.querySelectorAll('[data-expand-label] > details > summary')) {
    toggle.textContent = toggle.parentElement!.parentElement!.getAttribute('data-expand-label')
  }
  return document.body.innerHTML
}

function embedLink(src: URL, title?: string) {
  const video = /^(?:www\.)?youtube(?:-nocookie)?\.com$/.test(src.hostname) && /^\/embed\/([\w-]{11})$/.exec(src.pathname)?.[1]
  if (video) return `<a class="dispatch-video" href="https://www.youtube.com/watch?v=${video}"><img src="https://i.ytimg.com/vi/${video}/hqdefault.jpg" alt="${escape(title ?? '')}"></a>`
  return `<a class="dispatch-embed" href="${escape(src.href)}">${escape(title || siteOf(src.hostname))}</a>`
}

const webAddress = (src: string) => webUrl(src.startsWith('//') ? `https:${src}` : src)

export function srcset(value: string, resolve: (address: string) => string) {
  const pictures: [ string, string, string ][] = []
  let rest = value
  while (rest) {
    // Like browsers, a URL runs to the next whitespace, commas included (Substack's do).
    const [, before, word] = (rest.match(/^,*(\s*),*(\S*)/) as RegExpMatchArray)
    if (!word) break
    const address = word.replace(/,+$/, '')
    rest = rest.slice(rest.indexOf(word) + word.length)
    const size = address === word ? (rest.match(/^[^,]*/) as RegExpMatchArray)[0] : ''
    rest = rest.slice(size.length)
    pictures.push([resolve(address), size.replace(/\s+$/, ''), before])
  }
  return pictures
}
