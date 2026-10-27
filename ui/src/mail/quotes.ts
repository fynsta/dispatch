/*
 * The earlier messages a reply quotes below what it says, hidden behind ••• as Gmail hides them: the reader shows them
 * on asking. Only a quote at the end is hidden, after something said; a reply written between the lines of its quote,
 * or below it, shows whole, and so does a forwarded message, which is what is being sent.
 */

import { trimQuoteDocument } from '../../../server/mail/quoting.js'
export { trimTextQuote } from '../../../server/mail/quoting.js'

/** HTML mail without the quote at its end, or null where it has none to hide. */
export function trimQuote(html: string, subject = ''): string | null {
  if (!/gmail_quote|appendonsend|divRplyFwdMsg|moz-cite-prefix|yahoo_quoted|type=["']?cite|border-top\s*:/i.test(html))
    return null
  const doc = new DOMParser().parseFromString(html, 'text/html')
  return trimQuoteDocument(doc, subject) ? doc.documentElement.outerHTML : null
}
