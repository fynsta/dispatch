import { DOMParser as Parser, Fragment, Schema, Slice, type Mark, type Node, type NodeType } from 'prosemirror-model'
import {
  alignTag, CELL_LINE, closing, colorTag, endsInCell, ESCAPABLE, fromCell, HEADING, inline as inlineHtml, LIST_ITEM, markdownBlocks, markdownHref, pictureMarkdown, QUOTED, startsTag, TABLE_ROW, tableRule,
  type Line, type MarkdownBlock,
} from '../../../server/mail/markdown.ts'
import { shownTextColor, textColorIn } from '../../../server/mail/textcolors.ts'
import { alignOf, isBold, isItalic, isUnderlined } from '../../../server/text/formatting.ts'
import { URL_PATTERN } from '../../../server/text/links.ts'

export type Edit = { from: number; to: number; insert: string }

// Pasted pages (Google Docs) express some formatting by inline style instead of tags.
const styled = (property: string, test: (value: string) => boolean) => ({ style: property, getAttrs: (value: string) => (test(value) ? null : false) })
const tagged = (tags: string, test: (tag: string, value: string) => boolean, property: 'fontWeight' | 'fontStyle' | 'textDecoration') => ({
  tag: tags,
  getAttrs: (dom: HTMLElement | string) => (test((dom as HTMLElement).tagName, (dom as HTMLElement).style[property]) ? null : false),
})
const aligned = (node: Node) => (node.attrs.align ? { style: `text-align:${node.attrs.align}` } : {})

export const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: {
      group: 'block',
      content: 'inline*',
      attrs: { spaced: { default: false }, align: { default: null } },
      parseDOM: [{ tag: 'p', getAttrs: (dom) => ({ spaced: !(dom as HTMLElement).hasAttribute('data-line'), align: alignOf(dom as HTMLElement) }) }],
      toDOM: (node) => ['p', { 'data-line': '', ...aligned(node) }, 0],
    },
    heading: {
      group: 'block',
      content: 'inline*',
      attrs: { level: { default: 1 }, align: { default: null } },
      defining: true,
      parseDOM: [1, 2, 3, 4, 5, 6].map((n) => ({ tag: `h${n}`, getAttrs: (dom) => ({ level: Math.min(n, 3), align: alignOf(dom as HTMLElement) }) })),
      toDOM: (node) => [`h${node.attrs.level}`, aligned(node), 0],
    },
    blockquote: { group: 'block', content: 'block+', defining: true, parseDOM: [{ tag: 'blockquote' }], toDOM: () => ['blockquote', 0] },
    bullet_list: { group: 'block', content: 'list_item+', parseDOM: [{ tag: 'ul' }], toDOM: () => ['ul', 0] },
    ordered_list: {
      group: 'block',
      content: 'list_item+',
      attrs: { order: { default: 1 } },
      parseDOM: [{ tag: 'ol', getAttrs: (dom) => ({ order: Number((dom as HTMLElement).getAttribute('start') ?? 1) || 1 }) }],
      toDOM: (node) => ['ol', node.attrs.order === 1 ? {} : { start: node.attrs.order }, 0],
    },
    list_item: { content: 'paragraph block*', defining: true, parseDOM: [{ tag: 'li' }], toDOM: () => ['li', 0] },
    table: {
      group: 'block',
      content: 'table_row+',
      tableRole: 'table',
      isolating: true,
      attrs: { header: { default: false } },
      parseDOM: [{ tag: 'table', getAttrs: (dom) => ({ header: (dom as HTMLElement).hasAttribute('data-header') }) }],
      toDOM: (node) => ['table', node.attrs.header ? { 'data-header': '' } : {}, ['tbody', 0]],
    },
    table_row: { content: 'table_cell+', tableRole: 'row', parseDOM: [{ tag: 'tr' }], toDOM: () => ['tr', 0] },
    table_cell: {
      content: 'paragraph+',
      tableRole: 'cell',
      isolating: true,
      // prosemirror-tables reads these of every cell.
      attrs: { colspan: { default: 1 }, rowspan: { default: 1 }, colwidth: { default: null } },
      parseDOM: [{ tag: 'td, th' }],
      toDOM: () => ['td', 0],
    },
    text: { group: 'inline' },
    hard_break: { inline: true, group: 'inline', selectable: false, parseDOM: [{ tag: 'br' }], toDOM: () => ['br'] },
    image: {
      inline: true,
      group: 'inline',
      draggable: true,
      attrs: { src: {}, alt: { default: '' } },
      parseDOM: [
        {
          tag: 'img[src]',
          getAttrs: (dom) => {
            const src = (dom as HTMLElement).getAttribute('src') ?? ''
            return /^(?:https?|cid):/i.test(src) ? { src, alt: (dom as HTMLElement).getAttribute('alt') ?? '' } : false
          },
        },
      ],
      toDOM: (node) => ['img', { src: node.attrs.src, alt: node.attrs.alt }],
    },
  },
  marks: {
    link: {
      attrs: { href: {} },
      inclusive: false,
      excludes: 'link underline',
      parseDOM: [{ tag: 'a[href]', getAttrs: (dom) => ({ href: (dom as HTMLElement).getAttribute('href') }) }],
      toDOM: (mark) => ['a', { href: mark.attrs.href, title: mark.attrs.href }, 0],
    },
    color: {
      attrs: { color: {} },
      parseDOM: [
        {
          style: 'color',
          getAttrs: (value) => {
            const color = textColorIn(value)
            return color ? { color } : false
          },
        },
      ],
      toDOM: (mark) => ['span', { style: `color:${shownTextColor(mark.attrs.color)}` }, 0],
    },
    underline: {
      parseDOM: [tagged('u', isUnderlined, 'textDecoration'), { ...styled('text-decoration', (v) => isUnderlined('', v)), consuming: false }],
      toDOM: () => ['u', 0],
    },
    strong: {
      parseDOM: [tagged('b, strong', isBold, 'fontWeight'), styled('font-weight', (v) => isBold('', v))],
      toDOM: () => ['strong', 0],
    },
    em: { parseDOM: [tagged('i, em', isItalic, 'fontStyle'), styled('font-style', (v) => isItalic('', v))], toDOM: () => ['em', 0] },
    strike: { parseDOM: [{ tag: 's' }, { tag: 'del' }, { tag: 'strike' }, styled('text-decoration', (v) => v.includes('line-through'))], toDOM: () => ['s', 0] },
    code: { parseDOM: [{ tag: 'code' }, { tag: 'tt' }], toDOM: () => ['code', 0] },
  },
})

