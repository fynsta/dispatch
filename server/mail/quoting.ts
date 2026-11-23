import { LANGUAGES, languagesOf, wordsFor, patternsFor } from '../text/languages.ts'
import { isAddress } from '../text/addresses.ts'

// Shared by the reader, saved drafts and text sent to AI. Provider quote markup is stronger evidence than localized prose.
const QUOTE_CLASSES = ['gmail_quote_container', 'gmail_quote', 'moz-cite-prefix', 'yahoo_quoted']
const QUOTE_IDS = ['appendonsend', 'divRplyFwdMsg']
const TO_THE_END = QUOTE_IDS.map((id) => `#${id}`).join(', ')
export const QUOTES = [...QUOTE_CLASSES.map((name) => `.${name}`), TO_THE_END, 'blockquote[type="cite"]'].join(', ')
const LONGEST_ATTRIBUTION = 300

/** A line apps draw above the header of a mail they quote or forward: "---------- Forwarded message ---------" or a rule of underscores. */
export const RULE_LINE = /^-{3,}.*-{3,}$|^_{10,}$/
const FIELD = /^[^:：\n]{1,30}[:：]\s*\S/
const LABEL = /^[^:：\n]{1,30}[:：]/
const BLOCKS = 'div, p, blockquote'
const BLOCK = /^(?:address|article|aside|blockquote|center|dd|div|dl|dt|figure|footer|h[1-6]|header|hr|li|ol|p|pre|section|table|tbody|thead|tfoot|tr|ul)$/
const NOT_SHOWN = new Set(['STYLE', 'SCRIPT', 'HEAD', 'TITLE'])
const HEADER_LINES = 4

/**
 * Whether a mail's header begins at `lines[i]`: four labelled lines with an address in the first and a date in the
 * next, in any language; or From above Sent, or Sent above From as web.de writes it, in `languages`.
 */
export function headerAt(lines: string[], i: number, languages: string[] = LANGUAGES): boolean {
  const [line, next = ''] = [lines[i].trim(), lines[i + 1]?.trim()]
  const fields = lines.slice(i, i + HEADER_LINES).map((field) => field.trim())
  const hasAddress = line.split(/[\s<>()[\]"',;:：]+/).some(isAddress)
  const labelled = fields.length === HEADER_LINES && hasAddress && fields.every((field) => FIELD.test(field)) && /\d/.test(next)
  const [from, sent] = [wordsFor('from', languages), wordsFor('sent', languages)]
  return labelled || (from.test(line) && sent.test(next)) || (sent.test(line) && from.test(next))
}

/**
 * The first `most` lines an element shows, broken where its lines and blocks end rather than where its source wraps;
 * read no further than they go, since a quote's element may hold all the mail before it.
 */
function linesOf(element: Element, most: number): string[] {
  const lines: string[] = []
  let line = ''
  const end = () => {
    if (line.trim()) lines.push(line.trim())
    line = ''
  }
  const read = (node: Node): boolean => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) line += (child.textContent ?? '').replace(/\s+/g, ' ')
      else if (isElement(child) && child.tagName === 'BR') end()
      else if (isElement(child) && !NOT_SHOWN.has(child.tagName)) {
        const block = child.matches(BLOCKS)
        if (block) end()
        if (read(child)) return true
        if (block) end()
      }
      if (lines.length >= most) return true
    }
    return false
  }
  read(element)
  end()
  return lines.slice(0, most)
}

export type Line = { text: string; first: Node | null; last: Node | null }

/** An element's rendered text split into lines, each with its first and last node, so a header can be cut out at its lines. */
export function linesWithNodes(root: Element): Line[] {
  const lines: Line[] = []
  let line: Line = { text: '', first: null, last: null }
  // A line ends at a block edge if it has text, and at a <br> even when empty, since blank lines end a header.
  const end = (always = false) => {
    if (!always && !line.text.trim()) return
    lines.push(line)
    line = { text: '', first: null, last: null }
  }
  const walk = (node: Node) => {
    for (const child of node.childNodes) {
      const tag = (child as Element).localName
      if (child.nodeType === 3) {
        line.text += (child.nodeValue as string).replace(/\s+/g, ' ')
        if (line.text.trim()) line.first ??= child
        line.last = child
      } else if (child.nodeType !== 1 || /^(?:script|style|head|title)$/.test(tag)) continue
      else if (tag === 'br') {
        line.last = child
        end(true)
      } else {
        const block = BLOCK.test(tag)
        if (block) end()
        walk(child)
        if (block) end()
      }
    }
  }
  walk(root)
  end()
  return lines
}

/** The outermost element below `root` that `node` begins, so a range starting there cuts none in two. */
export function outermost(node: Node, root: Element): ChildNode {
  const textBefore = (n: Node) => {
    for (let sibling = n.previousSibling; sibling; sibling = sibling.previousSibling) if (sibling.textContent?.trim()) return true
    return false
  }
  while (node.parentNode && node.parentNode !== root && !textBefore(node)) node = node.parentNode
  return node as ChildNode
}

/** Whether a line is Outlook's "-----Original Message-----", which a plain-text reply puts above the header it quotes. */
const isOriginalLine = (line: string, languages: string[]) => {
  const words = line.match(wordsFor('original', languages))
  return Boolean(words) && (/^-{3,}/.test(line) || words![0] === line)
}

/**
 * Whether an element begins with the header of a mail it quotes, as replies from Outlook, Outlook for iPhone and web.de
 * begin their quote, with no marker to say so.
 */
function headerBlock(element: Element): boolean {
  return LABEL.test(linesOf(element, 1)[0] ?? '') && headerAt(linesOf(element, HEADER_LINES), 0, LANGUAGES)
}

