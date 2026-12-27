import { escapeHtml } from '../text/escape.ts'
import type { Align } from '../text/formatting.ts'
import { URL_PATTERN } from '../text/links.ts'
import { shownTextColor, TEXT_COLORS } from './textcolors.ts'

export const QUOTE_STYLE = 'margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex'
export const LIST_ITEM = /^( *)([-*+]|\d{1,9}[.)])\s+/
export const QUOTED = /^ {0,3}>/
export const HEADING = /^ {0,3}(#{1,3})[ \t]+(.*?)[ \t]*$/
export const TABLE_ROW = /^ {0,3}\|/
const TABLE_RULE = /^ {0,3}\|(?:[ \t]*:?-+:?[ \t]*\|)+[ \t]*$/
export const ESCAPABLE = String.raw`[\\\x60*_[\]()#+\-.!<>~|]`
const HEADING_STYLE: Record<number, string> = { 1: 'font-size:1.4em', 2: 'font-size:1.2em', 3: 'font-size:1.05em' }
const FONT = "font-family:'DM Sans Variable',-apple-system,'Helvetica Neue',Arial,sans-serif"
// Outlook gives a table's cells no font from around the table.
const cellStyle = (align: Align | null) => `border:1px solid #ccc;padding:4px 10px;text-align:${align ?? 'left'};vertical-align:top;${FONT}`

const TAG = String.raw`<(?:/?u|font color="\w+"|/font|div align="\w+"|/div)>`
const STARTS_TAG = new RegExp(`^${TAG}`)
const TAGS = new RegExp(String.raw`(?<!\\)${TAG}`, 'g')
const UNDERLINED = /&lt;u&gt;([\s\S]*?)&lt;\/u&gt;/g
const COLORED = new RegExp(`&lt;font color=&quot;(${TEXT_COLORS.map((c) => c.id).join('|')})&quot;&gt;([\\s\\S]*?)&lt;/font&gt;`, 'g')
const ALIGNED = /^(?:<div align="(center|right)">)?([\s\S]*?)(?:(?<!\\)<\/div>)?$/

export const startsTag = (text: string, at: number) => STARTS_TAG.test(text.slice(at, at + 40))
export const withoutTags = (markdown: string) => markdown.replace(TAGS, '')
export const colorTag = (color: string) => `<font color="${color}">`
export const alignTag = (align: Align) => `<div align="${align}">`
export const closing = (mark: string) => mark.replace(/^<(\w+).*>$/, '</$1>')

export type Line = { text: string; align: Align | null }

function lineOf(written: string): Line {
  const [, align, text] = written.match(ALIGNED)!
  return { text, align: (align as Align | undefined) ?? null }
}

const unquoted = (line: string) => line.replace(/^ {0,3}> ?/, '')

export function linkTarget(typed: string): string | null {
  const url = typed.trim()
  if (/^(?:https?|mailto|cid):/i.test(url)) return url
  if (!url || /^[a-z][\w+.-]*:(?!\d)/i.test(url)) return null
  return url.includes('@') && !url.includes('/') ? `mailto:${url}` : `https://${url}`
}

const PICTURE = String.raw`!\[([^\]]*)\]\(\s*<?([^\s)>]+)>?\s*\)`

export const PICTURES = new RegExp(PICTURE, 'g')

export const markdownHref = (href: string) => String(href).replace(/[\s)>|]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)

export const pictureMarkdown = (name: string, src: string) => `![${name.replace(/[[\]|<>]/g, '')}](${markdownHref(src)})`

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
    .replace(UNDERLINED, '<u>$1</u>')
    .replace(COLORED, (_, color, words) => `<span style="color:${shownTextColor(color)}">${words}</span>`)
    .replace(/\u0000(\d+)\u0000/g, (_, i) => kept[Number(i)])
}

function inlineText(text: string): string {
  return withoutTags(text)
    .replace(TOKENS, (whole, ticks, code, escaped, alt, src, label, href, bare) => code ?? escaped ?? alt ?? (label !== undefined ? inlineText(label) : bare))
    .replace(/(\*\*\*|\*\*|__|\*|~~)(?=\S)(.*?\S)\1/g, '$2')
}

const rowText = (line: string) => (TABLE_RULE.test(line) ? '' : cellsOf(line).flat().map((part) => part.text).join(' '))

export const firstLineOf = (markdown: string) =>
  markdown
    .split('\n')
    .map(unquoted)
    .map((line) => inlineText(TABLE_ROW.test(line) ? rowText(line) : line.replace(HEADING, '$2').replace(LIST_ITEM, '')).trim())
    .find(Boolean) ?? ''

