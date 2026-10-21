/*
 * Formatted mail. The composer writes Markdown, which reads as plain text too: **bold**, *italic*, [links](https://…),
 * lists, > quotes and ![images](cid:…). It goes out as HTML, beside a plain-text part made from that HTML.
 */
import { convert } from 'html-to-text'

const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const QUOTE_STYLE = 'margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex'
const LIST_ITEM = /^( *)([-*+]|\d{1,9}[.)])\s+/
const QUOTED = /^ {0,3}>/

/** A link's address, if it is one to follow: one without a scheme is taken for the web, and any but these are refused. */
function address(url) {
  if (/^(?:https?|mailto|cid):/i.test(url)) return url
  if (/^[a-z][\w+.-]*:/i.test(url)) return null
  return url.includes('@') && !url.includes('/') ? `mailto:${url}` : `https://${url}`
}

// Code, escaped characters, images, links and bare web addresses, which emphasis is never looked for inside.
const TOKENS = /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|\\([\\`*_[\]()#+\-.!>~])|!\[([^\]]*)\]\(\s*<?([^\s)>]+)>?\s*\)|\[((?:[^\]\\]|\\.)+)\]\(\s*<?([^\s)>]+)>?\s*\)|(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)\]'])/g

/** One line's or paragraph's worth of Markdown as HTML. */
export function inline(text) {
  const kept = []
  const keep = (html) => `\u0000${kept.push(html) - 1}\u0000`
  const marked = text.replace(TOKENS, (whole, ticks, code, escaped, alt, src, label, href, bare) => {
    if (code !== undefined) return keep(`<code>${escape(code.trim() || code)}</code>`)
    if (escaped) return keep(escape(escaped))
    if (src !== undefined) {
      const url = address(src)
      return url ? keep(`<img src="${escape(url)}" alt="${escape(alt)}" style="max-width:100%">`) : keep(escape(whole))
    }
    if (label !== undefined) {
      const url = address(href)
      return url ? keep(`<a href="${escape(url)}">${inline(label)}</a>`) : keep(escape(whole))
    }
    return keep(`<a href="${escape(bare)}">${escape(bare)}</a>`)
  })
  return escape(marked)
    .replace(/\*\*\*(?=\S)([\s\S]*?\S)\*\*\*/g, '<em><strong>$1</strong></em>')
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '<strong>$2</strong>')
    .replace(/\*(?=[^\s*])([^*]*?[^\s*])\*/g, '<em>$1</em>')
    .replace(/(^|[^\p{L}\p{N}_])_(?=[^\s_])([^_]*?[^\s_])_(?![\p{L}\p{N}_])/gu, '$1<em>$2</em>')
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<s>$1</s>')
    .replace(/\u0000(\d+)\u0000/g, (_, i) => kept[i])
}

/** Lines of Markdown as blocks of HTML. A single line break stays one, as in any mail. */
function blocks(lines) {
  const html = []
  let i = 0
  while (i < lines.length) {
    if (!lines[i].trim()) {
      i++
    } else if (QUOTED.test(lines[i])) {
      const quoted = []
      while (i < lines.length && QUOTED.test(lines[i])) quoted.push(lines[i++].replace(/^ {0,3}> ?/, ''))
      html.push(`<blockquote style="${QUOTE_STYLE}">${blocks(quoted)}</blockquote>`)
    } else if (LIST_ITEM.test(lines[i])) {
      const [, indent, marker] = lines[i].match(LIST_ITEM)
      const ordered = /\d/.test(marker)
      const items = []
      while (i < lines.length) {
        const item = lines[i].match(LIST_ITEM)
        if (item && item[1].length <= indent.length && /\d/.test(item[2]) === ordered) items.push([lines[i++].slice(item[0].length)])
        // A line indented under an item belongs to it; any other line ends the list, as Enter in an empty item does.
        else if (lines[i].trim() && lines[i].startsWith(`${indent} `) && !(item && item[1].length <= indent.length)) items.at(-1).push(lines[i++].slice(indent.length).replace(/^ {1,4}/, ''))
        else break
      }
      const start = ordered && parseInt(marker) !== 1 ? ` start="${parseInt(marker)}"` : ''
      const tag = ordered ? 'ol' : 'ul'
      // An item's first lines are its text, not a paragraph of their own.
      const item = (lines) => blocks(lines).replace(/^<p>([\s\S]*?)<\/p>(?=\n<|$)/, '$1')
      html.push(`<${tag}${start}>${items.map((lines) => `<li>${item(lines)}</li>`).join('')}</${tag}>`)
    } else {
      const paragraph = []
      while (i < lines.length && lines[i].trim() && !QUOTED.test(lines[i]) && !(paragraph.length && LIST_ITEM.test(lines[i]))) paragraph.push(lines[i++])
      html.push(`<p>${paragraph.map((line) => inline(line)).join('<br>\n')}</p>`)
    }
  }
  return html.join('\n')
}

/** Markdown as HTML. HTML written into it shows as written, never as markup. */
export const markdownToHtml = (markdown) => blocks((markdown ?? '').replace(/\r\n?/g, '\n').split('\n'))

/**
 * Whether the Markdown formats anything, and so needs HTML. A `>` quote and a bare web address read the same as plain text;
 * a quoted original in HTML, or a backslash that keeps a mark from formatting, do not.
 */
export function isFormatted(markdown, quote) {
  if (quote) return true
  if (/\\[\\`*_[\]()#+\-.!>~]/.test(markdown ?? '')) return true
  const html = markdownToHtml(markdown).replace(/<a href="([^"]*)">\1<\/a>/g, '')
  return /<(?!\/?(?:p|br|blockquote)\b)/.test(html)
}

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
  })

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
