import { useMemo, useState } from 'react'
import { siteOf } from '../../../server/net/hosts.ts'
import { escapeHtml } from '../../../server/text/escape.ts'
import { pixelOf } from '../../../server/trust/trackers.ts'

export type Tracker = { url: string; by: string }

const OPEN_PATH = /\/(?:track(?:ing)?\/open|wf\/open|open\.(?:php|aspx|gif)|e\/o\/|beacon|pixel(?:\.gif|\.png)?)(?:[/?.]|$)/i
const TINY_SIDE_PX = 2

// Each step is matched once (a lookahead captured by \1), so an unclosed quote costs linear time.
const IMG = /<img\b(?:(?=("[^"]*"|'[^']*'|[^>"']|["']))\1)*>/gi
const REMOTE = /^\s*(?:https?:)?\/\//i
const BACKGROUND = /\bbackground\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi
// Nothing can match two ways, so mail with an unclosed url( can't take quadratic time.
const URL_OF = /url\((?:\s*"([^"]*)"\s*|\s*'([^']*)'\s*|([^()'"]*))\)/gi
const unentity = (text: string) => text.replace(/&quot;|&#0*34;/gi, '').replace(/&amp;|&#0*38;|&#x0*26;/gi, '&').trim()

function imageOf(tag: string) {
  const template = document.createElement('template')
  template.innerHTML = tag
  return template.content.querySelector('img')
}

export function trackersIn(html: string, ownSite?: string): Tracker[] {
  const found = new Map<string, Tracker>()
  for (const [tag] of html.matchAll(IMG)) {
    const img = imageOf(tag)
    const src = img?.getAttribute('src') ?? ''
    if (!img || !REMOTE.test(src) || found.has(src)) continue
    const by = trackerOf(src, img, ownSite)
    if (by) found.set(src, { url: src, by })
  }
  for (const match of [...html.matchAll(BACKGROUND), ...html.matchAll(URL_OF)]) {
    const src = unentity(match[1] ?? match[2] ?? match[3] ?? '')
    if (!REMOTE.test(src) || found.has(src)) continue
    const by = trackerOf(src)
    if (by) found.set(src, { url: src, by })
  }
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

const LOADING = ['src', 'poster', 'background', 'data']
const IMAGE_SET = /image-set\(([^()]*)\)/gi
const QUOTED = /"([^"]*)"|'([^']*)'/g

function cssUrls(css: string) {
  const urls: string[] = []
  for (const match of css.matchAll(URL_OF)) urls.push((match[1] ?? match[2] ?? match[3] ?? '').trim())
  for (const set of css.matchAll(IMAGE_SET)) for (const quoted of set[1].matchAll(QUOTED)) urls.push((quoted[1] ?? quoted[2]).trim())
  return urls.filter((url) => REMOTE.test(url))
}

function loadsOf(doc: Document) {
  const loads: { url: string; img?: HTMLImageElement; remove: () => void }[] = []
  for (const element of doc.querySelectorAll('*')) {
    const img = element instanceof HTMLImageElement ? element : undefined
    const remove = (attribute: string) => () => (img ? element.remove() : element.removeAttribute(attribute))
    for (const attribute of [...LOADING, ...(element.localName === 'image' ? ['href', 'xlink:href'] : [])]) {
      const url = element.getAttribute(attribute)?.trim() ?? ''
      if (REMOTE.test(url)) loads.push({ url, img, remove: remove(attribute) })
    }
    for (const candidate of (element.getAttribute('srcset') ?? '').split(',')) {
      const url = candidate.trim().split(/\s+/)[0] ?? ''
      if (REMOTE.test(url)) loads.push({ url, img, remove: remove('srcset') })
    }
  }
  return loads
}

function trackerOf(src: string, img?: HTMLImageElement, ownSite?: string) {
  const url = urlOf(src)
  if (!url) return null
  const host = url.hostname.toLowerCase()
  const known = pixelOf(host, url.pathname + url.search)
  if (known) return known
  const site = siteOf(host)
  const hiddenTracker = img && hidden(img) && site !== ownSite && identifies(url)
  return OPEN_PATH.test(url.pathname) || (img && tiny(img)) || hiddenTracker ? site : null
}

function tiny(img: HTMLImageElement) {
  const style = img.style
  const sides = [img.getAttribute('width') || style.width, img.getAttribute('height') || style.height].filter(Boolean).map((side) => parseFloat(side!))
  return sides.length > 0 && sides.every((side) => side <= TINY_SIDE_PX)
}

function hidden(img: HTMLImageElement) {
  const style = img.style
  return img.hidden || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0'
}

