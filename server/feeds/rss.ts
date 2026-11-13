import { createHash } from 'node:crypto'
import { isProbablyReaderable, Readability } from '@mozilla/readability'
import { XMLParser } from 'fast-xml-parser'
import { parseHTML } from 'linkedom'
import { documentOf } from '../text/html.ts'
import { t } from '../text/words.ts'
import { shownHost } from '../net/hosts.ts'
import { escapeHtml as escape } from '../text/escape.ts'

// Parses RSS 2.0, RSS 1.0, Atom and JSON Feed into one shape:
// { title, siteUrl, icon, ttl, items: [{ key, title, author, date, link, html, text }] }, items in the feed's order.
// `icon` is the image URL the feed names for itself, `ttl` (ms) the cache lifetime it declares; both are optional.

export type Item = { key: string; title: string; author: string | null; date: string | null; link: string | null; external?: string; html: string | null; text: string; plain?: string; alt?: string }

export type Feed = { title: string; siteUrl: string | null; icon: string | null; ttl?: number; items: Item[] }
// The output of fast-xml-parser or JSON.parse: untyped, since it is whatever the feed contains.
export type Parsed = any

const options = {
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  textNodeName: '#text',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  htmlEntities: true,
  // These elements may occur once or many times; always parse them as arrays.
  isArray: (name: string) => ['item', 'entry', 'link', 'category', 'outline', 'enclosure'].includes(name),
}
const parser = new XMLParser(options)
// Text elements are kept raw instead of parsed into nodes, because they may contain markup, escaped or not: Atom's
// XHTML, and HTML that a feed writes unescaped into its title or description (see `feedText`).
const feedParser = new XMLParser({
  ...options,
  stopNodes: ['title', 'description', 'content:encoded', 'content', 'summary', 'itunes:summary', 'dc:title', 'dc:description'].map((name) => `*.${name}`),
})

/** Parses the feed in `body`, fetched from `url`; null when it is not a feed (a web page, say; see `feedLinks`). */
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

// Namespaces of RSS 1.0, 2.0 and 0.9 and Atom 1.0 and 0.3, any of which a feed may bind to a prefix used on every element.
const FEED_NAMESPACES = [
  'http://purl.org/rss/1.0/',
  'http://backend.userland.com/rss2',
  'http://blogs.law.harvard.edu/tech/rss',
  'http://my.netscape.com/rdf/simple/0.9/',
  'http://www.w3.org/2005/Atom',
  'http://purl.org/atom/ns#',
]

/**
 * Strips the prefix from feed elements written with one (<rss:item>, <a:feed>). Extension modules keep theirs, so
 * <dc:title> stays distinct from <title>.
 */
function unprefixed(text: string) {
  const prefixes = [...text.slice(0, 4096).matchAll(/\sxmlns:([\w.-]+)\s*=\s*["']([^"']+)["']/g)].filter(([, , ns]) => FEED_NAMESPACES.includes(ns.trim())).map(([, prefix]) => prefix)
  if (!prefixes.length) return text
  return text.replace(new RegExp(`<(/?)(?:${prefixes.map((p) => p.replace(/\./g, '\\.')).join('|')}):`, 'g'), '<$1')
}

/**
 * Repairs a truncated feed (one fetched mid-write): drops the tag and the item it was cut off in, which arrive whole next
 * time, and closes the elements still open.
 */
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

