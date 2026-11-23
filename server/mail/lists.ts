/*
 * Mailing lists, read from message headers: List-Id (RFC 2919) identifies the list, List-Post (RFC 2369) gives the
 * posting address, or NO for lists that take no mail (announcements).
 */

import libmime from 'libmime'
import { headerIn } from '../text/mime.ts'
import type { MailingList } from '../api/mail.js'

const valueIn = (headers: string, name: string) => headerIn(headers, name) ?? ''

/** The lower-cased List-Id identifier: the text in <>, or the whole value when the list leaves out the brackets. */
export function listIdOf(headers: string) {
  const value = valueIn(headers, 'list-id')
  // The identifier is the last <> of the value; the name before it may hold <> too, and an empty <> identifies nothing.
  const bracketed = value.match(/<([^<>]*)>\s*$/)
  return (bracketed ? bracketed[1] : value.includes('<') ? '' : value).trim().toLowerCase() || null
}

/** The list a message came through (id, name, posting address if it takes mail), or null. */
export function listOf(headers: string): MailingList | null {
  const id = listIdOf(headers)
  if (!id) return null
  const name = libmime.decodeWords(valueIn(headers, 'list-id').replace(/<[^<>]*>\s*$/, '').trim().replace(/^"(.*)"$/, '$1')) || id
  const post = valueIn(headers, 'list-post').match(/<mailto:([^>?]+)/i)?.[1]
  return { id, name, ...(post && { post: decodeURIComponent(post) }) }
}
