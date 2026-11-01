/*
 * The composer's text, formatted as it is written. A message is kept and sent as Markdown (server/mail/markdown.ts turns it
 * into the HTML that goes out); the editor shows it as what it becomes, with no marks to see. This is the document it
 * edits, and the way between it and the Markdown, both ways, with where each position in one is in the other.
 *
 * One line of Markdown is one block: a blank line is an empty paragraph, so what goes out keeps the lines it was written
 * with, and a draft read back is as it was left.
 */
import { DOMParser as Parser, Fragment, Schema, Slice, type Mark, type Node } from 'prosemirror-model'
import { BARE_ADDRESS, inline as inlineHtml } from '../../../server/mail/markdown.ts'

/** A change to the Markdown: `from`–`to` becomes `insert`, then `select` is selected, in the Markdown that results. */
export type Edit = { from: number; to: number; insert: string; select: [number, number] }

// What is formatted in a pasted page, where it says so by its style rather than its tags, as Google Docs does.
const styled = (property: string, test: (value: string) => boolean) => ({ style: property, getAttrs: (value: string) => (test(value) ? null : false) })
const bold = (value: string) => /^(bold|bolder|[6-9]00)$/.test(value)

export const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    // `spaced`: a pasted <p>, which a blank line follows once it is in (see `normalized`); not one of the composer's own
    // lines (`data-line`), copied from it, whose blank lines come with them.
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
    // Only pasted: what follows it goes on a line of its own (see `normalized`).
    hard_break: { inline: true, group: 'inline', selectable: false, parseDOM: [{ tag: 'br' }], toDOM: () => ['br'] },
    // Images in the text, attached (cid:) or on the web.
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
        // Google Docs wraps all it copies in a <b> that is not bold.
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

