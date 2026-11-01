import { createHash } from 'node:crypto'
import { isProbablyReaderable, Readability } from '@mozilla/readability'
import { XMLParser } from 'fast-xml-parser'
import { parseHTML } from 'linkedom'
import { escapeHtml as escape } from '../mail/markdown.ts'
import { t } from '../words.ts'

// Reads feeds as RSS 2.0 (and RSS 1.0), Atom and JSON Feed write them, into one shape:
// { title, siteUrl, icon, ttl, items: [{ key, title, author, date, link, html, text }] }, newest first as the feed lists them;
// `icon` is the address of the picture the feed names for itself, if it names one, and `ttl` how long it may be kept, if it says.

export type Item = { key: string; title: string; author: string | null; date: string | null; link: string | null; external?: string; html: string | null; text: string; plain?: string; alt?: string }

export type Feed = { title: string; siteUrl: string | null; icon: string | null; ttl?: number; items: Item[] }
// What fast-xml-parser or JSON.parse makes of a feed, which is whatever the feed wrote.
export type Parsed = any

const options = {
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  textNodeName: '#text',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  htmlEntities: true,
  // Items and links come one or many; always as a list, so one reads like many.
  isArray: (name: string) => ['item', 'entry', 'link', 'category', 'outline', 'enclosure'].includes(name),
}
const parser = new XMLParser(options)
// What feeds say in words is kept as written, rather than taken apart where it holds markup, escaped or not: Atom's XHTML,
// and HTML that a feed writes into its title or description without escaping it (see `said`).
const feedParser = new XMLParser({
  ...options,
  stopNodes: ['title', 'description', 'content:encoded', 'content', 'summary', 'itunes:summary', 'dc:title', 'dc:description'].map((name) => `*.${name}`),
})

/**
 * The feed in `body`, which came from `url`, or null when it is no feed: a web page, say, which may name its feeds (see `feedLinks`).
 */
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

// The namespaces of RSS 1.0, RSS 2.0, RSS 0.9 and Atom 1.0 and 0.3, which a feed may give a prefix to and write every element with.
const FEED_NAMESPACES = [
  'http://purl.org/rss/1.0/',
  'http://backend.userland.com/rss2',
  'http://blogs.law.harvard.edu/tech/rss',
  'http://my.netscape.com/rdf/simple/0.9/',
  'http://www.w3.org/2005/Atom',
  'http://purl.org/atom/ns#',
]

/**
 * A feed that writes its own elements with a prefix, as <rss:item> or <a:feed>, written without it, as feeds mostly are.
 * The modules' elements keep theirs, so that <dc:title> stays apart from <title>.
 */
function unprefixed(text: string) {
  const prefixes = [...text.slice(0, 4096).matchAll(/\sxmlns:([\w.-]+)\s*=\s*["']([^"']+)["']/g)].filter(([, , ns]) => FEED_NAMESPACES.includes(ns.trim())).map(([, prefix]) => prefix)
  if (!prefixes.length) return text
  return text.replace(new RegExp(`<(/?)(?:${prefixes.map((p) => p.replace(/\./g, '\\.')).join('|')}):`, 'g'), '<$1')
}

/**
 * A feed cut off before its end, as one fetched while it was written may be, made whole: without the tag it was cut off
 * in, and the item it was cut off in, which comes whole the next time; with the elements still open closed.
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
 * Items a feed gives the same ID, as some give every item, told apart: the first keeps it, so that one kept before is
 * still known, and each after it is known by its link as well, or by its place where it has none. Each says the ID it was
 * given (`plain`) and the key by its link (`alt`), for `save` to give the plain one to whichever of them kept it before, as
 * a new item that comes first in the feed does not take it from that one.
 */
function distinct(items: Item[]): Item[] {
  const total: Map<string, number> = new Map()
  for (const item of items) total.set(item.key, (total.get(item.key) ?? 0) + 1)
  const seen: Map<string, number> = new Map()
  const by = (item: Item, n: number) => createHash('sha256').update(`${item.key}\n${item.link ?? n}`).digest('hex').slice(0, 32)
  return items.map((item) => {
    const n = seen.get(item.key) ?? 0
    seen.set(item.key, n + 1)
    if (total.get(item.key) === 1) return item
    const alt = by(item, n)
    return { ...item, key: n === 0 ? item.key : alt, plain: item.key, alt }
  })
}

