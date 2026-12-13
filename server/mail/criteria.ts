import { ago, bytes, clauses, day, flagOf, gmailLabel, isMe, isPeopleKey, PEOPLE_HEADERS, SYNONYMS, type Token } from '../query.ts'
import { ATTACHED, BULK_HEADERS } from './messages.ts'
import { bareId } from '../text/addresses.ts'
import { addDays } from '../text/dates.ts'
import type { SearchObject } from 'imapflow'

export const anyOf = (list: SearchObject[]): SearchObject => (list.length > 1 ? { or: list } : list[0])

function criterion({ key, value }: Token, now: Date, own: string[] = []): SearchObject | null {
  if (!value) return null
  const whom = (header: string): SearchObject => (isMe(value) && own.length ? anyOf(own.map((address) => ({ [header]: address }))) : { [header]: value })
  if (isPeopleKey(key)) return anyOf(PEOPLE_HEADERS[key].map(whom))
  switch (key) {
    case null:
      return { text: value }
    case 'subject':
      return { [key]: value }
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
    case 'label':
      return { keyword: value }
    case 'has':
      return /^attachments?$/i.test(value) ? { header: { 'content-type': ATTACHED } } : null
    // IMAP has no search key for an attachment's name; it is in the part's headers, which TEXT searches.
    case 'filename':
      return { header: { 'content-type': ATTACHED }, or: [{ text: value }] }
    case 'rfc822msgid':
      return { header: { 'message-id': bareId(value) } }
    case 'is': {
      const flag = flagOf(value)
      if (flag?.field === 'bulk')
        return {
          or: BULK_HEADERS.flatMap(({ name, values, not }): SearchObject[] =>
            values ? values.map((v) => ({ header: { [name]: v } })) : [{ header: { [name]: true }, ...(not && { not: { header: { [name]: not } } }) }],
          ),
        }
      return flag ? { [flag.field === 'starred' ? 'flagged' : flag.field]: flag.value } : null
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
      return date && (key === 'older_than' ? { before: calendarDay(addDays(date, 1)) } : { since: calendarDay(date) })
    }
  }
  return null
}

// ImapFlow writes a Date's day in UTC: local midnight east of Greenwich would ask for the previous day.
const calendarDay = (date: Date) => new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))

// ImapFlow has no AND: each further query is wrapped in a one-armed OR, which passes it through.
function all(list: SearchObject[]) {
  const joined = list.reduceRight((next: SearchObject | null, c) => {
    if (!next) return c
    return { ...('or' in c ? { not: { not: c } } : c), or: [next] }
  }, null)
  return (joined as SearchObject)
}

export function criteria(text: string, now: Date = new Date(), own: string[] = []): SearchObject {
  const one: (token: Token) => SearchObject = (token): SearchObject => {
    const c = criterion(token, now, own) ?? { text: token.raw.replace(/^-/, '') }
    return token.negated ? { not: c } : c
  }
  const groups = clauses(text)
  const list = groups.map((group) => (group.length > 1 ? { or: group.map(one) } : one(group[0])))
  // Hosts with a full-text index (Dovecot) drop stop words such as "with", so one alone finds nothing; the words as one phrase still match.
  const plain: (group: Token[]) => boolean = ([token, other]): boolean => !other && !token.key && !token.negated && !token.raw.startsWith('"')
  const words = list.filter((c, i) => plain(groups[i]))
  if (words.length > 1) list.splice(0, list.length, { or: [all(words), { text: words.map((w) => w.text).join(' ') }] }, ...list.filter((c) => !words.includes(c)))
  return list.length ? all(list) : { all: true }
}

export function forGmail(text: string) {
  return text
    .replace(/(^|\s)(-?)([a-z_]+):/gi, (all, space, minus, key) => (SYNONYMS[key.toLowerCase()] ? `${space}${minus}${SYNONYMS[key.toLowerCase()]}:` : all))
    .replace(/(^|\s)(-?)with:("[^"]*"?|\S+)/gi, (all, space, minus, value) => `${space}${minus}{${PEOPLE_HEADERS.with.map((header) => `${header}:${value}`).join(' ')}}`)
    .replace(/(^|\s)(-?)is:bulk\b/gi, (all, space, minus) => `${space}${minus}{category:promotions category:updates category:forums}`)
    .replace(/(^|\s)(-?)label:("[^"]*"?|\S+)/gi, (all, space, minus, value) => `${space}${minus}label:${gmailLabel(value.replace(/^"|"$/g, ''))}`)
}
