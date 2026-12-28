import { InputRule, inputRules, textblockTypeInputRule, wrappingInputRule } from 'prosemirror-inputrules'
import type { MarkType } from 'prosemirror-model'
import { URL_PATTERN } from '../../../../server/text/links.ts'
import { schema } from './schema'

const { strong, em, strike, code, link } = schema.marks
const { heading, blockquote, bullet_list, ordered_list } = schema.nodes

function markRule(pattern: RegExp, type: MarkType) {
  return new InputRule(pattern, (state, match, start, end) => {
    const inner = match[1]
    const before = match[0].slice(0, match[0].indexOf(inner))
    const innerStart = start + before.length
    const from = innerStart - before.match(/[*_~`]+$/)![0].length
    const tr = state.tr.delete(innerStart + inner.length, end).delete(from, innerStart)
    return tr.addMark(from, from + inner.length, type.create()).removeStoredMark(type)
  })
}

const linkRule = new InputRule(new RegExp(String.raw`(?:^|\s)(${URL_PATTERN})([.,;:!?)\]']*\s)$`), (state, [match, url, after], start, end) => {
  const from = start + match.indexOf(url)
  const to = from + url.length
  if (state.doc.rangeHasMark(from, to, link) || state.doc.rangeHasMark(from, to, code)) return null
  return state.tr.insertText(after, to, end).addMark(from, to, link.create({ href: url }))
})

export const typingRules = inputRules({
  rules: [
    wrappingInputRule(/^\s*([-+*])\s$/, bullet_list),
    wrappingInputRule(/^(\d+)\.\s$/, ordered_list, (match) => ({ order: Number(match[1]) }), (match, node) => node.childCount + node.attrs.order === Number(match[1])),
    wrappingInputRule(/^\s*>\s$/, blockquote),
    textblockTypeInputRule(/^(#{1,3})\s$/, heading, (match) => ({ level: match[1].length })),
    markRule(/\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, strong),
    markRule(/(?:^|[^*\w])\*([^*\s](?:[^*]*[^*\s])?)\*$/, em),
    markRule(/(?:^|[^_\p{L}\p{N}])_([^_\s](?:[^_]*[^_\s])?)_$/u, em),
    markRule(/~~([^~\s](?:[^~]*[^~\s])?)~~$/, strike),
    markRule(/`([^`]+)`$/, code),
    linkRule,
  ],
})
