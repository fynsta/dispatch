// HTML read as a document, as plain text and as Markdown: mail's, feeds', events' and websites' alike.
import { convert } from 'html-to-text'
import { parseHTML } from 'linkedom'
import { isBold, isItalic } from '../mail/markdown.ts'

/** HTML read as a browser reads it: unlike linkedom alone, with attribute names in lower case (`srcSet` is `srcset`). */
export function parseHtml(html: string) {
  const { document } = parseHTML(html)
  for (const element of document.querySelectorAll('*'))
    for (const { name, value } of [...element.attributes])
      if (name !== name.toLowerCase()) {
        element.removeAttribute(name)
        element.setAttribute(name.toLowerCase(), value)
      }
  return document
}

/** A document of an HTML fragment, such as a message's HTML, inside a body of its own. */
export const parseHtmlFragment = (html: string) => parseHtml(`<!doctype html><html><body>${html}</body></html>`)

/** The links of HTML, each its `href` (trimmed) and the element. */
export const linksIn = (html: string) => [...parseHtmlFragment(html).querySelectorAll('a[href]')].map((element) => ({ href: element.getAttribute('href')!.trim(), element }))

/** Plain-text version of HTML: links with their URLs, images by alt text, quotes prefixed with `>`. */
export function htmlToText(html: string | null | undefined): string {
  try {
    return convertToText(withBreaks(html))
  } catch (error) {
    // HTML nested thousands of levels deep overflows the converter's stack; fall back to a flat tag-stripping pass.
    if (error instanceof RangeError) return stripTags(String(html ?? ''))
    throw error
  }
}

/** Turns newlines inside the pre-wrap divs that hold quoted plain text (`asHtml`) into <br> so the text conversion keeps the lines. */
const withBreaks = (html: string | null | undefined) =>
  String(html ?? '').replace(
    /(<div style="white-space:pre-wrap">)([\s\S]*?)<\/div>/g,
    (_, open, text) => `${open}${text.replace(/\r?\n$/, '').replace(/\r?\n/g, '<br>')}</div>`,
  )

/** Text of HTML without converting it, for previews and search: blocks on lines of their own, spaces collapsed, at most one blank line. */
export function stripTags(html: string) {
  return decodeEntities(
    html
      .replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<\/?(?:br|p|div|tr|li|h[1-6]|blockquote|table|ul|ol)\b[^<>]*>/gi, '\n')
      .replace(/<\/?t[dh]\b[^<>]*>/gi, ' ')
      .replace(/<[^<>]*>/g, ''),
  )
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™', laquo: '«', raquo: '»', middot: '·', bull: '•' }

export function decodeEntities(text: string) {
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|([a-z][a-z\d]*));/gi, (whole, dec, hex, name) => {
    const code = dec ? Number(dec) : hex ? parseInt(hex, 16) : null
    if (code !== null) return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole
    return ENTITIES[name] ?? decodedByParser(name) ?? whole
  })
}

// Entity names beyond ENTITIES (&eacute;, &euro;), cached per name.
const entityCache: Map<string, string | null> = new Map()
function decodedByParser(name: string) {
  if (!entityCache.has(name)) {
    const resolved = parseHtml(`<p>&${name};</p>`).querySelector('p')?.textContent
    entityCache.set(name, resolved && resolved !== `&${name};` ? resolved : null)
  }
  return entityCache.get(name)
}

/** Signature of an html-to-text formatter (the library ships without types): element, node walker, text builder, options. */
export type Formatter = (element: any, walk: (nodes: any[], builder: any) => void, builder: any, options: any) => void

