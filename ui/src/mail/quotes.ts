import { quoteStart, splitTextQuote, type Split } from '../../../server/mail/quoting.ts'
import type { Message } from '../../../server/api/mail.ts'

const said = (message: Message) => message.text.replace(/\s+/g, ' ').trim()
const sender = (message: Message) => message.from.address?.toLowerCase()

export function repeats(message: Message, earlier: (Message | undefined)[]) {
  const text = said(message)
  return text !== '' && earlier.some((m) => m && sender(m) === sender(message) && said(m) === text)
}

export function splitQuote(html: string, subject = '', attached = false): Split | null {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const start = quoteStart(doc, subject, attached)
  if (!start) return null
  const toEnd = doc.createRange()
  toEnd.setStartBefore(start)
  toEnd.setEnd(doc.body, doc.body.childNodes.length)
  const quote = toEnd.extractContents()
  const own = doc.documentElement.outerHTML
  doc.body.replaceChildren(...doc.body.querySelectorAll('style'), quote)
  return { own, quote: doc.documentElement.outerHTML }
}

export type Parts = { own: string | null; folded: string | null }

export function partsOf(message: Message, html: string | null | undefined, repeated: boolean): Parts {
  const all = html || message.text
  if (repeated) return { own: null, folded: all }
  const attached = message.attachments.length > 0
  const split = html ? splitQuote(html, message.subject, attached) : splitTextQuote(message.text, message.subject, attached)
  return split ? { own: split.own, folded: split.quote } : { own: all, folded: null }
}
