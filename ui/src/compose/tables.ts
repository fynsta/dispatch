import { Fragment, Slice, type Node } from 'prosemirror-model'
import { Plugin, TextSelection, type Command, type EditorState } from 'prosemirror-state'
import { addColumnAfter, addColumnBefore, addRowAfter, addRowBefore, CellSelection, deleteColumn, deleteRow, deleteTable, goToNextCell, isInTable, selectedRect, TableMap } from 'prosemirror-tables'
import { EDITING } from '../../../server/keys.ts'
import { alignOf } from '../../../server/text/formatting.ts'
import { phrase } from '../../../server/text/i18n.ts'
import { asLine, gridOf, hasHeader } from '../../../server/text/tables.ts'
import { roomAt, schema, tableOf } from './rich'

const { paragraph, table, table_row } = schema.nodes

const NEW_TABLE = { rows: 2, columns: 3 }

function placed(state: EditorState, made: Node, row: number, { instead }: { instead: boolean }) {
  const { $from } = state.selection
  const above = $from.node(-1)
  const index = $from.index(-1)
  if (!above.canReplaceWith(instead ? index : index + 1, index + 1, table)) return null
  const at = instead ? $from.before() : $from.after()
  const tr = state.tr.replaceWith(at, $from.after(), made)
  let start = at + 1
  for (let i = 0; i < row; i++) start += made.child(i).nodeSize
  return tr.setSelection(TextSelection.near(tr.doc.resolve(start))).scrollIntoView()
}

export const insertTable: Command = (state, dispatch) => {
  const blank = Array.from({ length: NEW_TABLE.rows }, () => Array.from({ length: NEW_TABLE.columns }, () => [paragraph.create()]))
  const made = tableOf(true, blank)
  const tr = (!state.selection.$from.parent.content.size && placed(state, made, 0, { instead: true })) || placed(state, made, 0, { instead: false })
  if (tr) dispatch?.(tr)
  return Boolean(tr)
}

function typedCells(line: Node) {
  const typed = line.textBetween(0, line.content.size, null, '\ufffc')
  if (!/^\s*\|.*\|\s*$/.test(typed)) return []
  const pipes = [...typed.matchAll(/\|/g)].map((pipe) => pipe.index)
  return pipes.slice(1).map((end, i) => {
    const words = typed.slice(pipes[i] + 1, end)
    const start = pipes[i] + 1 + words.length - words.trimStart().length
    return line.content.cut(start, start + words.trim().length)
  })
}

const tableFromLine: Command = (state, dispatch) => {
  const { $from, empty } = state.selection
  if (!empty || $from.parent.type !== paragraph || $from.parentOffset < $from.parent.content.size || isInTable(state)) return false
  const cells = typedCells($from.parent)
  if (cells.length < 2 || !cells.some((cell) => cell.size)) return false
  const tr = placed(state, tableOf(true, [cells.map((cell) => [paragraph.create(null, cell)]), cells.map(() => [paragraph.create()])]), 1, { instead: true })
  if (tr) dispatch?.(tr)
  return Boolean(tr)
}

const nextCell: Command = (state, dispatch, view) => {
  if (!isInTable(state)) return false
  if (!goToNextCell(1)(state, dispatch) && addRowAfter(state, dispatch) && view) goToNextCell(1)(view.state, view.dispatch)
  return true
}

const previousCell: Command = (state, dispatch) => isInTable(state) && (goToNextCell(-1)(state, dispatch) || true)

const removeSelectedTable: Command = (state, dispatch) =>
  state.selection instanceof CellSelection && state.selection.isRowSelection() && state.selection.isColSelection() && deleteTable(state, dispatch)

const removing =
  (remove: Command): Command =>
  (state, dispatch) => {
    if (!isInTable(state)) return false
    const { tableStart, top, left } = selectedRect(state)
    const removed = remove(state, (tr) => {
      const { map, width, height } = TableMap.get(tr.doc.nodeAt(tableStart - 1)!)
      const cell = map[Math.min(top, height - 1) * width + Math.min(left, width - 1)]
      dispatch?.(tr.setSelection(TextSelection.near(tr.doc.resolve(tableStart + cell + 1))))
    })
    return removed || deleteTable(state, dispatch)
  }

