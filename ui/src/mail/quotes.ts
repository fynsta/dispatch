/*
 * Hides the quoted earlier messages of a reply behind •••; the reader shows them on request. Only a trailing quote
 * after new text is hidden. A reply written between the quote's lines or below it shows whole, as does a forwarded message.
 */

import { trimQuoteDocument } from '../../../server/mail/quoting.ts'
export { trimTextQuote } from '../../../server/mail/quoting.ts'

/** The HTML without its trailing quote, or null when there is no quote to hide. */
export function trimQuote(html: string, subject = ''): string | null {
  if (!/gmail_quote|appendonsend|divRplyFwdMsg|moz-cite-prefix|yahoo_quoted|type=["']?cite|border-top\s*:/i.test(html))
    return null
  const doc = new DOMParser().parseFromString(html, 'text/html')
  return trimQuoteDocument(doc, subject) ? doc.documentElement.outerHTML : null
}
