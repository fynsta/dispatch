import { Fragment, Slice, type Node, type NodeType } from 'prosemirror-model'
import { markdownBlocks, type Line, type MarkdownBlock } from '../../../../server/text/markdown.ts'
import { inlineToHtml } from '../../../../server/text/markdownToHtml.ts'
import { parser, schema } from './schema'
import { roomAt, tableOf } from './tables'

const { doc, paragraph, heading, blockquote, bullet_list, ordered_list, list_item } = schema.nodes

// Browsers repair crossed tags inconsistently.
function isWellNested(html: string) {
  const open: string[] = []
  for (const [, closing, tag] of html.matchAll(/<(\/?)(strong|em|s|u|span|code|a)\b/g)) {
    if (!closing) open.push(tag)
    else if (open.pop() !== tag) return false
  }
  return !open.length
}

// A picture in the window's own document loads as soon as it is parsed.
const unshown = document.implementation.createHTMLDocument()

function inlineOf(html: string) {
  const container = unshown.createElement('div')
  container.innerHTML = html
  return parser.parse(container, { topNode: paragraph.create(), preserveWhitespace: 'full' }).content
}

const parseInline = (markdown: string) => (markdown ? inlineOf(inlineToHtml(markdown)) : Fragment.empty)

export function readsAs(markdown: string, content: Fragment) {
  const html = inlineToHtml(markdown)
  return isWellNested(html) && inlineOf(html).eq(content)
}

const withRoom = (parent: NodeType, blocks: Node[]) => roomAt(parent, blocks).reduceRight((roomy, i) => roomy.toSpliced(i, 0, paragraph.create()), blocks)

const paragraphOf = ({ text, align }: Line) => paragraph.create({ align }, parseInline(text))

function itemOf(blocks: MarkdownBlock[]) {
  const inside = withRoom(list_item, blocks.map(nodeOf))
  return list_item.create(null, inside[0]?.type === paragraph ? inside : [paragraph.create(), ...inside])
}

function nodeOf(block: MarkdownBlock): Node {
  if (block.kind === 'quote') return blockquote.create(null, withRoom(blockquote, block.blocks.map(nodeOf)))
  if (block.kind === 'table') return tableOf(block.header, block.rows.map((row) => row.map((cell) => cell.map(paragraphOf))))
  if (block.kind === 'heading') return heading.create({ level: block.level, align: block.align }, parseInline(block.text))
  if (block.kind === 'line') return paragraphOf(block)
  return block.ordered ? ordered_list.create({ order: block.start }, block.items.map(itemOf)) : bullet_list.create(null, block.items.map(itemOf))
}

export const parseMarkdown = (markdown: string): Node => doc.create(null, withRoom(doc, markdownBlocks(markdown).map(nodeOf)))

export function sliceOfMarkdown(markdown: string): Slice {
  const content = Fragment.from(markdownBlocks(markdown.replace(/\n+$/, '')).map(nodeOf))
  return new Slice(content, content.firstChild!.isTextblock ? 1 : 0, content.lastChild!.isTextblock ? 1 : 0)
}
