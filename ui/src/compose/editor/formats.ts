import { chainCommands, liftEmptyBlock, setBlockType, splitBlockAs, toggleMark, wrapIn } from 'prosemirror-commands'
import type { MarkType, NodeType } from 'prosemirror-model'
import { liftListItem, sinkListItem, wrapInList } from 'prosemirror-schema-list'
import type { Command, EditorState } from 'prosemirror-state'
import { CellSelection, isInTable } from 'prosemirror-tables'
import { liftTarget } from 'prosemirror-transform'
import { EDITING } from '../../../../server/keys.ts'
import type { Align } from '../../../../server/text/formatting.ts'
import { phrase } from '../../../../server/text/i18n.ts'
import { TEXT_COLORS, type TextColor } from '../../../../server/text/textcolors.ts'
import { schema } from './schema'
import { insertTable, TABLE_COMMANDS } from './tables'

const { strong, em, underline, strike, code, link, color: colored } = schema.marks
const { paragraph, heading, blockquote, bullet_list, ordered_list, list_item, table_cell } = schema.nodes

const isMarked =
  (type: MarkType) =>
  ({ doc, storedMarks, selection: { from, to, empty, $from } }: EditorState) =>
    empty ? Boolean(type.isInSet(storedMarks ?? $from.marks())) : doc.rangeHasMark(from, to, type)

function depthOf({ selection: { $from } }: EditorState, ...types: NodeType[]) {
  for (let depth = $from.depth; depth > 0; depth--) if (types.includes($from.node(depth).type)) return depth
  return null
}

function listAt(state: EditorState) {
  const depth = depthOf(state, bullet_list, ordered_list)
  const { $from } = state.selection
  return depth ? { type: $from.node(depth).type, pos: $from.before(depth) } : null
}

export const indentLess = liftListItem(list_item)
export const indentMore = sinkListItem(list_item)

const toggleList =
  (type: NodeType): Command =>
  (state, dispatch) => {
    const list = listAt(state)
    if (!list) return wrapInList(type)(state, dispatch)
    if (list.type === type) return indentLess(state, dispatch)
    dispatch?.(state.tr.setNodeMarkup(list.pos, type))
    return true
  }

const toggleQuote: Command = (state, dispatch) => {
  if (!depthOf(state, blockquote)) return wrapIn(blockquote)(state, dispatch)
  const { $from, $to } = state.selection
  const range = $from.blockRange($to, (node) => node.type === blockquote)
  const target = range && liftTarget(range)
  if (target == null || !range) return false
  dispatch?.(state.tr.lift(range, target))
  return true
}

const isHeading = ({ selection }: EditorState) => selection.$from.parent.type === heading

const toggleHeading: Command = (state, dispatch) => {
  const align = alignAt(state)
  return (isHeading(state) ? setBlockType(paragraph, { align }) : setBlockType(heading, { level: 1, align }))(state, dispatch)
}

export type Choice = { label: string; command: Command; keys?: string; checked?: boolean; swatch?: string | null }

export const isLinked = isMarked(link)

export function colorAt({ selection, storedMarks, doc }: EditorState): TextColor | null {
  const { $from, from, to, empty } = selection
  let found = empty ? colored.isInSet(storedMarks ?? $from.marks()) : undefined
  if (!empty) doc.nodesBetween(from, to, (node) => void (found ??= colored.isInSet(node.marks)))
  return found?.attrs.color ?? null
}

const coloring =
  (color: TextColor | null): Command =>
  ({ tr, selection }, dispatch) => {
    const mark = color && colored.create({ color })
    if (selection.empty) mark ? tr.addStoredMark(mark) : tr.removeStoredMark(colored)
    else for (const { $from, $to } of selection.ranges) mark ? tr.addMark($from.pos, $to.pos, mark) : tr.removeMark($from.pos, $to.pos, colored)
    dispatch?.(tr)
    return true
  }