export const TABLE_KEYS = { Enter: tableFromLine, Tab: nextCell, 'Shift-Tab': previousCell, Backspace: removeSelectedTable, Delete: removeSelectedTable }

export const TABLE_COMMANDS: { label: string; keys?: string; command: Command }[] = [
  { label: phrase('Add row above'), keys: EDITING['row-above'], command: addRowBefore },
  { label: phrase('Add row below'), keys: EDITING['row-below'], command: addRowAfter },
  { label: phrase('Add column left'), keys: EDITING['column-left'], command: addColumnBefore },
  { label: phrase('Add column right'), keys: EDITING['column-right'], command: addColumnAfter },
  { label: phrase('Remove row'), keys: EDITING['row-remove'], command: removing(deleteRow) },
  { label: phrase('Remove column'), keys: EDITING['column-remove'], command: removing(deleteColumn) },
  { label: phrase('Remove table'), command: deleteTable },
]

export const roomAroundTables = new Plugin({
  appendTransaction(transactions, _, state) {
    if (!transactions.some((tr) => tr.docChanged)) return null
    const missing: number[] = []
    const look = (parent: Node, start: number) => {
      if (parent.isTextblock || parent.type === table) return
      const starts = [start]
      parent.forEach((node, offset) => {
        starts.push(start + offset + node.nodeSize)
        look(node, start + offset + 1)
      })
      missing.push(...roomAt(parent.type, parent.children).map((i) => starts[i]))
    }
    look(state.doc, 0)
    if (!missing.length) return null
    const { tr } = state
    for (const at of missing.sort((a, b) => b - a)) tr.insert(at, paragraph.create())
    return tr
  },
})

export function gridsIn(html: string) {
  if (!/<table\b/i.test(html) || html.includes('data-pm-slice')) return html
  const doc = new DOMParser().parseFromString(html, 'text/html')
  for (const table of doc.querySelectorAll('table')) {
    const own = (tags: string) => [...table.querySelectorAll(tags)].filter((part) => part.closest('table') === table)
    const grid = gridOf(table)
    table.before(...own('caption').map(asLine))
    if (!grid) {
      table.replaceWith(...own('td, th').map(asLine))
      continue
    }
    table.toggleAttribute('data-header', hasHeader(grid))
    own('tr').forEach((row, y) => row.replaceChildren(...grid[y]))
    for (const cell of table.querySelectorAll('td, th')) {
      const align = alignOf(cell)
      if (!align || cell.querySelector('p, div')) continue
      const line = doc.createElement('p')
      line.align = align
      line.append(...cell.childNodes)
      cell.append(line)
    }
    for (const block of table.querySelectorAll('ul, ol, li, blockquote, h1, h2, h3, h4, h5, h6')) block.replaceWith(asLine(block))
  }
  return [...doc.head.querySelectorAll('style')].map((style) => style.outerHTML).join('') + doc.body.innerHTML
}

export function tableIn({ content }: Slice) {
  if (content.firstChild?.type === table_row) return table.create(null, content)
  return content.childCount === 1 && content.firstChild!.type === table ? content.firstChild : null
}

export function fittingSelection(state: EditorState, slice: Slice) {
  if (!isInTable(state) || slice.content.firstChild?.isInline || tableIn(slice)) return slice
  const lines: Node[] = []
  slice.content.descendants((node) => {
    if (node.isTextblock) lines.push(paragraph.create(null, node.content))
  })
  return new Slice(Fragment.from(lines), 1, 1)
}

export function tabbedRows(text: string) {
  const rows = text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map((line) => line.split('\t'))
  const [first] = rows
  return rows.length > 1 && first.length > 1 && rows.every((row) => row.length === first.length) && rows.some(([start]) => start) ? rows : null
}