type Cell = Line[]

export const CELL_LINE = ' <br>'
const CELL_SYNTAX = String.raw`\||<br\s*\/?>`
const IS_CELL_SYNTAX = new RegExp(`^(?:${CELL_SYNTAX})`, 'i')
export const endsInCell = (text: string, at: number) => IS_CELL_SYNTAX.test(text.slice(at, at + 8))
const toCell = (line: string) => line.replace(new RegExp(CELL_SYNTAX, 'gi'), '\\$&')
export const fromCell = (line: string) => line.replace(new RegExp(String.raw`\\(${CELL_SYNTAX})`, 'gi'), '$1')

const cellsOf = (row: string): Cell[] =>
  row
    .trim()
    .replace(/^\||(?<!\\)\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.split(/(?<!\\)<br\s*\/?>/i).map((line) => lineOf(fromCell(line.trim()))))

export const tableRule = (columns: number) => `|${' --- |'.repeat(columns)}`

export function tableMarkdown(rows: string[][][], header: boolean) {
  const lines = rows.map((row) => `| ${row.map((cell) => cell.map(toCell).join(CELL_LINE)).join(' | ')} |`)
  return lines.toSpliced(header ? 1 : 0, 0, tableRule(rows[0].length)).join('\n')
}

const IN_A_ROW = /^(?: *(?:>|[-*+]|\d{1,9}[.)]))* *\|/

export const fittingAt = (before: string, insert: string) => (IN_A_ROW.test(before.slice(before.lastIndexOf('\n') + 1)) ? insert.split('\n').map(toCell).join(CELL_LINE) : insert)

export type MarkdownBlock =
  | { kind: 'quote'; blocks: MarkdownBlock[] }
  | ({ kind: 'heading'; level: number } & Line)
  | { kind: 'list'; ordered: boolean; start: number; items: MarkdownBlock[][] }
  | { kind: 'table'; header: boolean; rows: Cell[][] }
  | ({ kind: 'line' } & Line)

export function markdownBlocks(markdown: string | null | undefined): MarkdownBlock[] {
  return blocksOf((markdown ?? '').replace(/\r\n?/g, '\n').split('\n'))
}

function tableAt(lines: string[], from: number) {
  const rule = [from, from + 1].find((i) => TABLE_RULE.test(lines[i] ?? ''))
  if (rule === undefined || !TABLE_ROW.test(lines[from])) return null
  const header = rule > from
  let end = rule + 1
  while (TABLE_ROW.test(lines[end] ?? '')) end++
  const rows = [...lines.slice(from, rule), ...lines.slice(rule + 1, end)].map(cellsOf)
  if (!rows.length) return null
  const width = Math.max(...rows.map((row) => row.length))
  return { end, block: { kind: 'table' as const, header, rows: rows.map((row) => Array.from({ length: width }, (_, x) => row[x] ?? [lineOf('')])) } }
}

function blocksOf(lines: string[]): MarkdownBlock[] {
  const out: MarkdownBlock[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const heading = line.match(HEADING)
    const listed = line.match(LIST_ITEM)
    const table = tableAt(lines, i)
    if (table) {
      out.push(table.block)
      i = table.end
    } else if (QUOTED.test(line)) {
      const quoted: string[] = []
      while (i < lines.length && QUOTED.test(lines[i])) quoted.push(unquoted(lines[i++]))
      out.push({ kind: 'quote', blocks: blocksOf(quoted) })
    } else if (heading) {
      out.push({ kind: 'heading', level: heading[1].length, ...lineOf(heading[2]) })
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
    } else out.push({ kind: 'line', ...lineOf(lines[i++]) })
  }
  return out
}

const isBlank = (block: MarkdownBlock) => block.kind === 'line' && !block.text.trim()

function runsOf(lines: Line[]) {
  const runs: Line[][] = []
  for (const line of lines) {
    const run = runs.at(-1)
    if (run?.[0].align === line.align) run.push(line)
    else runs.push([line])
  }
  return runs
}

const styled = (...rules: (string | false | null)[]) => (rules.some(Boolean) ? ` style="${rules.filter(Boolean).join(';')}"` : '')
const alignStyle = (align: Align | null) => align && `text-align:${align}`

function cellHtml(cell: Cell, tag: 'th' | 'td') {
  const runs = runsOf(cell)
  const written = runs.map((run) => run.map((line) => inline(line.text)).join('<br>'))
  const only = runs.length === 1
  const inside = only ? written[0] : written.map((lines, i) => `<div${styled(alignStyle(runs[i][0].align))}>${lines}</div>`).join('')
  return `<${tag} style="${cellStyle(only ? runs[0][0].align : null)}">${inside}</${tag}>`
}

