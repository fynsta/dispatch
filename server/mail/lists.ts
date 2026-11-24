import libmime from 'libmime'
import { headerIn } from '../text/mime.ts'
import type { MailingList } from '../api/mail.js'

const valueIn = (headers: string, name: string) => headerIn(headers, name) ?? ''

export function listIdOf(headers: string) {
  const value = valueIn(headers, 'list-id')
  const bracketed = value.match(/<([^<>]*)>\s*$/)
  return (bracketed ? bracketed[1] : value.includes('<') ? '' : value).trim().toLowerCase() || null
}

export function listOf(headers: string): MailingList | null {
  const id = listIdOf(headers)
  if (!id) return null
  const name = libmime.decodeWords(valueIn(headers, 'list-id').replace(/<[^<>]*>\s*$/, '').trim().replace(/^"(.*)"$/, '$1')) || id
  const post = valueIn(headers, 'list-post').match(/<mailto:([^>?]+)/i)?.[1]
  return { id, name, ...(post && { post: decodeURIComponent(post) }) }
}
