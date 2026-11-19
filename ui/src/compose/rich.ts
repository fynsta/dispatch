/*
 * The composer's document model. A message is stored and sent as Markdown (server/mail/markdown.ts turns it into the
 * outgoing HTML); the editor shows the formatted result without markup. This module defines the ProseMirror document,
 * converts it to and from Markdown, and maps positions between the two.
 *
 * One line of Markdown is one block and a blank line is an empty paragraph, so the sent message keeps its line
 * structure and a stored draft reads back unchanged.
 */
import { DOMParser as Parser, Fragment, Schema, Slice, type Mark, type Node } from 'prosemirror-model'
import { BARE_ADDRESS, inline as inlineHtml } from '../../../server/mail/markdown.ts'

/** A Markdown change: `from`–`to` is replaced by `insert`, then `select` (offsets in the resulting Markdown) is selected. */
export type Edit = { from: number; to: number; insert: string; select: [number, number] }

// Matches formatting that pasted pages express by inline style instead of tags (Google Docs does this).
const styled = (property: string, test: (value: string) => boolean) => ({ style: property, getAttrs: (value: string) => (test(value) ? null : false) })
const bold = (value: string) => /^(bold|bolder|[6-9]00)$/.test(value)

export const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    // `spaced`: a pasted <p>, which gets a blank line after it (see `normalized`). Lines copied from the composer itself
    // (`data-line`) aren't spaced, since their blank lines come with them.
    paragraph: {
      group: 'block',
      content: 'inline*',
      attrs: { spaced: { default: false } },
      parseDOM: [{ tag: 'p', getAttrs: (dom) => ({ spaced: !(dom as HTMLElement).hasAttribute('data-line') }) }],
      toDOM: () => ['p', { 'data-line': '' }, 0],
    },
    heading: {
      group: 'block',
      content: 'inline*',
      attrs: { level: { default: 1 } },
      defining: true,
      parseDOM: [1, 2, 3, 4, 5, 6].map((n) => ({ tag: `h${n}`, getAttrs: () => ({ level: Math.min(n, 3) }) })),
      toDOM: (node) => [`h${node.attrs.level}`, 0],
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
    text: { group: 'inline' },
    // Only appears in pasted content; `normalized` turns it into a new line.
    hard_break: { inline: true, group: 'inline', selectable: false, parseDOM: [{ tag: 'br' }], toDOM: () => ['br'] },
    // Inline images: attached (cid:) or remote (http/https).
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
      parseDOM: [{ tag: 'a[href]', getAttrs: (dom) => ({ href: (dom as HTMLElement).getAttribute('href') }) }],
      toDOM: (mark) => ['a', { href: mark.attrs.href, title: mark.attrs.href }, 0],
    },
    strong: {
      parseDOM: [
        { tag: 'strong' },
        // Google Docs wraps everything it copies in a non-bold <b>.
        { tag: 'b', getAttrs: (dom) => ((dom as HTMLElement).style.fontWeight === 'normal' ? false : null) },
        styled('font-weight', bold),
      ],
      toDOM: () => ['strong', 0],
    },
    em: { parseDOM: [{ tag: 'em' }, { tag: 'i' }, styled('font-style', (v) => v === 'italic')], toDOM: () => ['em', 0] },
    strike: { parseDOM: [{ tag: 's' }, { tag: 'del' }, { tag: 'strike' }, styled('text-decoration', (v) => v.includes('line-through'))], toDOM: () => ['s', 0] },
    code: { parseDOM: [{ tag: 'code' }, { tag: 'tt' }], toDOM: () => ['code', 0] },
  },
})

const { paragraph, heading, blockquote, bullet_list, ordered_list, list_item } = schema.nodes
export const parser = Parser.fromSchema(schema)

