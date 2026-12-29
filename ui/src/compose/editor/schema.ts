import { DOMParser, Schema, type Node, type TagParseRule } from 'prosemirror-model'
import { alignOf, BOLD, ITALIC, UNDERLINED, type Emphasis } from '../../../../server/text/formatting.ts'
import { linkTarget } from '../../../../server/text/markdown.ts'
import { shownTextColor, textColorIn } from '../../../../server/text/textcolors.ts'

const readFrom = (tag: string, getAttrs: (element: HTMLElement) => Record<string, unknown> | false | null): TagParseRule => ({ tag, getAttrs })

// Pasted pages (Google Docs) express some formatting by inline style instead of tags.
const readEmphasis = ({ tags, property, isShown }: Emphasis) => [
  readFrom(tags.join(', '), (element) => (isShown(element.tagName, element.style.getPropertyValue(property)) ? null : false)),
  { style: property, consuming: false, getAttrs: (value: string) => (isShown('', value) ? null : false) },
]

const alignStyle = (node: Node) => (node.attrs.align ? { style: `text-align:${node.attrs.align}` } : {})

export const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: {
      group: 'block',
      content: 'inline*',
      attrs: { spaced: { default: false }, align: { default: null } },
      parseDOM: [readFrom('p', (p) => ({ spaced: !p.hasAttribute('data-line'), align: alignOf(p) })), { tag: 'pre', preserveWhitespace: true }],
      toDOM: (node) => ['p', { 'data-line': '', ...alignStyle(node) }, 0],
    },
    heading: {
      group: 'block',
      content: 'inline*',
      attrs: { level: { default: 1 }, align: { default: null } },
      defining: true,
      parseDOM: [1, 2, 3, 4, 5, 6].map((n) => readFrom(`h${n}`, (h) => ({ level: Math.min(n, 3), align: alignOf(h) }))),
      toDOM: (node) => [`h${node.attrs.level}`, alignStyle(node), 0],
    },
    blockquote: { group: 'block', content: 'block+', defining: true, parseDOM: [{ tag: 'blockquote' }], toDOM: () => ['blockquote', 0] },
    bullet_list: { group: 'block', content: 'list_item+', parseDOM: [{ tag: 'ul' }], toDOM: () => ['ul', 0] },
    ordered_list: {
      group: 'block',
      content: 'list_item+',
      attrs: { order: { default: 1 } },
      parseDOM: [readFrom('ol', (ol) => ({ order: Number(ol.getAttribute('start') ?? 1) || 1 }))],
      toDOM: (node) => ['ol', node.attrs.order === 1 ? {} : { start: node.attrs.order }, 0],
    },
    list_item: { content: 'paragraph block*', defining: true, parseDOM: [{ tag: 'li' }], toDOM: () => ['li', 0] },
    table: {
      group: 'block',
      content: 'table_row+',
      tableRole: 'table',
      isolating: true,
      attrs: { header: { default: false } },
      parseDOM: [readFrom('table', (table) => ({ header: table.hasAttribute('data-header') }))],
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
    hard_break: { inline: true, group: 'inline', selectable: false, linebreakReplacement: true, parseDOM: [{ tag: 'br' }], toDOM: () => ['br'] },
    image: {
      inline: true,
      group: 'inline',
      draggable: true,
      attrs: { src: {}, alt: { default: '' } },
      parseDOM: [
        readFrom('img[src]', (img) => {
          const src = img.getAttribute('src') ?? ''
          return /^(?:https?|cid):/i.test(src) && { src, alt: img.getAttribute('alt') ?? '' }
        }),
      ],
      toDOM: (node) => ['img', { src: node.attrs.src, alt: node.attrs.alt }],
    },
  },
  marks: {
    link: {
      attrs: { href: {} },
      inclusive: false,
      excludes: 'link underline',
      parseDOM: [
        readFrom('a[href]', (a) => {
          const href = a.getAttribute('href')!.trim()
          return linkTarget(href) === href && { href }
        }),
      ],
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
    underline: { parseDOM: readEmphasis(UNDERLINED), toDOM: () => ['u', 0] },
    strong: { parseDOM: readEmphasis(BOLD), toDOM: () => ['strong', 0] },
    em: { parseDOM: readEmphasis(ITALIC), toDOM: () => ['em', 0] },
    strike: {
      parseDOM: [{ tag: 's, del, strike' }, { style: 'text-decoration', getAttrs: (value) => (value.includes('line-through') ? null : false) }],
      toDOM: () => ['s', 0],
    },
    code: { parseDOM: [{ tag: 'code, tt' }], toDOM: () => ['code', 0] },
  },
})

export const parser = DOMParser.fromSchema(schema)
