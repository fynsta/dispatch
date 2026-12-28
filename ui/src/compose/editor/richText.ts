import type { Node } from 'prosemirror-model'
import { TextSelection, type EditorState, type Transaction } from 'prosemirror-state'
import { CellSelection } from 'prosemirror-tables'
import { ReplaceStep } from 'prosemirror-transform'
import type { EditorView } from 'prosemirror-view'
import { clamp } from '../../../../server/numbers.ts'
import { fittingAt } from '../../../../server/text/markdown.ts'
import { toOffset, toPosition } from './anchors'
import { parseMarkdown } from './parseMarkdown'
import { schema } from './schema'
import { serialize, type Written } from './serialize'

export type Edit = { from: number; to: number; insert: string }

export type RichText = HTMLElement & {
  value: string
  readonly selectionStart: number
  readonly selectionEnd: number
  setSelectionRange(from: number, to: number): void
  apply(edit: Edit): string
  readonly text: string
  readonly textSelection: [number, number]
  selectText(from: number, to: number): void
  replaceText(edits: Edit[]): void
}

const writtenOf = new WeakMap<Node, Written>()
export function written(doc: Node) {
  let known = writtenOf.get(doc)
  if (!known) writtenOf.set(doc, (known = serialize(doc)))
  return known
}

export const between = (doc: Node, from: number, to: number) => {
  const size = doc.content.size
  return TextSelection.between(doc.resolve(clamp(from, 0, size)), doc.resolve(clamp(to, 0, size)))
}

type Counted = 'anchors' | 'textAnchors'

function selecting(tr: Transaction, counted: Counted, from: number, to: number) {
  const anchors = written(tr.doc)[counted]
  return tr.setSelection(between(tr.doc, toPosition(anchors, from), toPosition(anchors, to)))
}

function selectedIn({ doc, selection }: EditorState, counted: Counted): [number, number] {
  const anchors = written(doc)[counted]
  const end = toOffset(anchors, selection.to)
  return [selection instanceof CellSelection ? end : toOffset(anchors, selection.from, !selection.empty), end]
}

export function changingTo(markdown: string, { doc, tr }: EditorState) {
  const next = parseMarkdown(markdown)
  const start = doc.content.findDiffStart(next.content)
  if (start == null) return tr
  const { a, b } = doc.content.findDiffEnd(next.content)!
  const overlap = Math.max(0, start - Math.min(a, b))
  return tr.step(new ReplaceStep(start, a + overlap, next.slice(start, b + overlap)))
}

function replacing(edits: Edit[], { doc, tr }: EditorState) {
  const { textAnchors } = written(doc)
  const [first] = edits.toSorted((a, b) => a.from - b.from)
  for (const { from, to, insert } of edits.toSorted((a, b) => b.from - a.from)) {
    const [start, end] = [toPosition(textAnchors, from), toPosition(textAnchors, to)]
    if (insert) tr.replaceWith(start, end, schema.text(insert, tr.doc.resolve(start).marksAcross(tr.doc.resolve(end)) ?? tr.doc.resolve(start).marks()))
    else tr.delete(start, end)
  }
  const at = toPosition(textAnchors, first.from) + first.insert.length
  return tr.setSelection(between(tr.doc, at, at))
}

export function asRichText(view: EditorView, show: (tr: Transaction) => void): RichText {
  const area = view.dom as RichText
  let assigned: string | null = null

  const replace = (markdown: string, caret: number) => show(selecting(changingTo(markdown, view.state), 'anchors', caret, caret))
  function showAssigned() {
    if (assigned === null) return
    const markdown = assigned
    assigned = null
    replace(markdown, markdown.length)
  }
  area.addEventListener('input', showAssigned)
  area.addEventListener('change', showAssigned)

  return Object.defineProperties(area, {
    value: {
      get: () => assigned ?? written(view.state.doc).markdown,
      set: (markdown: string) => void (assigned = markdown),
    },
    selectionStart: { get: () => selectedIn(view.state, 'anchors')[0] },
    selectionEnd: { get: () => selectedIn(view.state, 'anchors')[1] },
    setSelectionRange: { value: (from: number, to: number) => show(selecting(view.state.tr, 'anchors', from, to)) },
    apply: {
      value({ from, to, insert }: Edit) {
        const before = area.value.slice(0, from)
        const fitting = fittingAt(before, insert)
        replace(before + fitting + area.value.slice(to), from + fitting.length)
        return fitting
      },
    },
    text: { get: () => written(view.state.doc).text },
    textSelection: { get: () => selectedIn(view.state, 'textAnchors') },
    selectText: { value: (from: number, to: number) => show(selecting(view.state.tr, 'textAnchors', from, to)) },
    replaceText: { value: (edits: Edit[]) => void (edits.length && show(replacing(edits, view.state))) },
  })
}
