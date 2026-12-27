import { convert } from 'html-to-text'
import { parseHtmlFragment, type Formatter } from './html.ts'
import { alignOf, isBold, isItalic, isUnderlined, styleOf } from './formatting.ts'
import { asLine, gridOf, hasHeader } from './tables.ts'
import { alignTag, closing, colorTag, tableMarkdown } from '../mail/markdown.ts'
import { TEXT_COLORS, textColorIn } from '../mail/textcolors.ts'

const MARK_OPENS = ''
const MARK_CLOSES = ''
const MARK_ENDS = ''
const BULLET = ''
const MARKUP = ''

export function htmlToMarkdown(html: string | null | undefined): string {
  const { body } = parseHtmlFragment(html ?? '')
  alignmentAsTags(body)
  tablesAsMarkdown(body)
  emphasisAsTags(body)
  return withMarksPlaced(convert(body.innerHTML, { wordwrap: false, selectors: MARKDOWN_SELECTORS, formatters: MARKDOWN_FORMATTERS }))
}

const BORDERED = /(?:^|;)\s*border\s*:(?!\s*(?:0(?![.\d])|none|medium none))/i
const showsAsTable = (table: Element) =>
  Boolean(table.querySelector('th')) || Number(table.getAttribute('border')) > 0 || [table, ...table.querySelectorAll('td')].some((e) => BORDERED.test(e.getAttribute('style') ?? ''))

function tablesAsMarkdown(body: Element) {
  for (const table of body.querySelectorAll('table')) {
    const grid = showsAsTable(table) && gridOf(table)
    if (!grid) continue
    const rows = grid.map((row) => row.map((cell) => htmlToMarkdown(cell.innerHTML).split(/\n+/)))
    const written = table.ownerDocument.createElement('pre')
    written.textContent = tableMarkdown(rows, hasHeader(grid)).replace(/^/gm, MARKUP)
    table.replaceWith(...[...table.querySelectorAll('caption')].map(asLine), written)
  }
}

export function notesToMarkdown(notes: string) {
  const at = notes.search(/^-::~/m)
  const [html, text] = at < 0 ? [notes, ''] : [notes.slice(0, at), notes.slice(at)]
  const { body } = parseHtmlFragment(html)
  if (!body.querySelector('br, p, div, span, b, i, u, strong, em, a, ul, ol, li, table')) return notes
  for (const picture of body.querySelectorAll('img')) picture.remove()
  return [htmlToMarkdown(body.innerHTML), text].filter(Boolean).join('\n\n')
}

const EMPHASIS = [
  { tags: /^(b|strong)$/i, shows: isBold, property: 'font-weight', tag: 'b' },
  { tags: /^(i|em)$/i, shows: isItalic, property: 'font-style', tag: 'i' },
  { tags: /^u$/i, shows: isUnderlined, property: 'text-decoration', tag: 'u' },
]

function wrapInside(element: Element, tag: string, attributes: Record<string, string> = {}) {
  const mark = element.ownerDocument.createElement(tag)
  for (const [name, value] of Object.entries(attributes)) mark.setAttribute(name, value)
  mark.append(...element.childNodes)
  element.append(mark)
}

const BLOCKS = 'p, div, h1, h2, h3, h4, h5, h6, td, th'

function alignmentAsTags(body: Element) {
  for (const element of body.querySelectorAll(BLOCKS)) {
    const to = alignOf(element)
    if (to && !element.querySelector(`${BLOCKS}, ul, ol, table, blockquote`)) wrapInside(element, 'aligned', { to })
  }
}

function emphasisAsTags(body: Element) {
  for (const element of [...body.querySelectorAll('*')]) {
    const color = textColorIn(styleOf(element, 'color'))
    if (color) wrapInside(element, 'font', { color })
    for (const { tags, shows, property, tag } of EMPHASIS) {
      const shown = shows(element.tagName, styleOf(element, property))
      if (tags.test(element.tagName) && !shown) {
        element.replaceWith(...element.childNodes)
        break
      }
      if (!tags.test(element.tagName) && shown) wrapInside(element, tag)
    }
  }
}

const markedBy = (mark: string, ...tags: string[]) => tags.map((selector) => ({ selector, format: 'markdownMark', options: { mark } }))

