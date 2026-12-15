import { request } from 'node:https'
import * as log from '../log.ts'
import { pointsInside, publicLookup } from '../net/public-only.ts'
import { headerIn } from '../text/mime.ts'
import * as smtp from './send.ts'
import { parseMailto } from './mailto.ts'
import { t } from '../text/words.ts'
import type { MailAccount } from './imap.ts'
import type { Unsubscribed } from '../api/mail.ts'
import { SECOND_MS } from '../text/dates.ts'

export function offers(headers: string) {
  const uris = [...(headerIn(headers, 'list-unsubscribe') ?? '').matchAll(/<([^>]+)>/g)].map((m) => m[1].trim())
  return {
    url: uris.find((u) => /^https?:\/\//i.test(u)),
    mailto: uris.find((u) => /^mailto:/i.test(u)),
    oneClick: /^List-Unsubscribe=One-Click/i.test(headerIn(headers, 'list-unsubscribe-post') ?? ''),
  }
}

export async function unsubscribe(account: MailAccount, headers: string): Promise<Unsubscribed> {
  const { url, mailto, oneClick } = offers(headers)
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
    const { to, subject, body } = parseMailto(mailto)
    await smtp.send(account, { to, subject: subject || 'Unsubscribe', text: body || 'Unsubscribe', attachments: [] })
    return { how: 'mail' }
  }
  if (refused?.code === 'PRIVATE') throw refused
  if (url) return { how: 'page', url }
  return { how: 'none' }
}

const intoOwnNetwork = () => Object.assign(new Error(t('Its unsubscribe link points into your own network, so Dispatch did not follow it.')), { code: 'PRIVATE' })

function post(url: string) {
  const body = 'List-Unsubscribe=One-Click'
  if (pointsInside(url)) return Promise.reject(intoOwnNetwork())
  return (new Promise((resolve, reject) => {
    const req = request(url, {
      method: 'POST',
      lookup: publicLookup,
      timeout: 15 * SECOND_MS,
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body) },
    })
    req.on('response', (res) => {
      res.resume()
      if ((res.statusCode as number) < 400) resolve()
      else reject(new Error(t('The sender refused the unsubscribe ({status}).', { status: res.statusCode })))
    })
    req.on('timeout', () => req.destroy(new Error(t('The sender did not answer the unsubscribe.'))))
    req.on('error', (error: NodeJS.ErrnoException) => reject(error.code === 'PRIVATE' ? intoOwnNetwork() : error))
    req.end(body)
  }) as Promise<void>)
}