// Same block syntax as server/mail/markdown.ts.
const LIST_ITEM = /^( *)([-*+]|\d{1,9}[.)])\s+/
const QUOTED = /^ {0,3}>/
const HEADING = /^ {0,3}(#{1,3})[ \t]+(.*?)[ \t]*$/

/** Whether the inline tags in `html` close in the order they opened (browsers repair crossed tags inconsistently). */
function wellNested(html: string) {
  const open: string[] = []
  for (const [, closing, tag] of html.matchAll(/<(\/?)(strong|em|s|code|a)\b/g)) {
    if (!closing) open.push(tag)
    else if (open.pop() !== tag) return false
  }
  return !open.length
}

/** Parses a line of Markdown into inline nodes; with `strict`, returns none if the HTML has crossed tags. */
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

function blocks(lines: string[]): Node[] {
  const out: Node[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (QUOTED.test(line)) {
      const quoted: string[] = []
      while (i < lines.length && QUOTED.test(lines[i])) quoted.push(lines[i++].replace(/^ {0,3}> ?/, ''))
      out.push(blockquote.create(null, blocks(quoted)))
    } else if (HEADING.test(line)) {
      const [, marks, text] = line.match(HEADING)!
      out.push(heading.create({ level: marks.length }, inline(text)))
      i++
    } else if (LIST_ITEM.test(line)) {
      const [, indent, marker] = line.match(LIST_ITEM)!
      const ordered = /\d/.test(marker)
      const items: string[][] = []
      while (i < lines.length) {
        const item = lines[i].match(LIST_ITEM)
        if (item && item[1].length <= indent.length && /\d/.test(item[2]) === ordered) items.push([lines[i++].slice(item[0].length)])
        else if (lines[i].trim() && lines[i].startsWith(`${indent} `) && !(item && item[1].length <= indent.length)) items.at(-1)!.push(lines[i++].slice(indent.length).replace(/^ {1,4}/, ''))
        else break
      }
      const content = items.map((lines) => {
        const inside = blocks(lines)
        return list_item.create(null, inside[0]?.type === paragraph ? inside : [paragraph.create(), ...inside])
      })
      out.push(ordered ? ordered_list.create({ order: parseInt(marker) }, content) : bullet_list.create(null, content))
    } else {
      out.push(paragraph.create(null, inline(line)))
      i++
    }
  }
  return out
}

/** Parses Markdown into the editor's document. */
export function parseMarkdown(markdown: string): Node {
  const content = blocks((markdown ?? '').replace(/\r\n?/g, '\n').split('\n'))
  return schema.node('doc', null, content.length ? content : [paragraph.create()])
}

/** Parses pasted or dropped Markdown into a slice to insert at the caret. */
export function sliceOfMarkdown(markdown: string): Slice {
  const doc = parseMarkdown(markdown.replace(/\n+$/, ''))
  return new Slice(doc.content, doc.firstChild!.isTextblock ? 1 : 0, doc.lastChild!.isTextblock ? 1 : 0)
}

/** Whether pasted text is deliberate Markdown rather than plain text that merely contains a `*`. */
export const looksLikeMarkdown = (text: string) =>
  /^ {0,3}(#{1,3} |> |[-*+] |\d{1,9}[.)] )|\*\*[^*\n]+\*\*|__[^_\n]+__|\[[^\]\n]+\]\([^)\s]+\)|`[^`\n]+`|~~[^~\n]+~~/m.test(text)

/** Whether pasted HTML carries no formatting, as when copied from a code editor; its text may then be Markdown. */
export const onlyShowsText = (html: string) => !/<(?:b|strong|i|em|a|u|s|del|ul|ol|li|h[1-6]|blockquote|img|table)\b/i.test(html.replace(/<(?:head|style|meta)\b[\s\S]*?(?:<\/(?:head|style)>|>)/gi, ''))

/** Adapts a pasted slice to the composer's line model: each line break starts a new line and a pasted <p> keeps its blank line. */
export function normalized(slice: Slice): Slice {
  const blocksOf = (fragment: Fragment): Node[] => {
    const out: Node[] = []
    fragment.forEach((node, _, index) => {
      if (node.type === paragraph) {
        // Split at each break; a trailing break only ends the paragraph.
        const lines: Node[][] = [[]]
        node.forEach((child) => (child.type === schema.nodes.hard_break ? lines.push([]) : lines.at(-1)!.push(child)))
        if (lines.length > 1 && !lines.at(-1)!.length) lines.pop()
        out.push(...lines.map((line) => paragraph.create(null, line)))
        if (node.attrs.spaced && index < fragment.childCount - 1) out.push(paragraph.create())
      } else if (node.isTextblock) {
        out.push(node.type.create(node.attrs, node.content.content.filter((child) => child.type !== schema.nodes.hard_break)))
      } else {
        out.push(node.copy(Fragment.from(blocksOf(node.content))))
      }
    })
    return out
  }
  // Inline-only content goes in at the caret, with new lines where it had breaks.
  if (slice.content.firstChild?.isInline) {
    if (!slice.content.content.some((node) => node.type === schema.nodes.hard_break)) return slice
    const lines = blocksOf(Fragment.from(paragraph.create(null, slice.content)))
    return new Slice(Fragment.from(lines), 1, 1)
  }
  // A slice open at the start or end in a text line joins the line at the caret; anything else is inserted whole.
  const content = blocksOf(slice.content)
  return new Slice(Fragment.from(content), slice.openStart && content[0]?.isTextblock ? slice.openStart : 0, slice.openEnd && content.at(-1)?.isTextblock ? slice.openEnd : 0)
}

/** `len` characters at document position `pm` correspond one to one to offset `at` in the Markdown or the text. */
type Anchor = { pm: number; at: number; len: number }

/** A serialized document: the Markdown, the displayed text (what find searches), and anchors mapping positions to each. */
export type Written = { markdown: string; text: string; anchors: Anchor[]; plain: Anchor[] }

// The order marks open in, outermost first; code holds no formatting and is always innermost.
const RANK = ['link', 'strong', 'em', 'strike']
const ranked = (marks: readonly Mark[]) => marks.filter((m) => m.type.name !== 'code').sort((a, b) => RANK.indexOf(a.type.name) - RANK.indexOf(b.type.name))
// A `_` between two of these never formats (snake_case); next to another `_` it can (__init__).
const WORD = /[\p{L}\p{N}]/u
const BARE = new RegExp(`^${BARE_ADDRESS}$`)

type Piece = { node: Node; pm: number; marks: Mark[]; text?: string; code: boolean }
type Style = { em: string; strong: string }
const STYLES: Style[] = [
  { em: '*', strong: '**' },
  { em: '_', strong: '**' },
  { em: '*', strong: '__' },
  { em: '_', strong: '__' },
]
// The style each line was last serialized with; an unchanged line is serialized the same way again.
const styles = new WeakMap<Node, Style>()

/** Splits a line into runs with identical marks. Whitespace at a run's ends is moved outside marks its neighbour lacks ("**this **" wouldn't be bold). */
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

/** Serializes the document to Markdown that parses back to the same document. */
export function serialize(doc: Node): Written {
  let markdown = ''
  let text = ''
  let lines = 0
  const anchors: Anchor[] = []
  const plain: Anchor[] = []
  // Line prefixes of the enclosing blocks: the marker for a block's first line, then for the rest.
  const prefixes: { first: string; rest: string; used: boolean }[] = []

  function startLine() {
    if (lines++) ((markdown += '\n'), (text += '\n'))
    for (const p of prefixes) {
      markdown += p.used ? p.rest : p.first
      p.used = true
    }
  }

  /** Writes `chars` (at document position `pm`), escaping characters that would format; each run between escapes is an anchor. */
  function write(chars: string, pm: number, escape: (i: number) => boolean) {
    let run = { pm, at: markdown.length, len: 0 }
    plain.push({ pm, at: text.length, len: chars.length })
    text += chars
    for (let i = 0; i < chars.length; i++) {
      if (escape(i)) {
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
    const lineStart = markdown.length
    anchors.push({ pm: pos + 1, at: lineStart, len: 0 })
    plain.push({ pm: pos + 1, at: text.length, len: 0 })
    inlines(node, pos + 1)
    // An empty quoted line is just ">" without the trailing space.
    if (markdown.length === lineStart && markdown.endsWith('> ')) markdown = markdown.slice(0, -1)
    anchors.push({ pm: pos + node.nodeSize - 1, at: markdown.length, len: 0 })
  }

  /**
   * Writes a line's runs with their marks, opening and closing marks as rarely as possible. Italic is *so* and bold
   * **so**; if that wouldn't parse back identically (adjacent marks can be ambiguous), the line is rewritten with _so_
   * or __so__, using the first style that round-trips.
   */
  function inlines(node: Node, start: number) {
    const pieces = piecesOf(node, start)
    const formatted = pieces.some((p) => p.marks.some((m) => m.type.name === 'em' || m.type.name === 'strong'))
    const known = styles.get(node)
    const tried = known ? [known] : formatted ? STYLES : [STYLES[0]]
    const lineStart = markdown.length
    const saved = { text: text.length, anchors: anchors.length, plain: plain.length }
    for (const style of tried) {
      markdown = markdown.slice(0, lineStart)
      text = text.slice(0, saved.text)
      anchors.length = saved.anchors
      plain.length = saved.plain
      line(pieces, style)
      if (tried.length === 1 || Fragment.from(inline(markdown.slice(lineStart), true)).eq(node.content)) return void styles.set(node, style)
    }
    // No style round-trips exactly (e.g. a plain-text address, which becomes a link); fall back to the default.
    markdown = markdown.slice(0, lineStart)
    text = text.slice(0, saved.text)
    anchors.length = saved.anchors
    plain.length = saved.plain
    line(pieces, STYLES[0])
    styles.set(node, STYLES[0])
  }

  function line(pieces: Piece[], style: Style) {
    const open: Mark[] = []
    // The token each mark opened with; it is also the closing token.
    const opened = new Map<Mark, string>()
    const lineStart = markdown.length
    const closeTo = (depth: number) => {
      while (open.length > depth) {
        const mark = open.pop()!
        markdown += mark.type.name === 'link' ? `](${markdownHref(mark.attrs.href)})` : opened.get(mark)
      }
    }
    pieces.forEach((piece, i) => {
      const want = piece.marks
      // Keep open the marks still wanted (as many from the outside as possible); marks that last longest open first.
      let keep = 0
      while (keep < open.length && want.some((m) => m.eq(open[keep]))) keep++
      closeTo(keep)
      const toOpen = want
        .filter((m) => !open.some((o) => o.eq(m)))
        .sort((a, b) => endOf(pieces, i, b) - endOf(pieces, i, a) || RANK.indexOf(a.type.name) - RANK.indexOf(b.type.name))
      // A link whose text is its own address is written as the bare address, which is also sent as a link.
      const nextPiece = pieces[i + 1]
      const link = toOpen.length === 1 && toOpen[0].type.name === 'link' ? toOpen[0] : undefined
      const words = piece.text
      const tail = nextPiece ? (nextPiece.text ?? 'x').match(/^[^\s<>"]*/)![0] : ''
      if (link && words && !piece.code && words === link.attrs.href && BARE.test(words) && endOf(pieces, i, link) === i + 1 && /^[.,;:!?)\]']*$/.test(tail)) {
        write(words, piece.pm, () => false)
        return
      }
      for (const mark of toOpen) {
        const name = mark.type.name
        const token = name === 'link' ? '[' : name === 'strong' ? style.strong : name === 'strike' ? '~~' : style.em
        opened.set(mark, token)
        markdown += token
        open.push(mark)
      }
      if (!piece.text) {
        if (piece.node.type.name === 'image') {
          const { src, alt } = piece.node.attrs
          markdown += `![${String(alt).replace(/[[\]]/g, '')}](${markdownHref(src)})`
        } else if (piece.node.type === schema.nodes.hard_break) {
          // Only present in pasted content before `normalized` runs.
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
      // A bare web address is sent as a link whole, so nothing inside it is escaped (the backslashes would end up in the URL).
      const addresses = inLink ? [] : [...chars.matchAll(new RegExp(BARE_ADDRESS, 'g'))].map((m) => [m.index, m.index + m[0].length])
      const inAddress = (at: number) => addresses.some(([start, end]) => at >= start && at < end)
      // Leading spaces form a piece of their own but must not stop list, quote and heading syntax from being escaped.
      const before = markdown.slice(lineStart)
      const leading = /^ *$/.test(before) ? Math.max(lineSyntax(before + chars) - before.length, -1) : -1
      write(chars, piece.pm, (at) => {
        const char = chars[at]
        const prev = at ? chars[at - 1] : markdown.slice(lineStart).slice(-1)
        const next = at + 1 < chars.length ? chars[at + 1] : following
        if (at === leading) return true
        if (inAddress(at)) return false
        if (char === '*'|| char === '`') return true
        if (char === '\\') return /[\\`*_[\]()#+\-.!>~]/.test(next || '\\')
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

/** Index just past the last consecutive piece, starting at `i`, that carries `mark`. */
function endOf(pieces: Piece[], i: number, mark: Mark) {
  let end = i
  while (end < pieces.length && pieces[end].marks.some((m) => m.eq(mark))) end++
  return end
}

/** Plain text as Markdown that renders exactly as written (used when quoting unformatted mail); bare web addresses stay as they are. */
export function plainAsMarkdown(text: string) {
  const runs = (line: string) =>
    line
      .split(new RegExp(`(${BARE_ADDRESS})`))
      .flatMap((run, i) => (!run ? [] : i % 2 ? [schema.text(run, [schema.marks.link.create({ href: run })])] : [schema.text(run)]))
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((line) => paragraph.create(null, runs(line)))
  return serialize(schema.node('doc', null, lines)).markdown
}

/** Offset of the character to escape when a line starts like a list item, quote or heading; -1 if it doesn't. */
function lineSyntax(line: string) {
  const list = line.match(/^( *)([-+]|\d{1,9}[.)])(\s|$)/)
  if (list) return list[1].length + list[2].length - 1
  const other = line.match(/^( {0,3})(>|#{1,3}(?:[ \t]|$))/)
  return other ? other[1].length : -1
}

/** A URL for use inside Markdown `(…)`, percent-encoding whitespace, `)` and `>`. */
const markdownHref = (href: string) => String(href).replace(/[\s)>]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)

/**
 * The Markdown (or text, depending on `anchors`) offset for document position `pm`. At a boundary between two runs
 * (such as the end of bold text) it returns the end of the first, since typed text there takes its marks; with `after`
 * it returns the start of the next, as for the start of a selection.
 */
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

/** The document position for offset `at` in the Markdown or text; the inverse of `toOffset`. */
export function toPosition(anchors: Anchor[], at: number) {
  let last: Anchor | undefined
  for (const a of anchors) {
    if (a.at > at) break
    if (at <= a.at + a.len) return a.pm + at - a.at
    last = a
  }
  return last ? last.pm + last.len : (anchors[0]?.pm ?? 1)
}

/** The displayed text of a Markdown string, which find searches. */
export const textOf = (markdown: string) => serialize(parseMarkdown(markdown)).text
