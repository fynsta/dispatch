/*
 * Mailing lists, by the headers their mail carries: List-Id (RFC 2919) names the list, List-Post (RFC 2369) says where
 * mail to it goes, or NO for a list that takes none, as an announcement list.
 */

/** A header's value in raw header text, its folded lines joined. */
const valueIn = (headers, name) => headers.replace(/\r?\n[ \t]+/g, ' ').match(new RegExp(`^${name}:(.*)$`, 'im'))?.[1].trim() ?? ''

/** The list a message came through, by its List-Id's identifier: what is in its <>, or all of it where a list leaves them out. */
export function listIdOf(headers) {
  const value = valueIn(headers, 'list-id')
  return (value.match(/<([^>]+)>/)?.[1] ?? value).trim().toLowerCase() || null
}

/** The list a message came through, from its raw headers: its ID, its name, and the address that writes to it, if it takes mail. */
export function listOf(headers) {
  const id = listIdOf(headers)
  if (!id) return null
  const name = valueIn(headers, 'list-id').replace(/<[^>]*>/, '').trim().replace(/^"(.*)"$/, '$1') || id
  const post = valueIn(headers, 'list-post').match(/<mailto:([^>?]+)/i)?.[1]
  return { id, name, ...(post && { post: decodeURIComponent(post) }) }
}
