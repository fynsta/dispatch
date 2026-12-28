import { Fragment, Slice, type Node } from 'prosemirror-model'
import type { EditorState } from 'prosemirror-state'
import { isInTable } from 'prosemirror-tables'
import type { EditorView } from 'prosemirror-view'
import { alignOf } from '../../../../server/text/formatting.ts'
import { markdownBlocks, withoutTags } from '../../../../server/text/markdown.ts'
import { asLine, gridOf, hasHeader } from '../../../../server/text/tables.ts'
import { sliceOfMarkdown } from './parseMarkdown'
import { schema } from './schema'
import { serialize } from './serialize'
import { tableOf } from './tables'

const { doc, paragraph, hard_break, table, table_row } = schema.nodes

const linesOf = (text: string) => text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n')

const paragraphOf = (text: string) => paragraph.create(null, text ? schema.text(text) : null)

function tabbedRows(text: string) {
  const rows = linesOf(text).map((line) => line.split('\t'))
  const [first] = rows
  return rows.length > 1 && first.length > 1 && rows.every((row) => row.length === first.length) && rows.some(([start]) => start) ? rows : null
}

const looksLikeMarkdown = (text: string) =>
  /^ {0,3}(#{1,3} |> |[-*+] |\d{1,9}[.)] )|\*\*[^*\n]+\*\*|__[^_\n]+__|\[[^\]\n]+\]\([^)\s]+\)|`[^`\n]+`|~~[^~\n]+~~/m.test(text) ||
  markdownBlocks(text).some((block) => block.kind === 'table')

function formattedIn(text: string) {
  const rows = tabbedRows(text)
  if (rows) return new Slice(Fragment.from(tableOf(false, rows.map((row) => row.map((cell) => [paragraphOf(cell)])))), 0, 0)
  return looksLikeMarkdown(text) ? sliceOfMarkdown(text) : null
}

export const sliceOfText = (text: string, plain: boolean) => (plain ? null : formattedIn(text)) ?? new Slice(Fragment.from(linesOf(text).map(paragraphOf)), 1, 1)

const onlyShowsText = (html: string) => !/<(?:b|strong|i|em|a|u|s|del|ul|ol|li|h[1-6]|blockquote|img|table)\b/i.test(html.replace(/<(?:head|style|meta)\b[\s\S]*?(?:<\/(?:head|style)>|>)/gi, ''))

export function pasteFormattedText(view: EditorView, text: string, html: string) {
  const formatted = html && onlyShowsText(html) ? formattedIn(text) : null
  if (!formatted) return false
  const slice = fittingCell(view.state, formatted)
  const filled = view.someProp('handlePaste', (handle) => handle(view, new Event('paste') as ClipboardEvent, slice))
  if (!filled) view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView())
  return true
}

export function withTablesAsGrids(html: string) {
  if (!/<table\b/i.test(html) || html.includes('data-pm-slice')) return html
  const page = new DOMParser().parseFromString(html, 'text/html')
  page.querySelectorAll('table').forEach(asGridOrLines)
  return [...page.head.querySelectorAll('style')].map((style) => style.outerHTML).join('') + page.body.innerHTML
}

function asGridOrLines(table: Element) {
  const own = (tags: string) => [...table.querySelectorAll(tags)].filter((part) => part.closest('table') === table)
  const grid = gridOf(table)
  table.before(...own('caption').map(asLine))
  if (!grid) return table.replaceWith(...own('td, th').map(asLine))
  table.toggleAttribute('data-header', hasHeader(grid))
  own('tr').forEach((row, y) => row.replaceChildren(...grid[y]))
  table.querySelectorAll('td, th').forEach(alignLineIn)
  for (const block of table.querySelectorAll('ul, ol, li, blockquote, h1, h2, h3, h4, h5, h6')) block.replaceWith(asLine(block))
}

function alignLineIn(cell: Element) {
  const align = alignOf(cell)
  if (!align || cell.querySelector('p, div')) return
  const line = cell.ownerDocument.createElement('p')
  line.align = align
  line.append(...cell.childNodes)
  cell.append(line)
}

function linesIn(node: Node): Node[] {
  const lines: Node[][] = [[]]
  node.forEach((child) => (child.type === hard_break ? lines.push([]) : lines.at(-1)!.push(child)))
  if (lines.length > 1 && !lines.at(-1)!.length) lines.pop()
  return lines.map((line) => paragraph.create({ align: node.attrs.align }, line))
}

const blocksIn = (blocks: Fragment): Node[] =>
  blocks.content.flatMap((node, i) => {
    if (node.type === paragraph) return node.attrs.spaced && i < blocks.childCount - 1 ? [...linesIn(node), paragraph.create()] : linesIn(node)
    if (node.isTextblock) return node.copy(Fragment.from(node.content.content.filter((child) => child.type !== hard_break)))
    return node.copy(Fragment.from(blocksIn(node.content)))
  })

export function withLinesAsParagraphs(slice: Slice): Slice {
  if (slice.content.firstChild?.isInline)
    return slice.content.content.some((node) => node.type === hard_break) ? new Slice(Fragment.from(linesIn(paragraph.create(null, slice.content))), 1, 1) : slice
  const content = blocksIn(slice.content)
  return new Slice(Fragment.from(content), content[0]?.isTextblock ? slice.openStart : 0, content.at(-1)?.isTextblock ? slice.openEnd : 0)
}

function tableIn({ content }: Slice) {
  if (content.firstChild?.type === table_row) return table.create(null, content)
  return content.childCount === 1 && content.firstChild!.type === table ? content.firstChild : null
}

function fittingCell(state: EditorState, slice: Slice) {
  if (!isInTable(state) || slice.content.firstChild?.isInline || tableIn(slice)) return slice
  const lines: Node[] = []
  slice.content.descendants((node) => {
    if (node.isTextblock) lines.push(paragraph.create(null, node.content))
  })
  return new Slice(Fragment.from(lines), 1, 1)
}

function keepingAlignment({ selection }: EditorState, slice: Slice) {
  const { parent } = selection.$from
  const intoBlank = parent.type === paragraph && !parent.content.size
  return intoBlank && slice.content.firstChild?.attrs.align ? new Slice(slice.content, 0, slice.openEnd) : slice
}

export const fittingSelection = (state: EditorState, slice: Slice) => keepingAlignment(state, fittingCell(state, withLinesAsParagraphs(slice)))

export function copiedText(slice: Slice) {
  const copied = tableIn(slice)
  if (copied) return serialize(doc.create(null, copied)).text
  try {
    return withoutTags(serialize(doc.create(null, slice.content.firstChild?.isInline ? paragraph.create(null, slice.content) : slice.content)).markdown)
  } catch {
    return slice.content.textBetween(0, slice.content.size, '\n')
  }
}
