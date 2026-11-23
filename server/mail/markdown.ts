

/*
 * Markdown to HTML for outgoing mail: **bold**, *italic*, ~~struck~~, `code`, [links](https://…), lists, > quotes,
 * # headings and ![images](cid:…). Line breaks are preserved: a single newline is a line break, as in plain mail.
 * Self-contained so the composer's editor can parse Markdown with the same rules (ui/src/compose/rich.ts).
 */
import { escapeHtml } from '../text/escape.ts'

/** The style of a quote's <blockquote>, in sent Markdown and in a reply's quoted mail. */
export const QUOTE_STYLE = 'margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex'
export const LIST_ITEM = /^( *)([-*+]|\d{1,9}[.)])\s+/
export const QUOTED = /^ {0,3}>/
export const HEADING = /^ {0,3}(#{1,3})[ \t]+(.*?)[ \t]*$/
// Headings only slightly larger than body text, unlike the browser defaults.
const HEADING_STYLE: Record<number, string> = { 1: 'font-size:1.4em', 2: 'font-size:1.2em', 3: 'font-size:1.05em' }

/** Whether HTML's element makes its text bold, by its tag and its font-weight; Google Docs wraps what it copies in a <b> it sets normal. */
export const isBold = (tag: string, weight = '') =>
  /^(bold|bolder|[6-9]00)$/i.test(weight.trim()) || (/^(b|strong)$/i.test(tag) && !/^(normal|lighter|[1-5]00)$/i.test(weight.trim()))

/** Whether HTML's element makes its text italic, by its tag and its font-style. */
export const isItalic = (tag: string, style = '') => /^(italic|oblique)$/i.test(style.trim()) || (/^(i|em)$/i.test(tag) && !/^normal$/i.test(style.trim()))

/**
 * A link's target as written or typed: http(s), mailto and cid pass; no scheme means web (or mailto for a bare address),
 * and a host's port ("example.com:8080") is no scheme; other schemes, and nothing, give null.
 */
export function linkTarget(typed: string): string | null {
  const url = typed.trim()
  if (/^(?:https?|mailto|cid):/i.test(url)) return url
  if (!url || /^[a-z][\w+.-]*:(?!\d)/i.test(url)) return null
  return url.includes('@') && !url.includes('/') ? `mailto:${url}` : `https://${url}`
}

/**
 * RegExp source for a bare URL. It stops before trailing punctuation, curly quotes and a closing parenthesis that has
 * no opener inside the URL, as in "(see https://example.com)", but keeps balanced parentheses (Wikipedia URLs).
 */
export const BARE_ADDRESS = String.raw`https?:\/\/(?:\([^\s<>"“”()]*\)|[^\s<>"“”()])*(?:\([^\s<>"“”()]*\)|[^\s<>"“”.,;:!?()\]'’])`

export const addressesIn = (text: string) => [...text.matchAll(new RegExp(BARE_ADDRESS, 'g'))].map((match) => match[0])

/** The text nodes of an HTML mail whose URLs the reader turns into links: none inside a link, a field, a script or a style. */
export function linkableTexts(doc: Document) {
  const walker = doc.createTreeWalker(doc.body, 4 /* NodeFilter.SHOW_TEXT */)
  const texts: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode())
    if (/https?:\/\//.test(node.nodeValue!) && !node.parentElement?.closest('a, button, textarea, select, script, style, title, [contenteditable]')) texts.push(node as Text)
  return texts
}

const PICTURE = String.raw`!\[([^\]]*)\]\(\s*<?([^\s)>]+)>?\s*\)`

/** Every picture in Markdown, `![name](src)`: its name in group 1, its src in group 2. */
export const PICTURES = new RegExp(PICTURE, 'g')

/** A picture as Markdown writes it. */
export const pictureMarkdown = (name: string, src: string) => `![${name.replace(/[[\]]/g, '')}](${src})`

// Code spans, escapes, images, links and bare URLs: emphasis markers are never parsed inside these.
const TOKENS = new RegExp(String.raw`(\x60+)([^\x60]|[^\x60][\s\S]*?[^\x60])\1(?!\x60)|\\([\\\x60*_[\]()#+\-.!>~])|${PICTURE}|\[((?:[^\]\\]|\\.)+)\]\(\s*<?([^\s)>]+)>?\s*\)|(${BARE_ADDRESS})`, 'g')

/** Inline Markdown (one line or paragraph) to HTML. */
export function inline(text: string, inLink = false): string {
  const kept: string[] = []
  const keep = (html: string) => `\u0000${kept.push(html) - 1}\u0000`
  const marked = text.replace(TOKENS, (whole, ticks, code, escaped, alt, src, label, href, bare) => {
    if (code !== undefined) return keep(`<code>${escapeHtml(code.trim() || code)}</code>`)
    if (escaped) return keep(escapeHtml(escaped))
    if (src !== undefined) {
      const url = linkTarget(src)
      return url ? keep(`<img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" style="max-width:100%">`) : keep(escapeHtml(whole))
    }
    // No links inside link text: that would nest <a> elements.
    if (inLink && (label !== undefined || bare)) return keep(escapeHtml(whole))
    if (label !== undefined) {
      const url = linkTarget(href)
      return url ? keep(`<a href="${escapeHtml(url)}">${inline(label, true)}</a>`) : keep(escapeHtml(whole))
    }
    return keep(`<a href="${escapeHtml(bare)}">${escapeHtml(bare)}</a>`)
  })
  return escapeHtml(marked)
    .replace(/\*\*\*(?=\S)([\s\S]*?\S)\*\*\*/g, '<em><strong>$1</strong></em>')
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '<strong>$2</strong>')
    .replace(/\*(?=[^\s*])([^*]*?[^\s*])\*/g, '<em>$1</em>')
    .replace(/(^|[^\p{L}\p{N}_])_(?=[^\s_])([^_]*?[^\s_])_(?![\p{L}\p{N}_])/gu, '$1<em>$2</em>')
    .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<s>$1</s>')
    .replace(/\u0000(\d+)\u0000/g, (_, i) => kept[Number(i)])
}

