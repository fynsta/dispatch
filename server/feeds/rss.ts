import { createHash } from 'node:crypto'
import { XMLParser } from 'fast-xml-parser'
import { decodeEntities, stripTags } from '../text/html.ts'
import { hostIn, shownHost, siteOf, webUrl } from '../net/hosts.ts'
import { absolute, srcset } from './pages.ts'
import { escapeHtml as escape } from '../text/escape.ts'
import { URL_PATTERN } from '../text/links.ts'
import { DAY_MS, MINUTE_MS } from '../text/dates.ts'
import { monthKey, monthsFor } from '../text/maildates.ts'
import { anyOf } from '../text/patterns.ts'

export type Item = { key: string; title: string; author: string | null; date: string | null; link: string | null; external?: string; html: string | null; text: string; plain?: string; alt?: string }

export type Feed = { title: string; siteUrl: string | null; icon: string | null; ttl?: number; items: Item[] }
export type Parsed = any

const feedParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  textNodeName: '#text',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  htmlEntities: true,
  isArray: (name: string) => ['item', 'entry', 'link', 'category', 'enclosure'].includes(name),
  stopNodes: ['title', 'description', 'content:encoded', 'content', 'summary', 'itunes:summary', 'dc:title', 'dc:description'].map((name) => `*.${name}`),
})

export function readFeed(body: string, url: string): Feed | null {
  const feed = readAny(body, url)
  return feed && { ...feed, items: distinct(feed.items) }
}

function readAny(body: string, url: string): Feed | null {
  const text = unprefixed(body.replace(/^﻿/, '').trimStart())
  if (text.startsWith('{')) return readJsonFeed(text, url)
  if (!text.startsWith('<')) return null
  let doc
  try {
    doc = feedParser.parse(text)
  } catch {
    try {
      doc = feedParser.parse(mended(text))
    } catch {
      return null
    }
  }
  if (doc.rss?.channel) return readRss(doc.rss.channel, doc.rss.channel.item ?? [], url)
  if (doc['rdf:RDF']?.channel) return readRss(doc['rdf:RDF'].channel, doc['rdf:RDF'].item ?? [], url)
  if (doc.feed) return readAtom(doc.feed, url)
  return null
}

const FEED_NAMESPACES = [
  'http://purl.org/rss/1.0/',
  'http://backend.userland.com/rss2',
  'http://blogs.law.harvard.edu/tech/rss',
  'http://my.netscape.com/rdf/simple/0.9/',
  'http://www.w3.org/2005/Atom',
  'http://purl.org/atom/ns#',
]

function unprefixed(text: string) {
  const prefixes = [...text.slice(0, 4096).matchAll(/\sxmlns:([\w.-]+)\s*=\s*["']([^"']+)["']/g)].filter(([, , ns]) => FEED_NAMESPACES.includes(ns.trim())).map(([, prefix]) => prefix)
  if (!prefixes.length) return text
  return text.replace(new RegExp(`<(/?)(?:${anyOf(prefixes)}):`, 'g'), '<$1')
}

