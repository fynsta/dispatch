import { parseHtmlFragment } from '../text/html.ts'
import { patternsFor } from '../text/languages.ts'
import { INVISIBLE } from '../text/patterns.ts'
import type { Mail } from './bookings.ts'

/* What every kind of booking reads a mail's text with: its lines, one per cell, paragraph or line break. */

// Cache of the last message's lines and the body they were read from, since each kind of booking reads the same message in turn.
let last: { html: Mail['html']; text: Mail['text']; lines: readonly string[]; body: Element | null } | null = null

/** A message's lines (see linesOf) and the laid-out body of its HTML they were read from; null for mail without HTML. */
export function laidOutLines(html: Mail['html'], text: Mail['text']) {
  if (last && last.html === html && last.text === text) return last
  const body = html ? laidOut(html) : null
  const lines = body
    ? linesIn(body)
    : String(text ?? '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
  last = { html, text, lines: Object.freeze(withoutPreviousTrip(lines)), body }
  return last
}

/** A message's text with one line per cell, paragraph or line break, without empty lines. The result is shared and must not be modified. */
export const linesOf = (html: Mail['html'], text: Mail['text']) => laidOutLines(html, text).lines

/**
 * The lines without the trip as it was, where a change gives it under a heading of its own before the trip as it is
 * now ("Your Previous Itinerary", "New Itinerary"): it no longer applies, as struck-through text doesn't.
 */
function withoutPreviousTrip(lines: string[]) {
  const was = lines.findIndex((line) => patternsFor('previousTrip').some((p) => p.test(line)))
  const now = was < 0 ? -1 : lines.findIndex((line, i) => i > was && patternsFor('newTrip').some((p) => p.test(line)))
  return now < 0 ? lines : [...lines.slice(0, was), ...lines.slice(now)]
}

/** The body of `html` as it reads: without what isn't read, and with a line break after each cell, paragraph and break. */
function laidOut(html: string) {
  const document = parseHtmlFragment(html)
  for (const element of document.querySelectorAll('style, script, head, title')) element.remove()
  // Struck-through text no longer applies; a changed itinerary shows the old time beside the new.
  for (const element of document.querySelectorAll('del, s, strike, [style*="line-through"]')) element.remove()
  // Prefer a sender's machine-readable date over its translated text, as local clock time without the trailing offset
  // (which would read as a time).
  for (const element of document.querySelectorAll('time[datetime]')) {
    const at = element.getAttribute('datetime')?.match(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?/)
    if (at) element.textContent = at[0]
  }
  // A source line break renders as a space, except inside PRE and TEXTAREA.
  const spaced = (node: Node): void => {
    if (node.nodeType === 3) node.textContent = (node.textContent ?? '').replace(/[\r\n]+/g, ' ')
    else if (!/^(?:PRE|TEXTAREA)$/.test(node.nodeName)) for (const child of node.childNodes) spaced(child)
  }
  spaced(document.body)
  for (const element of document.querySelectorAll('br, p, div, tr, li, h1, h2, h3, h4, h5, h6, table, td, th'))
    element.after(document.createTextNode('\n'))
  return document.body
}

/** The lines of a laid-out node, without empty ones. */
export function linesIn(node: Node) {
  return (node.textContent ?? '')
    .replace(/[   ]/g, ' ')
    .replace(INVISIBLE, '')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
}
