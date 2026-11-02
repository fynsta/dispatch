/*
 * Formatted mail. The composer writes Markdown, which also reads fine as plain text: **bold**, *italic*,
 * [links](https://…), lists, > quotes, # headings and ![images](cid:…) (parsed by markdown.ts). It is sent as HTML with
 * a plain-text alternative generated from that HTML.
 */
import { convert } from 'html-to-text'
import { parseHTML } from 'linkedom'
import { markdownToHtml } from './markdown.ts'
import { quoteIn, TO_THE_END, isAttribution, outlookHeader } from './quoting.ts'

export { inline, markdownToHtml } from './markdown.ts'

/** A document of an HTML fragment, such as a message's HTML, inside a body of its own. */
export const documentOf = (html: string) => parseHTML(`<!doctype html><html><body>${html}</body></html>`).document

/** The links of HTML, each its `href` (trimmed) and the element. */
export const linksIn = (html: string) => [...documentOf(html).querySelectorAll('a[href]')].map((element) => ({ href: element.getAttribute('href')!.trim(), element }))

/**
 * Whether the Markdown formats anything and so needs an HTML part. A `>` quote, a bare URL and a backslash that
 * escapes a mark read the same as plain text (see `plainOf`); an HTML `quote` does not.
 */
export function isFormatted(markdown: string | null | undefined, quote?: string | null) {
  if (quote) return true
  const html = markdownToHtml(markdown).replace(/<a href="([^"]*)">\1<\/a>/g, '')
  return /<(?!\/?(?:p|br|blockquote)\b)/.test(html)
}

/** Markdown that formats nothing, as plain text: removes backslash escapes except inside URLs, which are sent as written. */
export const plainOf = (markdown: string | null | undefined) =>
  (markdown ?? '').replace(
    /(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]'])|\\([\\`*_[\]()#+\-.!>~])/g,
    (whole, address, escaped) => address ?? escaped,
  )

// A reply's or forward's quoted original follows the written text, marked so a saved draft can separate them again.
const QUOTE_START = '<div data-dispatch-quote>'
const WRITTEN_START = `<div dir="auto" style="font-family:-apple-system,'Helvetica Neue',Arial,sans-serif">`

/** The message HTML: the written text followed by the quoted original, if any. */
export const messageHtml = (markdown: string | null | undefined, quote?: string | null) =>
  `${WRITTEN_START}${markdownToHtml(markdown)}</div>${quote ? `${QUOTE_START}${quote}</div>` : ''}`

/** The quoted original in a saved draft's HTML (mailparser gives `false` for a draft without HTML). */
export function quoteOf(html: string | false | null | undefined) {
  if (typeof html !== 'string') return undefined
  const at = html.indexOf(QUOTE_START)
  if (at < 0) return undefined
  return html.slice(at + QUOTE_START.length, html.lastIndexOf('</div>'))
}

/**
 * Converts a draft written (or edited) by another mail program for the composer: the written text as Markdown (from
 * its HTML) and the quoted original at its end. The plain-text part isn't used, since unlike Dispatch's it isn't
 * Markdown (Gmail's is wrapped and runs the quote into the text). Null for drafts Dispatch saved or without HTML.
 */
export function draftOfHtml(html: string | false | null | undefined) {
  if (typeof html !== 'string' || html.includes(QUOTE_START) || html.trimStart().startsWith(WRITTEN_START)) return null
  const document = documentOf(html)
  const quote = quoteIn(document)
  let start: ChildNode | null = quote
  // The attribution ("On Monday, Anna <anna@example.com> wrote:") belongs to the quote; for Outlook it is the rule drawn above its header.
  const before = quote?.previousElementSibling
  if (before && (quote.matches(TO_THE_END) || outlookHeader(quote) ? before.matches('hr') : isAttribution(before)))
    start = before
  // Everything from the quote's start to the end of the message is the quote.
  const quoted: ChildNode[] = []
  for (
    let from = start, parent = start?.parentNode;
    parent;
    from = parent.nextSibling, parent = parent === document.body ? null : parent.parentNode
  ) {
    for (let next = from; next;) {
      const after = next.nextSibling
      if (next.nodeType === 1 || (next.textContent as string).trim()) quoted.push(next)
      next.remove()
      next = after
    }
  }
  return {
    text: htmlToMarkdown(document.body.innerHTML).trim(),
    quote: quoted.map((n) => (n as Element).outerHTML ?? n.textContent).join('\n') || undefined,
  }
}

