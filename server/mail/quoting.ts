import { LANGUAGES, languagesOf, wordsFor } from '../text/languages.ts'
import { isAddress } from '../text/addresses.ts'
import { forwardSubject } from './subjects.ts'

const QUOTE_CLASSES = ['gmail_quote_container', 'gmail_quote', 'moz-cite-prefix', 'yahoo_quoted']
const QUOTE_IDS = ['appendonsend', 'divRplyFwdMsg']
const TO_THE_END = QUOTE_IDS.map((id) => `#${id}`).join(', ')
export const QUOTES = [...QUOTE_CLASSES.map((name) => `.${name}`), TO_THE_END, 'blockquote[type="cite"]'].join(', ')
const LONGEST_ATTRIBUTION = 300

export const RULE_LINE = /^-{3,}.*-{3,}$|^_{10,}$/
const FIELD = /^[^:：\n]{1,30}[:：]\s*\S/
const LABEL = /^[^:：\n]{1,30}[:：]/
const BLOCK = /^(?:address|article|aside|blockquote|center|dd|div|dl|dt|figure|footer|h[1-6]|header|hr|li|ol|p|pre|section|table|tbody|thead|tfoot|tr|ul)$/
const NOT_SHOWN = /^(?:script|style|head|title)$/
const HEADER_LINES = 4