/**
 * Makes keys unique for items that share an ID (some feeds give every item the same one). The first keeps the ID, so an
 * item stored earlier is still recognized; later ones are keyed by a hash of ID and link (or position, without a link).
 * Duplicates carry the original ID (`plain`) and the hashed key (`alt`) so `save` can give the plain key to whichever
 * one was stored before, and a new item at the top of the feed does not take it over.
 */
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
  // The page link is the one whose text is a URL, not an Atom link element that lost its prefix (see `unprefixed`).
  const pageLink = (links: Parsed[] | undefined) => textOf(links?.find((l) => typeof l !== 'object' || (l['#text'] && !l['@rel'])))
  const siteUrl = absolute(pageLink(channel.link), url)
  const ttl = Number(textOf(channel.ttl))
  return {
    title: clean(feedText(channel.title)) || shownHost(siteUrl ?? url),
    siteUrl,
    icon: absolute(textOf(channel.image?.url), url),
    // RSS <ttl> is in minutes.
    ...(ttl > 0 && { ttl: ttl * 60_000 }),
    // An empty <item/> parses as '' and is skipped.
    items: items.filter((item) => item && typeof item === 'object').map((item) => {
      // A guid is the item's page unless isPermaLink="false"; a guid that is not an http(s) URL is never a link.
      const guid = [item.guid].flat()[0]
      const permalink = String(guid?.['@isPermaLink'] ?? 'true').toLowerCase() !== 'false' && /^https?:\/\//i.test(textOf(guid).trim()) ? textOf(guid) : ''
      const link = absolute(pageLink(item.link) || permalink, siteUrl ?? url)
      const summary = textFromHtml(feedText(item['itunes:summary']))
      const html = feedText(item['content:encoded']) || feedText(item.description) || feedText(item['dc:description']) || (summary && plainHtml(summary)) || media(item, link)
      const title = clean(feedText(item.title) || feedText(item['dc:title']))
      // Of Dublin Core's dates, prefer when it came out over when it last changed, like pubDate.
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
  // xml:base, when present, resolves relative URLs; it can be set on the feed, the entry and the content, each nested in the last.
  const feedBase = absolute(feed['@xml:base'], url)
  return {
    title: clean(atomText(feed.title)) || shownHost(siteUrl ?? url),
    siteUrl,
    icon: absolute(textOf(feed.icon) || textOf(feed.logo), url),
    items: (feed.entry ?? [] as Parsed[]).filter((e: Parsed) => e && typeof e === 'object').map((e: Parsed) => {
      const alternate = absolute(linkOf(e.link), siteUrl ?? url)
      // A post about a page elsewhere (Daring Fireball's linked posts) has that page as its alternate link and itself
      // as a related link on its own site: the item is the post, which links to the page. An alternate link on the
      // site is already the post, and a related link there (the VS Code blog's social image) is not another post.
      const related = absolute(e.link?.find((l: Parsed) => l['@rel'] === 'related' && onSite(l['@href'], siteUrl ?? url))?.['@href'], siteUrl ?? url)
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
        // A linked post about a page on its own site (Daring Fireball's about its podcast) is that page, its permalink related.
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

/**
 * Builds an Item. The key is the ID, else the link, else a hash of title and text, so it is stable across reads.
 * `external` is the page elsewhere a post is about, next to the post's own page in `link`. Relative URLs in the content
 * are made absolute against `base`, and players for the `enclosures` (episodes, videos) are appended. A link to the post
 * that ends the content is left out, to `link` or to `permalink`, where the feed gives the post's own page apart.
 */
function entry({ id, title, author, date, link, permalink, external: given, html: content, base, enclosures = [] }: { id?: string | null; title: string; author?: string | null; date: string | null; link: string | null; permalink?: string | null; external?: string | null; html?: string; base?: string; enclosures?: { url: string | null; type?: string }[] }): Item {
  const html = withoutPermalink(linked(absoluteIn(content ?? '', base)), [link, permalink]) + enclosures.map((e) => player(e, content ?? '')).join('')
  const text = textFromHtml(html)
  const key = id || createHash('sha256').update(`${title}\n${text}`).digest('hex').slice(0, 32)
  const external = given ?? headline(html, title, link)
  // Keys use the link as it came, from before links were stripped of tracking parameters.
  return { key, title: title || text.slice(0, 80) || '(no title)', author: author || null, date, link: untracked(link) ?? null, ...(external && { external: untracked(external) }), html: html || null, text }
}

/** The content without a last paragraph that is only a link to one of the post's own `pages` (Daring Fireball's ★), which the reader links to above it. */
function withoutPermalink(html: string, pages: (string | null | undefined)[]) {
  const ending = /<(p|div)\b[^>]*>\s*<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>[^<]*<\/a>\s*<\/\1>\s*$/i.exec(html)
  return ending && pages.includes((ending[2] ?? ending[3]).replace(/&amp;/g, '&')) ? html.slice(0, ending.index).trimEnd() : html
}

/**
 * The article an item's headline links to when it is on another site than the item's page (Techmeme's items): a link
 * whose text is the item's title, or the title without a trailing "(source)". Null otherwise.
 */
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

/**
 * The feeds a page advertises in its head as <link rel="alternate" type="application/rss+xml" href="…">, with titles.
 * `subscribe` separately tries common paths for pages that advertise none.
 */
export function feedLinks(html: string, url: string) {
  const found: { url: string; title: string }[] = []
  for (const attribute of linkTags(html)) {
    if (!/\balternate\b/i.test(attribute('rel') ?? '')) continue
    if (!/^application\/(?:rss\+xml|atom\+xml|feed\+json|json)$/i.test(attribute('type')?.trim() ?? '')) continue
    const href = absolute(decode(attribute('href') ?? ''), url)
    if (href && !found.some((f) => f.url === href)) found.push({ url: href, title: decode(attribute('title') ?? '') })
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
    const href = absolute(decode(attribute('href') ?? ''), url)
    const size = Math.max(0, ...(attribute('sizes') ?? '').split(/\s+/).map((s) => parseInt(s) || 0))
    if (href) found.push({ href, rank: rel.includes('apple-touch-icon') ? 10_000 : size })
  }
  const listed = found.sort((a, b) => b.rank - a.rank).map((f) => f.href)
  const fallback = absolute('/favicon.ico', url)
  return [...new Set([...listed, ...(fallback ? [fallback] : [])])]
}

/** The feeds an OPML file lists at any depth: [{ url, title, folder }], each URL once. */
export const readOpml = (text: string) => parseOpml(text).feeds

/** The top-level folder names in an OPML file, including folders without feeds. */
export const opmlFolders = (text: string) => parseOpml(text).folders

function parseOpml(text: string) {
  let doc
  try {
    doc = parser.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    throw new Error(t('That is not an OPML file.'))
  }
  if (!doc.opml?.body) throw new Error(t('That is not an OPML file.'))
  const found: Map<string, { url: string; title: string; folder: string | null }> = new Map()
  // OPML titles are plain text, unlike the HTML some feeds use.
  const titleOf = (outline: Parsed) => String(outline['@title'] ?? outline['@text'] ?? '').replace(/\s+/g, ' ').trim()
  // An outline without a feed URL is a folder; nested folders flatten into the outermost, since only one level is kept.
  const folders: Set<string> = new Set()
  const walk = (outlines: Parsed[] = [], folder: string | null = null) => {
    for (const outline of outlines) {
      // An outline with an xmlUrl is a feed even when the URL can't be followed: it stays as written so that
      // subscribing reports the error, instead of being mistaken for a folder.
      const given = String(outline['@xmlUrl'] ?? outline['@xmlurl'] ?? '').trim()
      const url = given ? (absolute(given.replace(/^feed:(?=https?:\/\/)/i, '').replace(/^feed:(\/\/)?/i, 'https://')) ?? given) : null
      if (url && !found.has(url)) found.set(url, { url, title: titleOf(outline), folder })
      const name = url ? null : titleOf(outline) || null
      if (!folder && name && !outline['@type']) folders.add(name)
      walk(outline.outline, folder ?? name)
    }
  }
  walk(doc.opml.body.outline)
  return { feeds: [...found.values()], folders: [...folders] }
}

/**
 * OPML for `feeds`, with each folder an outline around its feeds; each of `folders` that has no feed becomes an empty
 * outline.
 */
export type Listed = { url: string; title: string; siteUrl?: string | null; folder?: string | null }
export function toOpml(feeds: Listed[], now: Date = new Date(), folders: string[] = []) {
  const outline = (f: Listed, indent: string) => `${indent}<outline type="rss" text="${escape(f.title)}" title="${escape(f.title)}" xmlUrl="${escape(f.url)}"${f.siteUrl ? ` htmlUrl="${escape(f.siteUrl)}"` : ''}/>`
  const named = [...new Set([...(feeds.map((f) => f.folder).filter(Boolean) as string[]), ...folders])]
  const outlines = [
    ...named.flatMap((folder) => [
      `    <outline text="${escape(folder)}" title="${escape(folder)}">`,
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

/** Yields each <link> tag of a page as a function that reads an attribute by name. */
function* linkTags(html: string): Generator<(name: string) => string | undefined> {
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    yield (name) => tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))?.slice(1).find((v) => v !== undefined)
  }
}

/**
 * Extracts the article from the page at `url` without menus, sidebars and footer, as { html, text, title }; null when
 * there is none. Links and images are made absolute.
 */
export function readArticle(page: string, url: string) {
  // A page with too little to read (Daring Fireball's linked posts) has no article; Readability would return the whole page.
  if (!readable(page)) return null
  const { document } = parseHTML(page)
  const article = new Readability(document).parse()
  if (!article?.content) return null
  const content = documentOf(article.content)
  const absolute = (value: string) => {
    try {
      return new URL(value, url).href
    } catch {
      return value
    }
  }
  for (const [selector, name] of [['a[href]', 'href'], ['img[src]', 'src'], ['source[src]', 'src'], ['video[poster]', 'poster']]) {
    for (const element of content.querySelectorAll(selector)) {
      // The selector matched on this attribute, so it exists.
      const value = (element.getAttribute(name) as string)
      if (name !== 'href' || !value.startsWith('#')) element.setAttribute(name, absolute(value))
    }
  }
  for (const element of content.querySelectorAll('[srcset]')) {
    element.setAttribute('srcset', srcset((element.getAttribute('srcset') as string), absolute).map(([address, size]) => address + size).join(', '))
  }
  const html = content.body.innerHTML
  const text = textFromHtml(html)
  return text ? { html, text, title: article.title ?? '' } : null
}

/** Whether a page or HTML fragment has enough text to contain an article, per Readability's isProbablyReaderable. */
export const readable = (html: string) => isProbablyReaderable(/<body\b/i.test(html) ? parseHTML(html).document : documentOf(html))

/**
 * Whether an article extracted from a page is the item's own: at least half of the words the feed sent are in the
 * article. A news aggregator page (Techmeme) holds the item in a line or two, and the extracted "article" is a list of
 * other things. When the feed sent only a few words, such as "Comments", the item's title must appear in the page's
 * title or article instead.
 */
export function isAbout(article: { title: string; text: string }, { title, text }: { title: string; text: string }) {
  const words = (value: string) => [...new Set(value.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])]
  const feedWords = words(text)
  const byTitle = feedWords.length < FEW
  const expected = (byTitle ? words(title) : feedWords).slice(0, 60)
  const found = new Set(words(byTitle ? `${article.title}\n${article.text}` : article.text))
  return expected.filter((w) => found.has(w)).length >= expected.length / 2
}
const FEW = 8

/**
 * Whether the article contains every picture, episode and video the feed sent for the item; a comic is its picture, so
 * a page without it is not the comic, and Substack's page keeps a player's buttons but not what it plays.
 */
export function showsMedia(article: { html: string }, item: { link: string | null; html: string | null }) {
  const absolute = (src: string) => {
    try {
      // With a null link, URL throws for a relative src and the src is kept as is.
      return new URL(src, (item.link as string)).href
    } catch {
      return src
    }
  }
  const sent = [...(item.html ?? '').matchAll(/<(?:img|audio|video|source)\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) => absolute(m[1] ?? m[2]))
  return sent.every((src) => article.html.includes(src))
}

/** Plain text of HTML, used for previews and search. */
export function textFromHtml(html: string) {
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

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™', laquo: '«', raquo: '»', middot: '·', bull: '•' }

function decode(text: string) {
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z][a-z\d]*));/gi, (whole, dec, hex, name) => {
    const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : null
    if (code !== null) return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole
    return ENTITIES[name] ?? entity(name) ?? whole
  })
}

// Resolves entity names beyond ENTITIES (&eacute;, &euro;) with the HTML parser, cached per name.
const entityCache: Map<string, string | null> = new Map()
function entity(name: string) {
  if (!entityCache.has(name)) {
    const resolved = parseHTML(`<p>&${name};</p>`).document.querySelector('p')?.textContent
    entityCache.set(name, resolved && resolved !== `&${name};` ? resolved : null)
  }
  return entityCache.get(name)
}

/** A title (some feeds give HTML) as one line of plain text. */
const clean = (text: unknown) => (text ? textFromHtml(String(text).replace(NOT_A_TAG, '&lt;')).replace(/\s+/g, ' ').trim() : '')
// A < that starts no HTML tag, comment or closing tag is a literal character of the title, as in Vec<T> or 5 < 6.
const TAGS = 'a|abbr|b|big|blockquote|br|cite|code|del|div|dfn|em|font|h[1-6]|hr|i|img|ins|kbd|li|mark|ol|p|pre|q|s|samp|small|span|strike|strong|sub|sup|table|tbody|td|th|thead|tr|tt|u|ul|var|wbr'
const NOT_A_TAG = new RegExp(`<(?!/?(?:${TAGS})(?=[\\s/>])|!--|!\\[CDATA\\[)`, 'gi')

/** The text of an element, whether the parser produced a string or an object with attributes. */
function textOf(value: Parsed): string {
  if (value == null) return ''
  if (Array.isArray(value)) return textOf(value[0])
  if (typeof value === 'object') return String(value['#text'] ?? '')
  return String(value)
}

/**
 * The text or HTML of a raw element (see `feedParser`), whether the HTML is escaped, in CDATA or written in directly.
 * When the element contains real markup, that markup is the HTML and is returned with its escapes intact; otherwise
 * entities are decoded as for plain text.
 */
function feedText(value: Parsed) {
  const raw = textOf(value).trim()
  const cdata = /<!\[CDATA\[([\s\S]*?)\]\]>/g
  if (/<[a-z!/]/i.test(raw.replace(cdata, ''))) return raw.replace(cdata, '$1')
  return raw
    .split(/(<!\[CDATA\[[\s\S]*?\]\]>)/)
    .map((part) => (part.startsWith('<![CDATA[') ? part.slice(9, -3) : decode(part)))
    .join('')
}

/** Atom's XHTML content as HTML, without the wrapping div Atom requires. */
const xhtmlOf = (value: Parsed) => textOf(value).replace(/^\s*<(?:[\w-]+:)?div\b[^>]*>([\s\S]*)<\/(?:[\w-]+:)?div>\s*$/, '$1').trim()

/** The kind of an Atom text construct: 'xhtml', 'html' (also plain text with markup in it) or 'text'. Accepts Atom 0.3's MIME-style types. */
function atomType(value: Parsed) {
  const type = (typeof value === 'object' ? value?.['@type'] : null)?.toLowerCase()
  if (type === 'xhtml' || type === 'application/xhtml+xml') return 'xhtml'
  if (type === 'html' || type === 'text/html') return 'html'
  return /<[a-z]/i.test(textOf(value).replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')) ? 'html' : 'text'
}

/** An Atom text construct as HTML: HTML as is, XHTML without its div, plain text escaped. */
function atomHtml(value: Parsed) {
  if (value == null) return ''
  const type = atomType(value)
  if (type === 'xhtml') return xhtmlOf(value)
  return type === 'html' ? feedText(value) : escape(feedText(value)).replace(/\n/g, '<br>')
}

/**
 * Content for an item that has only Media RSS elements (as YouTube's feeds do): its thumbnail linked to the page, then
 * its description. Reads the item or its media:group.
 */
function media(item: Parsed, link: string | null) {
  const group = [item['media:group']].flat()[0] ?? item
  const picture = absolute([group['media:thumbnail'] ?? item['media:thumbnail']].flat()[0]?.['@url'], link ?? undefined)
  const described = [group['media:description'] ?? item['media:description']].flat()[0]
  const description = typeof described === 'object' && described?.['@type'] === 'html' ? textOf(described) : plainHtml(textOf(described))
  const image = picture ? `<img src="${escape(picture)}" alt="">` : ''
  return (image && `<p>${link ? `<a href="${escape(link)}">${image}</a>` : image}</p>`) + description
}

/**
 * The HTML with each embed as a link, as the reader loads no embeds: a YouTube video as its thumbnail (the frame's
 * `dispatch-video` puts a play button on it), anything else as a card named by its title or host (`dispatch-embed`).
 */
export function withEmbedsLinked(html: string) {
  if (!/<iframe\b/i.test(html)) return html
  const document = documentOf(html)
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

/** An audio, video or image tag for an enclosure, or '' when the item's HTML already contains its URL. */
function player({ url, type = '' }: { url: string | null; type?: string }, html: string) {
  if (!url || html.includes(url)) return ''
  const src = escape(url)
  if (/^audio\//i.test(type) || (!type && /\.(?:mp3|m4a|aac|ogg|opus|wav)(?:$|\?)/i.test(url))) return `<audio controls preload="none" src="${src}"></audio>`
  if (/^video\//i.test(type) || (!type && /\.(?:mp4|m4v|mov|webm)(?:$|\?)/i.test(url))) return `<video controls preload="none" src="${src}"></video>`
  if (/^image\//i.test(type)) return `<p><img src="${src}" alt=""></p>`
  return ''
}

/**
 * Links bare URLs in the HTML's text (Bite Code's notes contain them unlinked). URLs already inside a link, script,
 * style or textarea are left alone.
 */
function linked(html: string) {
  if (!/https?:\/\//i.test(html)) return html
  let within = 0
  return html.replace(/<!--[\s\S]*?-->|<(\/?)([a-z][\w-]*)\b(?:"[^"]*"|'[^']*'|[^'">])*>|[^<]+/gi, (part, closing, name) => {
    if (name) {
      if (/^(?:a|script|style|textarea)$/i.test(name) && !part.endsWith('/>')) within = Math.max(0, within + (closing ? -1 : 1))
      return part
    }
    if (within || part.startsWith('<')) return part
    return part.replace(/https?:\/\/(?:&(?!(?:lt|gt|quot);)|[^\s<>"“”&])*[^\s<>"“”&.,;:!?)\]'’]/g,(address) => `<a href="${address}">${address}</a>`)
  })
}

/** Plain text as HTML: blank-line-separated paragraphs, with <br> for line breaks inside them. */
const plainHtml = (text: string) =>
  text
    .trim()
    .split(/\n\s*\n/)
    .filter(Boolean)
    .map((p) => `<p>${escape(p.trim()).replace(/\n/g, '<br>')}</p>`)
    .join('')

/**
 * Makes relative URLs of links, images and media absolute against `base` and strips tracking parameters from links.
 * Fragment links (footnotes) and URLs with their own scheme are left as they are.
 */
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
  // URLs in HTML write & as &amp;, so unescape before reading the query and re-escape afterwards.
  const link = (value: string) => {
    const resolved = resolve(value)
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

/**
 * Parses a srcset into [URL passed through `resolve`, descriptor (" 2x"), leading whitespace] entries. Like browsers, a
 * URL runs to the next whitespace, commas included (Substack's do), and only a comma after the URL or after its
 * descriptor starts the next entry.
 */
function srcset(value: string, resolve: (address: string) => string) {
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

/** Removes tracking parameters (utm_*, fbclid, gclid and the like) from a URL; the rest is left exactly as it was. */
function untracked<T extends string | null | undefined>(url: T): T | string {
  const [, before, query, hash = ''] = url?.match(/^([^?#]*)\?([^#]*)(#.*)?$/) ?? []
  if (query === undefined) return url
  const pairs = query.split('&')
  const kept = pairs.filter((pair) => !TRACKING.test(pair.split('=')[0]))
  if (kept.length === pairs.length) return url
  return before + (kept.some(Boolean) ? `?${kept.join('&')}` : '') + hash
}
const TRACKING = /^(?:utm_[a-z_]+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|yclid|ysclid|igshid|mc_cid|mc_eid|_hsenc|_hsmi|mkt_tok|oly_anon_id|oly_enc_id|vero_id|rb_clickid)$/i
/** An Atom title as HTML for `clean`; like `atomHtml` but keeps line breaks as they are. */
const atomText = (value: Parsed) => {
  const type = atomType(value)
  if (type === 'xhtml') return xhtmlOf(value)
  return type === 'html' ? feedText(value) : escape(feedText(value))
}

/** The page an Atom feed or entry links to: its alternate link (preferring HTML over JSON or other data), else a link without a rel. */
function linkOf(links: Parsed[] = []): string | null {
  const alternates = links.filter((l) => l['@rel'] === 'alternate')
  const link = alternates.find((l) => !l['@type'] || /html/i.test(l['@type'])) ?? alternates[0] ?? links.find((l) => !l['@rel'])
  return link?.['@href'] ?? null
}

function absolute(href: unknown, base?: string) {
  if (!href) return null
  try {
    const url = new URL(String(href).trim(), base)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/** Whether `href` is on the site at `site` or on a subdomain of it (or the reverse), ignoring www. */
function onSite(href: string | null, site: string) {
  try {
    const host = (url: string) => shownHost(new URL(url, site))
    const [page, own] = [host(href ?? ''), host(site)]
    return page === own || page.endsWith(`.${own}`) || own.endsWith(`.${page}`)
  } catch {
    return false
  }
}

/**
 * Parses a feed date to ISO; null when unreadable. Accepts RFC 822 as RSS writes it (month names in English or other
 * languages, zone abbreviations) and ISO 8601 as Atom does. A date without a zone is UTC. Dates before 1990 or more than
 * a year ahead are treated as misparsed numbers and dropped.
 */
function when(text: string | undefined) {
  const value = text?.trim() ?? ''
  if (!value) return null
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})([.,]\d+)?)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i)
  const time = iso ? isoTime(iso) : Date.parse(rfc822(value))
  if (Number.isNaN(time) || new Date(time).getUTCFullYear() < 1990 || time > Date.now() + 366 * 24 * 3600_000) return null
  return new Date(time).toISOString()
}

function isoTime([, year, month, day, hour = '00', minute = '00', second = '00', fraction = '', zone = 'Z']: RegExpMatchArray) {
  const offset = zone.toUpperCase() === 'Z' ? 'Z' : zone.replace(/^([+-]\d{2}):?(\d{2})?$/, (_, h, m = '00') => `${h}:${m}`)
  return Date.parse(`${year}-${month}-${day}T${hour.padStart(2, '0')}:${minute}:${second}${fraction.replace(',', '.')}${offset}`)
}

/** Rewrites an RFC 822 date into a form Date parses: no weekday, English month, numeric zone offset (UTC when absent). */
function rfc822(value: string) {
  const words = value
    // A parenthesized comment such as "(EST)" after an offset adds nothing; UTC+2 and GMT+0200 are numeric offsets.
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\b(?:UTC|GMT|UT)\s*([+-])(\d{1,2})(?::?(\d{2}))?\b/i, (_, sign, h, m = '00') => `${sign}${h.padStart(2, '0')}${m}`)
    .replace(/^[\p{L}.]+,\s*/u, '')
    .replace(/\bEtc\/(GMT|UTC)\b/i, '$1')
    .replace(/\b(\d{1,2})\.(?=\s)/g, '$1')
    .replace(/\p{L}+\.?/gu, (word) => {
      const key = word.toLowerCase().replace(/\.$/, '')
      return MONTHS[key] ?? (ZONES[key.toUpperCase()] !== undefined && word === word.toUpperCase() ? ZONES[key.toUpperCase()] : word)
    })
    .replace(/\s+/g, ' ')
    .trim()
  const zoned = /(?:[+-]\d{2}:?\d{2}|\b(?:UT|UTC|GMT|Z))$/i.test(words) ? words : `${words} +0000`
  // Date needs an explicit time, so a day without one gets midnight.
  return /\d:\d/.test(zoned) ? zoned : zoned.replace(/ (\S+)$/, ' 00:00 $1')
}

/** Month names and abbreviations in the languages feeds are written in, mapped to the English abbreviation Date reads. */
const MONTHS = Object.fromEntries(
  [
    ['jan', 'january', 'januar', 'janv', 'janvier', 'ene', 'enero', 'gen', 'gennaio', 'januari'],
    ['feb', 'february', 'februar', 'févr', 'fevr', 'février', 'febrero', 'febbraio', 'februari'],
    ['mar', 'march', 'mär', 'mrz', 'märz', 'mars', 'marzo', 'mrt', 'maart'],
    ['apr', 'april', 'avr', 'avril', 'abr', 'abril', 'aprile'],
    ['may', 'mai', 'mayo', 'mag', 'maggio', 'mei'],
    ['jun', 'june', 'juni', 'juin', 'junio', 'giu', 'giugno'],
    ['jul', 'july', 'juli', 'juil', 'juillet', 'julio', 'lug', 'luglio'],
    ['aug', 'august', 'août', 'aout', 'ago', 'agosto', 'augustus'],
    ['sep', 'sept', 'september', 'septembre', 'set', 'septiembre', 'settembre'],
    ['oct', 'october', 'okt', 'oktober', 'octobre', 'octubre', 'ott', 'ottobre'],
    ['nov', 'november', 'novembre', 'noviembre'],
    ['dec', 'december', 'dez', 'dezember', 'déc', 'decembre', 'décembre', 'dic', 'diciembre', 'dicembre'],
  ].flatMap((names, i) => names.map((name) => [name, ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][i]])),
)

/** Time zone abbreviations as offsets, German ones included. IST is omitted because it means India's or Ireland's. */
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
