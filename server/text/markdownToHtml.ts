import { escapeHtml } from './escape.ts'
import type { Align } from './formatting.ts'
import { linkTarget, markdownBlocks, TOKENS, type Cell, type Line, type MarkdownBlock } from './markdown.ts'
import { shownTextColor, TEXT_COLORS } from './textcolors.ts'

export const FONT = "font-family:'DM Sans Variable',-apple-system,'Helvetica Neue',Arial,sans-serif"
export const QUOTE_STYLE = 'margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex'
const HEADING_STYLE: Record<number, string> = { 1: 'font-size:1.4em', 2: 'font-size:1.2em', 3: 'font-size:1.05em' }
// Outlook gives a table's cells no font from around the table.
const cellStyle = (align: Align | null) => `border:1px solid #ccc;padding:4px 10px;text-align:${align ?? 'left'};vertical-align:top;${FONT}`

const UNDERLINED = /&lt;u&gt;([\s\S]*?)&lt;\/u&gt;/g
const COLORED = new RegExp(`&lt;font color=&quot;(${TEXT_COLORS.map((c) => c.id).join('|')})&quot;&gt;([\\s\\S]*?)&lt;/font&gt;`, 'g')

export function inlineToHtml(text: string, inLink = false): string {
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
      return url ? keep(`<a href="${escapeHtml(url)}">${inlineToHtml(label, true)}</a>`) : keep(escapeHtml(whole))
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

function runsOf<T>(items: T[], alike: (a: T, b: T) => boolean) {
  const runs: T[][] = []
  for (const item of items) {
    const run = runs.at(-1)
    if (run && alike(run[0], item)) run.push(item)
    else runs.push([item])
  }
  return runs
}

const alignedAlike = (a: Line, b: Line) => a.align === b.align

const styled = (...rules: (string | false | null)[]) => (rules.some(Boolean) ? ` style="${rules.filter(Boolean).join(';')}"` : '')
const alignStyle = (align: Align | null) => align && `text-align:${align}`

function cellToHtml(cell: Cell, tag: 'th' | 'td') {
  const runs = runsOf(cell, alignedAlike).map((lines) => ({ align: lines[0].align, html: lines.map((line) => inlineToHtml(line.text)).join('<br>') }))
  const [only, ...others] = runs
  return others.length
    ? `<${tag} style="${cellStyle(null)}">${runs.map(({ align, html }) => `<div${styled(alignStyle(align))}>${html}</div>`).join('')}</${tag}>`
    : `<${tag} style="${cellStyle(only.align)}">${only.html}</${tag}>`
}

function tableToHtml(rows: Cell[][], header: boolean) {
  const row = (cells: Cell[], tag: 'th' | 'td') => `<tr>${cells.map((cell) => cellToHtml(cell, tag)).join('')}</tr>`
  return `<table role="table" style="border-collapse:collapse;margin:.6em 0">${rows.map((cells, y) => row(cells, header && !y ? 'th' : 'td')).join('')}</table>`
}

// HTML collapses leading indentation, so it becomes &nbsp;.
const indentedToHtml = (line: Line) => inlineToHtml(line.text).replace(/^[ \t]+/, (space) => space.replace(/\t/g, '    ').replace(/ /g, '&nbsp;'))

const paragraphToHtml = (lines: Line[]) =>
  runsOf(lines, alignedAlike)
    .map((run, i, runs) => `<p${styled(alignStyle(run[0].align), i > 0 && 'margin-top:0', i < runs.length - 1 && 'margin-bottom:0')}>${run.map(indentedToHtml).join('<br>\n')}</p>`)
    .join('\n')

const itemToHtml = (blocks: MarkdownBlock[]) =>
  blocksToHtml(blocks).replace(/^<p( style="[^"]*")?>([\s\S]*?)<\/p>(?=\n<|$)/, (_, style, words) => (style ? `<div${style}>${words}</div>` : words))

type MarkdownLine = Extract<MarkdownBlock, { kind: 'line' }>

function blockToHtml(block: Exclude<MarkdownBlock, MarkdownLine>) {
  if (block.kind === 'quote') return `<blockquote style="${QUOTE_STYLE}">${blocksToHtml(block.blocks)}</blockquote>`
  if (block.kind === 'heading') return `<h${block.level}${styled(HEADING_STYLE[block.level], 'margin:.6em 0 .3em', alignStyle(block.align))}>${inlineToHtml(block.text)}</h${block.level}>`
  if (block.kind === 'table') return tableToHtml(block.rows, block.header)
  const tag = block.ordered ? 'ol' : 'ul'
  const start = block.ordered && block.start !== 1 ? ` start="${block.start}"` : ''
  return `<${tag}${start}>${block.items.map((item) => `<li>${itemToHtml(item)}</li>`).join('')}</${tag}>`
}

const isLine = (block: MarkdownBlock): block is MarkdownLine => block.kind === 'line'
const isBlank = (line: MarkdownLine) => !line.text.trim()
const inOneRun = (a: MarkdownBlock, b: MarkdownBlock) => isLine(a) && isLine(b) && isBlank(a) === isBlank(b)

function blocksToHtml(blocks: MarkdownBlock[]): string {
  return runsOf(blocks, inOneRun)
    .flatMap((run, i, runs) => {
      const [block] = run
      if (!isLine(block)) return blockToHtml(block)
      if (!isBlank(block)) return paragraphToHtml(run.filter(isLine))
      return i > 0 && i < runs.length - 1 && run.length > 1 ? '<br>'.repeat(run.length - 1) : []
    })
    .join('\n')
}

export const markdownToHtml = (markdown: string | null | undefined): string => blocksToHtml(markdownBlocks(markdown))

export function isFormatted(markdown: string | null | undefined) {
  const html = markdownToHtml(markdown).replace(/<a href="([^"]*)">\1<\/a>/g, '')
  return /<(?!\/?(?:p|br|blockquote)\b)|<p style/.test(html)
}

export const formattedHtml = (markdown: string) => (isFormatted(markdown) ? markdownToHtml(markdown.trim()) : null)