const { paragraph, heading, blockquote, bullet_list, ordered_list, list_item, table, table_row, table_cell } = schema.nodes
export const parser = Parser.fromSchema(schema)

// Browsers repair crossed tags inconsistently.
function wellNested(html: string) {
  const open: string[] = []
  for (const [, closing, tag] of html.matchAll(/<(\/?)(strong|em|s|u|span|code|a)\b/g)) {
    if (!closing) open.push(tag)
    else if (open.pop() !== tag) return false
  }
  return !open.length
}

function inline(text: string, strict = false): Node[] {
  if (!text) return []
  const container = document.createElement('div')
  const html = inlineHtml(text)
  if (strict && !wellNested(html)) return []
  container.innerHTML = html
  const line = parser.parse(container, { topNode: paragraph.create(), preserveWhitespace: 'full' })
  const nodes: Node[] = []
  line.forEach((node) => nodes.push(node))
  return nodes
}

export const tableOf = (header: boolean, rows: Node[][][]) => table.create({ header }, rows.map((row) => table_row.create(null, row.map((lines) => table_cell.create(null, lines)))))

const endsInTable = (block: Node): boolean => block.type === table || Boolean(block.lastChild && endsInTable(block.lastChild))

export function roomAt(parent: NodeType, blocks: readonly Node[]) {
  const edge = parent !== list_item
  return Array.from({ length: blocks.length + 1 }, (_, i) => i).filter((i) => {
    const [before, after] = [blocks[i - 1], blocks[i]]
    return (before ? endsInTable(before) : edge) && (after ? after.type === table : edge)
  })
}