/** Plain-text version of HTML: links with their URLs, images by alt text, quotes prefixed with `>`. */
export function htmlToText(html: string | null | undefined): string {
  try {
    return convertToText(withBreaks(html))
  } catch (error) {
    // HTML nested thousands of levels deep overflows the converter's stack; fall back to a flat tag-stripping pass.
    if (error instanceof RangeError) return flatText(html)
    throw error
  }
}

/** Turns newlines inside the pre-wrap divs that hold quoted plain text (`asHtml`) into <br> so the text conversion keeps the lines. */
const withBreaks = (html: string | null | undefined) =>
  String(html ?? '').replace(
    /(<div style="white-space:pre-wrap">)([\s\S]*?)<\/div>/g,
    (_, open, text) => `${open}${text.replace(/\r?\n$/, '').replace(/\r?\n/g, '<br>')}</div>`,
  )

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

/** Text of HTML too deep for `convert`: drops tags, with block elements starting new lines. */
function flatText(html: string | null | undefined) {
  return String(html ?? '')
    .replace(/<\/?(?:br|p|div|tr|li|h[1-6]|blockquote|table|ul|ol)\b[^<>]*>/gi, '\n')
    .replace(/<[^<>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, name) => {
      if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole
      const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1))
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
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

/** HTML from elsewhere (e.g. Gmail signatures) as composer Markdown: keeps bold, italics, links and web images; the rest becomes plain text. */
export function htmlToMarkdown(html: string | null | undefined): string {
  const converted: string = convert(html ?? '', {
    wordwrap: false,
    selectors: [
      { selector: 'a', format: 'markdownLink' },
      { selector: 'img', format: 'markdownImage' },
      { selector: 'b', format: 'markdownMark', options: { mark: '**' } },
      { selector: 'strong', format: 'markdownMark', options: { mark: '**' } },
      { selector: 'i', format: 'markdownMark', options: { mark: '*' } },
      { selector: 'em', format: 'markdownMark', options: { mark: '*' } },
      { selector: 'ul', options: { itemPrefix: BULLET } },
    ],
    formatters: ({
      markdownLink: (element, walk, builder) => {
        const href = element.attribs.href ?? ''
        const text = element.children.map(textOf).join('').trim()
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
    } as Record<string, Formatter>),
  })
  return (
    converted
      .replace(
        new RegExp(`${OPEN}(\\*+)${SHUT}(\\s*)([\\s\\S]*?)(\\s*)${CLOSE}\\1${SHUT}`, 'g'),
        (_, mark, lead, inside, trail) => (inside ? `${lead}${mark}${inside}${mark}${trail}` : `${lead}${trail}`),
      )
      // Unpaired marks are restored as written.
      .replace(new RegExp(`[${OPEN}${CLOSE}](\\*+)${SHUT}`, 'g'), '$1')
      // Escape lines that start like a list, quote or heading so they stay plain text, as they were in the HTML.
      .replace(/^( {0,3})(?=>|#{1,3}[ \t]|[-+*](?:\s|$))/gm, '$1\\')
      .replace(/^( *\d{1,9})(?=[.)](?:\s|$))/gm, '$1\\')
      .replaceAll(BULLET, '- ')
      .trim()
  )
}

// Private-use placeholder characters handed to html-to-text; real mail doesn't contain them.
const OPEN = '\uE000'
const CLOSE = '\uE001'
const SHUT = '\uE002'
const BULLET = '\uE003'

const textOf: (node: any) => string = (node): string => (node.type === 'text' ? node.data : (node.children ?? []).map(textOf).join(''))
