/*
 * Hides the quoted earlier messages of a reply behind •••; the reader shows them on request. Only a trailing quote
 * after new text is hidden. A reply written between the quote's lines or below it shows whole, as does a forwarded message.
 */

import { trimQuoteDocument, trimTextQuote } from '../../../server/mail/quoting.ts'
import type { Message } from '../../../server/api/mail.js'

const said = (message: Message) => message.text.replace(/\s+/g, ' ').trim()
const sender = (message: Message) => message.from.address?.toLowerCase()

/** Whether a message says nothing but what its sender said in one of `earlier`, as a message sent again with more files does. */
export function repeats(message: Message, earlier: (Message | undefined)[]) {
  const text = said(message)
  return text !== '' && earlier.some((m) => m && sender(m) === sender(message) && said(m) === text)
}

/** The HTML without its trailing quote, or null when there is no quote to hide. */
export function trimQuote(html: string, subject = '', attached = false): string | null {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  return trimQuoteDocument(doc, subject, attached) ? doc.documentElement.outerHTML : null
}

/** What `message` shows with its quote hidden: its `html` (as the reader shows it) or else its text; null for no quote to hide. */
export function trimmedOf(message: Message, html: string | null | undefined): string | null {
  const attached = message.attachments.length > 0
  return html ? trimQuote(html, message.subject, attached) : trimTextQuote(message.text, message.subject, attached)
}
