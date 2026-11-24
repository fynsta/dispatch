import { parseHtmlFragment, htmlToText } from '../text/html.ts'
import { quotedStart, trimQuoteDocument } from './quoting.ts'
import { forwardSubject } from './subjects.ts'

/* A message's own text: what it adds, without the earlier messages it quotes. */

export const MESSAGE_LIMIT = 8_000

type Mail = { html?: string | null | false; text?: string | null; subject?: string | null; attached?: boolean }

/**
 * The own text of a message given as HTML or text, cut to `limit` characters. A mail that is all quote is its own text,
 * unless it has attachments (`attached`): then they are what it says.
 */
export function ownOf({ html, text, subject = '', attached = false }: Mail, limit = MESSAGE_LIMIT) {
  if (html) return ownHtml(html, subject ?? '', limit, attached)
  return own(text ?? '', limit, attached)
}

/** Like `own` for HTML: removes the quote while the markup still shows its structure, then converts to text. */
export function ownHtml(html: string, subject = '', limit = MESSAGE_LIMIT, attached = false) {
  const document = parseHtmlFragment(html)
  trimQuoteDocument(document, subject, attached)
  const text = htmlToText(document.body.innerHTML)
  return forwardSubject(subject) ? bounded(text.trim(), limit) : own(text, limit, attached)
}

const bounded = (text: string, limit: number) => (text.length > limit ? `${text.slice(0, limit)} […]` : text)

/** The text a message adds: no quoted earlier messages and no lines starting with `>`, cut to `limit` characters. */
export function own(text: string, limit = MESSAGE_LIMIT, attached = false) {
  // A forwarded message is the content being sent, so only what is written above it can be a quote.
  const at = quotedStart(text)
  const kept = (at > 0 || (at === 0 && attached) ? text.slice(0, at) : text)
    .split('\n')
    .filter((line) => !line.startsWith('>'))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return bounded(kept, limit)
}
