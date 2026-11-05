import { languagesOf, wordsFor, patternsFor } from '../languages.ts'

// Shared by the reader, saved drafts and text sent to AI. Provider quote markup is stronger evidence than localized prose.
const QUOTE_CLASSES = ['gmail_quote_container', 'gmail_quote', 'moz-cite-prefix', 'yahoo_quoted']
const QUOTE_IDS = ['appendonsend', 'divRplyFwdMsg']
export const TO_THE_END = QUOTE_IDS.map((id) => `#${id}`).join(', ')
export const QUOTES = [...QUOTE_CLASSES.map((name) => `.${name}`), TO_THE_END, 'blockquote[type="cite"]'].join(', ')
export const LONGEST_ATTRIBUTION = 300
const MAY_QUOTE = new RegExp(`${[...QUOTE_CLASSES, ...QUOTE_IDS].join('|')}|type=["']?cite|border-top\\s*:`, 'i')

/** Whether HTML may hold a quote, without parsing it: a marker's name is in it, or a top border, which Outlook's header has. */
export const mayQuote = (html: string) => MAY_QUOTE.test(html)

export function outlookHeader(element: Element): boolean {
  if (!/border-top\s*:/i.test(element.getAttribute('style') ?? '')) return false
  const labels = [...element.querySelectorAll('b, strong')]
  return (
    labels.length === 4 &&
    element.querySelectorAll('br').length >= 3 &&
    labels.every((label) => /^[^:：\n]{1,30}[:：]$/.test(label.textContent?.trim() ?? ''))
  )
}

export const isAttribution = (element: Element): boolean => {
  const text = element.textContent?.trim() ?? ''
  return (
    text.length > 0 &&
    text.length <= LONGEST_ATTRIBUTION &&
    /[:：]\s*$/.test(text) &&
    !element.querySelector('img, table')
  )
}

/** The first quote marker in document order (including Outlook's unmarked header block) in a document or element. */
export function quoteIn(root: Document | Element): Element | null {
  return (
    [...((root as Document).body ?? root).querySelectorAll(`${QUOTES}, div[style]`)].find(
      (element) => element.matches(QUOTES) || outlookHeader(element),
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

/** Removes a trailing HTML quote in place; works with both the browser's and the server's DOM. */
export function trimQuoteDocument(document: Document, subject = ''): boolean {
  if (forwardSubject(subject)) return false
  const quote = quoteIn(document)
  if (!quote || forwardedStart(textWithBreaks(quote).slice(0, LONGEST_ATTRIBUTION)) >= 0) return false
  const toEnd = quote.matches(TO_THE_END) || outlookHeader(quote)
  let start: Element = quote
  const before = quote.previousElementSibling
  if (before && (toEnd ? before.matches('hr, #appendonsend') : isAttribution(before))) start = before
  if (forwardedStart(textWithBreaks(start)) >= 0) return false
  let above = false
  for (let node: Node | null = start; node && node !== document.body; node = node.parentNode) {
    for (let sibling = node.previousSibling; sibling; sibling = sibling.previousSibling) {
      if (isElement(sibling) && (sibling.matches(QUOTES) || sibling.querySelector(QUOTES))) return false
      above ||= hasContent(sibling)
    }
  }
  if (!above) return false
  if (!toEnd)
    for (let node: Node | null = quote; node && node !== document.body; node = node.parentNode) {
      // iPhone Mail puts the attribution and the quoted message in separate sibling blockquotes.
      for (let sibling = node.nextSibling; sibling; sibling = sibling.nextSibling)
        if (hasContent(sibling) && !(isElement(sibling) && sibling.matches(QUOTES))) return false
    }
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
    const next = lines[i + 1]?.trim() ?? ''
    // Four labelled lines with an address in the first identify a mail header in any language.
    const fields = lines.slice(i, i + 4)
    const header =
      fields.length === 4 &&
      /\S+@\S+/.test(line) &&
      fields.every((field) => /^[^:：\n]{1,30}[:：]\s*\S/.test(field)) &&
      /\d/.test(next)
    const namedHeader = wordsFor('from', languages).test(line) && wordsFor('sent', languages).test(next)
    const original = /^-{3,}/.test(line) && wordsFor('original', languages).test(line)
    const ruled =
      /^_{10,}$/.test(line) && wordsFor('from', languages).test(lines.slice(i + 1).find((l) => l.trim()) ?? '')
    if (header || namedHeader || original || ruled || wordsFor('reply', languages).test(line)) return at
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