export function headerAt(lines: string[], i: number, languages: string[] = LANGUAGES): boolean {
  const [line, next = ''] = [lines[i].trim(), lines[i + 1]?.trim()]
  const fields = lines.slice(i, i + HEADER_LINES).map((field) => field.trim())
  const hasAddress = line.split(/[\s<>()[\]"',;:：]+/).some(isAddress)
  const labelled = fields.length === HEADER_LINES && hasAddress && fields.every((field) => FIELD.test(field)) && /\d/.test(next)
  const [from, sent] = [wordsFor('from', languages), wordsFor('sent', languages)]
  return labelled || (from.test(line) && sent.test(next)) || (sent.test(line) && from.test(next))
}

export type Line = { text: string; first: Node | null; last: Node | null }

export function linesWithNodes(root: Element, most = Infinity): Line[] {
  const lines: Line[] = []
  let line: Line = { text: '', first: null, last: null }
  let shown = 0
  const end = (always = false) => {
    const blank = !line.text.trim()
    if (!always && blank) return
    lines.push(line)
    if (!blank) shown++
    line = { text: '', first: null, last: null }
  }
  const walk = (node: Node): boolean => {
    for (const child of node.childNodes) {
      const tag = (child as Element).localName
      if (child.nodeType === 3) {
        line.text += (child.nodeValue as string).replace(/\s+/g, ' ')
        if (line.text.trim()) line.first ??= child
        line.last = child
      } else if (child.nodeType !== 1 || NOT_SHOWN.test(tag)) continue
      else if (tag === 'br') {
        line.last = child
        end(true)
      } else {
        const block = BLOCK.test(tag)
        if (block) end()
        if (walk(child)) return true
        if (block) end()
      }
      if (shown >= most) return true
    }
    return false
  }
  walk(root)
  end()
  return lines
}

const linesOf = (element: Element, most: number) =>
  linesWithNodes(element, most)
    .map((l) => l.text.trim())
    .filter(Boolean)
    .slice(0, most)

export function outermost(node: Node, root: Element): ChildNode {
  const textBefore = (n: Node) => {
    for (let sibling = n.previousSibling; sibling; sibling = sibling.previousSibling) if (sibling.textContent?.trim()) return true
    return false
  }
  while (node.parentNode && node.parentNode !== root && !textBefore(node)) node = node.parentNode
  return node as ChildNode
}

const isOriginalLine = (line: string, languages: string[]) => {
  const words = line.match(wordsFor('original', languages))
  return Boolean(words) && (/^-{3,}/.test(line) || words![0] === line)
}

function headerBlock(element: Element): boolean {
  return LABEL.test(linesOf(element, 1)[0] ?? '') && headerAt(linesOf(element, HEADER_LINES), 0, LANGUAGES)
}

export const runsToEnd = (quote: Element): boolean => quote.matches(TO_THE_END) || headerBlock(quote)

const isAttribution = (element: Element): boolean => {
  const text = element.textContent?.trim() ?? ''
  return (
    text.length > 0 &&
    text.length <= LONGEST_ATTRIBUTION &&
    /[:：]\s*$/.test(text) &&
    !element.querySelector('img, table')
  )
}

export function quoteIn(root: Document | Element): Element | null {
  return (
    [...((root as Document).body ?? root).querySelectorAll(`${QUOTES}, div, p, blockquote`)].find(
      (element) => element.matches(QUOTES) || headerBlock(element),
    ) ?? null
  )
}

const isElement = (node: Node): node is Element => node.nodeType === 1

export function isBlank(node: Node): boolean {
  if (node.nodeType === 3) return !node.nodeValue?.trim()
  if (!isElement(node)) return true
  return node.matches('br, hr') || (!node.textContent?.trim() && !node.matches('img, table') && !node.querySelector('img, table'))
}

const hasContent = (node: Node) =>
  Boolean(node.textContent?.trim()) || (isElement(node) && Boolean(node.matches('img') || node.querySelector('img')))

export function quoteStart(document: Document, subject = '', attached = false): ChildNode | null {
  if (forwardSubject(subject)) return null
  const quote = quoteIn(document)
  const start = quote ? markedQuoteStart(document, quote) : unmarkedQuoteStart(document)
  if (!start || insideMessage(start, document.body)) return null
  return attached || saysBefore(start, document.body) ? start : null
}

function saysBefore(node: Node, root: Element): boolean {
  return hasContentBeside(node, root, 'previousSibling')
}

function insideMessage(start: Node, root: Element): boolean {
  const container = outermost(start, root).parentNode
  return container !== null && hasContentBeside(container, root, 'nextSibling')
}

function hasContentBeside(node: Node, root: Element, side: 'previousSibling' | 'nextSibling'): boolean {
  for (let at: Node | null = node; at && at !== root; at = at.parentNode)
    for (let sibling = at[side]; sibling; sibling = sibling[side]) if (hasContent(sibling)) return true
  return false
}

function unmarkedQuoteStart(document: Document): ChildNode | null {
  const lines = linesWithNodes(document.body)
  const texts = lines.map((line) => line.text.trim())
  const at = quoteLineIn(texts, languagesOf({ text: texts.join('\n') }))
  const first = at < 0 ? null : lines[at].first
  return first && outermost(first, document.body)
}

export function quoteBeginning(quote: Element): Element {
  const before = quote.previousElementSibling
  if (!before) return quote
  const belongs = runsToEnd(quote) ? before.matches('hr, #appendonsend') || isOriginalLine(before.textContent?.trim() ?? '', LANGUAGES) : isAttribution(before)
  return belongs ? before : quote
}

export function cutFrom(document: Document, start: ChildNode): ChildNode[] {
  const removed: ChildNode[] = []
  for (
    let from: ChildNode | null = start, parent: ParentNode | null = start.parentNode;
    parent;
    from = parent.nextSibling, parent = parent === document.body ? null : parent.parentNode
  ) {
    for (let node = from; node;) {
      const next = node.nextSibling
      removed.push(node)
      node.remove()
      node = next
    }
  }
  return removed
}

function markedQuoteStart(document: Document, quote: Element): Element | null {
  if (forwardedStart(linesOf(quote, HEADER_LINES).join('\n').slice(0, LONGEST_ATTRIBUTION)) >= 0) return null
  const toEnd = runsToEnd(quote)
  const start = quoteBeginning(quote)
  if (forwardedStart(linesWithNodes(start).map((l) => l.text).join('\n')) >= 0) return null
  for (let node: Node | null = start; node && node !== document.body; node = node.parentNode)
    for (let sibling = node.previousSibling; sibling; sibling = sibling.previousSibling)
      if (isElement(sibling) && (sibling.matches(QUOTES) || sibling.querySelector(QUOTES))) return null
  if (!toEnd)
    for (let node: Node | null = quote; node && node !== document.body; node = node.parentNode) {
      // iPhone Mail puts the attribution and the quoted message in separate sibling blockquotes.
      for (let sibling = node.nextSibling; sibling; sibling = sibling.nextSibling)
        if (hasContent(sibling) && !(isElement(sibling) && sibling.matches(QUOTES))) return null
    }
  return start
}

export function trimQuoteDocument(document: Document, subject = '', attached = false): boolean {
  const start = quoteStart(document, subject, attached)
  if (!start) return false
  cutFrom(document, start)
  return true
}

export function forwardedStart(text: string, languages: string[] = languagesOf({ text })): number {
  const pattern = wordsFor('forward', languages)
  let at = 0
  for (const line of text.split('\n')) {
    const plain = line.replace(/^[\s>\-]+|[\s\-:：]+$/g, '')
    const match = plain.match(pattern)
    if (match && match.index === 0 && match[0].length === plain.length) return at
    at += line.length + 1
  }
  return -1
}

export function quotedStart(text: string, languages: string[] = languagesOf({ text })): number {
  const lines = text.split('\n')
  const forwarded = forwardedStart(text, languages)
  let at = 0
  for (let i = 0; i < lines.length && (forwarded < 0 || at < forwarded); i++) {
    const line = lines[i].trim()
    const original = isOriginalLine(line, languages)
    const ruled =
      /^_{10,}$/.test(line) && wordsFor('from', languages).test(lines.slice(i + 1).find((l) => l.trim()) ?? '')
    if (headerAt(lines, i, languages) || original || ruled || wordsFor('reply', languages).test(line)) return at
    at += lines[i].length + 1
  }
  return -1
}

export type Split = { own: string; quote: string }

export function splitTextQuote(text: string, subject = '', attached = false): Split | null {
  if (forwardSubject(subject)) return null
  const lines = text.replace(/\s+$/, '').split(/\r?\n/)
  const start = quoteLineIn(lines, languagesOf({ text, subject }))
  if (start < 0) return null
  const own = lines.slice(0, start).join('\n').replace(/\s+$/, '')
  return own || attached ? { own, quote: lines.slice(start).join('\n') } : null
}

function quoteLineIn(lines: string[], languages: string[]): number {
  while (lines.length && !lines.at(-1)!.trim()) lines = lines.slice(0, -1)
  const at = quotedStart(lines.join('\n'), languages)
  let start = at < 0 ? -1 : lines.join('\n').slice(0, at).split('\n').length - 1
  if (start < 0) {
    start = lines.length
    while (start > 0 && (/^\s*>/.test(lines[start - 1]) || (!lines[start - 1].trim() && start < lines.length))) start--
    while (start < lines.length && !lines[start].trim()) start++
    if (start === lines.length) return -1
    let end = start
    while (end > 0 && !lines[end - 1].trim()) end--
    if (end > 0 && /[:：]\s*$/.test(lines[end - 1])) {
      const wrapped = end > 1 && lines[end - 2].trim() && lines[end - 1].trim().split(/\s+/).length < 4
      const from = wrapped ? end - 2 : end - 1
      if (lines.slice(from, end).join(' ').length <= LONGEST_ATTRIBUTION) start = from
    }
  }
  const kept = lines.slice(0, start).join('\n')
  if (/^\s*>/m.test(kept) || forwardedStart(lines.slice(start, start + 3).join('\n'), languages) >= 0)
    return -1
  return start
}
