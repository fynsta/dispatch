import { createHash } from 'node:crypto'
import { Readability } from '@mozilla/readability'
import { XMLParser } from 'fast-xml-parser'
import { parseHTML } from 'linkedom'
import { t } from './words.js'

// Reads feeds as RSS 2.0 (and RSS 1.0), Atom and JSON Feed write them, into one shape:
// { title, siteUrl, icon, items: [{ key, title, author, date, link, html, text }] }, newest first as the feed lists them;
// `icon` is the address of the picture the feed names for itself, if it names one.

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  textNodeName: '#text',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  htmlEntities: true,
  // Items and links come one or many; always as a list, so one reads like many.
  isArray: (name) => ['item', 'entry', 'link', 'category', 'outline'].includes(name),
})

/** The feed in `body`, which came from `url`, or null when it is no feed: a web page, say, which may name its feeds (see `feedLinks`). */
export function readFeed(body, url) {
  const text = body.replace(/^﻿/, '').trimStart()
  if (text.startsWith('{')) return readJsonFeed(text, url)
  if (!text.startsWith('<')) return null
  let doc
  try {
    doc = parser.parse(text)
  } catch {
    return null
  }
  if (doc.rss?.channel) return readRss(doc.rss.channel, doc.rss.channel.item ?? [], url)
  if (doc['rdf:RDF']?.channel) return readRss(doc['rdf:RDF'].channel, doc['rdf:RDF'].item ?? [], url)
  if (doc.feed) return readAtom(doc.feed, url)
  return null
}

function readRss(channel, items, url) {
  const siteUrl = absolute(textOf(channel.link?.find((l) => typeof l !== 'object' || !l['@rel'])), url)
  return {
    title: clean(textOf(channel.title)) || hostOf(siteUrl ?? url),
    siteUrl,
    icon: absolute(textOf(channel.image?.url), url),
    items: items.map((item) => {
      const link = absolute(textOf(item.link?.[0]), siteUrl ?? url)
      const html = textOf(item['content:encoded']) || textOf(item.description)
      const title = clean(textOf(item.title))
      const date = when(textOf(item.pubDate) || textOf(item['dc:date']))
      return entry({ id: textOf(item.guid) || link, title, author: clean(textOf(item['dc:creator']) || textOf(item.author)), date, link, html })
    }),
  }
}

function readAtom(feed, url) {
  const siteUrl = absolute(linkOf(feed.link), url)
  const name = (who) => clean(textOf([who].flat()[0]?.name))
  return {
    title: clean(textOf(feed.title)) || hostOf(siteUrl ?? url),
    siteUrl,
    icon: absolute(textOf(feed.icon) || textOf(feed.logo), url),
    items: (feed.entry ?? []).map((e) => {
      const alternate = absolute(linkOf(e.link), siteUrl ?? url)
      // A post about a page elsewhere, as Daring Fireball's linked ones are, has that page as its alternate link and
      // itself as a related one on its own site: the item is the post, and links to the page.
      const own = absolute(e.link?.find((l) => l['@rel'] === 'related' && onSite(l['@href'], siteUrl ?? url))?.['@href'], siteUrl ?? url)
      const link = own && own !== alternate ? own : alternate
      return entry({
        external: link === alternate ? null : alternate,
        id: textOf(e.id) || link,
        title: clean(atomText(e.title)),
        author: name(e.author) || name(feed.author),
        date: when(textOf(e.published) || textOf(e.updated)),
        link,
        html: atomHtml(e.content) || atomHtml(e.summary),
      })
    }),
  }
}

function readJsonFeed(text, url) {
  let feed
  try {
    feed = JSON.parse(text)
  } catch {
    return null
  }
  if (!String(feed?.version ?? '').startsWith('https://jsonfeed.org/version/')) return null
  const siteUrl = absolute(feed.home_page_url, url)
  return {
    title: clean(feed.title) || hostOf(siteUrl ?? url),
    siteUrl,
    icon: absolute(feed.favicon ?? feed.icon, url),
    items: (Array.isArray(feed.items) ? feed.items : []).map((item) => {
      const link = absolute(item.url ?? item.external_url, siteUrl ?? url)
      const external = absolute(item.external_url, siteUrl ?? url)
      const author = item.authors?.[0]?.name ?? item.author?.name ?? feed.authors?.[0]?.name
      const html = item.content_html ?? (item.content_text ? escape(item.content_text).replace(/\n/g, '<br>') : item.summary ? escape(item.summary) : '')
      return entry({ id: item.id != null ? String(item.id) : link, title: clean(item.title), author: clean(author), date: when(item.date_published ?? item.date_modified), link, external: external !== link ? external : null, html })
    }),
  }
}

