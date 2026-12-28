import type { Align } from './formatting.ts'
import { URL_PATTERN } from './links.ts'

export const LIST_ITEM = /^( *)([-*+]|\d{1,9}[.)])\s+/
export const QUOTED = /^ {0,3}>/
export const HEADING = /^ {0,3}(#{1,3})[ \t]+(.*?)[ \t]*$/
export const TABLE_ROW = /^ {0,3}\|/
const TABLE_RULE = /^ {0,3}\|(?:[ \t]*:?-+:?[ \t]*\|)+[ \t]*$/
export const ESCAPABLE = String.raw`[\\\x60*_[\]()#+\-.!<>~|]`

const TAG = String.raw`<(?:/?u|font color="\w+"|/font|div align="\w+"|/div)>`
const STARTS_TAG = new RegExp(`^${TAG}`)
const TAGS = new RegExp(String.raw`(?<!\\)${TAG}`, 'g')
const ALIGNED = /^(?:<div align="(center|right)">)?([\s\S]*?)(?:(?<!\\)<\/div>)?$/

export const isTagAt = (text: string, at: number) => STARTS_TAG.test(text.slice(at, at + 40))
export const withoutTags = (markdown: string) => markdown.replace(TAGS, '')
export const colorTag = (color: string) => `<font color="${color}">`
export const alignTag = (align: Align) => `<div align="${align}">`
export const closingOf = (mark: string) => mark.replace(/^<(\w+).*>$/, '</$1>')

export function linkTarget(typed: string): string | null {
  const url = typed.trim()
  if (/^(?:https?|mailto|cid):/i.test(url)) return url
  if (!url || /^[a-z][\w+.-]*:(?!\d)/i.test(url)) return null
  return url.includes('@') && !url.includes('/') ? `mailto:${url}` : `https://${url}`
}

const IN_BRACKETS = String.raw`(?:[^[\]\\]|\\.)`
const PICTURE = String.raw`!\[(${IN_BRACKETS}*)\]\(\s*<?([^\s)>]+)>?\s*\)`

export const PICTURES = new RegExp(PICTURE, 'g')

export const markdownHref = (href: string) => href.replace(/[\s()<>|]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)

export const pictureMarkdown = (name: string, src: string) => `![${name.replace(/[[\]\\|<>]/g, '')}](${markdownHref(src)})`

export const linkMarkdown = (text: string, href: string) => `[${text.replace(/[[\]\\]/g, '\\$&')}](${markdownHref(href)})`

export const TOKENS = new RegExp(String.raw`(\x60+)([^\x60]|[^\x60][\s\S]*?[^\x60])\1(?!\x60)|\\(${ESCAPABLE})|${PICTURE}|\[(${IN_BRACKETS}+)\]\(\s*<?([^\s)>]+)>?\s*\)|(${URL_PATTERN})`, 'g')

function inlineText(text: string): string {
  return withoutTags(text)
    .replace(TOKENS, (whole, ticks, code, escaped, alt, src, label, href, bare) => code ?? escaped ?? alt ?? (label !== undefined ? inlineText(label) : bare))
    .replace(/(\*\*\*|\*\*|__|\*|~~)(?=\S)(.*?\S)\1/g, '$2')
}

const ADDRESS_OR_ESCAPE = new RegExp(String.raw`(${URL_PATTERN})|\\(${ESCAPABLE})`, 'g')

export const withoutEscapes = (markdown: string | null | undefined) =>
  (markdown ?? '').replace(ADDRESS_OR_ESCAPE, (whole, address, escaped) => address ?? escaped)

export type Line = { text: string; align: Align | null }

function lineOf(written: string): Line {
  const [, align, text] = written.match(ALIGNED)!
  return { text, align: (align as Align | undefined) ?? null }
}

export type Cell = Line[]

export const CELL_LINE = ' <br>'
const CELL_SYNTAX = String.raw`\||<br\s*\/?>`
const STARTS_CELL_SYNTAX = new RegExp(`^(?:${CELL_SYNTAX})`, 'i')
export const isCellSyntaxAt = (text: string, at: number) => STARTS_CELL_SYNTAX.test(text.slice(at, at + 8))
const escapedInCell = (line: string) => line.replace(new RegExp(CELL_SYNTAX, 'gi'), '\\$&')
export const unescapedInCell = (line: string) => line.replace(new RegExp(String.raw`\\(${CELL_SYNTAX})`, 'gi'), '$1')

const cellsOf = (row: string): Cell[] =>
  row
    .trim()
    .replace(/^\||(?<!\\)\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.split(/(?<!\\)<br\s*\/?>/i).map((line) => lineOf(unescapedInCell(line.trim()))))

export const tableRule = (columns: number) => `|${' --- |'.repeat(columns)}`

export function tableMarkdown(rows: string[][][], header: boolean) {
  const lines = rows.map((row) => `| ${row.map((cell) => cell.map(escapedInCell).join(CELL_LINE)).join(' | ')} |`)
  return lines.toSpliced(header ? 1 : 0, 0, tableRule(rows[0].length)).join('\n')
}

const IN_A_ROW = /^(?: *(?:>|[-*+]|\d{1,9}[.)]))* *\|/

