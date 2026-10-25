/*
 * Formatted mail. The composer writes Markdown, which reads as plain text too: **bold**, *italic*, [links](https://…),
 * lists, > quotes, # headings and ![images](cid:…), as markdown.js reads it. It goes out as HTML, beside a plain-text part made from that HTML.
 */
import { convert } from 'html-to-text'
import { markdownToHtml } from './markdown.js'

export { inline, markdownToHtml } from './markdown.js'

/**
 * Whether the Markdown formats anything, and so needs HTML. A `>` quote, a bare web address and a backslash that keeps a
 * mark from formatting read the same as plain text (see `plainOf`); a quoted original in HTML does not.
 */
export function isFormatted(markdown, quote) {
  if (quote) return true
  const html = markdownToHtml(markdown).replace(/<a href="([^"]*)">\1<\/a>/g, '')
  return /<(?!\/?(?:p|br|blockquote)\b)/.test(html)
}

/**
 * Markdown that formats nothing as the plain text it reads as: without the backslashes that keep marks from formatting,
 * but those in a web address, which goes out as written.
 */
export const plainOf = (markdown) => (markdown ?? '').replace(/(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]'])|\\([\\`*_[\]()#+\-.!>~])/g, (whole, address, escaped) => address ?? escaped)

// A reply's or forward's quoted original follows what was written, marked so a saved draft gives it back.
const QUOTE_START = '<div data-dispatch-quote>'

/** The message as HTML: what was written, then the original it quotes, if any. */
export const messageHtml = (markdown, quote) =>
  `<div dir="auto" style="font-family:-apple-system,'Helvetica Neue',Arial,sans-serif">${markdownToHtml(markdown)}</div>${quote ? `${QUOTE_START}${quote}</div>` : ''}`

/** The quoted original in the HTML of a saved draft; mailparser gives `false` for a draft without HTML. */
export function quoteOf(html) {
  const at = typeof html === 'string' ? html.indexOf(QUOTE_START) : -1
  if (at < 0) return undefined
  return html.slice(at + QUOTE_START.length, html.lastIndexOf('</div>'))
}

/** The plain-text part, from the HTML: links with their addresses, images by their names, quotes behind `>`. */
export const htmlToText = (html) =>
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
    formatters: {
      image: (element, walk, builder) => builder.addInline(element.attribs.alt ? `[${element.attribs.alt}]` : '[image]'),
    },
    // The line that starts a signature is `-- ` with its space, which the conversion trims.
  }).replace(/^--$/gm, '-- ')

/**
 * HTML as the composer's Markdown, for what comes from elsewhere, such as Gmail's signatures: bold, italics, links and web
 * images kept, the rest as plain text.
 */
export const htmlToMarkdown = (html) =>
  convert(html ?? '', {
    wordwrap: false,
    selectors: [
      { selector: 'a', format: 'markdownLink' },
      { selector: 'img', format: 'markdownImage' },
      { selector: 'b', format: 'markdownMark', options: { mark: '**' } },
      { selector: 'strong', format: 'markdownMark', options: { mark: '**' } },
      { selector: 'i', format: 'markdownMark', options: { mark: '*' } },
      { selector: 'em', format: 'markdownMark', options: { mark: '*' } },
      { selector: 'ul', options: { itemPrefix: '- ' } },
    ],
    formatters: {
      markdownLink: (element, walk, builder) => {
        const href = element.attribs.href ?? ''
        const text = element.children.map(textOf).join('').trim()
        if (!/^(?:https?|mailto):/i.test(href) || !text) return walk(element.children, builder)
        builder.addInline(text === href || `mailto:${text}` === href ? text : `[${text}](${href})`)
      },
      markdownImage: (element, walk, builder) => {
        if (/^https?:/i.test(element.attribs.src ?? '')) builder.addInline(`![${element.attribs.alt ?? ''}](${element.attribs.src})`)
      },
      markdownMark: (element, walk, builder, { mark }) => {
        builder.addInline(mark, { noWordTransform: true })
        walk(element.children, builder)
        builder.addInline(mark, { noWordTransform: true })
      },
    },
  }).trim()

const textOf = (node) => (node.type === 'text' ? node.data : (node.children ?? []).map(textOf).join(''))