/**
 * An item in the one shape: keyed by its ID, else by its link, else by what it says, which is the same each time it is read.
 * `external` is the page elsewhere a post is about, for a post that is about one, beside its own page in `link`.
 */
function entry({ id, title, author, date, link, external, html }) {
  const text = textFromHtml(html ?? '')
  const key = id || createHash('sha256').update(`${title}\n${text}`).digest('hex').slice(0, 32)
  return { key, title: title || text.slice(0, 80) || '(no title)', author: author || null, date, link: link ?? null, ...(external && { external }), html: html || null, text }
}

/**
 * The feeds a web page names in its head, as <link rel="alternate" type="application/rss+xml" href="…">, with their titles.
 * A page that names none may still have one at a usual place, which `subscribe` tries itself.
 */
export function feedLinks(html, url) {
  const found = []
  for (const attribute of linkTags(html)) {
    if (!/\balternate\b/i.test(attribute('rel') ?? '')) continue
    if (!/^application\/(?:rss\+xml|atom\+xml|feed\+json|json)$/i.test(attribute('type')?.trim() ?? '')) continue
    const href = absolute(decode(attribute('href') ?? ''), url)
    if (href && !found.some((f) => f.url === href)) found.push({ url: href, title: decode(attribute('title') ?? '') })
  }
  return found
}

/**
 * The icons a web page names in its head, the likeliest to look good small first: the one for the home screen,
 * then the others, the largest first; and after them /favicon.ico, where browsers look when a page names none.
 */
export function iconLinks(html, url) {
  const found = []
  for (const attribute of linkTags(html)) {
    const rel = (attribute('rel') ?? '').toLowerCase().split(/\s+/)
    if (!rel.includes('icon') && !rel.includes('apple-touch-icon')) continue
    const href = absolute(decode(attribute('href') ?? ''), url)
    const size = Math.max(0, ...(attribute('sizes') ?? '').split(/\s+/).map((s) => parseInt(s) || 0))
    if (href) found.push({ href, rank: rel.includes('apple-touch-icon') ? 10_000 : size })
  }
  const listed = found.sort((a, b) => b.rank - a.rank).map((f) => f.href)
  const fallback = absolute('/favicon.ico', url)
  return [...new Set([...listed, ...(fallback ? [fallback] : [])])]
}

/** The feeds an OPML file lists, from every level of its folders: [{ url, title }], each address once. */
export function readOpml(text) {
  let doc
  try {
    doc = parser.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw new Error(t('That is not an OPML file.'))
  }
  if (!doc.opml?.body) throw new Error(t('That is not an OPML file.'))
  const found = new Map()
  // Titles here are plain text, not HTML as in some feeds.
  const titleOf = (o) => String(o['@title'] ?? o['@text'] ?? '').replace(/\s+/g, ' ').trim()
  // An outline without a feed is a folder; one in another is in the outermost, as feed readers keep one level of them.
  const walk = (outlines = [], folder = null) => {
    for (const o of outlines) {
      const url = absolute(o['@xmlUrl'] ?? o['@xmlurl'], undefined)
      if (url && !found.has(url)) found.set(url, { url, title: titleOf(o), folder })
      walk(o.outline, folder ?? (url ? null : titleOf(o) || null))
    }
  }
  walk(doc.opml.body.outline)
  return [...found.values()]
}

/**
 * OPML of `feeds`, [{ url, title, siteUrl, folder }], as other feed readers import it: each folder an outline around its
 * feeds, and each of `folders` with none an empty one.
 */
export function toOpml(feeds, now = new Date(), folders = []) {
  const attr = (value) => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const outline = (f, indent) => `${indent}<outline type="rss" text="${attr(f.title)}" title="${attr(f.title)}" xmlUrl="${attr(f.url)}"${f.siteUrl ? ` htmlUrl="${attr(f.siteUrl)}"` : ''}/>`
  const named = [...new Set([...feeds.map((f) => f.folder).filter(Boolean), ...folders])]
  const outlines = [
    ...named.flatMap((folder) => [
      `    <outline text="${attr(folder)}" title="${attr(folder)}">`,
      ...feeds.filter((f) => f.folder === folder).map((f) => outline(f, '      ')),
      '    </outline>',
    ]),
    ...feeds.filter((f) => !f.folder).map((f) => outline(f, '    ')),
  ]
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<opml version="2.0">',
    `  <head><title>Feeds in Dispatch</title><dateCreated>${now.toUTCString()}</dateCreated></head>`,
    '  <body>',
    ...outlines,
    '  </body>',
    '</opml>',
    '',
  ].join('\n')
}

