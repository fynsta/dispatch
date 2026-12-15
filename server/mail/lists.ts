import libmime from 'libmime'
import { headerIn } from '../text/mime.ts'
import { addressIn, domainOf } from '../text/addresses.ts'
import { confirmedSite, signedBySender, type Headed, type Receiver } from '../trust/authentication.ts'
import type { MailingList, Message } from '../api/mail.ts'

const valueIn = (headers: string, name: string) => headerIn(headers, name) ?? ''

export function listIdOf(headers: string) {
  const value = valueIn(headers, 'list-id')
  const bracketed = value.match(/<([^<>]*)>\s*$/)
  return (bracketed ? bracketed[1] : value.includes('<') ? '' : value).trim().toLowerCase() || null
}

const isMachineMade = (name: string) => (name.match(/[\p{L}\p{N}]{16,}/gu) ?? []).some((word) => /\d/.test(word) && /\p{L}/u.test(word))

export function listOf(headers: string): MailingList | null {
  const id = listIdOf(headers)
  if (!id) return null
  const given = libmime.decodeWords(valueIn(headers, 'list-id').replace(/<[^<>]*>\s*$/, '').trim().replace(/^"(.*)"$/, '$1'))
  const name = [given, id].find((name) => name && !isMachineMade(name)) || domainOf(addressIn(valueIn(headers, 'from'))) || id
  const post = valueIn(headers, 'list-post').match(/<mailto:([^>?]+)/i)?.[1]
  return { id, name, ...(post && { post: decodeURIComponent(post) }) }
}

export function offers(headers: string) {
  const uris = [...valueIn(headers, 'list-unsubscribe').matchAll(/<([^>]+)>/g)].map((m) => m[1].trim())
  return {
    url: uris.find((u) => /^https?:\/\//i.test(u)),
    mailto: uris.find((u) => /^mailto:/i.test(u)),
    oneClick: /^List-Unsubscribe=One-Click/i.test(valueIn(headers, 'list-unsubscribe-post')),
  }
}

export const oneClickUrl = ({ url, oneClick }: ReturnType<typeof offers>) => (url && oneClick && /^https:/i.test(url) ? url : null)

export function howToUnsubscribe(parsed: Headed, account: Receiver): Message['unsubscribe'] {
  const offered = offers((parsed.headerLines ?? []).map((l) => l.line).join('\r\n'))
  if (!offered.url && !offered.mailto) return 'none'
  const confirmed = confirmedSite(parsed, account) && signedBySender(parsed, account, ['list-unsubscribe', 'list-unsubscribe-post'])
  return oneClickUrl(offered) && confirmed ? 'one-click' : 'offered'
}
