import type { Mark, Node } from 'prosemirror-model'
import { URL_PATTERN } from '../../../../server/text/links.ts'
import {
  alignTag, CELL_LINE, closingOf, colorTag, ESCAPABLE, HEADING, isCellSyntaxAt, isTagAt, LIST_ITEM, markdownHref, pictureMarkdown, QUOTED, TABLE_ROW, tableRule, unescapedInCell,
} from '../../../../server/text/markdown.ts'
import type { Anchor } from './anchors'
import { BARE_ADDRESS } from './links'
import { parseMarkdown, readsAs } from './parseMarkdown'
import { schema } from './schema'

export type Written = { markdown: string; text: string; anchors: Anchor[]; textAnchors: Anchor[] }

const { doc, paragraph, heading, blockquote, ordered_list, table, hard_break, image } = schema.nodes
const { link, strong, em, code } = schema.marks

const RANK = ['link', 'color', 'underline', 'strong', 'em', 'strike']
const rankOf = (mark: Mark) => RANK.indexOf(mark.type.name)
// A `_` between two of these never formats (snake_case); next to another `_` it can (__init__).
const WORD = /[\p{L}\p{N}]/u
const ESCAPED = new RegExp(ESCAPABLE)

type Piece = { node: Node; pm: number; marks: Mark[]; text?: string; code?: boolean }
type Style = { em: string; strong: string }
const STYLES: Style[] = [
  { em: '*', strong: '**' },
  { em: '_', strong: '**' },
  { em: '*', strong: '__' },
  { em: '_', strong: '__' },
]
const styles = new WeakMap<Node, Style>()

function openingOf({ type, attrs }: Mark, style: Style) {
  if (type === link) return '['
  if (type.name === 'color') return colorTag(attrs.color)
  if (type.name === 'underline') return '<u>'
  if (type.name === 'strike') return '~~'
  return type === strong ? style.strong : style.em
}

// Whitespace at a run's ends moves outside marks its neighbour lacks ("**this **" wouldn't be bold).
function piecesOf(line: Node) {
  const pieces: Piece[] = []
  line.forEach((node, pm, i) => {
    const marks = node.marks.filter((mark) => mark.type !== code).sort((a, b) => rankOf(a) - rankOf(b))
    if (!node.isText) return pieces.push({ node, pm, marks })
    const [, lead, core, trail] = node.text!.match(/^(\s*)([\s\S]*?)(\s*)$/)!
    const before = marks.filter((mark) => mark.isInSet(line.maybeChild(i - 1)?.marks ?? []))
    const after = marks.filter((mark) => mark.isInSet(line.maybeChild(i + 1)?.marks ?? []))
    if (!core) return pieces.push({ node, pm, marks: before.filter((mark) => after.includes(mark)), text: lead })
    if (lead) pieces.push({ node, pm, marks: before, text: lead })
    pieces.push({ node, pm: pm + lead.length, marks, text: core, code: Boolean(code.isInSet(node.marks)) })
    if (trail) pieces.push({ node, pm: pm + lead.length + core.length, marks: after, text: trail })
  })
  return pieces
}

function endOf(mark: Mark, pieces: Piece[], from: number) {
  let end = from
  while (end < pieces.length && mark.isInSet(pieces[end].marks)) end++
  return end
}