/** The <link> tags of a page, each as a function that reads one of its attributes by name. */
function* linkTags(html) {
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    yield (name) => tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))?.slice(1).find((v) => v !== undefined)
  }
}

/**
 * The article a web page at `url` carries, without its site's menus, sidebars and footer, as { html, text }; or null when
 * there is none to find. Its links and images point where they did on the page.
 */
export function readArticle(page, url) {
  const { document } = parseHTML(page)
  const article = new Readability(document).parse()
  if (!article?.content) return null
  const { document: content } = parseHTML(`<!doctype html><html><body>${article.content}</body></html>`)
  const absolute = (value) => {
    try {
      return new URL(value, url).href
    } catch {
      return value
    }
  }
  for (const [selector, name] of [['a[href]', 'href'], ['img[src]', 'src'], ['source[src]', 'src'], ['video[poster]', 'poster']]) {
    for (const element of content.querySelectorAll(selector)) element.setAttribute(name, absolute(element.getAttribute(name)))
  }
  for (const element of content.querySelectorAll('[srcset]')) {
    const set = element.getAttribute('srcset').split(',').map((part) => part.trim().replace(/^\S+/, absolute))
    element.setAttribute('srcset', set.join(', '))
  }
  const html = content.body.innerHTML
  const text = textFromHtml(html)
  return text ? { html, text, title: article.title ?? '' } : null
}

/**
 * Whether an article found on a page is the item's, rather than what else the page has: most of the words the feed sent
 * for it are in the article. A page that gathers news from elsewhere, as Techmeme's do, holds the item in a line or two,
 * and what reads as the article there is a list of something else. When the feed sent no more than a few words, such as
 * "Comments", it is the item's title that the page's title or its article has to say.
 */
export function isAbout(article, { title, text }) {
  const words = (value) => [...new Set(value.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])]
  const said = words(text)
  const byTitle = said.length < FEW
  const expected = (byTitle ? words(title) : said).slice(0, 60)
  const found = new Set(words(byTitle ? `${article.title}\n${article.text}` : article.text))
  return expected.filter((w) => found.has(w)).length >= expected.length / 2
}
const FEW = 8

/** Plain text of HTML: what a preview and search read. */
export function textFromHtml(html) {
  return decode(
    html
      .replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>|<\/(?:p|div|li|h[1-6]|blockquote|tr)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n[\s]*/g, '\n')
    .trim()
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™', laquo: '«', raquo: '»', middot: '·', bull: '•' }

function decode(text) {
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z]+));/gi, (whole, dec, hex, name) => {
    const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : null
    if (code !== null) return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole
    return ENTITIES[name.toLowerCase()] ?? whole
  })
}

const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** A title, which some feeds give as HTML, as one line of text. */
const clean = (text) => (text ? textFromHtml(String(text)).replace(/\s+/g, ' ').trim() : '')

/** The text of an element, whether the parser made a string of it or an object with attributes. */
function textOf(value) {
  if (value == null) return ''
  if (Array.isArray(value)) return textOf(value[0])
  if (typeof value === 'object') return String(value['#text'] ?? '')
  return String(value)
}

/** Atom's text: HTML as it is, plain text escaped; XHTML, which the parser has taken apart, is left for the summary. */
function atomHtml(value) {
  if (value == null) return ''
  const type = typeof value === 'object' ? value['@type'] : 'text'
  if (type === 'xhtml') return ''
  const text = textOf(value)
  return type === 'html' || type === 'text/html' ? text : escape(text).replace(/\n/g, '<br>')
}
const atomText = (value) => (typeof value === 'object' && value?.['@type'] === 'html' ? textOf(value) : escape(textOf(value)))

/** The page an Atom feed or entry links to: its alternate link, or a link without a rel. */
function linkOf(links = []) {
  const link = links.find((l) => l['@rel'] === 'alternate') ?? links.find((l) => !l['@rel'])
  return link?.['@href'] ?? null
}

function absolute(href, base) {
  if (!href) return null
  try {
    const url = new URL(String(href).trim(), base)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/** Whether `href` is on the site at `site`, or a subdomain of it, as feeds.example is of example.org's. */
function onSite(href, site) {
  try {
    const host = (url) => new URL(url, site).hostname.replace(/^www\./, '')
    const [page, own] = [host(href), host(site)]
    return page === own || page.endsWith(`.${own}`) || own.endsWith(`.${page}`)
  } catch {
    return false
  }
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/** A date as ISO, or null when the feed gives none Date can read. */
function when(text) {
  const time = Date.parse(text?.trim() ?? '')
  return Number.isNaN(time) ? null : new Date(time).toISOString()
}
