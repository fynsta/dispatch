import { chainCommands, liftEmptyBlock, splitBlockAs } from 'prosemirror-commands'
import { Slice } from 'prosemirror-model'
import type { Command, EditorState } from 'prosemirror-state'
import { CellSelection } from 'prosemirror-tables'
import type { TextColor } from '../../../server/mail/textcolors.ts'
import type { Align } from '../../../server/text/formatting.ts'
import { phrase } from '../../../server/text/i18n.ts'
import { schema } from './rich'

const { color: colored } = schema.marks
const { paragraph, table_cell } = schema.nodes

export const ALIGNMENTS: { align: Align | null; label: string }[] = [
  { align: null, label: phrase('Align left') },
  { align: 'center', label: phrase('Align center') },
  { align: 'right', label: phrase('Align right') },
]

export function colorAt({ selection, storedMarks, doc }: EditorState): TextColor | null {
  const { $from, from, to, empty } = selection
  let found = empty ? colored.isInSet(storedMarks ?? $from.marks()) : undefined
  if (!empty) doc.nodesBetween(from, to, (node) => void (found ??= colored.isInSet(node.marks)))
  return found?.attrs.color ?? null
}

export const coloring =
  (color: TextColor | null): Command =>
  ({ tr, selection }, dispatch) => {
    if (selection.empty) dispatch?.(color ? tr.addStoredMark(colored.create({ color })) : tr.removeStoredMark(colored))
    else {
      for (const { $from, $to } of selection.ranges) color ? tr.addMark($from.pos, $to.pos, colored.create({ color })) : tr.removeMark($from.pos, $to.pos, colored)
      dispatch?.(tr)
    }
    return true
  }

export const alignAt = ({ selection }: EditorState): Align | null => selection.$from.parent.attrs.align ?? null

function alignedRanges({ selection }: EditorState) {
  const { $from, from, to, ranges } = selection
  if (selection instanceof CellSelection) return ranges.map(({ $from, $to }) => [$from.pos, $to.pos])
  const depth = $from.depth - 1
  return depth > 0 && $from.node(depth).type === table_cell ? [[$from.start(depth), $from.end(depth)]] : [[from, to]]
}

export const aligning =
  (align: Align | null): Command =>
  (state, dispatch) => {
    const { tr, doc } = state
    for (const [from, to] of alignedRanges(state)) doc.nodesBetween(from, to, (node, pos) => void (node.isTextblock && tr.setNodeAttribute(pos, 'align', align)))
    dispatch?.(tr)
    return true
  }

export function keepingAlignment({ selection }: EditorState, slice: Slice) {
  const { parent } = selection.$from
  const intoBlank = parent.type === paragraph && !parent.content.size
  return intoBlank && slice.content.firstChild?.attrs.align ? new Slice(slice.content, 0, slice.openEnd) : slice
}

export const splitAligned = chainCommands(
  liftEmptyBlock,
  splitBlockAs((node, atEnd) => (atEnd && node.attrs.align ? { type: paragraph, attrs: { align: node.attrs.align } } : null)),
)
