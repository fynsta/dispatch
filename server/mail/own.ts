import { parseHtmlFragment, htmlToText } from '../text/html.ts'
import { quotedStart, trimQuoteDocument } from './quoting.ts'
import { forwardSubject } from './subjects.ts'

export const MESSAGE_LIMIT = 8_000

type Mail = { html?: string | null | false; text?: string | null; subject?: string | null; attached?: boolean }

export function ownOf({ html, text, subject = '', attached = false }: Mail, limit = MESSAGE_LIMIT) {
  if (html) return ownHtml(html, subject ?? '', limit, attached)
  return own(text ?? '', limit, attached)
}

export function ownHtml(html: string, subject = '', limit = MESSAGE_LIMIT, attached = false) {
  const document = parseHtmlFragment(html)
  trimQuoteDocument(document, subject, attached)
  const text = htmlToText(document.body.innerHTML)
  return forwardSubject(subject) ? bounded(text.trim(), limit) : own(text, limit, attached)
}

const bounded = (text: string, limit: number) => (text.length > limit ? `${text.slice(0, limit)} […]` : text)

export function own(text: string, limit = MESSAGE_LIMIT, attached = false) {
  const at = quotedStart(text)
  const kept = (at > 0 || (at === 0 && attached) ? text.slice(0, at) : text)
    .split('\n')
    .filter((line) => !line.startsWith('>'))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return bounded(kept, limit)
}
