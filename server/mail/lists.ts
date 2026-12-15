import libmime from 'libmime'
import { headerIn } from '../text/mime.ts'
import { addressIn, domainOf } from '../text/addresses.ts'
import type { MailingList } from '../api/mail.ts'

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
