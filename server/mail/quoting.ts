import { languagesOf, wordsFor, patternsFor } from '../languages.ts'
import { VOCABULARY } from '../vocabulary.ts'

// Shared by the reader, saved drafts and text sent to AI. Provider quote markup is stronger evidence than localized prose.
const QUOTE_CLASSES = ['gmail_quote_container', 'gmail_quote', 'moz-cite-prefix', 'yahoo_quoted']
const QUOTE_IDS = ['appendonsend', 'divRplyFwdMsg']
export const TO_THE_END = QUOTE_IDS.map((id) => `#${id}`).join(', ')
export const QUOTES = [...QUOTE_CLASSES.map((name) => `.${name}`), TO_THE_END, 'blockquote[type="cite"]'].join(', ')
export const LONGEST_ATTRIBUTION = 300
// A header's label set apart in an element of its own, as every app that writes an unmarked header sets it.
const MAY_QUOTE = new RegExp(`${[...QUOTE_CLASSES, ...QUOTE_IDS].join('|')}|type=["']?cite|>\\s*[^<>:：\\n]{1,30}[:：]\\s*<`, 'i')

/** Whether HTML may hold a quote, without parsing it: a marker's name is in it, or a label such as a mail's header has. */
export const mayQuote = (html: string) => MAY_QUOTE.test(html)

// The labels of a header that quotes a mail are in the replier's language, which may not be the mail's.
const LANGUAGES = Object.keys(VOCABULARY)
const FIELD = /^[^:：\n]{1,30}[:：]\s*\S/
const LABEL = /^[^:：\n]{1,30}[:：]/
const BLOCKS = 'div, p, blockquote'
const NOT_SHOWN = new Set(['STYLE', 'SCRIPT', 'HEAD', 'TITLE'])
const HEADER_LINES = 4

/**
 * Whether a mail's header begins at `lines[i]`: four labelled lines with an address in the first and a date in the
 * next, in any language; or From above Sent, or Sent above From as web.de writes it, in `languages`.
 */
export function headerAt(lines: string[], i: number, languages: string[] = LANGUAGES): boolean {
  const [line, next = ''] = [lines[i].trim(), lines[i + 1]?.trim()]
  const fields = lines.slice(i, i + HEADER_LINES).map((field) => field.trim())
  const labelled = fields.length === HEADER_LINES && /\S+@\S+/.test(line) && fields.every((field) => FIELD.test(field)) && /\d/.test(next)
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

/**
 * Whether an element begins with the header of a mail it quotes, as replies from Outlook, Outlook for iPhone and web.de
 * begin their quote, with no marker to say so.
 */
export function headerBlock(element: Element): boolean {
  return LABEL.test(linesOf(element, 1)[0] ?? '') && headerAt(linesOf(element, HEADER_LINES), 0, LANGUAGES)
}

/** Whether a quote runs to the end of the mail: a marker that does, or a header with no marker around it. */
export const runsToEnd = (quote: Element): boolean => quote.matches(TO_THE_END) || headerBlock(quote)

export const isAttribution = (element: Element): boolean => {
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
const hasContent = (node: Node) =>
  Boolean(node.textContent?.trim()) || (isElement(node) && Boolean(node.matches('img') || node.querySelector('img')))
const textWithBreaks = (element: Element) => {
  const copy = element.cloneNode(true) as Element
  for (const br of copy.querySelectorAll('br, p, div')) br.after(element.ownerDocument.createTextNode('\n'))
  return copy.textContent ?? ''
}

/**
 * Where a trailing HTML quote begins: everything from this element to the end of the mail is the quote. Null for a
 * forward, a mail that is all quote, and a reply written between or below the quote's lines.
 */
export function quoteStart(document: Document, subject = ''): Element | null {
  if (forwardSubject(subject)) return null
  const quote = quoteIn(document)
  if (!quote || forwardedStart(linesOf(quote, HEADER_LINES).join('\n').slice(0, LONGEST_ATTRIBUTION)) >= 0) return null
  const toEnd = runsToEnd(quote)
  let start: Element = quote
  const before = quote.previousElementSibling
  if (before && (toEnd ? before.matches('hr, #appendonsend') : isAttribution(before))) start = before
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
  for (
    let from: ChildNode | null = start, parent: ParentNode | null = start.parentNode;
    parent;
    from = parent.nextSibling, parent = parent === document.body ? null : parent.parentNode
  ) {
    for (let node = from; node;) {
      const next = node.nextSibling
      node.remove()
      node = next
    }
  }
  return true
}

/** Whether the subject has a forward prefix (checked in all languages, since a short subject can't be language-detected). */
export const forwardSubject = (subject: string): boolean => patternsFor('forwardSubject').some((p) => p.test(subject))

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
    const original = /^-{3,}/.test(line) && wordsFor('original', languages).test(line)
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
  const languages = languagesOf({ text, subject })
  const lines = text.replace(/\s+$/, '').split(/\r?\n/)
  const at = quotedStart(lines.join('\n'), languages)
  let start = at < 0 ? -1 : lines.join('\n').slice(0, at).split('\n').length - 1
  if (start < 0) {
    start = lines.length
    while (start > 0 && (/^\s*>/.test(lines[start - 1]) || (!lines[start - 1].trim() && start < lines.length))) start--
    while (start < lines.length && !lines[start].trim()) start++
    if (start === lines.length) return null
    let end = start
    while (end > 0 && !lines[end - 1].trim()) end--
    if (end > 0 && /[:：]\s*$/.test(lines[end - 1])) {
      const wrapped = end > 1 && lines[end - 2].trim() && lines[end - 1].trim().split(/\s+/).length < 4
      const from = wrapped ? end - 2 : end - 1
      if (lines.slice(from, end).join(' ').length <= LONGEST_ATTRIBUTION) start = from
    }
  }
  const kept = lines.slice(0, start).join('\n').replace(/\s+$/, '')
  if (!kept.trim() || /^\s*>/m.test(kept) || forwardedStart(lines.slice(start, start + 3).join('\n'), languages) >= 0)
    return null
  return kept
}
