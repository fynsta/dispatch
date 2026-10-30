/*
 * What mail would load from the web. Trackers, images there only to tell the sender the mail was opened, are found and
 * never loaded, even with images shown; the other images, while images are off, stay as boxes that show one at a time.
 */

import { useMemo, useState } from 'react'

/** An image that tells whoever sent the mail it was opened, and the company that counts it, or the site where it isn't known. */
export type Tracker = { url: string; by: string }

// Those who count mail opened, by their hosts and, where the host serves other images too, by the path of their pixel.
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
]
// The paths open-tracking pixels go by wherever they are served from.
const OPEN_PATH = /\/(?:track(?:ing)?\/open|wf\/open|open\.(?:php|aspx|gif)|e\/o\/|beacon|pixel(?:\.gif|\.png)?)(?:[/?.]|$)/i
// An image this small shows nothing; one that is there must be there to be loaded.
const TINY = 2

// A tag ends at the first > outside a quoted value, as `alt="a>b"` shows; each step is taken once (a lookahead held by \1), so an unclosed quote costs no more than the text.
const IMG = /<img\b(?:(?=("[^"]*"|'[^']*'|[^>"']|["']))\1)*>/gi
const REMOTE = /^\s*(?:https?:)?\/\//i
// Backgrounds from the web, which load as images do: a table's or a cell's `background`, and CSS's url(), in a style
// attribute or a style sheet; the address in group 1 or 2.
const BACKGROUND = /\bbackground\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi
// Written so that nothing can be matched two ways, which keeps mail with an unclosed url( from taking time quadratic or
// worse: an unquoted address runs to the next ) and may not hold a ( or a quote, and its trailing blanks are left to the reader (`unentity` trims).
const URL_OF = /url\((?:\s*"([^"]*)"\s*|\s*'([^']*)'\s*|([^()'"]*))\)/gi
// An address as HTML writes it in an attribute: & as &amp; or &#38;, and quoted, in a style, by &quot;.
const unentity = (text: string) => text.replace(/&quot;|&#0*34;/gi, '').replace(/&amp;|&#0*38;|&#x0*26;/gi, '&').trim()

/** An `<img>` tag's attributes, read by the browser's own parser into a template, which loads nothing. */
function imageOf(tag: string) {
  const template = document.createElement('template')
  template.innerHTML = tag
  return template.content.querySelector('img')
}

/** The trackers in HTML mail, each address once. */
export function trackersIn(html: string): Tracker[] {
  const found = new Map<string, Tracker>()
  for (const [tag] of html.matchAll(IMG)) {
    const img = imageOf(tag)
    const src = img?.getAttribute('src') ?? ''
    if (!img || !REMOTE.test(src) || found.has(src)) continue
    const by = trackerOf(src, img)
    if (by) found.set(src, { url: src, by })
  }
  // A background shows no size to go by, so only its address tells it is a tracker.
  for (const match of [...html.matchAll(BACKGROUND), ...html.matchAll(URL_OF)]) {
    const src = unentity(match[1] ?? match[2] ?? match[3] ?? '')
    if (!REMOTE.test(src) || found.has(src)) continue
    const by = trackerOf(src)
    if (by) found.set(src, { url: src, by })
  }
  // What the patterns above cannot read, as a browser's parser does: a > inside an attribute, a srcset, an image button, a
  // poster, an SVG image, a source of a picture, image-set() and addresses written with entities.
  if (html.includes('//')) {
    const doc = new DOMParser().parseFromString(html, 'text/html')
    for (const { url, img } of loadsOf(doc)) {
      if (found.has(url)) continue
      const by = trackerOf(url, img)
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

// The attributes whose address a page asks the web for: `href` only on an SVG image.
const LOADING = ['src', 'poster', 'background', 'data']
const IMAGE_SET = /image-set\(([^()]*)\)/gi
const QUOTED = /"([^"]*)"|'([^']*)'/g

/** The addresses in CSS that it asks the web for: url() and the strings of image-set(). */
function cssUrls(css: string) {
  const urls: string[] = []
  for (const match of css.matchAll(URL_OF)) urls.push((match[1] ?? match[2] ?? match[3] ?? '').trim())
  for (const set of css.matchAll(IMAGE_SET)) for (const quoted of set[1].matchAll(QUOTED)) urls.push((quoted[1] ?? quoted[2]).trim())
  return urls.filter((url) => REMOTE.test(url))
}

/** Every address from the web a parsed page would load, with the image it is of, and how to take it out. */
function loadsOf(doc: Document) {
  const loads: { url: string; img?: HTMLImageElement; remove: () => void }[] = []
  for (const element of doc.querySelectorAll('*')) {
    const img = element instanceof HTMLImageElement ? element : undefined
    const remove = (attribute: string) => () => (img ? element.remove() : element.removeAttribute(attribute))
    for (const attribute of [...LOADING, ...(element.localName === 'image' ? ['href', 'xlink:href'] : [])]) {
      const url = element.getAttribute(attribute)?.trim() ?? ''
      if (REMOTE.test(url)) loads.push({ url, img, remove: remove(attribute) })
    }
    // A srcset lists addresses with sizes; one of them a tracker takes the whole set.
    for (const candidate of (element.getAttribute('srcset') ?? '').split(',')) {
      const url = candidate.trim().split(/\s+/)[0] ?? ''
      if (REMOTE.test(url)) loads.push({ url, img, remove: remove('srcset') })
    }
  }
  return loads
}

/** Who counts an image as mail opened: a company known to, or the site of an image too small or hidden to be seen. */
function trackerOf(src: string, img?: HTMLImageElement) {
  let url: URL
  try {
    url = new URL(src.trim(), 'https://example.invalid')
  } catch {
    return null
  }
  const host = url.hostname.toLowerCase()
  const known = KNOWN.find(([name, , path]) => name.test(host) && (!path || path.test(url.pathname + url.search)))
  if (known) return known[1]
  return OPEN_PATH.test(url.pathname) || (img && unseen(img)) ? siteOf(host) : null
}

/** Whether an image would not be seen: hidden, or no more than a pixel or two on each side it says. */
function unseen(img: HTMLImageElement) {
  const style = img.style
  if (img.hidden || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return true
  const sides = [img.getAttribute('width') || style.width, img.getAttribute('height') || style.height].filter(Boolean).map((side) => parseFloat(side!))
  return sides.length > 0 && sides.every((side) => side <= TINY)
}

/** A host's site, its last two names: email.shop.example → shop.example; an address by number as it is. */
const siteOf = (host: string) => (/^[\d.]+$|:/.test(host) ? host : host.split('.').slice(-2).join('.'))

/** The companies behind trackers, each once, as "Mailchimp and GitHub" would list them. */
export const trackersBy = (trackers: Tracker[]) => [...new Set(trackers.map((tracker) => tracker.by))]

/**
 * HTML mail as its frame shows it: its trackers, and the mail without them; and the images from the web shown one at a
 * time while the rest are off, for now.
 */
export function useFramePictures(html?: string | null) {
  const trackers = useMemo(() => (html ? trackersIn(html) : []), [html])
  const clean = useMemo(() => html && withoutTrackers(html, trackers), [html, trackers])
  const [shown, setShown] = useState<string[]>([])
  const showOne = (src: string) => setShown((all) => (all.includes(src) ? all : [...all, src]))
  return { trackers, html: clean, shown, showOne }
}

/** HTML mail without its trackers, which then nothing ever loads: their images go, and their backgrounds become none. */
export function withoutTrackers(html: string, trackers: Tracker[]) {
  if (!trackers.length) return html
  const urls = new Set(trackers.map((tracker) => tracker.url))
  const tracking = (...match: (string | undefined)[]) => urls.has(unentity(match[1] ?? match[2] ?? match[3] ?? ''))
  const out = html
    .replace(IMG, (tag) => (urls.has(imageOf(tag)?.getAttribute('src') ?? '') ? '' : tag))
    .replace(BACKGROUND, (whole, ...match) => (tracking(whole, ...match) ? '' : whole))
    .replace(URL_OF, (whole, ...match) => (tracking(whole, ...match) ? 'none' : whole))
  // What is left of them, as the browser's parser reads the page: taken out of it, and the page written again only then.
  if (!out.includes('//')) return out
  const doc = new DOMParser().parseFromString(out, 'text/html')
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
  return changed ? doc.documentElement.outerHTML : out
}

/**
 * HTML mail with its images off: images from the web keep their place, as boxes, but lose their addresses, kept as
 * `data-blocked-src`, unless they are among `shown`. `allowed` are what the frame's policy then lets load: those images
 * alone, by their addresses without their queries, as a policy matches them.
 */
export function imagesOff(html: string, shown: string[] = []): { html: string; allowed: string[] } {
  const allowed = new Set<string>()
  const off = html.replace(IMG, (tag) => {
    const src = imageOf(tag)?.getAttribute('src') ?? ''
    const one = shown.includes(src) && sourceOf(src)
    if (one) one.forEach((source) => allowed.add(source))
    // A shown image loads its one address, not the others of its srcset.
    return tag.replace(one ? /\b(srcset)(\s*=)/gi : /\b(src|srcset)(\s*=\s*["']?\s*(?:https?:)?\/\/)/gi, 'data-blocked-$1$2')
  })
  return { html: off, allowed: [...allowed] }
}

/** An image's address as a Content-Security-Policy source: its scheme, host and path, with what would end a source escaped. */
function sourceOf(src: string): string[] | null {
  if (!REMOTE.test(src)) return null
  try {
    const url = new URL(src.trim(), 'https://example.invalid')
    const path = url.pathname.replace(/[;,']/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    const where = `//${url.host}${path}`
    // Without a scheme of its own, it loads by the page's.
    return /^\s*\/\//.test(src) ? [`http:${where}`, `https:${where}`] : [`${url.protocol}${where}`]
  } catch {
    return null
  }
}
