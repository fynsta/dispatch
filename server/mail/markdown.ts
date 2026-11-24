import { escapeHtml } from '../text/escape.ts'
import { URL_PATTERN } from '../text/links.ts'

export const QUOTE_STYLE = 'margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex'
export const LIST_ITEM = /^( *)([-*+]|\d{1,9}[.)])\s+/
export const QUOTED = /^ {0,3}>/
export const HEADING = /^ {0,3}(#{1,3})[ \t]+(.*?)[ \t]*$/
export const ESCAPABLE = String.raw`[\\\x60*_[\]()#+\-.!>~]`
const HEADING_STYLE: Record<number, string> = { 1: 'font-size:1.4em', 2: 'font-size:1.2em', 3: 'font-size:1.05em' }

const unquoted = (line: string) => line.replace(/^ {0,3}> ?/, '')

export function linkTarget(typed: string): string | null {
  const url = typed.trim()
  if (/^(?:https?|mailto|cid):/i.test(url)) return url
  if (!url || /^[a-z][\w+.-]*:(?!\d)/i.test(url)) return null
  return url.includes('@') && !url.includes('/') ? `mailto:${url}` : `https://${url}`
}

const PICTURE = String.raw`!\[([^\]]*)\]\(\s*<?([^\s)>]+)>?\s*\)`

export const PICTURES = new RegExp(PICTURE, 'g')

export const markdownHref = (href: string) => String(href).replace(/[\s)>]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)

export const pictureMarkdown = (name: string, src: string) => `![${name.replace(/[[\]]/g, '')}](${markdownHref(src)})`

export const linkMarkdown = (text: string, href: string) => `[${text.replace(/[[\]\\]/g, '\\$&')}](${markdownHref(href)})`

const TOKENS = new RegExp(String.raw`(\x60+)([^\x60]|[^\x60][\s\S]*?[^\x60])\1(?!\x60)|\\(${ESCAPABLE})|${PICTURE}|\[((?:[^\]\\]|\\.)+)\]\(\s*<?([^\s)>]+)>?\s*\)|(${URL_PATTERN})`, 'g')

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

function inlineText(text: string): string {
  return text
    .replace(TOKENS, (whole, ticks, code, escaped, alt, src, label, href, bare) => code ?? escaped ?? alt ?? (label !== undefined ? inlineText(label) : bare))
    .replace(/(\*\*\*|\*\*|__|\*|~~)(?=\S)(.*?\S)\1/g, '$2')
}

export const firstLineOf = (markdown: string) =>
  markdown
    .split('\n')
    .map((line) => inlineText(unquoted(line).replace(HEADING, '$2').replace(LIST_ITEM, '')).trim())
    .find(Boolean) ?? ''

export type MarkdownBlock =
  | { kind: 'quote'; blocks: MarkdownBlock[] }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'list'; ordered: boolean; start: number; items: MarkdownBlock[][] }
  | { kind: 'line'; text: string }

export function markdownBlocks(markdown: string | null | undefined): MarkdownBlock[] {
  return blocksOf((markdown ?? '').replace(/\r\n?/g, '\n').split('\n'))
}

function blocksOf(lines: string[]): MarkdownBlock[] {
  const out: MarkdownBlock[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const heading = line.match(HEADING)
    const listed = line.match(LIST_ITEM)
    if (QUOTED.test(line)) {
      const quoted: string[] = []
      while (i < lines.length && QUOTED.test(lines[i])) quoted.push(unquoted(lines[i++]))
      out.push({ kind: 'quote', blocks: blocksOf(quoted) })
    } else if (heading) {
      out.push({ kind: 'heading', level: heading[1].length, text: heading[2] })
      i++
    } else if (listed) {
      const [, indent, marker] = listed
      const ordered = /\d/.test(marker)
      const items: string[][] = []
      while (i < lines.length) {
        const item = lines[i].match(LIST_ITEM)
        if (item && item[1].length <= indent.length && /\d/.test(item[2]) === ordered) items.push([lines[i++].slice(item[0].length)])
        else if (lines[i].trim() && lines[i].startsWith(`${indent} `) && !(item && item[1].length <= indent.length)) items.at(-1)!.push(lines[i++].slice(indent.length).replace(/^ {1,4}/, ''))
        else break
      }
      out.push({ kind: 'list', ordered, start: ordered ? parseInt(marker) : 1, items: items.map(blocksOf) })
    } else out.push({ kind: 'line', text: lines[i++] })
  }
  return out
}