const MARKDOWN_SELECTORS = [
  { selector: 'a', format: 'markdownLink' },
  { selector: 'img', format: 'markdownImage' },
  ...markedBy('**', 'b', 'strong'),
  ...markedBy('*', 'i', 'em'),
  ...markedBy('~~', 's', 'del', 'strike'),
  ...markedBy('<u>', 'u'),
  ...TEXT_COLORS.flatMap(({ id }) => markedBy(colorTag(id), `font[color="${id}"]`)),
  ...(['center', 'right'] as const).flatMap((to) => markedBy(alignTag(to), `aligned[to="${to}"]`)),
  ...markedBy('`', 'code', 'tt'),
  ...[1, 2, 3, 4, 5, 6].map((level) => ({ selector: `h${level}`, format: 'markdownBlock', options: { prefix: `${'#'.repeat(Math.min(level, 3))} ` } })),
  { selector: 'blockquote', format: 'markdownQuote' },
  { selector: 'ol', format: 'markdownNumbered' },
  { selector: 'ul', options: { itemPrefix: BULLET } },
]

const MARKDOWN_FORMATTERS: Record<string, Formatter> = {
  markdownLink: (element, walk, builder) => {
    const href = element.attribs.href ?? ''
    const text = element.children.map(textOf).join('').trim()
    if (!/^(?:https?|mailto):/i.test(href) || !text) return walk(element.children, builder)
    const kept = href.replace(/[\s()<>]/g, (c: string) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)
    builder.addInline(text === href || `mailto:${text}` === href ? text : `[${text}](${kept})`)
  },
  markdownImage: (element, walk, builder) => {
    if (/^https?:/i.test(element.attribs.src ?? '')) builder.addInline(`![${element.attribs.alt ?? ''}](${element.attribs.src})`)
  },
  markdownMark: (element, walk, builder, { mark }) => {
    builder.addInline(`${MARK_OPENS}${mark}${MARK_ENDS}`, { noWordTransform: true })
    walk(element.children, builder)
    builder.addInline(`${MARK_CLOSES}${mark}${MARK_ENDS}`, { noWordTransform: true })
  },
  markdownBlock: (element, walk, builder, { prefix }) => {
    builder.openBlock({ leadingLineBreaks: 2 })
    builder.addInline(`${MARKUP}${prefix}`, { noWordTransform: true })
    walk(element.children, builder)
    builder.closeBlock({ trailingLineBreaks: 2 })
  },
  markdownQuote: (element, walk, builder) => {
    builder.openBlock({ leadingLineBreaks: 2, reservedLineLength: 2 })
    walk(element.children, builder)
    builder.closeBlock({ trailingLineBreaks: 2, blockTransform: (text: string) => text.replace(/^\n+|\n+$/g, '').replace(/^/gm, `${MARKUP}> `) })
  },
  markdownNumbered: (element, walk, builder) => {
    let n = Number(element.attribs.start) || 1
    builder.openBlock({ leadingLineBreaks: 2 })
    for (const item of element.children.filter((child: any) => child.name === 'li')) {
      builder.openBlock({ leadingLineBreaks: 1 })
      builder.addInline(`${MARKUP}${n++}. `, { noWordTransform: true })
      walk(item.children, builder)
      builder.closeBlock({ trailingLineBreaks: 1 })
    }
    builder.closeBlock({ trailingLineBreaks: 2 })
  },
}

const textOf = (node: any): string => (node.type === 'text' ? node.data : (node.children ?? []).map(textOf).join(''))

const MARK = `([^${MARK_ENDS}]+)${MARK_ENDS}`
const MARKED = new RegExp(`${MARK_OPENS}${MARK}(\\s*)([\\s\\S]*?)(\\s*)${MARK_CLOSES}\\1${MARK_ENDS}`, 'g')
const LEFT_OPEN = new RegExp(`${MARK_OPENS}${MARK}`, 'g')
const LEFT_CLOSED = new RegExp(`${MARK_CLOSES}${MARK}`, 'g')

const placed = (mark: string, inside: string) => (mark.startsWith('<div') ? inside.replace(/^.+$/gm, `${mark}$&</div>`) : `${mark}${inside}${closing(mark)}`)

const withMarksPlaced = (converted: string) =>
  converted
    .replace(MARKED, (_, mark, lead, inside, trail) => (inside ? `${lead}${placed(mark, inside)}${trail}` : `${lead}${trail}`))
    .replace(LEFT_OPEN, '$1')
    .replace(LEFT_CLOSED, (_, mark) => closing(mark))
    .replace(/^( {0,3})(?=>|\||#{1,3}[ \t]|[-+*](?:\s|$))/gm, '$1\\')
    .replace(/^( *\d{1,9})(?=[.)](?:\s|$))/gm, '$1\\')
    .replaceAll(BULLET, '- ')
    .replaceAll(MARKUP, '')
    .trim()
