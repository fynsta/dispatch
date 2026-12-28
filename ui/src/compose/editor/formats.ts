import { chainCommands, liftEmptyBlock, setBlockType, splitBlockAs, toggleMark, wrapIn } from 'prosemirror-commands'
import type { MarkType, NodeType } from 'prosemirror-model'
import { liftListItem, sinkListItem, wrapInList } from 'prosemirror-schema-list'
import type { Command, EditorState } from 'prosemirror-state'
import { CellSelection } from 'prosemirror-tables'
import { liftTarget } from 'prosemirror-transform'
import { EDITING } from '../../../../server/keys.ts'
import type { Align } from '../../../../server/text/formatting.ts'
import { phrase } from '../../../../server/text/i18n.ts'
import type { TextColor } from '../../../../server/text/textcolors.ts'
import { schema } from './schema'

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

export type Format = { label: string; keys?: string; command: Command; isOn: (state: EditorState) => boolean }

const marking = (label: string, keys: string, type: MarkType): Format => ({ label, keys, command: toggleMark(type), isOn: isMarked(type) })
const listing = (label: string, keys: string, type: NodeType): Format => ({ label, keys, command: toggleList(type), isOn: (state) => listAt(state)?.type === type })

export const FORMATS = {
  bold: marking(phrase('Bold'), EDITING.bold, strong),
  italic: marking(phrase('Italic'), EDITING.italic, em),
  underline: marking(phrase('Underline'), EDITING.underline, underline),
  strike: marking(phrase('Strikethrough'), EDITING.strike, strike),
  code: marking(phrase('Code'), EDITING.code, code),
  heading: { label: phrase('Heading'), command: toggleHeading, isOn: isHeading },
  quote: { label: phrase('Quote'), keys: EDITING.quote, command: toggleQuote, isOn: (state: EditorState) => Boolean(depthOf(state, blockquote)) },
  bullets: listing(phrase('Bulleted list'), EDITING.bullets, bullet_list),
  numbers: listing(phrase('Numbered list'), EDITING.numbers, ordered_list),
} satisfies Record<string, Format>

export const isLinked = isMarked(link)

export function colorAt({ selection, storedMarks, doc }: EditorState): TextColor | null {
  const { $from, from, to, empty } = selection
  let found = empty ? colored.isInSet(storedMarks ?? $from.marks()) : undefined
  if (!empty) doc.nodesBetween(from, to, (node) => void (found ??= colored.isInSet(node.marks)))
  return found?.attrs.color ?? null
}

export const coloring =
  (color: TextColor | null): Command =>
  ({ tr, selection }, dispatch) => {
    const mark = color && colored.create({ color })
    if (selection.empty) mark ? tr.addStoredMark(mark) : tr.removeStoredMark(colored)
    else for (const { $from, $to } of selection.ranges) mark ? tr.addMark($from.pos, $to.pos, mark) : tr.removeMark($from.pos, $to.pos, colored)
    dispatch?.(tr)
    return true
  }

export const ALIGNMENTS: { align: Align | null; label: string }[] = [
  { align: null, label: phrase('Align left') },
  { align: 'center', label: phrase('Align center') },
  { align: 'right', label: phrase('Align right') },
]

export const alignAt = ({ selection }: EditorState): Align | null => selection.$from.parent.attrs.align ?? null

function rangesToAlign({ selection }: EditorState) {
  const { $from, from, to, ranges } = selection
  if (selection instanceof CellSelection) return ranges.map(({ $from, $to }) => [$from.pos, $to.pos])
  const depth = $from.depth - 1
  return depth > 0 && $from.node(depth).type === table_cell ? [[$from.start(depth), $from.end(depth)]] : [[from, to]]
}

export const aligning =
  (align: Align | null): Command =>
  (state, dispatch) => {
    const { tr, doc } = state
    for (const [from, to] of rangesToAlign(state)) doc.nodesBetween(from, to, (node, pos) => void (node.isTextblock && tr.setNodeAttribute(pos, 'align', align)))
    dispatch?.(tr)
    return true
  }

export const splitKeepingAlignment = chainCommands(
  liftEmptyBlock,
  splitBlockAs((node, atEnd) => (atEnd && node.attrs.align ? { type: paragraph, attrs: { align: node.attrs.align } } : null)),
)