const convertToText = (html: string) =>
  convert(html, {
    wordwrap: false,
    selectors: [
      { selector: 'a', options: { hideLinkHrefIfSameAsText: true, linkBrackets: ['<', '>'] } },
      { selector: 'img', format: 'image' },
      { selector: 'ul', options: { itemPrefix: '- ' } },
      { selector: 'h1', options: { uppercase: false } },
      { selector: 'h2', options: { uppercase: false } },
      { selector: 'h3', options: { uppercase: false } },
    ],
    formatters: ({
      image: (element, walk, builder) =>
        builder.addInline(element.attribs.alt ? `[${element.attribs.alt}]` : '[image]'),
    } as Record<string, Formatter>),
    // The signature delimiter is `-- ` (with trailing space), which the conversion trims; restored below.
  })
    // Convert no-break spaces (used for kept indentation) to plain spaces.
    .replace(/ /g, ' ')
    .replace(/^--$/gm, '-- ')

const marked = (mark: string, ...tags: string[]) => tags.map((selector) => ({ selector, format: 'markdownMark', options: { mark } }))

const styleOf = (element: Element, property: string) => element.getAttribute('style')?.match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, 'i'))?.[1] ?? ''

const EMPHASIS = [
  { tags: /^(b|strong)$/i, shows: isBold, property: 'font-weight', tag: 'b' },
  { tags: /^(i|em)$/i, shows: isItalic, property: 'font-style', tag: 'i' },
]

/** The HTML with bold and italics as their tags alone: those written as a style get the tag, and a tag styled plain is dropped. */
function emphasisAsTags(html: string) {
  const { body } = parseHtmlFragment(html)
  for (const element of [...body.querySelectorAll('*')])
    for (const { tags, shows, property, tag } of EMPHASIS) {
      const shown = shows(element.tagName, styleOf(element, property))
      if (tags.test(element.tagName) && !shown) {
        element.replaceWith(...element.childNodes)
        break
      }
      if (!tags.test(element.tagName) && shown) {
        const mark = element.ownerDocument.createElement(tag)
        mark.append(...element.childNodes)
        element.append(mark)
      }
    }
  return body.innerHTML
}

/**
 * HTML from elsewhere (e.g. Gmail signatures, other apps' drafts) as composer Markdown, keeping what the composer writes:
 * bold, italics, struck-out text, code, links, web images, headings, lists and quotes; the rest becomes plain text.
 */