function mended(text: string) {
  const open = (upTo: string) => {
    const stack: { name: string; at: number }[] = []
    for (const m of upTo.matchAll(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<[?!][^>]*>|<(\/?)([\w:.-]+)(?:[^>"']|"[^"]*"|'[^']*')*?(\/?)>/g)) {
      const [, closing, name, empty] = m
      if (!name || empty) continue
      if (!closing) stack.push({ name, at: m.index })
      else if (stack.some((s) => s.name === name)) while (stack.pop()?.name !== name);
    }
    return stack
  }
  let whole = text.slice(0, text.lastIndexOf('>') + 1)
  const item = open(whole).find((s) => s.name === 'item' || s.name === 'entry')
  if (item) whole = whole.slice(0, item.at)
  return whole + open(whole).reverse().map((s) => `</${s.name}>`).join('')
}

function distinct(items: Item[]): Item[] {
  const total: Map<string, number> = new Map()
  for (const item of items) total.set(item.key, (total.get(item.key) ?? 0) + 1)
  const seen: Map<string, number> = new Map()
  const linkKey = (item: Item, n: number) => createHash('sha256').update(`${item.key}\n${item.link ?? n}`).digest('hex').slice(0, 32)
  return items.map((item) => {
    const n = seen.get(item.key) ?? 0
    seen.set(item.key, n + 1)
    if (total.get(item.key) === 1) return item
    const alt = linkKey(item, n)
    return { ...item, key: n === 0 ? item.key : alt, plain: item.key, alt }
  })
}

function readRss(channel: Parsed, items: Parsed[], url: string): Feed {
  const pageLink = (links: Parsed[] | undefined) => textOf(links?.find((l) => typeof l !== 'object' || (l['#text'] && !l['@rel'])))
  const siteUrl = absolute(pageLink(channel.link), url)
  const ttl = Number(textOf(channel.ttl))
  return {
    title: clean(feedText(channel.title)) || shownHost(siteUrl ?? url),
    siteUrl,
    icon: absolute(textOf(channel.image?.url), url),
    // RSS <ttl> is in minutes.
    ...(ttl > 0 && { ttl: ttl * MINUTE_MS }),
    items: items.filter((item) => item && typeof item === 'object').map((item) => {
      const guid = [item.guid].flat()[0]
      // A guid is the item's page unless isPermaLink="false"; a guid that is not an http(s) URL is never a link.
      const permalink = String(guid?.['@isPermaLink'] ?? 'true').toLowerCase() !== 'false' && /^https?:\/\//i.test(textOf(guid).trim()) ? textOf(guid) : ''
      const link = absolute(pageLink(item.link) || permalink, siteUrl ?? url)
      const summary = stripTags(feedText(item['itunes:summary']))
      const html = feedText(item['content:encoded']) || feedText(item.description) || feedText(item['dc:description']) || (summary && plainHtml(summary)) || media(item, link)
      const title = clean(feedText(item.title) || feedText(item['dc:title']))
      const date = when(['pubDate', 'dc:date', 'dcterms:issued', 'dcterms:created', 'dcterms:modified'].map((name) => textOf(item[name])).find(Boolean))
      const author = clean(textOf(item['dc:creator']) || textOf(item.author) || textOf(item['itunes:author']))
      const enclosures = (item.enclosure ?? [] as Parsed[]).map((e: Parsed) => ({ url: absolute(e['@url'], siteUrl ?? url), type: e['@type'] }))
      return entry({ id: textOf(item.guid) || link, title, author, date, link, html, base: link ?? siteUrl ?? url, enclosures })
    }),
  }
}

function readAtom(feed: Parsed, url: string): Feed {
  const siteUrl = absolute(linkOf(feed.link), url)
  const name = (who: Parsed) => clean(textOf([who].flat()[0]?.name))
  const feedBase = absolute(feed['@xml:base'], url)
  return {
    title: clean(atomText(feed.title)) || shownHost(siteUrl ?? url),
    siteUrl,
    icon: absolute(textOf(feed.icon) || textOf(feed.logo), url),
    items: (feed.entry ?? [] as Parsed[]).filter((e: Parsed) => e && typeof e === 'object').map((e: Parsed) => {
      const alternate = absolute(linkOf(e.link), siteUrl ?? url)
      const related = absolute(e.link?.find((l: Parsed) => l['@rel'] === 'related' && onSite(l['@href'], siteUrl ?? url))?.['@href'], siteUrl ?? url)
      // A post about a page elsewhere (Daring Fireball's linked posts) has that page as its alternate link and itself as a related link on its own site.
      const own = onSite(alternate, siteUrl ?? url) ? null : related
      const link = own && own !== alternate ? own : alternate
      const content = e.content ? 'content' : 'summary'
      const entryBase = absolute(e['@xml:base'], feedBase ?? url) ?? feedBase
      const base = absolute(e[content]?.['@xml:base'], entryBase ?? url) ?? entryBase
      const enclosures = (e.link ?? [] as Parsed[]).filter((l: Parsed) => l['@rel'] === 'enclosure').map((l: Parsed) => ({ url: absolute(l['@href'], siteUrl ?? url), type: l['@type'] }))
      return entry({
        external: link === alternate ? null : alternate,
        id: textOf(e.id) || link,
        title: clean(atomText(e.title)),
        author: name(e.author) || name(feed.author),
        // Atom 0.3 calls published and updated issued and modified.
        date: when(['published', 'updated', 'issued', 'created', 'modified'].map((name) => textOf(e[name])).find(Boolean)),
        link,
        permalink: related,
        html: atomHtml(e.content) || atomHtml(e.summary) || media(e, link),
        base: base ?? link ?? siteUrl ?? url,
        enclosures,
      })
    }),
  }
}

function readJsonFeed(text: string, url: string): Feed | null {
  let feed: Parsed
  try {
    feed = JSON.parse(text)
  } catch {
    return null
  }
  if (!String(feed?.version ?? '').startsWith('https://jsonfeed.org/version/')) return null
  const siteUrl = absolute(feed.home_page_url, url)
  return {
    title: clean(feed.title) || shownHost(siteUrl ?? url),
    siteUrl,
    icon: absolute(feed.favicon ?? feed.icon, url),
    items: (Array.isArray(feed.items) ? feed.items : [] as Parsed[]).filter((item: Parsed) => item && typeof item === 'object').map((item: Parsed) => {
      const link = absolute(item.url ?? item.external_url, siteUrl ?? url)
      const external = absolute(item.external_url, siteUrl ?? url)
      const author = item.authors?.[0]?.name ?? item.author?.name ?? feed.authors?.[0]?.name
      const html = item.content_html ?? (item.content_text ? escape(item.content_text).replace(/\n/g, '<br>') : item.summary ? escape(item.summary) : '')
      const enclosures = (Array.isArray(item.attachments) ? item.attachments : [] as Parsed[]).map((a: Parsed) => ({ url: absolute(a.url, siteUrl ?? url), type: a.mime_type }))
      return entry({
        id: item.id != null ? String(item.id) : link,
        title: clean(item.title),
        author: clean(author),
        date: when(item.date_published ?? item.date_modified),
        link,
        external: external !== link ? external : null,
        html,
        base: link ?? siteUrl ?? url,
        enclosures,
      })
    }),
  }
}

function entry({ id, title, author, date, link, permalink, external: given, html: content, base, enclosures = [] }: { id?: string | null; title: string; author?: string | null; date: string | null; link: string | null; permalink?: string | null; external?: string | null; html?: string; base?: string; enclosures?: { url: string | null; type?: string }[] }): Item {
  const html = withoutPermalink(linked(absoluteIn(content ?? '', base)), [link, permalink]) + enclosures.map((e) => player(e, content ?? '')).join('')
  const text = stripTags(html)
  const key = id || createHash('sha256').update(`${title}\n${text}`).digest('hex').slice(0, 32)
  const external = given ?? headline(html, title, link)
  return { key, title: title || text.slice(0, 80) || '(no title)', author: author || null, date, link: untracked(link) ?? null, ...(external && { external: untracked(external) }), html: html || null, text }
}

function withoutPermalink(html: string, pages: (string | null | undefined)[]) {
  const ending = /<(p|div)\b[^>]*>\s*<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>[^<]*<\/a>\s*<\/\1>\s*$/i.exec(html)
  return ending && pages.includes((ending[2] ?? ending[3]).replace(/&amp;/g, '&')) ? html.slice(0, ending.index).trimEnd() : html
}

function headline(html: string, title: string, link: string | null) {
  if (!html || !title || !link) return null
  // Quotes may be curly in one and straight in the other (Techmeme).
  const plain = (text: string) => text.replace(/[“”„]/g, '"').replace(/[‘’]/g, "'")
  const titles = [title, title.replace(/\s*\([^()]*\)$/, '')].map(plain)
  for (const [, double, single, words] of html.matchAll(/<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = (double ?? single).replace(/&amp;/g, '&')
    if (titles.includes(plain(clean(words))) && /^https?:\/\//i.test(href) && !onSite(href, link)) return href
  }
  return null
}

const clean = (text: unknown) => (text ? stripTags(String(text).replace(NOT_A_TAG, '&lt;')).replace(/\s+/g, ' ').trim() : '')
const TAGS = 'a|abbr|b|big|blockquote|br|cite|code|del|div|dfn|em|font|h[1-6]|hr|i|img|ins|kbd|li|mark|ol|p|pre|q|s|samp|small|span|strike|strong|sub|sup|table|tbody|td|th|thead|tr|tt|u|ul|var|wbr'
const NOT_A_TAG = new RegExp(`<(?!/?(?:${TAGS})(?=[\\s/>])|!--|!\\[CDATA\\[)`, 'gi')

function textOf(value: Parsed): string {
  if (value == null) return ''
  if (Array.isArray(value)) return textOf(value[0])
  if (typeof value === 'object') return String(value['#text'] ?? '')
  return String(value)
}

function feedText(value: Parsed) {
  const raw = textOf(value).trim()
  const cdata = /<!\[CDATA\[([\s\S]*?)\]\]>/g
  if (/<[a-z!/]/i.test(raw.replace(cdata, ''))) return raw.replace(cdata, '$1')
  return raw
    .split(/(<!\[CDATA\[[\s\S]*?\]\]>)/)
    .map((part) => (part.startsWith('<![CDATA[') ? part.slice(9, -3) : decodeEntities(part)))
    .join('')
}

const xhtmlOf = (value: Parsed) => textOf(value).replace(/^\s*<(?:[\w-]+:)?div\b[^>]*>([\s\S]*)<\/(?:[\w-]+:)?div>\s*$/, '$1').trim()

function atomType(value: Parsed) {
  const type = (typeof value === 'object' ? value?.['@type'] : null)?.toLowerCase()
  if (type === 'xhtml' || type === 'application/xhtml+xml') return 'xhtml'
  if (type === 'html' || type === 'text/html') return 'html'
  return /<[a-z]/i.test(textOf(value).replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')) ? 'html' : 'text'
}

function atomHtml(value: Parsed) {
  if (value == null) return ''
  const type = atomType(value)
  if (type === 'xhtml') return xhtmlOf(value)
  return type === 'html' ? feedText(value) : escape(feedText(value)).replace(/\n/g, '<br>')
}

function media(item: Parsed, link: string | null) {
  const group = [item['media:group']].flat()[0] ?? item
  const picture = absolute([group['media:thumbnail'] ?? item['media:thumbnail']].flat()[0]?.['@url'], link ?? undefined)
  const described = [group['media:description'] ?? item['media:description']].flat()[0]
  const description = typeof described === 'object' && described?.['@type'] === 'html' ? textOf(described) : plainHtml(textOf(described))
  const image = picture ? `<img src="${escape(picture)}" alt="">` : ''
  return (image && `<p>${link ? `<a href="${escape(link)}">${image}</a>` : image}</p>`) + description
}

function player({ url, type = '' }: { url: string | null; type?: string }, html: string) {
  if (!url || html.includes(url)) return ''
  const src = escape(url)
  if (/^audio\//i.test(type) || (!type && /\.(?:mp3|m4a|aac|ogg|opus|wav)(?:$|\?)/i.test(url))) return `<audio controls preload="none" src="${src}"></audio>`
  if (/^video\//i.test(type) || (!type && /\.(?:mp4|m4v|mov|webm)(?:$|\?)/i.test(url))) return `<video controls preload="none" src="${src}"></video>`
  if (/^image\//i.test(type)) return `<p><img src="${src}" alt=""></p>`
  return ''
}

function linked(html: string) {
  if (!/https?:\/\//i.test(html)) return html
  let within = 0
  return html.replace(/<!--[\s\S]*?-->|<(\/?)([a-z][\w-]*)\b(?:"[^"]*"|'[^']*'|[^'">])*>|[^<]+/gi, (part, closing, name) => {
    if (name) {
      if (/^(?:a|script|style|textarea)$/i.test(name) && !part.endsWith('/>')) within = Math.max(0, within + (closing ? -1 : 1))
      return part
    }
    if (within || part.startsWith('<')) return part
    return part
      .split(/(&(?:lt|gt|quot);)/)
      .map((text) => text.replace(ADDRESSES, (address) => `<a href="${address}">${address}</a>`))
      .join('')
  })
}

const ADDRESSES = new RegExp(URL_PATTERN, 'g')

const plainHtml = (text: string) =>
  text
    .trim()
    .split(/\n\s*\n/)
    .filter(Boolean)
    .map((p) => `<p>${escape(p.trim()).replace(/\n/g, '<br>')}</p>`)
    .join('')

function absoluteIn(html: string, base?: string) {
  if (!base || !/\s(?:href|src|srcset|poster)\s*=/i.test(html)) return html
  const resolve = (value: string) => {
    const trimmed = value.trim()
    if (!trimmed || trimmed.startsWith('#') || /^[a-z][a-z\d+.-]*:/i.test(trimmed)) return value
    try {
      return new URL(trimmed, base).href
    } catch {
      return value
    }
  }
  const link = (value: string) => {
    const resolved = resolve(value)
    // URLs in HTML write & as &amp;, so unescape before reading the query and re-escape afterwards.
    const plain = resolved.replace(/&amp;/g, '&')
    const kept = untracked(plain)
    return kept === plain ? resolved : kept.replace(/&/g, '&amp;')
  }
  const set = (value: string) => srcset(value, resolve).map(([address, size, before]) => before + address + size).join(',')
  return html.replace(/<[a-z](?:"[^"]*"|'[^']*'|[^'">])*>/gi, (tag) =>
    tag.replace(/(\s(href|src|srcset|poster)\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi, (whole, start, name, double, single) => {
      const value = double ?? single
      const quote = double !== undefined ? '"' : "'"
      const kind = name.toLowerCase()
      return `${start}${quote}${kind === 'srcset' ? set(value) : kind === 'href' ? link(value) : resolve(value)}${quote}`
    }),
  )
}

function untracked<T extends string | null | undefined>(url: T): T | string {
  const [, before, query, hash = ''] = url?.match(/^([^?#]*)\?([^#]*)(#.*)?$/) ?? []
  if (query === undefined) return url
  const pairs = query.split('&')
  const kept = pairs.filter((pair) => !TRACKING.test(pair.split('=')[0]))
  if (kept.length === pairs.length) return url
  return before + (kept.some(Boolean) ? `?${kept.join('&')}` : '') + hash
}
const TRACKING = /^(?:utm_[a-z_]+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|yclid|ysclid|igshid|mc_cid|mc_eid|_hsenc|_hsmi|mkt_tok|oly_anon_id|oly_enc_id|vero_id|rb_clickid)$/i
const atomText = (value: Parsed) => {
  const type = atomType(value)
  if (type === 'xhtml') return xhtmlOf(value)
  return type === 'html' ? feedText(value) : escape(feedText(value))
}

function linkOf(links: Parsed[] = []): string | null {
  const alternates = links.filter((l) => l['@rel'] === 'alternate')
  const link = alternates.find((l) => !l['@type'] || /html/i.test(l['@type'])) ?? alternates[0] ?? links.find((l) => !l['@rel'])
  return link?.['@href'] ?? null
}

function onSite(href: string | null, site: string) {
  const page = webUrl(href ?? '', site)
  return !!page && siteOf(page.hostname) === siteOf(hostIn(site))
}

function when(text: string | undefined) {
  const value = text?.trim() ?? ''
  if (!value) return null
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})([.,]\d+)?)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i)
  const time = iso ? isoTime(iso) : Date.parse(rfc822(value))
  // Dates before 1990 or more than a year ahead are misparsed numbers.
  if (Number.isNaN(time) || new Date(time).getUTCFullYear() < 1990 || time > Date.now() + 366 * DAY_MS) return null
  return new Date(time).toISOString()
}

function isoTime([, year, month, day, hour = '00', minute = '00', second = '00', fraction = '', zone = 'Z']: RegExpMatchArray) {
  const offset = zone.toUpperCase() === 'Z' ? 'Z' : zone.replace(/^([+-]\d{2}):?(\d{2})?$/, (_, h, m = '00') => `${h}:${m}`)
  return Date.parse(`${year}-${month}-${day}T${hour.padStart(2, '0')}:${minute}:${second}${fraction.replace(',', '.')}${offset}`)
}

function rfc822(value: string) {
  const words = value
    // A parenthesized comment such as "(EST)" after an offset adds nothing.
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\b(?:UTC|GMT|UT)\s*([+-])(\d{1,2})(?::?(\d{2}))?\b/i, (_, sign, h, m = '00') => `${sign}${h.padStart(2, '0')}${m}`)
    .replace(/^[\p{L}.]+,\s*/u, '')
    .replace(/\bEtc\/(GMT|UTC)\b/i, '$1')
    .replace(/\b(\d{1,2})\.(?=\s)/g, '$1')
    .replace(/\p{L}+\.?/gu, (word) => {
      const month = MONTHS.get(monthKey(word))
      if (month) return ENGLISH_MONTHS[month - 1]
      const zone = word.replace(/\.$/, '').toUpperCase()
      return ZONES[zone] !== undefined && word === word.toUpperCase() ? ZONES[zone] : word
    })
    .replace(/\s+/g, ' ')
    .trim()
  const zoned = /(?:[+-]\d{2}:?\d{2}|\b(?:UT|UTC|GMT|Z))$/i.test(words) ? words : `${words} +0000`
  return /\d:\d/.test(zoned) ? zoned : zoned.replace(/ (\S+)$/, ' 00:00 $1')
}

const ENGLISH_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS = monthsFor(['de', 'fr', 'es', 'it', 'nl'])

const ZONES: Record<string, string> = {
  ...Object.fromEntries(['UT', 'UTC', 'GMT', 'Z', 'WET'].map((zone) => [zone, '+0000'])),
  ...Object.fromEntries(['WEST', 'BST', 'CET', 'MET', 'MEZ'].map((zone) => [zone, '+0100'])),
  ...Object.fromEntries(['CEST', 'MEST', 'MESZ', 'EET', 'OEZ'].map((zone) => [zone, '+0200'])),
  ...Object.fromEntries(['EEST', 'OESZ', 'MSK'].map((zone) => [zone, '+0300'])),
  ...{ AT: '-0400', AST: '-0400', ADT: '-0300', NST: '-0330', NDT: '-0230' },
  ...{ ET: '-0500', EST: '-0500', EDT: '-0400', CT: '-0600', CST: '-0600', CDT: '-0500' },
  ...{ MT: '-0700', MST: '-0700', MDT: '-0600', PT: '-0800', PST: '-0800', PDT: '-0700' },
  ...{ AKST: '-0900', AKDT: '-0800', HST: '-1000' },
  ...{ JST: '+0900', KST: '+0900', HKT: '+0800', SGT: '+0800', AWST: '+0800', ACST: '+0930', ACDT: '+1030' },
  ...{ AEST: '+1000', AEDT: '+1100', NZST: '+1200', NZDT: '+1300' },
}