/** Inline Markdown as the text it shows: code, escapes and links as their text, pictures as their name, without emphasis marks. */
function inlineText(text: string): string {
  return text
    .replace(TOKENS, (whole, ticks, code, escaped, alt, src, label, href, bare) => code ?? escaped ?? alt ?? (label !== undefined ? inlineText(label) : bare))
    .replace(/(\*\*\*|\*\*|__|\*|~~)(?=\S)(.*?\S)\1/g, '$2')
}

/** The first line Markdown shows, as plain text, without the quote, heading or list mark it starts with. */
export const firstLineOf = (markdown: string) =>
  markdown
    .split('\n')
    .map((line) => inlineText(line.replace(/^ {0,3}> ?/, '').replace(HEADING, '$2').replace(LIST_ITEM, '')).trim())
    .find(Boolean) ?? ''

/** Block-level Markdown lines to HTML. A single line break stays a line break. */
function blocks(lines: string[]): string {
  const html: string[] = []
  let i = 0
  while (i < lines.length) {
    if (!lines[i].trim()) {
      // Between blocks one blank line is just the separator; each extra blank line becomes a <br>, as in the editor.
      let end = i
      while (end < lines.length && !lines[end].trim()) end++
      if (html.length && end - i > 1 && end < lines.length) html.push('<br>'.repeat(end - i - 1))
      i = end
    } else if (QUOTED.test(lines[i])) {
      const quoted: string[] = []
      while (i < lines.length && QUOTED.test(lines[i])) quoted.push(lines[i++].replace(/^ {0,3}> ?/, ''))
      html.push(`<blockquote style="${QUOTE_STYLE}">${blocks(quoted)}</blockquote>`)
    } else if (HEADING.test(lines[i])) {
      const [, marks, text] = lines[i++].match(HEADING) as RegExpMatchArray
      html.push(`<h${marks.length} style="${HEADING_STYLE[marks.length]};margin:.6em 0 .3em">${inline(text)}</h${marks.length}>`)
    } else if (LIST_ITEM.test(lines[i])) {
      const [, indent, marker] = lines[i].match(LIST_ITEM) as RegExpMatchArray
      const ordered = /\d/.test(marker)
      const items: string[][] = []
      while (i < lines.length) {
        const item = lines[i].match(LIST_ITEM)
        if (item && item[1].length <= indent.length && /\d/.test(item[2]) === ordered) items.push([lines[i++].slice(item[0].length)])
        // A line indented under an item continues it; any other line ends the list (like Enter in an empty item).
        else if (lines[i].trim() && lines[i].startsWith(`${indent} `) && !(item && item[1].length <= indent.length)) (items.at(-1) as string[]).push(lines[i++].slice(indent.length).replace(/^ {1,4}/, ''))
        else break
      }
      const start = ordered && parseInt(marker) !== 1 ? ` start="${parseInt(marker)}"` : ''
      const tag = ordered ? 'ol' : 'ul'
      // Unwrap the item's leading paragraph so its text isn't wrapped in <p>.
      const item = (lines: string[]) => blocks(lines).replace(/^<p>([\s\S]*?)<\/p>(?=\n<|$)/, '$1')
      html.push(`<${tag}${start}>${items.map((lines) => `<li>${item(lines)}</li>`).join('')}</${tag}>`)
    } else {
      const paragraph: string[] = []
      while (i < lines.length && lines[i].trim() && !QUOTED.test(lines[i]) && !HEADING.test(lines[i]) && !(paragraph.length && LIST_ITEM.test(lines[i]))) paragraph.push(lines[i++])
      // Leading indentation becomes &nbsp; because HTML would collapse it.
      html.push(`<p>${paragraph.map((line) => inline(line).replace(/^[ \t]+/, (space) => space.replace(/\t/g, '    ').replace(/ /g, '&nbsp;'))).join('<br>\n')}</p>`)
    }
  }
  return html.join('\n')
}

