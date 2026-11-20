/*
 * Handles what mail would load from the web. Trackers (images that only tell the sender the mail was opened) are
 * detected and never loaded, even when images are shown; other images, while images are off, stay as placeholder
 * boxes that can be shown one at a time.
 */

import { useMemo, useState } from 'react'

/** A tracking image: its URL and who counts the opens (the company, or the site when unknown). */
export type Tracker = { url: string; by: string }

// Known open-tracking services by host and, where the host also serves other images, by the path of their pixel.
const KNOWN: [host: RegExp, by: string, path?: RegExp][] = [
  [/(?:^|\.)list-manage\.com$/, 'Mailchimp', /\/track\/open/],
  [/(?:^|\.)mcusercontent\.com$/, 'Mailchimp', /\/track\/open/],
  [/(?:^|\.)sendgrid\.net$/, 'SendGrid', /\/wf\/open|\/trk/],
  [/(?:^|\.)(?:hubspot|hubspotemail|hubspotlinks|hs-analytics|sidekickopen\d*)\.(?:com|net)$/, 'HubSpot', /\/(?:__ptq\.gif|e\d*\/|o\/|Ctc\/|track)/],
  [/(?:^|\.)mailtrack\.io$/, 'Mailtrack'],
  [/(?:^|\.)superhuman\.com$/, 'Superhuman', /^\/[^/]+$/],
  [/(?:^|\.)yesware\.com$/, 'Yesware'],
  [/(?:^|\.)mailfoogae\.appspot\.com$/, 'Streak'],
  [/(?:^|\.)mixmax\.com$/, 'Mixmax', /\/(?:api\/)?track/],
  [/(?:^|\.)exct\.net$/, 'Salesforce', /open/i],
  [/(?:^|\.)rs6\.net$/, 'Constant Contact', /\/on\.jsp/],
  [/(?:^|\.)(?:createsend\d*|cmail\d+)\.com$/, 'Campaign Monitor', /\/t\//],
  [/(?:^|\.)(?:intercom-mail\.com|intercom\.io)$/, 'Intercom', /\/(?:o|open|q)\//],
  [/(?:^|\.)customer\.io$/, 'Customer.io', /\/e\/o\//],
  [/(?:^|\.)pstmrk\.it$/, 'Postmark'],
  [/(?:^|\.)awstrack\.me$/, 'Amazon SES', /\/I0\//],
  [/(?:^|\.)klaviyomail\.com$|(?:^|\.)klclick\d*\.com$/, 'Klaviyo', /open|\/o\//],
  [/(?:^|\.)(?:sendibt\d*|sendibw\d*|sendibm\d*)\.com$/, 'Brevo'],
  [/(?:^|\.)mailgun\.(?:org|net)$/, 'Mailgun', /\/o\//],
  [/(?:^|\.)substack\.com$/, 'Substack', /\/o\//],
  [/(?:^|\.)mlsend\.com$/, 'MailerLite', /\/o\//],
  [/(?:^|\.)google-analytics\.com$/, 'Google Analytics'],
  [/(?:^|\.)facebook\.com$/, 'Facebook', /email_open_log_pic/],
  [/(?:^|\.)linkedin\.com$/, 'LinkedIn', /\/emimp\//],
  [/(?:^|\.)github\.com$/, 'GitHub', /\/notifications\/beacon\//],
  [/(?:^|\.)zendesk\.com$/, 'Zendesk', /\/tracking\/open/],
  [/(?:^|\.)salesloft\.com$/, 'Salesloft', /\/t\//],
  [/(?:^|\.)outreach\.io$/, 'Outreach', /\/(?:api\/)?(?:t|o)\//],
  [/./, 'SendGrid', /^\/wf\/open\?upn=/],
  [/./, 'Oracle Responsys', /^\/ee\/v1\/open\?|^\/pub\/as\?_ri_=/],
]
// Path patterns of open-tracking pixels, whichever host serves them.
const OPEN_PATH = /\/(?:track(?:ing)?\/open|wf\/open|open\.(?:php|aspx|gif)|e\/o\/|beacon|pixel(?:\.gif|\.png)?)(?:[/?.]|$)/i
// Images at most this many px on a side show nothing, so they are only there to be loaded.
const TINY = 2

// Matches an <img> tag, which ends at the first > outside a quoted value (`alt="a>b"`). Each step is matched once (a
// lookahead captured by \1), so an unclosed quote costs no more than linear time.
const IMG = /<img\b(?:(?=("[^"]*"|'[^']*'|[^>"']|["']))\1)*>/gi
const REMOTE = /^\s*(?:https?:)?\/\//i
// Remote backgrounds, which load like images: the `background` attribute of a table or cell. The URL is in group 1, 2 or 3.
const BACKGROUND = /\bbackground\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi
// CSS url(), in a style attribute or stylesheet. Written so nothing can match two ways, which keeps mail with an
// unclosed url( from taking quadratic time: an unquoted URL runs to the next ) and can't contain ( or a quote; trailing
// blanks are left to `unentity`, which trims.
const URL_OF = /url\((?:\s*"([^"]*)"\s*|\s*'([^']*)'\s*|([^()'"]*))\)/gi
// Decodes a URL as written in an HTML attribute: & as &amp; or &#38;, and (in a style) quotes as &quot;.
const unentity = (text: string) => text.replace(/&quot;|&#0*34;/gi, '').replace(/&amp;|&#0*38;|&#x0*26;/gi, '&').trim()

/** Parses an `<img>` tag into a template element (which loads nothing) to read its attributes. */
function imageOf(tag: string) {
  const template = document.createElement('template')
  template.innerHTML = tag
  return template.content.querySelector('img')
}

/** The trackers in HTML mail, each URL once; `ownSite` is the site of the feed the HTML came from. */
export function trackersIn(html: string, ownSite?: string): Tracker[] {
  const found = new Map<string, Tracker>()
  for (const [tag] of html.matchAll(IMG)) {
    const img = imageOf(tag)
    const src = img?.getAttribute('src') ?? ''
    if (!img || !REMOTE.test(src) || found.has(src)) continue
    const by = trackerOf(src, img, ownSite)
    if (by) found.set(src, { url: src, by })
  }
  // A background has no size to go by, so only its URL can identify a tracker.
  for (const match of [...html.matchAll(BACKGROUND), ...html.matchAll(URL_OF)]) {
    const src = unentity(match[1] ?? match[2] ?? match[3] ?? '')
    if (!REMOTE.test(src) || found.has(src)) continue
    const by = trackerOf(src)
    if (by) found.set(src, { url: src, by })
  }
  // What the regexes above can't read but a real HTML parser can: a > inside an attribute, srcset, image buttons,
  // posters, SVG images, picture sources, image-set() and URLs written with entities.
  if (html.includes('//')) {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    for (const { url, img } of loadsOf(doc)) {
      if (found.has(url)) continue
      const by = trackerOf(url, img, ownSite)
      if (by) found.set(url, { url, by })
    }
    for (const element of doc.querySelectorAll('style, [style]')) {
      for (const url of cssUrls(element.localName === 'style' ? (element.textContent ?? '') : (element.getAttribute('style') ?? ''))) {
        const by = !found.has(url) && trackerOf(url)
        if (by) found.set(url, { url, by })
      }
    }
  }
  return [...found.values()]
}

// Attributes whose URL makes the page load from the web (`href` only counts on an SVG image).
const LOADING = ['src', 'poster', 'background', 'data']
const IMAGE_SET = /image-set\(([^()]*)\)/gi
const QUOTED = /"([^"]*)"|'([^']*)'/g

/** The remote URLs in CSS: url() and the strings in image-set(). */
function cssUrls(css: string) {
  const urls: string[] = []
  for (const match of css.matchAll(URL_OF)) urls.push((match[1] ?? match[2] ?? match[3] ?? '').trim())
  for (const set of css.matchAll(IMAGE_SET)) for (const quoted of set[1].matchAll(QUOTED)) urls.push((quoted[1] ?? quoted[2]).trim())
  return urls.filter((url) => REMOTE.test(url))
}

/** Every remote URL a parsed page would load, with its image element (if any) and a function that removes it. */
function loadsOf(doc: Document) {
  const loads: { url: string; img?: HTMLImageElement; remove: () => void }[] = []
  for (const element of doc.querySelectorAll('*')) {
    const img = element instanceof HTMLImageElement ? element : undefined
    const remove = (attribute: string) => () => (img ? element.remove() : element.removeAttribute(attribute))
    for (const attribute of [...LOADING, ...(element.localName === 'image' ? ['href', 'xlink:href'] : [])]) {
      const url = element.getAttribute(attribute)?.trim() ?? ''
      if (REMOTE.test(url)) loads.push({ url, img, remove: remove(attribute) })
    }
    // A srcset lists URLs with sizes; if one is a tracker the whole set is removed.
    for (const candidate of (element.getAttribute('srcset') ?? '').split(',')) {
      const url = candidate.trim().split(/\s+/)[0] ?? ''
      if (REMOTE.test(url)) loads.push({ url, img, remove: remove('srcset') })
    }
  }
  return loads
}

/**
 * Who counts the image as an open: a known company, or the site of a pixel, or of a hidden image whose address can
 * tell readers apart; null if it isn't a tracker. A hidden image from `ownSite` (a feed's) isn't one.
 */
function trackerOf(src: string, img?: HTMLImageElement, ownSite?: string) {
  const url = urlOf(src)
  if (!url) return null
  const host = url.hostname.toLowerCase()
  const known = KNOWN.find(([name, , path]) => name.test(host) && (!path || path.test(url.pathname + url.search)))
  if (known) return known[1]
  const site = siteOf(host)
  const hiddenTracker = img && hidden(img) && site !== ownSite && identifies(url)
  return OPEN_PATH.test(url.pathname) || (img && tiny(img)) || hiddenTracker ? site : null
}

/** Whether an image is at most TINY px on every side it specifies, so it shows nothing. */
function tiny(img: HTMLImageElement) {
  const style = img.style
  const sides = [img.getAttribute('width') || style.width, img.getAttribute('height') || style.height].filter(Boolean).map((side) => parseFloat(side!))
  return sides.length > 0 && sides.every((side) => side <= TINY)
}

/** Whether an image is hidden, which newsletters also do to pictures meant for another screen size. */
function hidden(img: HTMLImageElement) {
  const style = img.style
  return img.hidden || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0'
}

// A path segment long and random enough to name one recipient.
const TOKEN = /[A-Za-z0-9_-]{16,}/

/** Whether an address can differ per reader: it has a query, or a path segment like a token with digits in it. */
const identifies = (url: URL) => url.search.length > 1 || url.pathname.split('/').some((segment) => TOKEN.test(segment) && /\d/.test(segment))

/** A host's site, its last two labels: email.shop.example → shop.example; an IP address is kept as is. */
const siteOf = (host: string) => (/^[\d.]+$|:/.test(host) ? host : host.split('.').slice(-2).join('.'))

/** The site of a page's URL, such as a feed item's link; undefined without one. */
export function siteOfPage(link?: string | null) {
  try {
    return link ? siteOf(new URL(link).hostname.toLowerCase()) : undefined
  } catch {
    return undefined
  }
}

/** The distinct companies behind the trackers, each with the hosts their pixels would have been fetched from. */
export function trackersBy(trackers: Tracker[]) {
  const hosts = new Map<string, Set<string>>()
  for (const { url, by } of trackers) {
    const of = hosts.get(by) ?? new Set()
    const host = urlOf(url)?.hostname.toLowerCase()
    if (host) of.add(host)
    hosts.set(by, of)
  }
  return [...hosts].map(([by, of]) => ({ by, hosts: [...of] }))
}

/** An image's address as written in mail, parsed; null if it can't be. */
function urlOf(src: string) {
  try {
    return new URL(src.trim(), 'https://example.invalid')
  } catch {
    return null
  }
}

/** State for a mail frame: the trackers found, the HTML without them, and the remote images the user has shown one at a time. */
export function useFramePictures(html?: string | null, ownSite?: string) {
  const trackers = useMemo(() => (html ? trackersIn(html, ownSite) : []), [html, ownSite])
  const clean = useMemo(() => html && withoutTrackers(html, trackers), [html, trackers])
  const [shown, setShown] = useState<string[]>([])
  const showOne = (src: string) => setShown((all) => (all.includes(src) ? all : [...all, src]))
  return { trackers, html: clean, shown, showOne }
}

/** The HTML with trackers removed so nothing loads them: their images are deleted and their backgrounds become `none`. */
export function withoutTrackers(html: string, trackers: Tracker[]) {
  if (!trackers.length) return html
  const urls = new Set(trackers.map((tracker) => tracker.url))
  const tracking = (...match: (string | undefined)[]) => urls.has(unentity(match[1] ?? match[2] ?? match[3] ?? ''))
  const stripped = html
    .replace(IMG, (tag) => (urls.has(imageOf(tag)?.getAttribute('src') ?? '') ? '' : tag))
    .replace(BACKGROUND, (whole, ...match) => (tracking(whole, ...match) ? '' : whole))
    .replace(URL_OF, (whole, ...match) => (tracking(whole, ...match) ? 'none' : whole))
  // Remove the remaining trackers as a real HTML parser reads the page, and reserialize only if something changed.
  if (!stripped.includes('//')) return stripped
  const doc = new DOMParser().parseFromString(stripped, 'text/html')
  let changed = false
  for (const load of loadsOf(doc)) {
    if (!urls.has(load.url)) continue
    load.remove()
    changed = true
  }
  const cleaned = (css: string) => {
    const without = css
      .replace(IMAGE_SET, (whole, set: string) => ([...set.matchAll(QUOTED)].some((quoted) => urls.has((quoted[1] ?? quoted[2]).trim())) ? 'none' : whole))
      .replace(URL_OF, (whole, ...match) => (urls.has((match[0] ?? match[1] ?? match[2] ?? '').trim()) ? 'none' : whole))
    if (without !== css) changed = true
    return without
  }
  for (const element of doc.querySelectorAll('style, [style]')) {
    if (element.localName === 'style') element.textContent = cleaned(element.textContent ?? '')
    else element.setAttribute('style', cleaned(element.getAttribute('style') ?? ''))
  }
  return changed ? doc.documentElement.outerHTML : stripped
}

/**
 * Turns remote images off: they keep their place as boxes but their URLs move to `data-blocked-src`, unless the URL is
 * in `shown`. `allowed` lists the Content-Security-Policy sources for those shown images only (URL without query,
 * as a policy matches them).
 */
export function imagesOff(html: string, shown: string[] = []): { html: string; allowed: string[] } {
  const allowed = new Set<string>()
  const off = html.replace(IMG, (tag) => {
    const src = imageOf(tag)?.getAttribute('src') ?? ''
    const sources = shown.includes(src) && sourceOf(src)
    if (sources) sources.forEach((source) => allowed.add(source))
    // A shown image loads only its src, not the other URLs of its srcset.
    return tag.replace(sources ? /\b(srcset)(\s*=)/gi : IMAGE_SOURCES, 'data-blocked-$1$2')
  })
  return { html: off, allowed: [...allowed] }
}

/** The HTML with stylesheet links taken out and remote images, backgrounds and posters turned off, as printing wants it. */
export const remoteOff = (html: string) => html.replace(/<link\b[^>]*>/gi, '').replace(LOADING_REMOTE, 'data-blocked-$1$2')

/** Whether the mail would load anything from the web (images, backgrounds, styles, fonts), any of which can tell the sender it was opened. */
export const hasRemoteContent = (html: string) =>
  // Whitespace and quotes are each matched in only one way, so long runs of whitespace take linear time.
  /\b(?:src|srcset|background|poster)\s*=\s*(?:["']\s*)?(?:https?:)?\/\/|url\(\s*(?:["']\s*)?(?:https?:)?\/\/|<link\b[^<>]*\bhref\s*=\s*(?:["']\s*)?(?:https?:)?\/\//i.test(html)

const remoteIn = (attributes: string) => new RegExp(String.raw`\b(${attributes})(\s*=\s*["']?\s*(?:https?:)?\/\/)`, 'gi')
const IMAGE_SOURCES = remoteIn('src|srcset')
const LOADING_REMOTE = remoteIn('src|srcset|background|poster')

/** An image URL as Content-Security-Policy sources: scheme, host and path, with characters that would end a source percent-escaped. */
function sourceOf(src: string): string[] | null {
  if (!REMOTE.test(src)) return null
  try {
    const url = new URL(src.trim(), 'https://example.invalid')
    const path = url.pathname.replace(/[;,']/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    const hostAndPath = `//${url.host}${path}`
    // A protocol-relative URL loads with the page's scheme, so allow both.
    return /^\s*\/\//.test(src) ? [`http:${hostAndPath}`, `https:${hostAndPath}`] : [`${url.protocol}${hostAndPath}`]
  } catch {
    return null
  }
}