function readRss(channel: Parsed, items: Parsed[], url: string): Feed {
  // The link is the one with a web address as its text, not an Atom link element, which has lost its prefix (see `unprefixed`).
  const pageLink = (links: Parsed[] | undefined) => textOf(links?.find((l) => typeof l !== 'object' || (l['#text'] && !l['@rel'])))
  const siteUrl = absolute(pageLink(channel.link), url)
  const ttl = Number(textOf(channel.ttl))
  return {
    title: clean(said(channel.title)) || hostOf(siteUrl ?? url),
    siteUrl,
    icon: absolute(textOf(channel.image?.url), url),
    // How long the feed may be kept before it is fetched again, as RSS's <ttl> says it in minutes.
    ...(ttl > 0 && { ttl: ttl * 60_000 }),
    // An empty <item/> comes as '', which says nothing and is left out.
    items: items.filter((item) => item && typeof item === 'object').map((item) => {
      // A guid is the item's page unless it says it is no permalink, as RSS has it; a guid that is no web address is none.
      const guid = [item.guid].flat()[0]
      const permalink = String(guid?.['@isPermaLink'] ?? 'true').toLowerCase() !== 'false' && /^https?:\/\//i.test(textOf(guid).trim()) ? textOf(guid) : ''
      const link = absolute(pageLink(item.link) || permalink, siteUrl ?? url)
      const summary = textFromHtml(said(item['itunes:summary']))
      const html = said(item['content:encoded']) || said(item.description) || said(item['dc:description']) || (summary && plainHtml(summary)) || media(item, link)
      const title = clean(said(item.title) || said(item['dc:title']))
      // Of Dublin Core's dates, when it came out before when it last changed, as RSS's own is.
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
  // Where xml:base is given, relative addresses are relative to it, on the feed, its entry and the content in turn.
  const feedBase = absolute(feed['@xml:base'], url)
  return {
    title: clean(atomText(feed.title)) || hostOf(siteUrl ?? url),
    siteUrl,
    icon: absolute(textOf(feed.icon) || textOf(feed.logo), url),
    items: (feed.entry ?? [] as Parsed[]).filter((e: Parsed) => e && typeof e === 'object').map((e: Parsed) => {
      const alternate = absolute(linkOf(e.link), siteUrl ?? url)
      // A post about a page elsewhere, as Daring Fireball's linked ones are, has that page as its alternate link and
      // itself as a related one on its own site: the item is the post, and links to the page. An alternate link on the
      // site is the post already, and what it relates, as the VS Code blog's social image, is no other post.
      const own = onSite(alternate, siteUrl ?? url) ? null : absolute(e.link?.find((l: Parsed) => l['@rel'] === 'related' && onSite(l['@href'], siteUrl ?? url))?.['@href'], siteUrl ?? url)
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
        // Atom 0.3 says issued and modified for published and updated.
        date: when(['published', 'updated', 'issued', 'created', 'modified'].map((name) => textOf(e[name])).find(Boolean)),
        link,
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
    title: clean(feed.title) || hostOf(siteUrl ?? url),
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
 * An item in the one shape: keyed by its ID, else by its link, else by what it says, which is the same each time it is read.
 * `external` is the page elsewhere a post is about, for a post that is about one, beside its own page in `link`. What it
 * says has its addresses made absolute against `base`, and the episode or video it carries, of `enclosures`, after it.
 */
function entry({ id, title, author, date, link, external: given, html: said, base, enclosures = [] }: { id?: string | null; title: string; author?: string | null; date: string | null; link: string | null; external?: string | null; html?: string; base?: string; enclosures?: { url: string | null; type?: string }[] }): Item {
  const html = linked(absoluteIn(said ?? '', base)) + enclosures.map((e) => player(e, said ?? '')).join('')
  const text = textFromHtml(html)
  const key = id || createHash('sha256').update(`${title}\n${text}`).digest('hex').slice(0, 32)
  const external = given ?? headline(html, title, link)
  // Known by the link it came with, as it was before links were kept without what they carry for tracking.
  return { key, title: title || text.slice(0, 80) || '(no title)', author: author || null, date, link: untracked(link) ?? null, ...(external && { external: untracked(external) }), html: html || null, text }
}

/**
 * The article an item's headline links to, on another site than the item's own page, as Techmeme's items have it: a
 * link whose words are the item's title, or the title without the source in brackets after it. Else nothing.
 */
function headline(html: string, title: string, link: string | null) {
  if (!html || !title || !link) return null
  // Its quotes may be curly in one and straight in the other, as Techmeme's are.
  const plain = (text: string) => text.replace(/[“”„]/g, '"').replace(/[‘’]/g, "'")
  const titles = [title, title.replace(/\s*\([^()]*\)$/, '')].map(plain)
  for (const [, double, single, words] of html.matchAll(/<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = (double ?? single).replace(/&amp;/g, '&')
    if (titles.includes(plain(clean(words))) && /^https?:\/\//i.test(href) && !onSite(href, link)) return href
  }
  return null
}

/**
 * The feeds a web page names in its head, as <link rel="alternate" type="application/rss+xml" href="…">, with their titles.
 * A page that names none may still have one at a usual place, which `subscribe` tries itself.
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
 * The icons a web page names in its head, the likeliest to look good small first: the one for the home screen,
 * then the others, the largest first; and after them /favicon.ico, where browsers look when a page names none.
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

/** The feeds an OPML file lists, from every level of its folders: [{ url, title, folder }], each address once. */
export const readOpml = (text: string) => parseOpml(text).feeds

/** The names of the folders an OPML file has at its top, those with no feed in them too. */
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
  // Titles here are plain text, not HTML as in some feeds.
  const titleOf = (o: Parsed) => String(o['@title'] ?? o['@text'] ?? '').replace(/\s+/g, ' ').trim()
  // An outline without a feed is a folder; one in another is in the outermost, as feed readers keep one level of them.
  const folders: Set<string> = new Set()
  const walk = (outlines: Parsed[] = [], folder: string | null = null) => {
    for (const o of outlines) {
      // An outline that names a feed is one, even where its address can't be followed: it is left as written, for
      // following it to say why not, rather than taken for a folder.
      const given = String(o['@xmlUrl'] ?? o['@xmlurl'] ?? '').trim()
      const url = given ? (absolute(given.replace(/^feed:(?=https?:\/\/)/i, '').replace(/^feed:(\/\/)?/i, 'https://')) ?? given) : null
      if (url && !found.has(url)) found.set(url, { url, title: titleOf(o), folder })
      const name = url ? null : titleOf(o) || null
      if (!folder && name && !o['@type']) folders.add(name)
      walk(o.outline, folder ?? name)
    }
  }
  walk(doc.opml.body.outline)
  return { feeds: [...found.values()], folders: [...folders] }
}

/**
 * OPML of `feeds`, [{ url, title, siteUrl, folder }], as other feed readers import it: each folder an outline around its
 * feeds, and each of `folders` with none an empty one.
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

/**
 * The <link> tags of a page, each as a function that reads one of its attributes by name.
 */
function* linkTags(html: string): Generator<(name: string) => string | undefined> {
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    yield (name) => tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))?.slice(1).find((v) => v !== undefined)
  }
}

/**
 * The article a web page at `url` carries, without its site's menus, sidebars and footer, as { html, text }; or null when
 * there is none to find. Its links and images point where they did on the page.
 */
export function readArticle(page: string, url: string) {
  // A page with too little to read, as Daring Fireball's linked posts are, has no article: what Readability gives for it
  // is the whole page, its menus and all.
  if (!readable(page)) return null
  const { document } = parseHTML(page)
  const article = new Readability(document).parse()
  if (!article?.content) return null
  const { document: content } = parseHTML(`<!doctype html><html><body>${article.content}</body></html>`)
  const absolute = (value: string) => {
    try {
      return new URL(value, url).href
    } catch {
      return value
    }
  }
  for (const [selector, name] of [['a[href]', 'href'], ['img[src]', 'src'], ['source[src]', 'src'], ['video[poster]', 'poster']]) {
    for (const element of content.querySelectorAll(selector)) {
      // The selector found it by this attribute.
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

/** Whether a page, or what it holds, has enough to read to have an article, as Readability judges it. */
export const readable = (html: string) => isProbablyReaderable(parseHTML(/<body\b/i.test(html) ? html : `<html><body>${html}</body></html>`).document)

/**
 * Whether an article found on a page is the item's, rather than what else the page has: most of the words the feed sent
 * for it are in the article. A page that gathers news from elsewhere, as Techmeme's do, holds the item in a line or two,
 * and what reads as the article there is a list of something else. When the feed sent no more than a few words, such as
 * "Comments", it is the item's title that the page's title or its article has to say.
 */
export function isAbout(article: { title: string; text: string }, { title, text }: { title: string; text: string }) {
  const words = (value: string) => [...new Set(value.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])]
  const said = words(text)
  const byTitle = said.length < FEW
  const expected = (byTitle ? words(title) : said).slice(0, 60)
  const found = new Set(words(byTitle ? `${article.title}\n${article.text}` : article.text))
  return expected.filter((w) => found.has(w)).length >= expected.length / 2
}
const FEW = 8

/**
 * Plain text of HTML: what a preview and search read.
 */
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

// The names HTML has for characters beyond ENTITIES, as &eacute; and &euro;, which a parser of HTML knows; each once.
const named: Map<string, string | null> = new Map()
function entity(name: string) {
  if (!named.has(name)) {
    const said = parseHTML(`<p>&${name};</p>`).document.querySelector('p')?.textContent
    named.set(name, said && said !== `&${name};` ? said : null)
  }
  return named.get(name)
}

/** A title, which some feeds give as HTML, as one line of text. */
const clean = (text: unknown) => (text ? textFromHtml(String(text).replace(NOT_A_TAG, '&lt;')).replace(/\s+/g, ' ').trim() : '')
// A < that starts no HTML tag, comment or closing tag is a character of the title, as in Vec<T> or 5 < 6.
const TAGS = 'a|abbr|b|big|blockquote|br|cite|code|del|div|dfn|em|font|h[1-6]|hr|i|img|ins|kbd|li|mark|ol|p|pre|q|s|samp|small|span|strike|strong|sub|sup|table|tbody|td|th|thead|tr|tt|u|ul|var|wbr'
const NOT_A_TAG = new RegExp(`<(?!/?(?:${TAGS})(?=[\\s/>])|!--|!\\[CDATA\\[)`, 'gi')

/**
 * The text of an element, whether the parser made a string of it or an object with attributes.
 */
function textOf(value: Parsed): string {
  if (value == null) return ''
  if (Array.isArray(value)) return textOf(value[0])
  if (typeof value === 'object') return String(value['#text'] ?? '')
  return String(value)
}

/**
 * What an element kept as written says (see `feedParser`): its text, or the HTML it holds, escaped, in CDATA or
 * written into it as it is, as HTML. Where it holds markup of its own, the markup is the HTML, with its escapes; else its
 * escapes are undone, as for any text.
 */
function said(value: Parsed) {
  const raw = textOf(value).trim()
  const cdata = /<!\[CDATA\[([\s\S]*?)\]\]>/g
  if (/<[a-z!/]/i.test(raw.replace(cdata, ''))) return raw.replace(cdata, '$1')
  return raw
    .split(/(<!\[CDATA\[[\s\S]*?\]\]>)/)
    .map((part) => (part.startsWith('<![CDATA[') ? part.slice(9, -3) : decode(part)))
    .join('')
}

/** Atom's XHTML as HTML: as it is written, without the div Atom puts around it. */
const xhtmlOf = (value: Parsed) => textOf(value).replace(/^\s*<(?:[\w-]+:)?div\b[^>]*>([\s\S]*)<\/(?:[\w-]+:)?div>\s*$/, '$1').trim()

/**
 * What an Atom text is: XHTML, as Atom 0.3 names it too; HTML, as Atom 0.3 names it too, or as plain text with markup
 * written into it is; or plain text.
 */
function atomType(value: Parsed) {
  const type = (typeof value === 'object' ? value?.['@type'] : null)?.toLowerCase()
  if (type === 'xhtml' || type === 'application/xhtml+xml') return 'xhtml'
  if (type === 'html' || type === 'text/html') return 'html'
  return /<[a-z]/i.test(textOf(value).replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')) ? 'html' : 'text'
}

/**
 * Atom's text as HTML: HTML as it is, XHTML without its div, and plain text escaped.
 */
function atomHtml(value: Parsed) {
  if (value == null) return ''
  const type = atomType(value)
  if (type === 'xhtml') return xhtmlOf(value)
  return type === 'html' ? said(value) : escape(said(value)).replace(/\n/g, '<br>')
}

/**
 * What an item of Media RSS says, as YouTube's say all they do: its picture, leading to its page, and its description.
 * Of an item, or of the group it gives them in.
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
 * An episode or a video a feed sends with an item, to play there; a picture to see. Nothing for one it shows already.
 */
function player({ url, type = '' }: { url: string | null; type?: string }, html: string) {
  if (!url || html.includes(url)) return ''
  const src = escape(url)
  if (/^audio\//i.test(type) || (!type && /\.(?:mp3|m4a|aac|ogg|opus|wav)(?:$|\?)/i.test(url))) return `<audio controls preload="none" src="${src}"></audio>`
  if (/^video\//i.test(type) || (!type && /\.(?:mp4|m4v|mov|webm)(?:$|\?)/i.test(url))) return `<video controls preload="none" src="${src}"></video>`
  if (/^image\//i.test(type)) return `<p><img src="${src}" alt=""></p>`
  return ''
}

/**
 * HTML with the web addresses its text says links, as Bite Code's notes give them, without a link around them. One
 * within a link already stays as it is, and so does what a script, a style or a field holds.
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
    return part.replace(/https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]']/g, (address) => `<a href="${address}">${address}</a>`)
  })
}

/** Plain text as HTML: its paragraphs, and its lines within them. */
const plainHtml = (text: string) =>
  text
    .trim()
    .split(/\n\s*\n/)
    .filter(Boolean)
    .map((p) => `<p>${escape(p.trim()).replace(/\n/g, '<br>')}</p>`)
    .join('')

/**
 * HTML with the relative addresses of its links, pictures and media made absolute against `base`, as they are on the
 * page it came from, and its links without what they carry for tracking. A link within it, such as to a footnote, stays
 * as it is, and so does one with a scheme of its own.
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
  // An address in HTML has its & as &amp;, which the query is read without.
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
 * The pictures a srcset offers, each as [its address, as `resolve` makes it, what follows it (" 2x"), the space before
 * it], read as browsers read one: an address runs to the next space, commas and all, as Substack's have them, and only
 * a comma after it, or after what follows it, begins the next.
 */
function srcset(value: string, resolve: (address: string) => string) {
  const pictures: [ string, string, string ][] = []
  let rest = value
  while (rest) {
    // Both match anything, the empty string too.
    const [, before, word] = (rest.match(/^,*(\s*),*(\S*)/) as RegExpMatchArray)
    if (!word) break
    // An address that ends in commas ends there, with nothing after it; else what follows it runs to the next comma.
    const address = word.replace(/,+$/, '')
    rest = rest.slice(rest.indexOf(word) + word.length)
    const size = address === word ? (rest.match(/^[^,]*/) as RegExpMatchArray)[0] : ''
    rest = rest.slice(size.length)
    pictures.push([resolve(address), size.replace(/\s+$/, ''), before])
  }
  return pictures
}

/**
 * An address without the parameters that only say where a click came from, for the sites' and advertisers' statistics:
 * utm_source and the like, Facebook's fbclid, Google's gclid. The rest of it stays exactly as it was.
 */
function untracked<T extends string | null | undefined>(url: T): T | string {
  const [, before, query, hash = ''] = url?.match(/^([^?#]*)\?([^#]*)(#.*)?$/) ?? []
  if (query === undefined) return url
  const pairs = query.split('&')
  const kept = pairs.filter((pair) => !TRACKING.test(pair.split('=')[0]))
  if (kept.length === pairs.length) return url
  return before + (kept.some(Boolean) ? `?${kept.join('&')}` : '') + hash
}
const TRACKING = /^(?:utm_[a-z_]+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|yclid|ysclid|igshid|mc_cid|mc_eid|_hsenc|_hsmi|mkt_tok|oly_anon_id|oly_enc_id|vero_id|rb_clickid)$/i
/** An Atom title as HTML, for `clean` to read as one line: as `atomHtml`, without breaking its lines. */
const atomText = (value: Parsed) => {
  const type = atomType(value)
  if (type === 'xhtml') return xhtmlOf(value)
  return type === 'html' ? said(value) : escape(said(value))
}

/**
 * The page an Atom feed or entry links to: its alternate link, a page rather than a copy as JSON or other data, or a link without a rel.
 */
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

/**
 * Whether `href` is on the site at `site`, or a subdomain of it, as feeds.example is of example.org's.
 */
function onSite(href: string | null, site: string) {
  try {
    const host = (url: string) => new URL(url, site).hostname.replace(/^www\./, '')
    const [page, own] = [host(href ?? ''), host(site)]
    return page === own || page.endsWith(`.${own}`) || own.endsWith(`.${page}`)
  } catch {
    return false
  }
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/**
 * A date as ISO, or null when the feed gives none that can be read: as RSS writes them (RFC 822), in English or another
 * language and with a time zone's abbreviation, or as Atom does (ISO 8601). One without a zone is UTC, wherever this Mac
 * is. A date before feeds were written, or over a year ahead, is a number misread, and none.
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

/**
 * An RFC 822 date as Date reads it: its weekday left out, its month in English, its zone as an offset, UTC where it names none.
 */
function rfc822(value: string) {
  const words = value
    // A comment, as "(EST)" after an offset, says nothing more; UTC+2 and GMT+0200 are offsets.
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
  // A day without a time begins at midnight, which Date reads only when it is written.
  return /\d:\d/.test(zoned) ? zoned : zoned.replace(/ (\S+)$/, ' 00:00 $1')
}

/** The months' names and their abbreviations in the languages feeds are written in, by the English Date reads. */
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

/**
 * Time zones' abbreviations as offsets, the German ones among them; IST, which is India's or Ireland's, is left out.
 */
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