function isBareAddress(pieces: Piece[], i: number, [mark, ...others]: Mark[]) {
  const { text = '', code } = pieces[i]
  if (mark?.type !== link || others.length || code || text !== mark.attrs.href || !BARE_ADDRESS.test(text) || endOf(mark, pieces, i) !== i + 1) return false
  const next = pieces[i + 1]
  const tail = next ? (next.text ?? 'x').match(/^[^\s<>"]*/)![0] : ''
  return /^[.,;:!?)\]']*$/.test(tail)
}

function lineSyntaxAt(line: string) {
  const spaced = `${line} `
  const list = spaced.match(LIST_ITEM)
  if (list) return list[1].length + list[2].length - 1
  if (TABLE_ROW.test(spaced)) return spaced.indexOf('|')
  return QUOTED.test(spaced) ? spaced.indexOf('>') : HEADING.test(spaced) ? spaced.indexOf('#') : -1
}

const isLinked = (piece: Piece | undefined) => Boolean(piece?.marks.some((mark) => mark.type === link))

const closesLabel = ({ text = '' }: Piece) => (text.match(new RegExp(URL_PATTERN, 'g')) ?? []).some((address) => address.includes(']('))

function syntaxIn(words: string, before: string, after: Piece | undefined, { inLink, inCell, labelCloses }: { inLink: boolean; inCell: boolean; labelCloses: boolean }) {
  const addresses = inLink ? [] : [...words.matchAll(new RegExp(URL_PATTERN, 'g'))]
  const startsLine = !inCell && /^ *$/.test(before) ? lineSyntaxAt(before + words) - before.length : -1
  return (at: number) => {
    const char = words[at]
    const prev = words[at - 1] ?? before.at(-1)
    const next = words[at + 1] ?? after?.text?.[0] ?? ''
    if (at === startsLine) return true
    if (addresses.some(({ index, 0: address }) => at >= index && at < index + address.length)) return false
    if (char === '*' || char === '`') return true
    if (char === '<') return isTagAt(words, at)
    if (char === '\\') return at === words.length - 1 || ESCAPED.test(next)
    if (char === '~') return prev === '~' || next === '~'
    if (char === '_') return !WORD.test(prev || ' ') || !WORD.test(next || ' ')
    if (char === '!') return next === '[' || (at === words.length - 1 && !inLink && isLinked(after))
    if (char === ']') return inLink || next === '('
    return char === '[' && (inLink || labelCloses)
  }
}

const nothing = (): Written => ({ markdown: '', text: '', anchors: [], textAnchors: [] })

function breakLine(to: Written, markdown = '\n') {
  to.markdown += markdown
  to.text += '\n'
}

function writeWords(to: Written, words: string, pm: number, isSyntax: (at: number) => boolean) {
  let run = { pm, at: to.markdown.length, len: 0 }
  to.textAnchors.push({ pm, at: to.text.length, len: words.length })
  to.text += words
  for (let i = 0; i < words.length; i++) {
    if (isSyntax(i)) {
      if (run.len) to.anchors.push(run)
      to.markdown += '\\'
      run = { pm: pm + i, at: to.markdown.length, len: 0 }
    }
    to.markdown += words[i]
    run.len++
  }
  to.anchors.push(run)
}

function append(to: Written, { markdown, text, anchors, textAnchors }: Written, pm: number) {
  for (const anchor of anchors) to.anchors.push({ pm: anchor.pm + pm, at: anchor.at + to.markdown.length, len: anchor.len })
  for (const anchor of textAnchors) to.textAnchors.push({ pm: anchor.pm + pm, at: anchor.at + to.text.length, len: anchor.len })
  to.markdown += markdown
  to.text += text
}

function codeFence(text: string) {
  const ticks = '`'.repeat(Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length)) + 1)
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : ''
  return [ticks + pad, pad + ticks]
}

function lineIn(style: Style,pieces: Piece[], inCell: boolean): Written {
  const line = nothing()
  const labelCloses = pieces.some(closesLabel)
  const open: { mark: Mark; opening: string }[] = []
  const closeTo = (depth: number) => {
    for (const { mark, opening } of open.splice(depth).reverse()) line.markdown += mark.type === link ? `](${markdownHref(mark.attrs.href)})` : closingOf(opening)
  }
  const write = (words: string, pm: number, isSyntax = (_: number) => false) => writeWords(line, words, pm, (at) => (inCell && isCellSyntaxAt(words, at)) || isSyntax(at))
  pieces.forEach(({ node, pm, marks, text = '', code }, i) => {
    const kept = open.findIndex(({ mark }) => !mark.isInSet(marks))
    if (kept >= 0) closeTo(kept)
    const toOpen = marks.filter((mark) => !open.some((o) => o.mark.eq(mark))).sort((a, b) => endOf(b, pieces, i) - endOf(a, pieces, i) || rankOf(a) - rankOf(b))
    if (isBareAddress(pieces, i, toOpen)) return write(text, pm)
    for (const mark of toOpen) {
      const opening = openingOf(mark, style)
      line.markdown += opening
      open.push({ mark, opening })
    }
    if (node.type === image) line.markdown += pictureMarkdown(node.attrs.alt, node.attrs.src)
    else if (node.type === hard_break) breakLine(line)
    else if (code) {
      const [opening, closing] = codeFence(text)
      line.markdown += opening
      write(text, pm)
      line.markdown += closing
    } else write(text, pm, syntaxIn(text, line.markdown, pieces[i + 1], { inLink: isLinked(pieces[i]), inCell, labelCloses }))
  })
  closeTo(0)
  return line
}