// As server/mail/markdown.ts reads them.
const LIST_ITEM = /^( *)([-*+]|\d{1,9}[.)])\s+/
const QUOTED = /^ {0,3}>/
const HEADING = /^ {0,3}(#{1,3})[ \t]+(.*?)[ \t]*$/

/** Whether the tags in HTML close in the order they opened, as browsers would otherwise put right each their own way. */
function wellNested(html: string) {
  const open: string[] = []
  for (const [, closing, tag] of html.matchAll(/<(\/?)(strong|em|s|code|a)\b/g)) {
    if (!closing) open.push(tag)
    else if (open.pop() !== tag) return false
  }
  return !open.length
}

/** A line's text, formatted as it goes out; with `strict`, nothing if what goes out has its tags crossed. */
function inline(text: string, strict = false): Node[] {
  if (!text) return []
  const html = document.createElement('div')
  const written = inlineHtml(text)
  if (strict && !wellNested(written)) return []
  html.innerHTML = written
  const line = parser.parse(html, { topNode: paragraph.create(), preserveWhitespace: 'full' })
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

/** The Markdown as the editor's document. */
export function parseMarkdown(markdown: string): Node {
  const content = blocks((markdown ?? '').replace(/\r\n?/g, '\n').split('\n'))
  return schema.node('doc', null, content.length ? content : [paragraph.create()])
}

/** Markdown pasted or dropped: what it formats, to go in where the caret is. */
export function sliceOfMarkdown(markdown: string): Slice {
  const doc = parseMarkdown(markdown.replace(/\n+$/, ''))
  return new Slice(doc.content, doc.firstChild!.isTextblock ? 1 : 0, doc.lastChild!.isTextblock ? 1 : 0)
}

/** Whether pasted text is Markdown, written to be formatted, rather than text that happens to have a star in it. */
export const looksLikeMarkdown = (text: string) =>
  /^ {0,3}(#{1,3} |> |[-*+] |\d{1,9}[.)] )|\*\*[^*\n]+\*\*|__[^_\n]+__|\[[^\]\n]+\]\([^)\s]+\)|`[^`\n]+`|~~[^~\n]+~~/m.test(text)

/**
 * Whether pasted HTML only shows text, as a code editor's copy does (VS Code's, of a Markdown file), with nothing it
 * formats: its text, if Markdown, is what was meant.
 */
export const onlyShowsText = (html: string) => !/<(?:b|strong|i|em|a|u|s|del|ul|ol|li|h[1-6]|blockquote|img|table)\b/i.test(html.replace(/<(?:head|style|meta)\b[\s\S]*?(?:<\/(?:head|style)>|>)/gi, ''))

/**
 * What was pasted, made to read as it will go out: a line break starts a line of its own, and a paragraph that came as
 * one (<p>) keeps the blank line after it.
 */
export function normalized(slice: Slice): Slice {
  const blocksOf = (fragment: Fragment): Node[] => {
    const out: Node[] = []
    fragment.forEach((node, _, index) => {
      if (node.type === paragraph) {
        // Lines, split at each break; a break that ends a paragraph only ends it, as it shows.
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
  // Text alone, with no lines around it, goes in where the caret is, as lines of their own where it had breaks.
  if (slice.content.firstChild?.isInline) {
    if (!slice.content.content.some((node) => node.type === schema.nodes.hard_break)) return slice
    const lines = blocksOf(Fragment.from(paragraph.create(null, slice.content)))
    return new Slice(Fragment.from(lines), 1, 1)
  }
  // Where it starts or ends inside a line, the line goes on where the caret is; anything else goes in whole.
  const content = blocksOf(slice.content)
  return new Slice(Fragment.from(content), slice.openStart && content[0]?.isTextblock ? slice.openStart : 0, slice.openEnd && content.at(-1)?.isTextblock ? slice.openEnd : 0)
}

/** Where `len` characters at `pm` in the document are, one for one, at `at` in the Markdown or the text. */
type Anchor = { pm: number; at: number; len: number }

/** The document as Markdown, and as the text it shows, which find looks in; with where each position is in both. */
export type Written = { markdown: string; text: string; anchors: Anchor[]; plain: Anchor[] }

// The order marks open in, outermost first; code, which holds nothing formatted, is always innermost.
const RANK = ['link', 'strong', 'em', 'strike']
const ranked = (marks: readonly Mark[]) => marks.filter((m) => m.type.name !== 'code').sort((a, b) => RANK.indexOf(a.type.name) - RANK.indexOf(b.type.name))
// Between two of these a _ never formats, as in snake_case; beside another _ it can, as in __init__.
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
// How each line was last written, which a line not changed since is written the same way again.
const styles = new WeakMap<Node, Style>()

/** A line's text in runs that each have the same marks; space at either end of a run goes outside the marks the run beside it doesn't share, as **this ** wouldn't be bold. */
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

/** The document as Markdown that reads back as it is. */
export function serialize(doc: Node): Written {
  let markdown = ''
  let text = ''
  let lines = 0
  const anchors: Anchor[] = []
  const plain: Anchor[] = []
  // What each block around the line puts before it: its first line's mark, then the rest's.
  const prefixes: { first: string; rest: string; used: boolean }[] = []

  function startLine() {
    if (lines++) ((markdown += '\n'), (text += '\n'))
    for (const p of prefixes) {
      markdown += p.used ? p.rest : p.first
      p.used = true
    }
  }

  /** `chars` written at `pm`, escaped where they would format; each run of them between escapes is an anchor. */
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
    // An empty line in a quote is its mark alone.
    if (markdown.length === lineStart && markdown.endsWith('> ')) markdown = markdown.slice(0, -1)
    anchors.push({ pm: pos + node.nodeSize - 1, at: markdown.length, len: 0 })
  }

  /**
   * A line's text: each run of it with its marks, opened and closed around it as little as they can be. Italic is *so*
   * and bold **so**, as most write them; where that would read back otherwise, as beside each other they can, the line
   * is written again with _so_ or __so__, the first way that reads back as it is.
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
    // None reads back quite as it is, as an address in plain text, which goes out as a link: the usual way, then.
    markdown = markdown.slice(0, lineStart)
    text = text.slice(0, saved.text)
    anchors.length = saved.anchors
    plain.length = saved.plain
    line(pieces, STYLES[0])
    styles.set(node, STYLES[0])
  }

  function line(pieces: Piece[], style: Style) {
    const open: Mark[] = []
    // The mark each opened with, which closes it too.
    const opened = new Map<Mark, string>()
    const lineStart = markdown.length
    const closeTo = (depth: number) => {
      while (open.length > depth) {
        const mark = open.pop()!
        markdown += mark.type.name === 'link' ? `](${hrefOf(mark.attrs.href)})` : opened.get(mark)
      }
    }
    pieces.forEach((piece, i) => {
      const want = piece.marks
      // Marks still wanted stay open, as far in as all of them are; those that last longest open first.
      let keep = 0
      while (keep < open.length && want.some((m) => m.eq(open[keep]))) keep++
      closeTo(keep)
      const toOpen = want
        .filter((m) => !open.some((o) => o.eq(m)))
        .sort((a, b) => endOf(pieces, i, b) - endOf(pieces, i, a) || RANK.indexOf(a.type.name) - RANK.indexOf(b.type.name))
      // A link whose words are its address goes as the address alone, which reads the same and goes out as a link.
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
          markdown += `![${String(alt).replace(/[[\]]/g, '')}](${hrefOf(src)})`
        } else if (piece.node.type === schema.nodes.hard_break) {
          // Only in what was pasted, before it is put right: a line of its own.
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
      // A web address in plain text goes out as a link whole, whatever is in it: nothing in it is escaped, which would stay in its address.
      const addresses = inLink ? [] : [...chars.matchAll(new RegExp(BARE_ADDRESS, 'g'))].map((m) => [m.index, m.index + m[0].length])
      const inAddress = (at: number) => addresses.some(([start, end]) => at >= start && at < end)
      // Spaces before it, which are a piece of their own, don't make a list, quote or heading of a line any less.
      const before = markdown.slice(lineStart)
      const leading = /^ *$/.test(before) ? Math.max(lineSyntax(before + chars) - before.length, -1) : -1
      write(chars, piece.pm, (at) => {
        const c = chars[at]
        const prev = at ? chars[at - 1] : markdown.slice(lineStart).slice(-1)
        const next = at + 1 < chars.length ? chars[at + 1] : following
        if (at === leading) return true
        if (inAddress(at)) return false
        if (c === '*'|| c === '`') return true
        if (c === '\\') return /[\\`*_[\]()#+\-.!>~]/.test(next || '\\')
        if (c === '~') return prev === '~' || next === '~'
        if (c === '_') return !WORD.test(prev || ' ') || !WORD.test(next || ' ')
        if (c === ']') return inLink || next === '('
        if (c === '[') return inLink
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

/** The piece after the last that carries `mark` from piece `i` on. */
function endOf(pieces: Piece[], i: number, mark: Mark) {
  let end = i
  while (end < pieces.length && pieces[end].marks.some((m) => m.eq(mark))) end++
  return end
}

/**
 * Plain text as Markdown that shows it as written, as a reply quotes mail that came without formatting: nothing in it
 * formats, and its web addresses, which go out as links anyway, stay as they are.
 */
export function plainAsMarkdown(text: string) {
  const runs = (line: string) =>
    line
      .split(new RegExp(`(${BARE_ADDRESS})`))
      .flatMap((run, i) => (!run ? [] : i % 2 ? [schema.text(run, [schema.marks.link.create({ href: run })])] : [schema.text(run)]))
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((line) => paragraph.create(null, runs(line)))
  return serialize(schema.node('doc', null, lines)).markdown
}

/** Where a line's text starts with what Markdown would read as a list, quote or heading: the character to escape. */
function lineSyntax(line: string) {
  const list = line.match(/^( *)([-+]|\d{1,9}[.)])(\s|$)/)
  if (list) return list[1].length + list[2].length - 1
  const other = line.match(/^( {0,3})(>|#{1,3}(?:[ \t]|$))/)
  return other ? other[1].length : -1
}

/** An address as Markdown keeps it in (…): nothing in it that would end it early. */
const hrefOf = (href: string) => String(href).replace(/[\s)>]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)

/**
 * Where `pm` in the document is in the Markdown, or the text (`anchors` the one or the other). Where a run of text ends and
 * the next starts, as at the end of something bold, it is at the end of the first, as what is typed there takes its
 * marks; `after`, at the start of the next, as where a selection of it starts.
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

/** Where `at` in the Markdown, or the text, is in the document. */
export function toPosition(anchors: Anchor[], at: number) {
  let last: Anchor | undefined
  for (const a of anchors) {
    if (a.at > at) break
    if (at <= a.at + a.len) return a.pm + at - a.at
    last = a
  }
  return last ? last.pm + last.len : (anchors[0]?.pm ?? 1)
}

/** The text Markdown shows, as find looks in it. */
export const textOf = (markdown: string) => serialize(parseMarkdown(markdown)).text
