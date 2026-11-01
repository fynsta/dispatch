/*
 * Markdown as HTML, as mail goes out with it: **bold**, *italic*, ~~struck~~, `code`, [links](https://…), lists, > quotes,
 * # headings and ![images](cid:…). One line of it is one line of the message: a single line break stays one, as in any mail.
 * It needs nothing but itself, so the composer's editor reads Markdown with the same rules (ui/src/compose/rich.ts).
 */
/** Text as HTML that shows it as written, in an element or a quoted attribute; XML reads it the same. */
export const escapeHtml = (text: unknown): string => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const QUOTE_STYLE = 'margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex'
const LIST_ITEM = /^( *)([-*+]|\d{1,9}[.)])\s+/
const QUOTED = /^ {0,3}>/
const HEADING = /^ {0,3}(#{1,3})[ \t]+(.*?)[ \t]*$/
// Headings a little larger than the text, rather than the browser's posters.
const HEADING_STYLE: Record<number, string> = { 1: 'font-size:1.4em', 2: 'font-size:1.2em', 3: 'font-size:1.05em' }

/** A link's address, if it is one to follow: one without a scheme is taken for the web, and any but these are refused. */
function address(url: string): string | null {
  if (/^(?:https?|mailto|cid):/i.test(url)) return url
  if (/^[a-z][\w+.-]*:/i.test(url)) return null
  return url.includes('@') && !url.includes('/') ? `mailto:${url}` : `https://${url}`
}

/**
 * A bare web address, as a source for a RegExp: it ends before punctuation and a closing parenthesis that opens nothing in
 * it, as in (see https://example.com), but keeps the parentheses of one that has them, as Wikipedia's.
 */
export const BARE_ADDRESS = String.raw`https?:\/\/(?:\([^\s<>"()]*\)|[^\s<>"()])*(?:\([^\s<>"()]*\)|[^\s<>".,;:!?()\]'])`

// Code, escaped characters, images, links and bare web addresses, which emphasis is never looked for inside.
const TOKENS = new RegExp(String.raw`(\x60+)([^\x60]|[^\x60][\s\S]*?[^\x60])\1(?!\x60)|\\([\\\x60*_[\]()#+\-.!>~])|!\[([^\]]*)\]\(\s*<?([^\s)>]+)>?\s*\)|\[((?:[^\]\\]|\\.)+)\]\(\s*<?([^\s)>]+)>?\s*\)|(${BARE_ADDRESS})`, 'g')

/** One line's or paragraph's worth of Markdown as HTML. */
export function inline(text: string, inLink = false): string {
  const kept: string[] = []
  const keep = (html: string) => `\u0000${kept.push(html) - 1}\u0000`
  const marked = text.replace(TOKENS, (whole, ticks, code, escaped, alt, src, label, href, bare) => {
    if (code !== undefined) return keep(`<code>${escapeHtml(code.trim() || code)}</code>`)
    if (escaped) return keep(escapeHtml(escaped))
    if (src !== undefined) {
      const url = address(src)
      return url ? keep(`<img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" style="max-width:100%">`) : keep(escapeHtml(whole))
    }
    // A link's words are no link of their own, which would nest one <a> in another.
    if (inLink && (label !== undefined || bare)) return keep(escapeHtml(whole))
    if (label !== undefined) {
      const url = address(href)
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

/** Lines of Markdown as blocks of HTML. A single line break stays one, as in any mail. */
function blocks(lines: string[]): string {
  const html: string[] = []
  let i = 0
  while (i < lines.length) {
    if (!lines[i].trim()) {
      // Blank lines between blocks: one is the space between them, each more a line of its own, as the editor shows them.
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
        // A line indented under an item belongs to it; any other line ends the list, as Enter in an empty item does.
        else if (lines[i].trim() && lines[i].startsWith(`${indent} `) && !(item && item[1].length <= indent.length)) (items.at(-1) as string[]).push(lines[i++].slice(indent.length).replace(/^ {1,4}/, ''))
        else break
      }
      const start = ordered && parseInt(marker) !== 1 ? ` start="${parseInt(marker)}"` : ''
      const tag = ordered ? 'ol' : 'ul'
      // An item's first lines are its text, not a paragraph of their own.
      const item = (lines: string[]) => blocks(lines).replace(/^<p>([\s\S]*?)<\/p>(?=\n<|$)/, '$1')
      html.push(`<${tag}${start}>${items.map((lines) => `<li>${item(lines)}</li>`).join('')}</${tag}>`)
    } else {
      const paragraph: string[] = []
      while (i < lines.length && lines[i].trim() && !QUOTED.test(lines[i]) && !HEADING.test(lines[i]) && !(paragraph.length && LIST_ITEM.test(lines[i]))) paragraph.push(lines[i++])
      // Spaces that indent a line stay, which HTML would otherwise take out.
      html.push(`<p>${paragraph.map((line) => inline(line).replace(/^[ \t]+/, (space) => space.replace(/\t/g, '    ').replace(/ /g, '&nbsp;'))).join('<br>\n')}</p>`)
    }
  }
  return html.join('\n')
}

/** Markdown as HTML. HTML written into it shows as written, never as markup. */
export const markdownToHtml = (markdown: string | null | undefined): string => blocks((markdown ?? '').replace(/\r\n?/g, '\n').split('\n'))