function tableHtml(rows: Cell[][], header: boolean) {
  const row = (cells: Cell[], tag: 'th' | 'td') => `<tr>${cells.map((cell) => cellHtml(cell, tag)).join('')}</tr>`
  return `<table role="table" style="border-collapse:collapse;margin:.6em 0">${rows.map((cells, y) => row(cells, header && !y ? 'th' : 'td')).join('')}</table>`
}

function paragraphHtml(lines: Line[]) {
  const runs = runsOf(lines)
  // HTML collapses leading indentation, so it becomes &nbsp;.
  const written = (line: Line) => inline(line.text).replace(/^[ \t]+/, (space) => space.replace(/\t/g, '    ').replace(/ /g, '&nbsp;'))
  return runs
    .map((run, i) => `<p${styled(alignStyle(run[0].align), i > 0 && 'margin-top:0', i < runs.length - 1 && 'margin-bottom:0')}>${run.map(written).join('<br>\n')}</p>`)
    .join('\n')
}

function htmlOf(blocks: MarkdownBlock[]): string {
  const html: string[] = []
  let i = 0
  while (i < blocks.length) {
    const block = blocks[i]
    if (block.kind === 'quote') {
      html.push(`<blockquote style="${QUOTE_STYLE}">${htmlOf(block.blocks)}</blockquote>`)
      i++
    } else if (block.kind === 'heading') {
      html.push(`<h${block.level}${styled(HEADING_STYLE[block.level], 'margin:.6em 0 .3em', alignStyle(block.align))}>${inline(block.text)}</h${block.level}>`)
      i++
    } else if (block.kind === 'list') {
      const start = block.ordered && block.start !== 1 ? ` start="${block.start}"` : ''
      const tag = block.ordered ? 'ol' : 'ul'
      const item = (blocks: MarkdownBlock[]) => htmlOf(blocks).replace(/^<p( style="[^"]*")?>([\s\S]*?)<\/p>(?=\n<|$)/, (_, style, words) => (style ? `<div${style}>${words}</div>` : words))
      html.push(`<${tag}${start}>${block.items.map((blocks) => `<li>${item(blocks)}</li>`).join('')}</${tag}>`)
      i++
    } else if (block.kind === 'table') {
      html.push(tableHtml(block.rows, block.header))
      i++
    } else if (isBlank(block)) {
      let end = i
      while (end < blocks.length && isBlank(blocks[end])) end++
      if (html.length && end - i > 1 && end < blocks.length) html.push('<br>'.repeat(end - i - 1))
      i = end
    } else {
      const paragraph: Line[] = []
      for (let line: MarkdownBlock | undefined = block; line?.kind === 'line' && !isBlank(line); line = blocks[++i]) paragraph.push(line)
      html.push(paragraphHtml(paragraph))
    }
  }
  return html.join('\n')
}

export const markdownToHtml = (markdown: string | null | undefined): string => htmlOf(markdownBlocks(markdown))

export function isFormatted(markdown: string | null | undefined, quote?: string | null) {
  if (quote) return true
  const html = markdownToHtml(markdown).replace(/<a href="([^"]*)">\1<\/a>/g, '')
  return /<(?!\/?(?:p|br|blockquote)\b)|<p style/.test(html)
}

export const formattedHtml = (markdown: string) => (isFormatted(markdown) ? markdownToHtml(markdown.trim()) : null)

const ADDRESS_OR_ESCAPE = new RegExp(String.raw`(${URL_PATTERN})|\\(${ESCAPABLE})`, 'g')

export const plainOf = (markdown: string | null | undefined) =>
  (markdown ?? '').replace(ADDRESS_OR_ESCAPE, (whole, address, escaped) => address ?? escaped)

export const QUOTE_START = '<div data-dispatch-quote>'
// Classic Outlook shows mail without a font in Times.
export const WRITTEN_START =`<div dir="auto" style="${FONT}">`

export const sentFiles = <A extends { cid?: string }>(attachments: A[], written: string): A[] => attachments.filter((a) => !a.cid || written.includes(`cid:${a.cid}`))

export const messageHtml = (markdown: string | null | undefined, quote?: string | null) =>
  `${WRITTEN_START}${markdownToHtml(markdown)}</div>${quote ? `${QUOTE_START}${quote}</div>` : ''}`