function lineOf(node: Node, inCell: boolean) {
  const pieces = piecesOf(node)
  const readsBack = (style: Style) => {
    const { markdown } = lineIn(style, pieces, inCell)
    return readsAs(inCell ? unescapedInCell(markdown) : markdown, node.content)
  }
  const isEmphasized = pieces.some(({ marks }) => marks.some(({ type }) => type === em || type === strong))
  const style = styles.get(node) ?? ((isEmphasized && STYLES.find(readsBack)) || STYLES[0])
  styles.set(node, style)
  return lineIn(style, pieces, inCell)
}

export function serialize(doc: Node): Written {
  const out = nothing()
  let begun = false

  function startLine(prefix: string) {
    if (begun) breakLine(out)
    begun = true
    out.markdown += prefix
  }

  function writeLine(node: Node, pm: number, inCell: boolean) {
    const tag = node.attrs.align ? alignTag(node.attrs.align) : ''
    out.markdown += tag
    if (!node.content.size && out.markdown.endsWith('> ')) out.markdown = out.markdown.slice(0, -1)
    out.anchors.push({ pm, at: out.markdown.length, len: 0 })
    out.textAnchors.push({ pm, at: out.text.length, len: 0 })
    append(out, lineOf(node, inCell), pm)
    out.anchors.push({ pm: pm + node.content.size, at: out.markdown.length, len: 0 })
    out.markdown += closingOf(tag)
  }

  function writeTable(node: Node, pos: number, first: string, rest: string) {
    const rule = tableRule(node.firstChild!.childCount)
    node.forEach((row, offset, y) => {
      startLine(y ? rest : first)
      if (!y && !node.attrs.header) out.markdown += `${rule}\n${rest}`
      row.forEach((cell, inner, x) => {
        if (x) out.text += '\t'
        out.markdown += x ? ' | ' : '| '
        cell.forEach((line, at, i) => {
          if (i) breakLine(out, CELL_LINE)
          writeLine(line, pos + 1 + offset + 1 + inner + 1 + at + 1, true)
        })
      })
      out.markdown += ' |'
      if (!y && node.attrs.header) out.markdown += `\n${rest}${rule}`
    })
  }

  const writeBlocks = (parent: Node, pos: number, first: string, rest: string) => parent.forEach((node, offset, i) => writeBlock(node, pos + 1 + offset, i ? rest : first, rest))

  function writeBlock(node: Node, pos: number, first: string, rest: string) {
    if (node.isTextblock) {
      startLine(node.type === heading ? `${first}${'#'.repeat(node.attrs.level)} ` : first)
      writeLine(node, pos + 1, false)
    } else if (node.type === table) writeTable(node, pos, first, rest)
    else if (node.type === blockquote) writeBlocks(node, pos, `${first}> `, `${rest}> `)
    else
      node.forEach((item, offset, i) => {
        const marker = node.type === ordered_list ? `${node.attrs.order + i}. ` : '- '
        writeBlocks(item, pos + 1 + offset, (i ? rest : first) + marker, rest + ' '.repeat(marker.length))
      })
  }

  writeBlocks(doc, -1, '', '')
  return out
}

export const textOf = (markdown: string) => serialize(parseMarkdown(markdown)).text

export function plainAsMarkdown(text: string) {
  const runs = (line: string) =>
    line
      .split(new RegExp(`(${URL_PATTERN})`))
      .flatMap((run, i) => (!run ? [] : i % 2 ? [schema.text(run, [link.create({ href: run })])] : [schema.text(run)]))
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((line) => paragraph.create(null, runs(line)))
  return serialize(doc.create(null, lines)).markdown
}
