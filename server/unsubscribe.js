import { lookup } from 'node:dns'
import { request } from 'node:https'
import { isIP } from 'node:net'
import * as log from './log.js'
import { isPrivate } from './public-only.js'
import * as smtp from './send.js'
import { t } from './words.js'

/** The ways a message's List-Unsubscribe header offers, from its raw headers. */
export function offers(headers) {
  const unfolded = headers.replace(/\r?\n[ \t]+/g, ' ')
  const uris = [...(unfolded.match(/^list-unsubscribe:(.*)$/im)?.[1] ?? '').matchAll(/<([^>]+)>/g)].map((m) => m[1].trim())
  return {
    url: uris.find((u) => /^https?:\/\//i.test(u)),
    mailto: uris.find((u) => /^mailto:/i.test(u)),
    // RFC 8058: the sender takes a POST to its https link as the unsubscribe, with nothing else to do.
    oneClick: /^list-unsubscribe-post:\s*List-Unsubscribe=One-Click/im.test(unfolded),
  }
}

/**
 * Unsubscribes the account from a message's list the best way its sender offers: with one click, else by mail,
 * else by handing back the page to open. Returns { how: 'one-click' | 'mail' | 'page' | 'none', url? }.
 */
export async function unsubscribe(account, headers) {
  const { url, mailto, oneClick } = offers(headers)
  // A one-click unsubscribe that fails falls back to the others, the same link opened as a page last,
  // unless it pointed into this network: that link is not followed at all.
  let refused = null
  if (url && oneClick && url.startsWith('https:')) {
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

// The link comes from the mail, so it may only reach the internet, never this Mac or the network it is on.
const refusal = () => Object.assign(new Error(t('Its unsubscribe link points into your own network, so Dispatch did not follow it.')), { code: 'PRIVATE' })

/** Looks up a host as usual, and refuses it if any of its addresses is private; checked as the connection is made, so DNS cannot change it after. */
function publicOnly(hostname, options, callback) {
  lookup(hostname, options, (error, address, family) => {
    if (error) return callback(error)
    const all = Array.isArray(address) ? address : [{ address, family }]
    if (all.some((a) => isPrivate(a.address, a.family))) return callback(refusal())
    callback(null, address, family)
  })
}

/** The one-click POST, which follows no redirect: any answer short of an error is the sender's confirmation. */
function post(url) {
  const body = 'List-Unsubscribe=One-Click'
  // A link that names an address is connected to without a lookup, so the address is checked here.
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '')
  if (isIP(host) && isPrivate(host, isIP(host))) return Promise.reject(refusal())
  return new Promise((resolve, reject) => {
    const req = request(url, {
      method: 'POST',
      lookup: publicOnly,
      timeout: 15_000,
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': Buffer.byteLength(body) },
    })
    req.on('response', (res) => {
      res.resume()
      if (res.statusCode < 400) resolve()
      else reject(new Error(t('The sender refused the unsubscribe ({status}).', { status: res.statusCode })))
    })
    req.on('timeout', () => req.destroy(new Error(t('The sender did not answer the unsubscribe.'))))
    req.on('error', reject)
    req.end(body)
  })
}