/** Whether a quote runs to the end of the mail: a marker that does, or a header with no marker around it. */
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

/** The first quote in document order, by its marker or by the header it begins with, in a document or element. */
export function quoteIn(root: Document | Element): Element | null {
  return (
    [...((root as Document).body ?? root).querySelectorAll(`${QUOTES}, ${BLOCKS}`)].find(
      (element) => element.matches(QUOTES) || headerBlock(element),
    ) ?? null
  )
}

const isElement = (node: Node): node is Element => node.nodeType === 1

/** Whether a node shows nothing: blank text, a line break or rule, or an element without text, picture or table. */
export function isBlank(node: Node): boolean {
  if (node.nodeType === 3) return !node.nodeValue?.trim()
  if (!isElement(node)) return true
  return node.matches('br, hr') || (!node.textContent?.trim() && !node.matches('img, table') && !node.querySelector('img, table'))
}

const hasContent = (node: Node) =>
  Boolean(node.textContent?.trim()) || (isElement(node) && Boolean(node.matches('img') || node.querySelector('img')))
const textWithBreaks = (element: Element) => {
  const copy = element.cloneNode(true) as Element
  for (const br of copy.querySelectorAll('br, p, div')) br.after(element.ownerDocument.createTextNode('\n'))
  return copy.textContent ?? ''
}

/**
 * Where a trailing HTML quote begins: everything from this node to the end of the mail is the quote. It is found by its
 * marker or header, or else by the rules plain text has, read off the lines the mail shows. Null for a forward, a mail
 * that is all quote, and a reply written between or below the quote's lines.
 */
export function quoteStart(document: Document, subject = ''): ChildNode | null {
  if (forwardSubject(subject)) return null
  const quote = quoteIn(document)
  return quote ? markedQuoteStart(document, quote) : unmarkedQuoteStart(document)
}

/** Where the quote begins in a mail with no quote marker or header block: at the line plain text's rules find. */
function unmarkedQuoteStart(document: Document): ChildNode | null {
  const lines = linesWithNodes(document.body)
  const texts = lines.map((line) => line.text.trim())
  const at = quoteLineIn(texts, languagesOf({ text: texts.join('\n') }))
  const first = at < 0 ? null : lines[at].first
  return first && outermost(first, document.body)
}

/**
 * Where a quote found by its marker or header begins: at the attribution above it ("On Monday, Anna wrote:"), or above
 * one that runs to the end at Outlook's rule or "Original Message" line; else at the quote itself.
 */
export function quoteBeginning(quote: Element): Element {
  const before = quote.previousElementSibling
  if (!before) return quote
  const belongs = runsToEnd(quote) ? before.matches('hr, #appendonsend') || isOriginalLine(before.textContent?.trim() ?? '', LANGUAGES) : isAttribution(before)
  return belongs ? before : quote
}

/** Removes `start` and everything after it to the end of the document; returns what it removed, in order. */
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
  if (forwardedStart(textWithBreaks(start)) >= 0) return null
  let above = false
  for (let node: Node | null = start; node && node !== document.body; node = node.parentNode) {
    for (let sibling = node.previousSibling; sibling; sibling = sibling.previousSibling) {
      if (isElement(sibling) && (sibling.matches(QUOTES) || sibling.querySelector(QUOTES))) return null
      above ||= hasContent(sibling)
    }
  }
  if (!above) return null
  if (!toEnd)
    for (let node: Node | null = quote; node && node !== document.body; node = node.parentNode) {
      // iPhone Mail puts the attribution and the quoted message in separate sibling blockquotes.
      for (let sibling = node.nextSibling; sibling; sibling = sibling.nextSibling)
        if (hasContent(sibling) && !(isElement(sibling) && sibling.matches(QUOTES))) return null
    }
  return start
}

/** Removes a trailing HTML quote in place; works with both the browser's and the server's DOM. */
export function trimQuoteDocument(document: Document, subject = ''): boolean {
  const start = quoteStart(document, subject)
  if (!start) return false
  cutFrom(document, start)
  return true
}

/** Whether the subject has a forward prefix (checked in all languages, since a short subject can't be language-detected). */
export const forwardSubject = (subject: string): boolean => patternsFor('forwardSubject').some((p) => p.test(subject))

/** Whether the subject has a reply prefix, in any language. */
export const replySubject = (subject: string): boolean => patternsFor('replySubject').some((p) => p.test(subject))

/** The subject without the reply and forward prefixes in front of it, however many. */
export function bareSubject(subject: string): string {
  const prefixes = [...patternsFor('replySubject'), ...patternsFor('forwardSubject')]
  for (let prefix = prefixes.find((p) => p.test(subject)); prefix; prefix = prefixes.find((p) => p.test(subject))) subject = subject.replace(prefix, '')
  return subject.trim()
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

/** Character offset where the quoted earlier mail begins, or -1; a forward's contents don't count as quote. */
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

/** Plain text without its trailing quote; null for forwards, all-quote mail and replies interleaved with quoted lines. */
export function trimTextQuote(text: string, subject = ''): string | null {
  if (forwardSubject(subject)) return null
  const lines = text.replace(/\s+$/, '').split(/\r?\n/)
  const start = quoteLineIn(lines, languagesOf({ text, subject }))
  return start < 0 ? null : lines.slice(0, start).join('\n').replace(/\s+$/, '')
}

/**
 * The line where the trailing quote of `lines` begins: a quoted header or attribution, or else the lines marked > at the
 * end with the attribution above them. -1 for none, for a forward and all-quote mail, and for replies between quoted lines.
 */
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
  if (!kept.trim() || /^\s*>/m.test(kept) || forwardedStart(lines.slice(start, start + 3).join('\n'), languages) >= 0)
    return -1
  return start
}