export function htmlToMarkdown(html: string | null | undefined): string {
  const converted: string = convert(emphasisAsTags(html ?? ''), {
    wordwrap: false,
    selectors: [
      { selector: 'a', format: 'markdownLink' },
      { selector: 'img', format: 'markdownImage' },
      ...marked('**', 'b', 'strong'),
      ...marked('*', 'i', 'em'),
      ...marked('~~', 's', 'del', 'strike'),
      ...marked('`', 'code', 'tt'),
      ...[1, 2, 3, 4, 5, 6].map((level) => ({ selector: `h${level}`, format: 'markdownBlock', options: { prefix: `${'#'.repeat(Math.min(level, 3))} ` } })),
      { selector: 'blockquote', format: 'markdownQuote' },
      { selector: 'ol', format: 'markdownNumbered' },
      { selector: 'ul', options: { itemPrefix: BULLET } },
    ],
    formatters: ({
      markdownLink: (element, walk, builder) => {
        const href = element.attribs.href ?? ''
        const text = element.children.map(nodeText).join('').trim()
        if (!/^(?:https?|mailto):/i.test(href) || !text) return walk(element.children, builder)
        // Percent-encode spaces and parentheses, which would end the URL early inside Markdown's (…).
        const kept = href.replace(/[\s()<>]/g, (c: string) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)
        builder.addInline(text === href || `mailto:${text}` === href ? text : `[${text}](${kept})`)
      },
      markdownImage: (element, walk, builder) => {
        if (/^https?:/i.test(element.attribs.src ?? ''))
          builder.addInline(`![${element.attribs.alt ?? ''}](${element.attribs.src})`)
      },
      // Emitted as placeholder characters so whitespace just inside a mark can be moved outside it afterwards ("**this **" wouldn't render bold).
      markdownMark: (element, walk, builder, { mark }) => {
        builder.addInline(`${OPEN}${mark}${SHUT}`, { noWordTransform: true })
        walk(element.children, builder)
        builder.addInline(`${CLOSE}${mark}${SHUT}`, { noWordTransform: true })
      },
      markdownBlock: (element, walk, builder, { prefix }) => {
        builder.openBlock({ leadingLineBreaks: 2 })
        builder.addInline(`${MARKUP}${prefix}`, { noWordTransform: true })
        walk(element.children, builder)
        builder.closeBlock({ trailingLineBreaks: 2 })
      },
      markdownQuote: (element, walk, builder) => {
        builder.openBlock({ leadingLineBreaks: 2, reservedLineLength: 2 })
        walk(element.children, builder)
        builder.closeBlock({ trailingLineBreaks: 2, blockTransform: (text: string) => text.replace(/^\n+|\n+$/g, '').replace(/^/gm, `${MARKUP}> `) })
      },
      markdownNumbered: (element, walk, builder) => {
        let n = Number(element.attribs.start) || 1
        builder.openBlock({ leadingLineBreaks: 2 })
        for (const item of element.children.filter((child: any) => child.name === 'li')) {
          builder.openBlock({ leadingLineBreaks: 1 })
          builder.addInline(`${MARKUP}${n++}. `, { noWordTransform: true })
          walk(item.children, builder)
          builder.closeBlock({ trailingLineBreaks: 1 })
        }
        builder.closeBlock({ trailingLineBreaks: 2 })
      },
    } as Record<string, Formatter>),
  })
  return (
    converted
      .replace(
        new RegExp(`${OPEN}(\\*+|~~|\`)${SHUT}(\\s*)([\\s\\S]*?)(\\s*)${CLOSE}\\1${SHUT}`, 'g'),
        (_, mark, lead, inside, trail) => (inside ? `${lead}${mark}${inside}${mark}${trail}` : `${lead}${trail}`),
      )
      // Unpaired marks are restored as written.
      .replace(new RegExp(`[${OPEN}${CLOSE}](\\*+|~~|\`)${SHUT}`, 'g'), '$1')
      // Escape lines that start like a list, quote or heading so they stay plain text, as they were in the HTML.
      .replace(/^( {0,3})(?=>|#{1,3}[ \t]|[-+*](?:\s|$))/gm, '$1\\')
      .replace(/^( *\d{1,9})(?=[.)](?:\s|$))/gm, '$1\\')
      .replaceAll(BULLET, '- ')
      .replaceAll(MARKUP, '')
      .trim()
  )
}

/**
 * Notes that may be HTML, such as an event's from Google or Outlook, as composer Markdown, without their pictures,
 * which notes never show (NotesEditor). Google's iCalendar adds Meet's block as text after notes written as HTML, so
 * that is kept as it is.
 */
export function notesToMarkdown(notes: string) {
  const at = notes.search(/^-::~/m)
  const [html, text] = at < 0 ? [notes, ''] : [notes.slice(0, at), notes.slice(at)]
  const { body } = parseHtmlFragment(html)
  // Text with a "<" in it, as "<3" or "<laptop>", reads as markup too; only these elements make it HTML.
  if (!body.querySelector('br, p, div, span, b, i, u, strong, em, a, ul, ol, li, table')) return notes
  for (const picture of body.querySelectorAll('img')) picture.remove()
  return [htmlToMarkdown(body.innerHTML), text].filter(Boolean).join('\n\n')
}

// Private-use placeholder characters handed to html-to-text; real mail doesn't contain them.
const OPEN = '\uE000'
const CLOSE = '\uE001'
const SHUT = '\uE002'
const BULLET = '\uE003'
// Before Markdown the conversion writes itself (# , > , 1. ), so escaping lines that only look like it passes them by.
const MARKUP = '\uE004'

const nodeText: (node: any) => string = (node): string => (node.type === 'text' ? node.data : (node.children ?? []).map(nodeText).join(''))