function colorChoices(state: EditorState): Choice[] {
  const current = colorAt(state)
  return [
    ...TEXT_COLORS.map(({ id, name, shown }) => ({ label: name, swatch: shown, checked: id === current, command: coloring(id) })),
    { label: phrase('No color'), swatch: null, checked: !current, command: coloring(null) },
  ]
}

export const alignAt = ({ selection }: EditorState): Align | null => selection.$from.parent.attrs.align ?? null

function rangesToAlign({ selection }: EditorState) {
  const { $from, from, to, ranges } = selection
  if (selection instanceof CellSelection) return ranges.map(({ $from, $to }) => [$from.pos, $to.pos])
  const depth = $from.depth - 1
  return depth > 0 && $from.node(depth).type === table_cell ? [[$from.start(depth), $from.end(depth)]] : [[from, to]]
}

const aligning =
  (align: Align | null): Command =>
  (state, dispatch) => {
    const { tr, doc } = state
    for (const [from, to] of rangesToAlign(state)) doc.nodesBetween(from, to, (node, pos) => void (node.isTextblock && tr.setNodeAttribute(pos, 'align', align)))
    dispatch?.(tr)
    return true
  }

function alignmentChoices(state: EditorState): Choice[] {
  const current = alignAt(state)
  return [
    { label: phrase('Align left'), checked: !current, command: aligning(null) },
    { label: phrase('Align center'), checked: current === 'center', command: aligning('center') },
    { label: phrase('Align right'), checked: current === 'right', command: aligning('right') },
  ]
}

export type Tool = Command | Choice[]
export type Format = { label: string; keys: string; tool: (state: EditorState) => Tool; isOn: (state: EditorState) => boolean }

const marking = (label: string, keys: string, type: MarkType): Format => ({ label, keys, tool: () => toggleMark(type), isOn: isMarked(type) })
const listing = (label: string, keys: string, type: NodeType): Format => ({ label, keys, tool: () => toggleList(type), isOn: (state) => listAt(state)?.type === type })

export const FORMATS = {
  bold: marking(phrase('Bold'), EDITING.bold, strong),
  italic: marking(phrase('Italic'), EDITING.italic, em),
  underline: marking(phrase('Underline'), EDITING.underline, underline),
  strike: marking(phrase('Strikethrough'), EDITING.strike, strike),
  color: { label: phrase('Text color'), keys: EDITING.color, tool: colorChoices, isOn: (state) => Boolean(colorAt(state)) },
  code: marking(phrase('Code'), EDITING.code, code),
  heading: { label: phrase('Heading'), keys: EDITING.heading, tool: () => toggleHeading, isOn: isHeading },
  quote: { label: phrase('Quote'), keys: EDITING.quote, tool: () => toggleQuote, isOn: (state) => Boolean(depthOf(state, blockquote)) },
  bullets: listing(phrase('Bulleted list'), EDITING.bullets, bullet_list),
  numbers: listing(phrase('Numbered list'), EDITING.numbers, ordered_list),
  table: { label: phrase('Table'), keys: EDITING.table, tool: (state) => (isInTable(state) ? TABLE_COMMANDS : insertTable), isOn: isInTable },
  align: { label: phrase('Alignment'), keys: EDITING.align, tool: alignmentChoices, isOn: (state) => Boolean(alignAt(state)) },
} satisfies Record<string, Format>

export function toolWith(key: string | null, state: EditorState): Tool | undefined {
  const inTable = isInTable(state) ? TABLE_COMMANDS.find(({ keys }) => keys === key) : undefined
  return inTable?.command ?? Object.values<Format>(FORMATS).find(({ keys }) => keys === key)?.tool(state)
}

export const splitKeepingAlignment = chainCommands(
  liftEmptyBlock,
  splitBlockAs((node, atEnd) => (atEnd && node.attrs.align ? { type: paragraph, attrs: { align: node.attrs.align } } : null)),
)
