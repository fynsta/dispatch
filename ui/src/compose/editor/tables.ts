import type { Node, NodeType } from 'prosemirror-model'
import { Plugin, TextSelection, type Command } from 'prosemirror-state'
import { addColumnAfter, addColumnBefore, addRowAfter, addRowBefore, CellSelection, deleteColumn, deleteRow, deleteTable, goToNextCell, isInTable, selectedRect, TableMap } from 'prosemirror-tables'
import { EDITING } from '../../../../server/keys.ts'
import { phrase } from '../../../../server/text/i18n.ts'
import type { Choice } from './formats'
import { schema } from './schema'

const { paragraph, list_item, table, table_row, table_cell } = schema.nodes

export const tableOf = (header: boolean, rows: Node[][][]) => table.create({ header }, rows.map((row) => table_row.create(null, row.map((lines) => table_cell.create(null, lines)))))

const endsInTable = (block: Node): boolean => block.type === table || Boolean(block.lastChild && endsInTable(block.lastChild))

export function roomAt(parent: NodeType, blocks: readonly Node[]) {
  const edge = parent !== list_item
  return Array.from({ length: blocks.length + 1 }, (_, i) => i).filter((i) => {
    const [before, after] = [blocks[i - 1], blocks[i]]
    return (before ? endsInTable(before) : edge) && (after ? after.type === table : edge)
  })
}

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

const placingTable =
  (made: Node, caretRow: number, { instead }: { instead: boolean }): Command =>
  (state, dispatch) => {
    const { $from } = state.selection
    const above = $from.node(-1)
    const index = $from.index(-1)
    if (!above.canReplaceWith(instead ? index : index + 1, index + 1, table)) return false
    const at = instead ? $from.before() : $from.after()
    const tr = state.tr.replaceWith(at, $from.after(), made)
    let start = at + 1
    for (let i = 0; i < caretRow; i++) start += made.child(i).nodeSize
    dispatch?.(tr.setSelection(TextSelection.near(tr.doc.resolve(start))).scrollIntoView())
    return true
  }

const NEW_TABLE = { rows: 2, columns: 3 }

export const insertTable: Command = (state, dispatch) => {
  const blank = Array.from({ length: NEW_TABLE.rows }, () => Array.from({ length: NEW_TABLE.columns }, () => [paragraph.create()]))
  const made = tableOf(true, blank)
  const onBlankLine = !state.selection.$from.parent.content.size
  return (onBlankLine && placingTable(made, 0, { instead: true })(state, dispatch)) || placingTable(made, 0, { instead: false })(state, dispatch)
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

const tableFromTypedRow: Command = (state, dispatch) => {
  const { $from, empty } = state.selection
  if (!empty || $from.parent.type !== paragraph || $from.parentOffset < $from.parent.content.size || isInTable(state)) return false
  const cells = typedCells($from.parent)
  if (cells.length < 2 || !cells.some((cell) => cell.size)) return false
  const made = tableOf(true, [cells.map((cell) => [paragraph.create(null, cell)]), cells.map(() => [paragraph.create()])])
  return placingTable(made, 1, { instead: true })(state, dispatch)
}

const nextCell: Command = (state, dispatch, view) => {
  if (!isInTable(state)) return false
  if (!goToNextCell(1)(state, dispatch) && addRowAfter(state, dispatch) && view) goToNextCell(1)(view.state, view.dispatch)
  return true
}

const previousCell: Command = (state, dispatch) => isInTable(state) && (goToNextCell(-1)(state, dispatch) || true)

const removeSelectedTable: Command = (state, dispatch) =>
  state.selection instanceof CellSelection && state.selection.isRowSelection() && state.selection.isColSelection() && deleteTable(state, dispatch)

export const TABLE_KEYS = { Enter: tableFromTypedRow, Tab: nextCell, 'Shift-Tab': previousCell, Backspace: removeSelectedTable, Delete: removeSelectedTable }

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

export const TABLE_COMMANDS: Choice[] = [
  { label: phrase('Add row above'), keys: EDITING['row-above'], command: addRowBefore },
  { label: phrase('Add row below'), keys: EDITING['row-below'], command: addRowAfter },
  { label: phrase('Add column left'), keys: EDITING['column-left'], command: addColumnBefore },
  { label: phrase('Add column right'), keys: EDITING['column-right'], command: addColumnAfter },
  { label: phrase('Remove row'), keys: EDITING['row-remove'], command: removing(deleteRow) },
  { label: phrase('Remove column'), keys: EDITING['column-remove'], command: removing(deleteColumn) },
  { label: phrase('Remove table'), command: deleteTable },
]
