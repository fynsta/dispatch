import { trimQuoteDocument, trimTextQuote } from '../../../server/mail/quoting.ts'
import type { Message } from '../../../server/api/mail.js'

const said = (message: Message) => message.text.replace(/\s+/g, ' ').trim()
const sender = (message: Message) => message.from.address?.toLowerCase()

export function repeats(message: Message, earlier: (Message | undefined)[]) {
  const text = said(message)
  return text !== '' && earlier.some((m) => m && sender(m) === sender(message) && said(m) === text)
}

export function trimQuote(html: string, subject = '', attached = false): string | null {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  return trimQuoteDocument(doc, subject, attached) ? doc.documentElement.outerHTML : null
}

export function trimmedOf(message: Message, html: string | null | undefined): string | null {
  const attached = message.attachments.length > 0
  return html ? trimQuote(html, message.subject, attached) : trimTextQuote(message.text, message.subject, attached)
}