export const fittingAt = (before: string, insert: string) => (IN_A_ROW.test(before.slice(before.lastIndexOf('\n') + 1)) ? insert.split('\n').map(escapedInCell).join(CELL_LINE) : insert)

const unquoted = (line: string) => line.replace(/^ {0,3}> ?/, '')

const rowText = (line: string) => (TABLE_RULE.test(line) ? '' : cellsOf(line).flat().map((part) => part.text).join(' '))

export const firstLineOf = (markdown: string) =>
  markdown
    .split('\n')
    .map(unquoted)
    .map((line) => inlineText(TABLE_ROW.test(line) ? rowText(line) : line.replace(HEADING, '$2').replace(LIST_ITEM, '')).trim())
    .find(Boolean) ?? ''

export type MarkdownBlock =
  | { kind: 'quote'; blocks: MarkdownBlock[] }
  | ({ kind: 'heading'; level: number } & Line)
  | { kind: 'list'; ordered: boolean; start: number; items: MarkdownBlock[][] }
  | { kind: 'table'; header: boolean; rows: Cell[][] }
  | ({ kind: 'line' } & Line)

type Found = { block: MarkdownBlock; end: number }

export function markdownBlocks(markdown: string | null | undefined): MarkdownBlock[] {
  return blocksOf((markdown ?? '').replace(/\r\n?/g, '\n').split('\n'))
}

function blocksOf(lines: string[]): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = []
  for (let at = 0; at < lines.length; ) {
    const { block, end } = tableAt(lines, at) ?? quoteAt(lines, at) ?? headingAt(lines, at) ?? listAt(lines, at) ?? lineAt(lines, at)
    blocks.push(block)
    at = end
  }
  return blocks
}

function endOfRun(lines: string[], from: number, pattern: RegExp) {
  let end = from
  while (pattern.test(lines[end] ?? '')) end++
  return end
}

function tableAt(lines: string[], from: number): Found | null {
  const rule = [from, from + 1].find((i) => TABLE_RULE.test(lines[i] ?? ''))
  if (rule === undefined || !TABLE_ROW.test(lines[from])) return null
  const end = endOfRun(lines, rule + 1, TABLE_ROW)
  const rows = [...lines.slice(from, rule), ...lines.slice(rule + 1, end)].map(cellsOf)
  if (!rows.length) return null
  const width = Math.max(...rows.map((row) => row.length))
  return { end, block: { kind: 'table', header: rule > from, rows: rows.map((row) => Array.from({ length: width }, (_, x) => row[x] ?? [lineOf('')])) } }
}

function quoteAt(lines: string[], from: number): Found | null {
  const end = endOfRun(lines, from, QUOTED)
  return end > from ? { end, block: { kind: 'quote', blocks: blocksOf(lines.slice(from, end).map(unquoted)) } } : null
}

function headingAt(lines: string[], at: number): Found | null {
  const heading = lines[at].match(HEADING)
  return heading && { end: at + 1, block: { kind: 'heading', level: heading[1].length, ...lineOf(heading[2]) } }
}

const isOrdered = (marker: string) => /\d/.test(marker)

function listAt(lines: string[], from: number): Found | null {
  const listed = lines[from].match(LIST_ITEM)
  if (!listed) return null
  const [, indent, marker] = listed
  const ordered = isOrdered(marker)
  const items: string[][] = []
  let width = 0
  let end = from
  const continuesItem = (line: string) => {
    if (line.trim()) return line.startsWith(`${indent} `)
    const next = lines.slice(end).find((later) => later.trim())
    return [line, next].some((text) => text?.startsWith(' '.repeat(indent.length + width)))
  }
  for (; end < lines.length; end++) {
    const line = lines[end]
    const item = line.match(LIST_ITEM)
    if (item && item[1].length <= indent.length && isOrdered(item[2]) === ordered) {
      width = item[0].length - item[1].length
      items.push([line.slice(item[0].length)])
    } else if (continuesItem(line)) items.at(-1)!.push(line.slice(indent.length).replace(new RegExp(`^ {1,${width}}`), ''))
    else break
  }
  return { end, block: { kind: 'list', ordered, start: ordered ? parseInt(marker) : 1, items: items.map(blocksOf) } }
}

const lineAt = (lines: string[], at: number): Found => ({ end: at + 1, block: { kind: 'line', ...lineOf(lines[at]) } })