const withRoom = (parent: NodeType, blocks: Node[]) => roomAt(parent, blocks).reduceRight((roomy, i) => roomy.toSpliced(i, 0, paragraph.create()), blocks)

const paragraphOf = ({ text, align }: Line) => paragraph.create({ align }, inline(text))

function nodesOf(blocks: MarkdownBlock[]): Node[] {
  return blocks.map((block) => {
    if (block.kind === 'quote') return blockquote.create(null, withRoom(blockquote, nodesOf(block.blocks)))
    if (block.kind === 'table') return tableOf(block.header, block.rows.map((row) => row.map((cell) => cell.map(paragraphOf))))
    if (block.kind === 'heading') return heading.create({ level: block.level, align: block.align }, inline(block.text))
    if (block.kind === 'line') return paragraphOf(block)
    const content = block.items.map((blocks) => {
      const inside = withRoom(list_item, nodesOf(blocks))
      return list_item.create(null, inside[0]?.type === paragraph ? inside : [paragraph.create(), ...inside])
    })
    return block.ordered ? ordered_list.create({ order: block.start }, content) : bullet_list.create(null, content)
  })
}

export const parseMarkdown = (markdown: string): Node => schema.node('doc', null, withRoom(schema.nodes.doc, nodesOf(markdownBlocks(markdown))))

export function sliceOfMarkdown(markdown: string): Slice {
  const content = Fragment.from(nodesOf(markdownBlocks(markdown.replace(/\n+$/, ''))))
  return new Slice(content, content.firstChild!.isTextblock ? 1 : 0, content.lastChild!.isTextblock ? 1 : 0)
}