const TOKEN = /[A-Za-z0-9_-]{16,}/

const identifies = (url: URL) => url.search.length > 1 || url.pathname.split('/').some((segment) => TOKEN.test(segment) && /\d/.test(segment))

export function siteOfPage(link?: string | null) {
  try {
    return link ? siteOf(new URL(link).hostname) : undefined
  } catch {
    return undefined
  }
}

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

function urlOf(src: string) {
  try {
    return new URL(src.trim(), 'https://example.invalid')
  } catch {
    return null
  }
}

export function useFramePictures(html?: string | null, ownSite?: string) {
  const trackers = useMemo(() => (html ? trackersIn(html, ownSite) : []), [html, ownSite])
  const clean = useMemo(() => html && withoutTrackers(html, trackers), [html, trackers])
  const [shown, setShown] = useState<string[]>([])
  const showOne = (src: string) => setShown((all) => (all.includes(src) ? all : [...all, src]))
  return { trackers, html: clean, shown, showOne }
}

export function withoutTrackers(html: string, trackers: Tracker[]) {
  if (!trackers.length) return html
  const urls = new Set(trackers.map((tracker) => tracker.url))
  const tracking = (...match: (string | undefined)[]) => urls.has(unentity(match[1] ?? match[2] ?? match[3] ?? ''))
  const stripped = html
    .replace(IMG, (tag) => (urls.has(imageOf(tag)?.getAttribute('src') ?? '') ? '' : tag))
    .replace(BACKGROUND, (whole, ...match) => (tracking(whole, ...match) ? '' : whole))
    .replace(URL_OF, (whole, ...match) => (tracking(whole, ...match) ? 'none' : whole))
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

export function imagesOff(html: string, shown: string[] = []): { html: string; allowed: string[] } {
  const allowed = new Set<string>()
  const off = html.replace(IMG, (tag) => {
    const src = imageOf(tag)?.getAttribute('src') ?? ''
    const sources = shown.includes(src) && sourceOf(src)
    if (sources) sources.forEach((source) => allowed.add(source))
    return tag.replace(sources ? /\b(srcset)(\s*=)/gi : IMAGE_SOURCES, 'data-blocked-$1$2')
  })
  return { html: off, allowed: [...allowed] }
}

const MENTIONS_HEAD_TAGS = /<(?:link|meta)/i
const MOST_TIMES_WRITTEN = 6

// A page without a doctype is read by older rules, which nest its tags as the frame and the printed page, read with one, don't.
const read = (page: string) => new DOMParser().parseFromString(`<!doctype html>${page}`, 'text/html')

// A pattern cuts a tag where a browser doesn't end it, and a page written out can read as other tags than it was made of.
export function without(selector: string, html: string) {
  if (!MENTIONS_HEAD_TAGS.test(html)) return html
  let page = html
  for (let times = 0; times < MOST_TIMES_WRITTEN; times++) {
    const doc = read(page)
    if (!removeFrom(doc, selector) && times) return page
    page = doc.documentElement.outerHTML
  }
  return `<pre>${escapeHtml(read(page).body.textContent)}</pre>`
}

function removeFrom(root: ParentNode, selector: string): number {
  const found = [...root.querySelectorAll(selector)]
  for (const element of found) element.remove()
  return [...root.querySelectorAll('template')].reduce((removed, template) => removed + removeFrom(template.content, selector), found.length)
}

export const remoteOff = (html: string) => without('link', html).replace(LOADING_REMOTE, 'data-blocked-$1$2')

export const hasRemoteContent = (html: string) =>
  /\b(?:src|srcset|background|poster)\s*=\s*(?:["']\s*)?(?:https?:)?\/\/|url\(\s*(?:["']\s*)?(?:https?:)?\/\/|<link\b[^<>]*\bhref\s*=\s*(?:["']\s*)?(?:https?:)?\/\//i.test(html)

const remoteIn = (attributes: string) => new RegExp(String.raw`\b(${attributes})(\s*=\s*["']?\s*(?:https?:)?\/\/)`, 'gi')
const IMAGE_SOURCES = remoteIn('src|srcset')
const LOADING_REMOTE = remoteIn('src|srcset|background|poster')

function sourceOf(src: string): string[] | null {
  if (!REMOTE.test(src)) return null
  try {
    const url = new URL(src.trim(), 'https://example.invalid')
    if (url.port) return null
    const path = url.pathname.replace(/[;,']/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
    const hostAndPath = `//${url.host}${path}`
    return /^\s*\/\//.test(src) ? [`http:${hostAndPath}`, `https:${hostAndPath}`] : [`${url.protocol}${hostAndPath}`]
  } catch {
    return null
  }
}
