/*
 * Formatted mail. The composer writes Markdown, which reads as plain text too: **bold**, *italic*, [links](https://…),
 * lists, > quotes, # headings and ![images](cid:…), as markdown.js reads it. It goes out as HTML, beside a plain-text part made from that HTML.
 */
import { convert } from 'html-to-text'
import { parseHTML } from 'linkedom'
import { markdownToHtml } from './markdown.ts'
import { quoteIn, TO_THE_END, isAttribution, outlookHeader } from './quoting.ts'

export { inline, markdownToHtml } from './markdown.ts'

/**
 * Whether the Markdown formats anything, and so needs HTML. A `>` quote, a bare web address and a backslash that keeps a
 * mark from formatting read the same as plain text (see `plainOf`); a quoted original in HTML does not.
 */
export function isFormatted(markdown: string | null | undefined, quote?: string | null) {
  if (quote) return true
  const html = markdownToHtml(markdown).replace(/<a href="([^"]*)">\1<\/a>/g, '')
  return /<(?!\/?(?:p|br|blockquote)\b)/.test(html)
}

/**
 * Markdown that formats nothing as the plain text it reads as: without the backslashes that keep marks from formatting,
 * but those in a web address, which goes out as written.
 */
export const plainOf = (markdown: string | null | undefined) =>
  (markdown ?? '').replace(
    /(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]'])|\\([\\`*_[\]()#+\-.!>~])/g,
    (whole, address, escaped) => address ?? escaped,
  )

// A reply's or forward's quoted original follows what was written, marked so a saved draft gives it back.
const QUOTE_START = '<div data-dispatch-quote>'
const WRITTEN_START = `<div dir="auto" style="font-family:-apple-system,'Helvetica Neue',Arial,sans-serif">`

/**
 * The message as HTML: what was written, then the original it quotes, if any.
 */
export const messageHtml = (markdown: string | null | undefined, quote?: string | null) =>
  `${WRITTEN_START}${markdownToHtml(markdown)}</div>${quote ? `${QUOTE_START}${quote}</div>` : ''}`

/**
 * The quoted original in the HTML of a saved draft; mailparser gives `false` for a draft without HTML.
 */
export function quoteOf(html: string | false | null | undefined) {
  if (typeof html !== 'string') return undefined
  const at = html.indexOf(QUOTE_START)
  if (at < 0) return undefined
  return html.slice(at + QUOTE_START.length, html.lastIndexOf('</div>'))
}

/**
 * A draft another mail program wrote, or wrote on, as the composer takes it: what was written as Markdown, from its HTML,
 * and the original it quotes at its end. Its plain text is no Markdown, as Dispatch's is: Gmail's is wrapped, and runs
 * the quote into what was written. Null for a draft Dispatch saved, or one without HTML.
 */
export function draftOfHtml(html: string | false | null | undefined) {
  if (typeof html !== 'string' || html.includes(QUOTE_START) || html.trimStart().startsWith(WRITTEN_START)) return null
  const { document } = parseHTML(`<!doctype html><html><body>${html}</body></html>`)
  const quote = quoteIn(document)
  let start: ChildNode | null = quote
  // Its attribution goes with it, as "On Monday, Anna <anna@example.com> wrote:"; for Outlook, the line drawn above its header.
  const before = quote?.previousElementSibling
  if (before && (quote.matches(TO_THE_END) || outlookHeader(quote) ? before.matches('hr') : isAttribution(before)))
    start = before
  // The quote is the rest of the message from where it starts.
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

/**
 * The plain-text part, from the HTML: links with their addresses, images by their names, quotes behind `>`.
 */
export function htmlToText(html: string | null | undefined): string {
  try {
    return convertToText(withBreaks(html))
  } catch (error) {
    // Mail nested thousands of levels deep overflows the converter's stack: its text is read without regard to the nesting.
    if (error instanceof RangeError) return flatText(html)
    throw error
  }
}

/** Text a reply or forward quotes as it was written, in a pre-wrap div (`asHtml`), with its lines as breaks, which the conversion to text reads. */
const withBreaks = (html: string | null | undefined) =>
  String(html ?? '').replace(
    /(<div style="white-space:pre-wrap">)([\s\S]*?)<\/div>/g,
    (_, open, text) => `${open}${text.replace(/\r?\n$/, '').replace(/\r?\n/g, '<br>')}</div>`,
  )

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

/**
 * The text of HTML by dropping its tags, for HTML too deep for `convert`: blocks start new lines, nothing else is kept.
 */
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

/**
 * What html-to-text, which comes without types, hands a formatter: the element, a walk over nodes, and the text being built.
 */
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
    // The line that starts a signature is `-- ` with its space, which the conversion trims.
  })
    // A no-break space is a space in text, as it is where indentation is kept.
    .replace(/ /g, ' ')
    .replace(/^--$/gm, '-- ')

/**
 * HTML as the composer's Markdown, for what comes from elsewhere, such as Gmail's signatures: bold, italics, links and web
 * images kept, the rest as plain text.
 */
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
        // Spaces and parentheses in an address would end it early in Markdown's (…).
        const kept = href.replace(/[\s()<>]/g, (c: string) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)
        builder.addInline(text === href || `mailto:${text}` === href ? text : `[${text}](${kept})`)
      },
      markdownImage: (element, walk, builder) => {
        if (/^https?:/i.test(element.attribs.src ?? ''))
          builder.addInline(`![${element.attribs.alt ?? ''}](${element.attribs.src})`)
      },
      // Marked with stand-ins, so that space just inside a mark can go outside it afterwards, as **this ** wouldn't be bold.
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
      // Marks that did not pair up stay as they were.
      .replace(new RegExp(`[${OPEN}${CLOSE}](\\*+)${SHUT}`, 'g'), '$1')
      // A line of text that starts like a list, quote or heading is text, as it was in the HTML.
      .replace(/^( {0,3})(?=>|#{1,3}[ \t]|[-+*](?:\s|$))/gm, '$1\\')
      .replace(/^( *\d{1,9})(?=[.)](?:\s|$))/gm, '$1\\')
      .replaceAll(BULLET, '- ')
      .trim()
  )
}

// Stand-ins for what html-to-text is given to write, which no mail has.
const OPEN = '\uE000'
const CLOSE = '\uE001'
const SHUT = '\uE002'
const BULLET = '\uE003'

const textOf: (node: any) => string = (node): string => (node.type === 'text' ? node.data : (node.children ?? []).map(textOf).join(''))