const isBlank = (block: MarkdownBlock) => block.kind === 'line' && !block.text.trim()

function htmlOf(blocks: MarkdownBlock[]): string {
  const html: string[] = []
  let i = 0
  while (i < blocks.length) {
    const block = blocks[i]
    if (block.kind === 'quote') {
      html.push(`<blockquote style="${QUOTE_STYLE}">${htmlOf(block.blocks)}</blockquote>`)
      i++
    } else if (block.kind === 'heading') {
      html.push(`<h${block.level} style="${HEADING_STYLE[block.level]};margin:.6em 0 .3em">${inline(block.text)}</h${block.level}>`)
      i++
    } else if (block.kind === 'list') {
      const start = block.ordered && block.start !== 1 ? ` start="${block.start}"` : ''
      const tag = block.ordered ? 'ol' : 'ul'
      const item = (blocks: MarkdownBlock[]) => htmlOf(blocks).replace(/^<p>([\s\S]*?)<\/p>(?=\n<|$)/, '$1')
      html.push(`<${tag}${start}>${block.items.map((blocks) => `<li>${item(blocks)}</li>`).join('')}</${tag}>`)
      i++
    } else if (isBlank(block)) {
      let end = i
      while (end < blocks.length && isBlank(blocks[end])) end++
      if (html.length && end - i > 1 && end < blocks.length) html.push('<br>'.repeat(end - i - 1))
      i = end
    } else {
      const paragraph: string[] = []
      for (let line: MarkdownBlock | undefined = block; line?.kind === 'line' && !isBlank(line); line = blocks[++i]) paragraph.push(line.text)
      // HTML collapses leading indentation, so it becomes &nbsp;.
      html.push(`<p>${paragraph.map((line) => inline(line).replace(/^[ \t]+/, (space) => space.replace(/\t/g, '    ').replace(/ /g, '&nbsp;'))).join('<br>\n')}</p>`)
    }
  }
  return html.join('\n')
}

export const markdownToHtml = (markdown: string | null | undefined): string => htmlOf(markdownBlocks(markdown))

export function isFormatted(markdown: string | null | undefined, quote?: string | null) {
  if (quote) return true
  const html = markdownToHtml(markdown).replace(/<a href="([^"]*)">\1<\/a>/g, '')
  return /<(?!\/?(?:p|br|blockquote)\b)/.test(html)
}

export const formattedHtml = (markdown: string) => (isFormatted(markdown) ? markdownToHtml(markdown.trim()) : null)

const ADDRESS_OR_ESCAPE = new RegExp(String.raw`(${URL_PATTERN})|\\(${ESCAPABLE})`, 'g')

export const plainOf = (markdown: string | null | undefined) =>
  (markdown ?? '').replace(ADDRESS_OR_ESCAPE, (whole, address, escaped) => address ?? escaped)

export const QUOTE_START = '<div data-dispatch-quote>'
// Classic Outlook shows mail without a font in Times.
export const WRITTEN_START =`<div dir="auto" style="font-family:'DM Sans Variable',-apple-system,'Helvetica Neue',Arial,sans-serif">`

export const sentFiles = <A extends { cid?: string }>(attachments: A[], written: string): A[] => attachments.filter((a) => !a.cid || written.includes(`cid:${a.cid}`))

export const messageHtml = (markdown: string | null | undefined, quote?: string | null) =>
  `${WRITTEN_START}${markdownToHtml(markdown)}</div>${quote ? `${QUOTE_START}${quote}</div>` : ''}`