export const looksLikeMarkdown = (text: string) =>
  /^ {0,3}(#{1,3} |> |[-*+] |\d{1,9}[.)] )|\*\*[^*\n]+\*\*|__[^_\n]+__|\[[^\]\n]+\]\([^)\s]+\)|`[^`\n]+`|~~[^~\n]+~~/m.test(text) ||
  markdownBlocks(text).some((block) => block.kind === 'table')

export const onlyShowsText = (html: string) => !/<(?:b|strong|i|em|a|u|s|del|ul|ol|li|h[1-6]|blockquote|img|table)\b/i.test(html.replace(/<(?:head|style|meta)\b[\s\S]*?(?:<\/(?:head|style)>|>)/gi, ''))

export function normalized(slice: Slice): Slice {
  const blocksOf = (fragment: Fragment): Node[] => {
    const out: Node[] = []
    fragment.forEach((node, _, index) => {
      if (node.type === paragraph) {
        const lines: Node[][] = [[]]
        node.forEach((child) => (child.type === schema.nodes.hard_break ? lines.push([]) : lines.at(-1)!.push(child)))
        if (lines.length > 1 && !lines.at(-1)!.length) lines.pop()
        out.push(...lines.map((line) => paragraph.create({ align: node.attrs.align }, line)))
        if (node.attrs.spaced && index < fragment.childCount - 1) out.push(paragraph.create())
      } else if (node.isTextblock) {
        out.push(node.type.create(node.attrs, node.content.content.filter((child) => child.type !== schema.nodes.hard_break)))
      } else {
        out.push(node.copy(Fragment.from(blocksOf(node.content))))
      }
    })
    return out
  }
  if (slice.content.firstChild?.isInline) {
    if (!slice.content.content.some((node) => node.type === schema.nodes.hard_break)) return slice
    const lines = blocksOf(Fragment.from(paragraph.create(null, slice.content)))
    return new Slice(Fragment.from(lines), 1, 1)
  }
  const content = blocksOf(slice.content)
  return new Slice(Fragment.from(content), slice.openStart && content[0]?.isTextblock ? slice.openStart : 0, slice.openEnd && content.at(-1)?.isTextblock ? slice.openEnd : 0)
}

type Anchor = { pm: number; at: number; len: number }

export type Written = { markdown: string; text: string; anchors: Anchor[]; plain: Anchor[] }

const RANK = ['link', 'color', 'underline', 'strong', 'em', 'strike']
const ranked = (marks: readonly Mark[]) => marks.filter((m) => m.type.name !== 'code').sort((a, b) => RANK.indexOf(a.type.name) - RANK.indexOf(b.type.name))
// A `_` between two of these never formats (snake_case); next to another `_` it can (__init__).
const WORD = /[\p{L}\p{N}]/u
export const BARE = new RegExp(`^${URL_PATTERN}$`)
const ESCAPED = new RegExp(ESCAPABLE)

type Piece = { node: Node; pm: number; marks: Mark[]; text?: string; code: boolean }
type Style = { em: string; strong: string }
const STYLES: Style[] = [
  { em: '*', strong: '**' },
  { em: '_', strong: '**' },
  { em: '*', strong: '__' },
  { em: '_', strong: '__' },
]
const styles = new WeakMap<Node, Style>()

function openingOf({ type, attrs }: Mark, style: Style) {
  if (type.name === 'link') return '['
  if (type.name === 'color') return colorTag(attrs.color)
  if (type.name === 'underline') return '<u>'
  if (type.name === 'strike') return '~~'
  return type.name === 'strong' ? style.strong : style.em
}

// Whitespace at a run's ends moves outside marks its neighbour lacks ("**this **" wouldn't be bold).
function piecesOf(node: Node, start: number) {
  const children: { node: Node; pm: number }[] = []
  node.forEach((child, offset) => children.push({ node: child, pm: start + offset }))
  const pieces: Piece[] = []
  children.forEach(({ node: child, pm }, i) => {
    const code = child.marks.some((m) => m.type.name === 'code')
    const marks = ranked(child.marks)
    if (!child.isText) return pieces.push({ node: child, pm, marks, code: false })
    const before = ranked(children[i - 1]?.node.marks ?? [])
    const after = ranked(children[i + 1]?.node.marks ?? [])
    const [, lead, core, trail] = child.text!.match(/^(\s*)([\s\S]*?)(\s*)$/)!
    const shared = (other: Mark[]) => marks.filter((m) => other.some((o) => o.eq(m)))
    if (!core) return pieces.push({ node: child, pm, marks: shared(before).filter((m) => after.some((o) => o.eq(m))), text: child.text!, code: false })
    if (lead) pieces.push({ node: child, pm, marks: shared(before), text: lead, code: false })
    pieces.push({ node: child, pm: pm + lead.length, marks, text: core, code })
    if (trail) pieces.push({ node: child, pm: pm + lead.length + core.length, marks: shared(after), text: trail, code: false })
  })
  return pieces
}

export function serialize(doc: Node): Written {
  let markdown = ''
  let text = ''
  let lines = 0
  const anchors: Anchor[] = []
  const plain: Anchor[] = []
  const prefixes: { first: string; rest: string; used: boolean }[] = []
  let inCell = false

  function startLine() {
    if (lines++) ((markdown += '\n'), (text += '\n'))
    prefix()
  }

  function prefix() {
    for (const p of prefixes) {
      markdown += p.used ? p.rest : p.first
      p.used = true
    }
  }

  function write(chars: string, pm: number, escape: (i: number) => boolean) {
    let run = { pm, at: markdown.length, len: 0 }
    plain.push({ pm, at: text.length, len: chars.length })
    text += chars
    for (let i = 0; i < chars.length; i++) {
      if ((inCell && endsInCell(chars, i)) || escape(i)) {
        if (run.len) anchors.push(run)
        markdown += '\\'
        run = { pm: pm + i, at: markdown.length, len: 0 }
      }
      markdown += chars[i]
      run.len++
    }
    anchors.push(run)
  }

  function textblock(node: Node, pos: number) {
    startLine()
    if (node.type === heading) markdown += `${'#'.repeat(node.attrs.level)} `
    contentOf(node, pos)
  }

  function contentOf(node: Node, pos: number) {
    const tag = node.attrs.align ? alignTag(node.attrs.align) : ''
    markdown += tag
    const lineStart = markdown.length
    anchors.push({ pm: pos + 1, at: lineStart, len: 0 })
    plain.push({ pm: pos + 1, at: text.length, len: 0 })
    inlines(node, pos + 1)
    if (markdown.length === lineStart && markdown.endsWith('> ')) markdown = markdown.slice(0, -1)
    anchors.push({ pm: pos + node.nodeSize - 1, at: markdown.length, len: 0 })
    markdown += closing(tag)
  }

  function rowsOf(node: Node, pos: number) {
    const rule = tableRule(node.firstChild!.childCount)
    node.forEach((row, offset, y) => {
      startLine()
      if (!y && !node.attrs.header) {
        markdown += `${rule}\n`
        prefix()
      }
      row.forEach((cell, inner, x) => {
        if (x) text += '\t'
        markdown += x ? ' | ' : '| '
        cell.forEach((line, at, i) => {
          if (i) ((markdown += CELL_LINE), (text += '\n'))
          contentOf(line, pos + 1 + offset + 1 + inner + 1 + at)
        })
      })
      markdown += ' |'
      if (!y && node.attrs.header) {
        markdown += '\n'
        prefix()
        markdown += rule
      }
    })
  }

  function inlines(node: Node, start: number) {
    const pieces = piecesOf(node, start)
    const formatted = pieces.some((p) => p.marks.some((m) => m.type.name === 'em' || m.type.name === 'strong'))
    const known = styles.get(node)
    const tried = known ? [known] : formatted ? STYLES : [STYLES[0]]
    const lineStart = markdown.length
    const saved = { text: text.length, anchors: anchors.length, plain: plain.length }
    const lineIn = (style: Style) => {
      markdown = markdown.slice(0, lineStart)
      text = text.slice(0, saved.text)
      anchors.length = saved.anchors
      plain.length = saved.plain
      line(pieces, style)
      styles.set(node, style)
    }
    const read = () => (inCell ? fromCell(markdown.slice(lineStart)) : markdown.slice(lineStart))
    for (const style of tried) {
      lineIn(style)
      if (tried.length === 1 || Fragment.from(inline(read(), true)).eq(node.content)) return
    }
    lineIn(STYLES[0])
  }

  function line(pieces: Piece[], style: Style) {
    const open: Mark[] = []
    const opened = new Map<Mark, string>()
    const lineStart = markdown.length
    const closeTo = (depth: number) => {
      while (open.length > depth) {
        const mark = open.pop()!
        markdown += mark.type.name === 'link' ? `](${markdownHref(mark.attrs.href)})` : closing(opened.get(mark)!)
      }
    }
    pieces.forEach((piece, i) => {
      const want = piece.marks
      let keep = 0
      while (keep < open.length && want.some((m) => m.eq(open[keep]))) keep++
      closeTo(keep)
      const toOpen = want
        .filter((m) => !open.some((o) => o.eq(m)))
        .sort((a, b) => endOf(pieces, i, b) - endOf(pieces, i, a) || RANK.indexOf(a.type.name) - RANK.indexOf(b.type.name))
      const nextPiece = pieces[i + 1]
      const link = toOpen.length === 1 && toOpen[0].type.name === 'link' ? toOpen[0] : undefined
      const words = piece.text
      const tail = nextPiece ? (nextPiece.text ?? 'x').match(/^[^\s<>"]*/)![0] : ''
      if (link && words && !piece.code && words === link.attrs.href && BARE.test(words) && endOf(pieces, i, link) === i + 1 && /^[.,;:!?)\]']*$/.test(tail)) {
        write(words, piece.pm, () => false)
        return
      }
      for (const mark of toOpen) {
        const opening = openingOf(mark, style)
        opened.set(mark, opening)
        markdown += opening
        open.push(mark)
      }
      if (!piece.text) {
        if (piece.node.type.name === 'image') {
          markdown += pictureMarkdown(String(piece.node.attrs.alt), piece.node.attrs.src)
        } else if (piece.node.type === schema.nodes.hard_break) {
          text += '\n'
          markdown += '\n'
        }
        return
      }
      if (piece.code) {
        const ticks = '`'.repeat(Math.max(0, ...(piece.text.match(/`+/g) ?? []).map((run) => run.length)) + 1)
        const pad = piece.text.startsWith('`') || piece.text.endsWith('`') ? ' ' : ''
        markdown += ticks + pad
        write(piece.text, piece.pm, () => false)
        markdown += pad + ticks
        return
      }
      const inLink = open.some((m) => m.type.name === 'link')
      const chars = piece.text
      const following = nextPiece?.text?.[0] ?? ''
      const addresses = inLink ? [] : [...chars.matchAll(new RegExp(URL_PATTERN, 'g'))].map((m) => [m.index, m.index + m[0].length])
      const inAddress = (at: number) => addresses.some(([start, end]) => at >= start && at < end)
      const before = markdown.slice(lineStart)
      const leading = !inCell && /^ *$/.test(before) ? Math.max(lineSyntax(before + chars) - before.length, -1) : -1
      write(chars, piece.pm, (at) => {
        const char = chars[at]
        const prev = at ? chars[at - 1] : markdown.slice(lineStart).slice(-1)
        const next = at + 1 < chars.length ? chars[at + 1] : following
        if (at === leading) return true
        if (inAddress(at)) return false
        if (char === '*'|| char === '`') return true
        if (char === '<') return startsTag(chars, at)
        if (char === '\\') return ESCAPED.test(next || '\\')
        if (char === '~') return prev === '~' || next === '~'
        if (char === '_') return !WORD.test(prev || ' ') || !WORD.test(next || ' ')
        if (char === ']') return inLink || next === '('
        if (char === '[') return inLink
        return false
      })
    })
    closeTo(0)
  }

  function block(node: Node, pos: number) {
    if (node.isTextblock) return textblock(node, pos)
    if (node.type === blockquote) {
      prefixes.push({ first: '> ', rest: '> ', used: false })
      node.forEach((child, offset) => block(child, pos + 1 + offset))
      prefixes.pop()
      return
    }
    if (node.type === table) {
      inCell = true
      rowsOf(node, pos)
      inCell = false
      return
    }
    const ordered = node.type === ordered_list
    let n = ordered ? node.attrs.order : 0
    node.forEach((item, offset) => {
      const marker = ordered ? `${n++}. ` : '- '
      prefixes.push({ first: marker, rest: ' '.repeat(marker.length), used: false })
      item.forEach((child, inner) => block(child, pos + 1 + offset + 1 + inner))
      prefixes.pop()
    })
  }

  doc.forEach((node, offset) => block(node, offset))
  return { markdown, text, anchors, plain }
}

function endOf(pieces: Piece[], i: number, mark: Mark) {
  let end = i
  while (end < pieces.length && pieces[end].marks.some((m) => m.eq(mark))) end++
  return end
}

export function plainAsMarkdown(text: string) {
  const runs = (line: string) =>
    line
      .split(new RegExp(`(${URL_PATTERN})`))
      .flatMap((run, i) => (!run ? [] : i % 2 ? [schema.text(run, [schema.marks.link.create({ href: run })])] : [schema.text(run)]))
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((line) => paragraph.create(null, runs(line)))
  return serialize(schema.node('doc', null, lines)).markdown
}

function lineSyntax(line: string) {
  const spaced = `${line} `
  const list = spaced.match(LIST_ITEM)
  if (list) return list[1].length + list[2].length - 1
  if (TABLE_ROW.test(spaced)) return spaced.indexOf('|')
  return QUOTED.test(spaced) ? spaced.indexOf('>') : HEADING.test(spaced) ? spaced.indexOf('#') : -1
}

export function toOffset(anchors: Anchor[], pm: number, after = false) {
  let last: Anchor | undefined
  let found: number | undefined
  for (const a of anchors) {
    if (a.pm > pm) break
    if (pm <= a.pm + a.len) {
      found = a.at + pm - a.pm
      if (!after) return found
    }
    last = a
  }
  return found ?? (last ? last.at + last.len : (anchors[0]?.at ?? 0))
}

export function toPosition(anchors: Anchor[], at: number) {
  let last: Anchor | undefined
  for (const a of anchors) {
    if (a.at > at) break
    if (at <= a.at + a.len) return a.pm + at - a.at
    last = a
  }
  return last ? last.pm + last.len : (anchors[0]?.pm ?? 1)
}

export const textOf = (markdown: string) => serialize(parseMarkdown(markdown)).text
