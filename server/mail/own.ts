import { parseHtmlFragment, htmlToText } from '../text/html.ts'
import { forwardSubject, quotedStart, trimQuoteDocument } from './quoting.ts'

/* A message's own text: what it adds, without the earlier messages it quotes. */

export const MESSAGE_LIMIT = 8_000

/** The own text of a message given as HTML or text, cut to `limit` characters. */
export function ownOf({ html, text, subject = '' }: { html?: string | null | false; text?: string | null; subject?: string | null }, limit = MESSAGE_LIMIT) {
  if (html) return ownHtml(html, subject ?? '', limit)
  return own(text ?? '', limit)
}

/** Like `own` for HTML: removes the quote while the markup still shows its structure, then converts to text. */
export function ownHtml(html: string, subject = '', limit = MESSAGE_LIMIT) {
  const document = parseHtmlFragment(html)
  trimQuoteDocument(document, subject)
  const text = htmlToText(document.body.innerHTML)
  return forwardSubject(subject) ? bounded(text.trim(), limit) : own(text, limit)
}

const bounded = (text: string, limit: number) => (text.length > limit ? `${text.slice(0, limit)} […]` : text)

/** The text a message adds: no quoted earlier messages and no lines starting with `>`, cut to `limit` characters. */
export function own(text: string, limit = MESSAGE_LIMIT) {
  // A forwarded message is the content being sent, so only what is written above it can be a quote.
  const at = quotedStart(text)
  const kept = (at > 0 ? text.slice(0, at) : text)
    .split('\n')
    .filter((line) => !line.startsWith('>'))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return bounded(kept, limit)
}
