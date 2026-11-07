import { request } from 'node:https'
import * as log from '../log.ts'
import { pointsInside, publicLookup } from '../net/public-only.ts'
import { headerIn, unfold } from '../text/mime.ts'
import * as smtp from './send.ts'
import { t } from '../text/words.ts'
import type { MailAccount } from './imap.ts'
import type { Unsubscribed } from '../api/mail.js'

/** The unsubscribe methods in a message's List-Unsubscribe headers: https URL, mailto, and RFC 8058 one-click support. */
export function offers(headers: string) {
  const unfolded = unfold(headers)
  const uris = [...(headerIn(headers, 'list-unsubscribe') ?? '').matchAll(/<([^>]+)>/g)].map((m) => m[1].trim())
  return {
    url: uris.find((u) => /^https?:\/\//i.test(u)),
    mailto: uris.find((u) => /^mailto:/i.test(u)),
    // RFC 8058: a POST to the https link completes the unsubscribe.
    oneClick: /^list-unsubscribe-post:\s*List-Unsubscribe=One-Click/im.test(unfolded),
  }
}

/** Unsubscribes using the best method offered: one-click POST, else mailto, else returns the page URL to open. */
export async function unsubscribe(account: MailAccount, headers: string): Promise<Unsubscribed> {
  const { url, mailto, oneClick } = offers(headers)
  // A failed one-click falls back to mailto, then to opening the same link as a page, unless the link pointed into the
  // local network: then it is never followed.
  let refused: (Error & { code?: string }) | null = null
  if (url && oneClick && /^https:/i.test(url)) {
    refused = await post(url).then(
      () => null,
      (e) => e,
    )
    if (!refused) return { how: 'one-click' }
    log.warn('unsubscribe: one-click failed', { account: account.id, error: refused })
  }
  if (mailto) {
    const address = new URL(mailto)
    await smtp.send(account, {
      to: decodeURIComponent(address.pathname),
      subject: address.searchParams.get('subject') || 'Unsubscribe',
      text: address.searchParams.get('body') || 'Unsubscribe',
      attachments: [],
    })
    return { how: 'mail' }
  }
  if (refused?.code === 'PRIVATE') throw refused
  if (url) return { how: 'page', url }
  return { how: 'none' }
}

// The link comes from the mail, so it may only reach the public internet, never this machine or its local network.
const refusal = () => Object.assign(new Error(t('Its unsubscribe link points into your own network, so Dispatch did not follow it.')), { code: 'PRIVATE' })

/** The one-click POST. Follows no redirects; any status below 400 counts as confirmation. */
function post(url: string) {
  const body = 'List-Unsubscribe=One-Click'
  if (pointsInside(url)) return Promise.reject(refusal())
  return (new Promise((resolve, reject) => {
    const req = request(url, {
      method: 'POST',
      lookup: publicLookup,
      timeout: 15_000,
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body) },
    })
    req.on('response', (res) => {
      res.resume()
      if ((res.statusCode as number) < 400) resolve()
      else reject(new Error(t('The sender refused the unsubscribe ({status}).', { status: res.statusCode })))
    })
    req.on('timeout', () => req.destroy(new Error(t('The sender did not answer the unsubscribe.'))))
    req.on('error', (error: NodeJS.ErrnoException) => reject(error.code === 'PRIVATE' ? refusal() : error))
    req.end(body)
  }) as Promise<void>)
}
