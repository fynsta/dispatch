/*
 * The earlier messages a reply quotes below what it says, hidden behind ••• as Gmail hides them: the reader shows them
 * on asking. Only a quote at the end is hidden, after something said; a reply written between the lines of its quote,
 * or below it, shows whole, and so does a forwarded message, which is what is being sent.
 */

// Where mail programs start their quote: Gmail's, Outlook's (whose original follows its header to the end), Thunderbird's,
// Yahoo's, and Apple Mail's and others' cited blockquote, Dispatch's own among them.
const QUOTES = '.gmail_quote_container, .gmail_quote, #appendonsend, #divRplyFwdMsg, .moz-cite-prefix, .yahoo_quoted, blockquote[type="cite"]'
// Outlook's quote runs to the end of the message, whatever follows its header.
const TO_THE_END = '#appendonsend, #divRplyFwdMsg'
const FORWARDED = /forwarded message|begin forwarded message|weitergeleitete nachricht|anfang der weitergeleiteten/i
// Outlook's forwards look as its replies do, but for their subject.
const FORWARD_SUBJECT = /^\s*(?:fwd?|wg|tr|rv|enc)\s*:/i
// The line before a quote that says whose it is, as "On Tue, Anna <anna@example.org> wrote:".
const ATTRIBUTION = /:\s*$/
const LONGEST_ATTRIBUTION = 300
// Outlook sometimes drops the header's ID but keeps its ruled div, four bold labels and line breaks.
const outlookHeader = (element: Element) => {
  if (!/border-top\s*:/i.test(element.getAttribute('style') ?? '')) return false
  const labels = [...element.querySelectorAll('b, strong')]
  return labels.length === 4 && element.querySelectorAll('br').length >= 3 && labels.every((label) => /^[^:：\n]{1,30}[:：]$/.test(label.textContent?.trim() ?? ''))
}

/** HTML mail without the quote at its end, or null where it has none to hide. */
export function trimQuote(html: string, subject = ''): string | null {
  if (FORWARD_SUBJECT.test(subject) || !/gmail_quote|appendonsend|divRplyFwdMsg|moz-cite-prefix|yahoo_quoted|type=["']?cite|border-top\s*:/i.test(html)) return null
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const quote = [...doc.body.querySelectorAll(`${QUOTES}, div[style]`)].find((element) => element.matches(QUOTES) || outlookHeader(element))
  if (!quote || FORWARDED.test(quote.textContent?.slice(0, LONGEST_ATTRIBUTION) ?? '')) return null
  let start: Element = quote
  // Its attribution goes with it; for Outlook, the line drawn above its header.
  const before = quote.previousElementSibling
  const toTheEnd = quote.matches(TO_THE_END) || outlookHeader(quote)
  if (before && (toTheEnd ? before.matches('hr, #appendonsend') : isAttribution(before))) start = before
  if (FORWARDED.test(start.textContent ?? '')) return null
  const range = doc.createRange()
  range.setStartBefore(start)
  range.setEndAfter(doc.body.lastChild!)
  if (!toTheEnd) {
    const after = doc.createRange()
    after.setStartAfter(quote)
    after.setEndAfter(doc.body.lastChild!)
    if (says(after.cloneContents())) return null
  }
  const rest = doc.createRange()
  rest.setStart(doc.body, 0)
  rest.setEndBefore(start)
  const above = rest.cloneContents()
  if (!says(above) || above.querySelector(QUOTES)) return null
  range.deleteContents()
  return doc.documentElement.outerHTML
}

/** Plain-text mail without the quote at its end, its lines starting with > or below Outlook's -----Original Message-----. */
export function trimTextQuote(text: string, subject = ''): string | null {
  if (FORWARD_SUBJECT.test(subject)) return null
  const lines = text.replace(/\s+$/, '').split(/\r?\n/)
  // Outlook's plain text draws a line of underscores above the header (From: or Von:) of the message it quotes.
  const header = (i: number) => /^(?:from|von|de|da)\s*:/i.test(lines.slice(i + 1).find((l) => l.trim())?.trim() ?? '')
  let start = lines.findIndex((line, i) => /^-{3,}\s*(original message|ursprüngliche nachricht)\s*-{3,}$/i.test(line.trim()) || (/^_{10,}$/.test(line.trim()) && header(i)))
  if (start < 0) {
    start = lines.length
    while (start > 0 && (/^\s*>/.test(lines[start - 1]) || (!lines[start - 1].trim() && start < lines.length))) start--
    while (start < lines.length && !lines[start].trim()) start++
    if (start === lines.length) return null
    // The attribution above, past a blank line; a mail program may have wrapped it, leaving a few words on its second line.
    let end = start
    while (end > 0 && !lines[end - 1].trim()) end--
    if (end > 0 && ATTRIBUTION.test(lines[end - 1])) {
      const wrapped = end > 1 && lines[end - 2].trim() && lines[end - 1].trim().split(/\s+/).length < 4
      const from = wrapped ? end - 2 : end - 1
      if (lines.slice(from, end).join(' ').length <= LONGEST_ATTRIBUTION) start = from
    }
  }
  const kept = lines.slice(0, start).join('\n').replace(/\s+$/, '')
  if (!kept.trim() || /^\s*>/m.test(kept) || FORWARDED.test(lines.slice(start, start + 3).join(' '))) return null
  return kept
}

/** Whether an element is a short line ending in a colon, as attributions are. */
const isAttribution = (element: Element) => {
  const text = element.textContent?.trim() ?? ''
  return text.length > 0 && text.length <= LONGEST_ATTRIBUTION && ATTRIBUTION.test(text) && !element.querySelector('img, table')
}

/** Whether part of a message says anything: text, or a picture. */
const says = (part: DocumentFragment) => Boolean(part.textContent?.trim()) || Boolean(part.querySelector('img'))
