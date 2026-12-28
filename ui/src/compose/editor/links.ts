import { closeHistory } from 'prosemirror-history'
import type { Command, EditorState } from 'prosemirror-state'
import { URL_PATTERN } from '../../../../server/text/links.ts'
import { linkTarget } from '../../../../server/text/markdown.ts'
import { schema } from './schema'

const { link } = schema.marks

export type LinkRange = { from: number; to: number; href: string }

export const BARE_ADDRESS = new RegExp(`^${URL_PATTERN}$`)
const TYPED_ADDRESS = /^(?:https?:\/\/|mailto:|www\.)\S+$/i

const linkMarkAt = ({ selection: { $from } }: EditorState) => link.isInSet($from.marks()) ?? link.isInSet($from.nodeAfter?.marks ?? [])

export function linkAt(state: EditorState): LinkRange {
  const { from, to, empty, $from } = state.selection
  const mark = linkMarkAt(state)
  const range = { from, to, href: mark?.attrs.href ?? '' }
  if (!mark || !empty) return range
  let linkedFrom: number | null = null
  $from.parent.forEach((child, offset) => {
    const start = $from.start() + offset
    const end = start + child.nodeSize
    linkedFrom = mark.isInSet(child.marks) ? (linkedFrom ?? start) : null
    if (linkedFrom !== null && linkedFrom <= from && end >= from) Object.assign(range, { from: linkedFrom, to: end })
  })
  return range
}

export const linkSelectedAddress: Command = (state, dispatch) => {
  const { from, to } = state.selection
  const selected = state.doc.textBetween(from, to, ' ').trim()
  const href = TYPED_ADDRESS.test(selected) && linkTarget(selected)
  if (!href || linkMarkAt(state)) return false
  dispatch?.(state.tr.addMark(from, to, link.create({ href })))
  return true
}

export const settingLink =
  ({ from, to }: LinkRange, typed: string): Command =>
  ({ tr }, dispatch) => {
    const href = linkTarget(typed)
    if (!href) tr.removeMark(from, to, link)
    else if (from === to) tr.insertText(href, from).addMark(from, from + href.length, link.create({ href }))
    else tr.removeMark(from, to, link).addMark(from, to, link.create({ href }))
    dispatch?.(tr)
    return true
  }

export const insertingLink =
  (href: string): Command =>
  ({ tr, selection: { from, to, empty, $from } }, dispatch) => {
    const mark = link.create({ href })
    if (empty) tr.replaceWith(from, to, schema.text(href, [...$from.marks().filter((m) => m.type !== link), mark])).scrollIntoView()
    else tr.addMark(from, to, mark)
    dispatch?.(tr)
    return true
  }

export const namingLink =
  (href: string, name: string): Command =>
  ({ doc, tr }, dispatch) => {
    doc.descendants((node, pos) => {
      if (!tr.docChanged && node.text === href && link.isInSet(node.marks)?.attrs.href === href) tr.replaceWith(pos, pos + href.length, schema.text(name, node.marks))
    })
    if (tr.docChanged) dispatch?.(closeHistory(tr))
    return tr.docChanged
  }