/** Markdown as HTML. HTML written into it shows as written, never as markup. */
export const markdownToHtml = (markdown: string | null | undefined): string => blocks((markdown ?? '').replace(/\r\n?/g, '\n').split('\n'))

/**
 * Whether the Markdown formats anything and so needs an HTML part. A `>` quote, a bare URL and a backslash that
 * escapes a mark read the same as plain text (see `plainOf`); an HTML `quote` does not.
 */
export function isFormatted(markdown: string | null | undefined, quote?: string | null) {
  if (quote) return true
  const html = markdownToHtml(markdown).replace(/<a href="([^"]*)">\1<\/a>/g, '')
  return /<(?!\/?(?:p|br|blockquote)\b)/.test(html)
}

/** Markdown as HTML where it formats something; null where it reads the same as plain text. */
export const formattedHtml = (markdown: string) => (isFormatted(markdown) ? markdownToHtml(markdown.trim()) : null)

const ADDRESS_OR_ESCAPE = new RegExp(String.raw`(${BARE_ADDRESS})|\\([\\\x60*_[\]()#+\-.!>~])`, 'g')

/** Markdown that formats nothing, as plain text: removes backslash escapes except inside URLs, which are sent as written. */
export const plainOf = (markdown: string | null | undefined) =>
  (markdown ?? '').replace(ADDRESS_OR_ESCAPE, (whole, address, escaped) => address ?? escaped)

// A reply's or forward's quoted original follows the written text, marked so a saved draft can separate them again.
export const QUOTE_START = '<div data-dispatch-quote>'
// Classic Outlook shows mail without a font in Times. 'DM Sans Variable' is only in Dispatch's own reader.
export const WRITTEN_START = `<div dir="auto" style="font-family:'DM Sans Variable',-apple-system,'Helvetica Neue',Arial,sans-serif">`

/** The files a message sends: its attachments, and the pictures that `written` (its text or HTML) still shows. */
export const sentFiles = <A extends { cid?: string }>(attachments: A[], written: string): A[] => attachments.filter((a) => !a.cid || written.includes(`cid:${a.cid}`))

/** The message HTML: the written text followed by the quoted original, if any. */
export const messageHtml = (markdown: string | null | undefined, quote?: string | null) =>
  `${WRITTEN_START}${markdownToHtml(markdown)}</div>${quote ? `${QUOTE_START}${quote}</div>` : ''}`
