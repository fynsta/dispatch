// A search (query.ts) as the mail servers take it: an IMAP SEARCH for most hosts, Gmail's own syntax for Gmail. The copy
// of mail answers the same search in cacheQuery.ts.
import { ago, bytes, clauses, day, gmailLabel, isMe, SYNONYMS, type Token } from '../query.ts'
import { bareId } from '../text/addresses.ts'
import { addDays } from '../text/dates.ts'
import type { SearchObject } from 'imapflow'

/** A search for messages any of `list` finds; undefined for an empty list. */
export const anyOf = (list: SearchObject[]): SearchObject => (list.length > 1 ? { or: list } : list[0])

/** One term as an ImapFlow search query, or null if it isn't a recognized term (it is then searched as text). `own` is what `me` means. */
function criterion({ key, value }: Token, now: Date, own: string[] = []): SearchObject | null {
  if (!value) return null
  const whom: (field: 'from' | 'to' | 'cc' | 'bcc') => SearchObject = (field): SearchObject => (isMe(value) && own.length ? anyOf(own.map((address) => ({ [field]: address }))) : { [field]: value })
  switch (key) {
    case null:
      return { text: value }
    case 'from':
    case 'cc':
    case 'bcc':
      return whom(key)
    case 'subject':
      return { [key]: value }
    // `to:` also matches Cc and Bcc, like Gmail.
    case 'to':
      return { or: [whom('to'), whom('cc'), whom('bcc')] }
    case 'with':
      return { or: [whom('from'), whom('to'), whom('cc')] }
    case 'larger':
    case 'size':
    case 'smaller': {
      const size = bytes(value)
      return size == null ? null : { [key === 'smaller' ? 'smaller' : 'larger']: size }
    }
    case 'list':
      return { header: { 'list-id': value } }
    case 'deliveredto':
      return { header: { 'delivered-to': value } }
    // Hosts without labels have IMAP keywords, the nearest equivalent.
    case 'label':
      return { keyword: value }
    // A message with attachments is almost always multipart/mixed.
    case 'has':
      return /^attachments?$/i.test(value) ? { header: { 'content-type': 'multipart/mixed' } } : null
    // IMAP has no search key for an attachment's name; it appears in the attachment part's headers, which are part of the
    // TEXT of a message with attachments.
    case 'filename':
      return { header: { 'content-type': 'multipart/mixed' }, or: [{ text: value }] }
    // The message with that Message-ID (how a task refers to its source mail).
    case 'rfc822msgid':
      return { header: { 'message-id': bareId(value) } }
    case 'is': {
      // The headers isBulk (mail/messages.ts) reads; the robot senders it also counts aren't a header to search for.
      if (value.toLowerCase() === 'bulk')
        return {
          or: [
            { header: { 'list-id': true } },
            { header: { 'list-unsubscribe': true } },
            ...['bulk', 'list', 'junk'].map((precedence) => ({ header: { precedence } })),
            { header: { 'auto-submitted': true }, not: { header: { 'auto-submitted': 'no' } } },
          ],
        }
      const flags: Record<string, SearchObject> = { unread: { seen: false }, read: { seen: true }, starred: { flagged: true }, flagged: { flagged: true } }
      const flag = flags[value.toLowerCase()]
      return flag ?? null
    }
    case 'before':
    case 'after':
    case 'since': {
      const date = day(value)
      return date && (key === 'before' ? { before: calendarDay(date) } : { since: calendarDay(date) })
    }
    case 'older_than':
    case 'newer_than': {
      const date = ago(value, now)
      // The whole day the age ends in; searchPage keeps those of the exact age (withinDates).
      return date && (key === 'older_than' ? { before: calendarDay(addDays(date, 1)) } : { since: calendarDay(date) })
    }
  }
  return null
}

/**
 * A local day as the Date IMAP needs: ImapFlow writes a Date's day in UTC, so local midnight east of Greenwich would
 * ask for the previous day; midnight UTC of the same calendar day asks for the right one.
 */
const calendarDay = (date: Date) => new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))

/**
 * ANDs the non-empty `list` of search queries. ImapFlow has no AND, so each further query is wrapped in a one-armed OR,
 * which passes it through unchanged.
 */
function all(list: SearchObject[]) {
  const joined = list.reduceRight((next: SearchObject | null, c) => {
    if (!next) return c
    // A term that is itself an OR has no room for a second operand, so it is put in twice, with the operands swapped.
    return { ...('or' in c ? { not: { not: c } } : c), or: [next] }
  }, null)
  return (joined as SearchObject)
}

/** The query without its `in:` terms as an ImapFlow search query; `own` is what `me` means. */
export function criteria(text: string, now: Date = new Date(), own: string[] = []): SearchObject {
  const one: (token: Token) => SearchObject = (token): SearchObject => {
    const c = criterion(token, now, own) ?? { text: token.raw.replace(/^-/, '') }
    return token.negated ? { not: c } : c
  }
  const groups = clauses(text)
  const list = groups.map((group) => (group.length > 1 ? { or: group.map(one) } : one(group[0])))
  // Hosts with a full-text index (Dovecot among them) drop stop words such as "with" and "this", so such a word alone
  // finds nothing; the typed words together as one phrase still match.
  const plain: (group: Token[]) => boolean = ([token, other]): boolean => !other && !token.key && !token.negated && !token.raw.startsWith('"')
  const words = list.filter((c, i) => plain(groups[i]))
  if (words.length > 1) list.splice(0, list.length, { or: [all(words), { text: words.map((w) => w.text).join(' ') }] }, ...list.filter((c) => !words.includes(c)))
  return list.length ? all(list) : { all: true }
}

/**
 * The query rewritten for Gmail: `with:` as from, to or cc in braces (Gmail's OR syntax); `is:bulk` as the categories
 * Gmail sorts such mail into; `label:` with the label's name as Gmail's search takes it.
 */
export function forGmail(text: string) {
  return text
    .replace(/(^|\s)(-?)([a-z_]+):/gi, (all, space, minus, key) => (SYNONYMS[key.toLowerCase()] ? `${space}${minus}${SYNONYMS[key.toLowerCase()]}:` : all))
    .replace(/(^|\s)(-?)with:("[^"]*"?|\S+)/gi, (all, space, minus, value) => `${space}${minus}{from:${value} to:${value} cc:${value}}`)
    .replace(/(^|\s)(-?)is:bulk\b/gi, (all, space, minus) => `${space}${minus}{category:promotions category:updates category:forums}`)
    .replace(/(^|\s)(-?)label:("[^"]*"?|\S+)/gi, (all, space, minus, value) => `${space}${minus}label:${gmailLabel(value.replace(/^"|"$/g, ''))}`)
}
