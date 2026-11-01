/*
 * Search as people type it, Gmail's way: words and "phrases" anywhere in a message, and
 *   from:  to:  cc:  bcc:  with:  subject:  has:attachment  has:task  is:unread  is:read  is:starred  is:bulk
 *   before:2026-10-01  after:1.10.2026  older_than:2w  newer_than:3d  in:sent  rfc822msgid:<id@host>
 *   label:work  filename:pdf  larger:5M  smaller:100K  list:  deliveredto:  category:  is:important
 * each of them turned around by a leading -, and OR, in capitals, between two to find either; `me` in from:, to:, cc:, bcc:
 * and with: is the account's own addresses. Gmail reads all of it itself, but for with:, which is Dispatch's own: mail from,
 * to or copied to someone, and is:bulk, mail sent to many: newsletters, lists and what machines send. Other hosts get it as IMAP SEARCH.
 * `in:` says which folders to look in, for every host. has:task, mail a task not yet done was made from, is Dispatch's own
 * too, which `withTasks` turns into the Message-IDs of that mail before anything else reads the query.
 */

import { fold as folded, has as hasText, variants } from '../fold.ts'

export type Token = { negated: boolean; key: string | null; value: string; raw: string }

export type SearchObject = import('imapflow').SearchObject

export type Person = import('../api/mail.js').Person

export type Matched = { from?: Person | null; to?: Person[]; cc?: Person[]; bcc?: Person[]; subject?: string | null; snippet?: string | null; date: string; seen?: boolean; starred?: boolean; bulk?: boolean; attachment?: boolean | number; labels?: string[]; files?: { name: string }[] | null; messageId?: string | null }

export type MatchedEvent = { summary?: string | null; location?: string | null; description?: string | null; organizer?: Person | null; attendees?: Person[]; start: string; allDay?: boolean }

const DAY = 24 * 3600_000
const UNITS: Record<string, number> = { d: DAY, w: 7 * DAY, m: 30 * DAY, y: 365 * DAY }
// What `in:` may name, as the role of the folder it means.
const PLACES: Record<string, string> = {
  inbox: 'inbox',
  sent: 'sent',
  drafts: 'drafts',
  draft: 'drafts',
  done: 'archive',
  archive: 'archive',
  archived: 'archive',
  trash: 'trash',
  bin: 'trash',
  spam: 'spam',
  junk: 'spam',
  snoozed: 'snoozed',
  starred: 'starred',
  all: 'anywhere',
  anywhere: 'anywhere',
}

/**
 * The query in pieces: { negated, key, value, raw }, `key` null for a plain word or phrase.
 */
export function tokens(text: string) {
  const found: Token[] = []
  for (const match of text.matchAll(/(-?)(?:([a-z_]+|rfc822msgid):)?(?:"([^"]*)"?|(\S+))/gi)) {
    const [raw, minus, key, quoted, bare] = match
    const value = quoted ?? bare ?? ''
    if (!value && !key) continue
    found.push({ negated: Boolean(minus), key: key?.toLowerCase() ?? null, value, raw })
  }
  return found
}

/**
 * The query's terms but `in:`, in the groups that must all match: each group one term, or the terms that OR joins, of
 * which one will do. `a b OR c` is a, and b or c, as in Gmail.
 */
export function clauses(text: string) {
  const groups: Token[][] = []
  let joining = false
  for (const token of tokens(text).filter((t) => t.key !== 'in')) {
    if (token.raw === 'OR' && groups.length) joining = true
    else if (joining) (groups[groups.length - 1].push(token), (joining = false))
    else groups.push([token])
  }
  return groups
}

/**
 * Takes the `in:` terms out of a query: `places` are the roles or folder names they named (null for none),
 * `without` those they ruled out, and `text` the rest of the query.
 */
export function scope(text: string) {
  const places: string[] = []
  const without: string[] = []
  const rest: string[] = []
  for (const token of tokens(text)) {
    if (token.key !== 'in' || !token.value) rest.push(token.raw)
    else (token.negated ? without : places).push(PLACES[token.value.toLowerCase()] ?? token.value)
  }
  return { places: places.length ? places : null, without, text: rest.join(' ') }
}

/**
 * The query with each `has:task` as the Message-IDs of the mail open tasks were made from (`ids`, see tasks.js
 * `mailWithTasks`): any of them, or with a leading - none of them, as rfc822msgid: terms every host and the copy can find.
 * With no such mail, has:task finds nothing.
 */
export function withTasks(text: string, ids: string[]) {
  const isTask = (t: Token) => t.key === 'has' && /^tasks?$/i.test(t.value)
  if (!tokens(text).some(isTask)) return text
  const terms = (ids.length ? ids : ['none@dispatch.invalid']).map((id) => `rfc822msgid:${id.replace(/^<|>$/g, '')}`)
  const groups = clauses(text).flatMap((group) => {
    const others = group.filter((t) => !isTask(t)).map((t) => t.raw)
    const any = group.some((t) => isTask(t) && !t.negated) ? terms : []
    if (!group.some((t) => isTask(t) && t.negated)) return [[...others, ...any]]
    // None of them is a term for each, all of which must hold: beside others that OR joins, each goes with them.
    return terms.map((term) => [...others, ...any, `-${term}`])
  })
  const places = tokens(text).filter((t) => t.key === 'in').map((t) => t.raw)
  return [...groups.map((group) => group.join(' OR ')), ...places].join(' ')
}

/**
 * The query with a contact group's name (see groups.js) in from:, to:, cc:, bcc: or with: as each of its members: any of
 * them, or with a leading - none of them. A name with an @ is an address, and stays; so does one no group has.
 */
export function withGroups(text: string, groups: { name: string; members: { address: string }[] }[]) {
  if (!groups.length) return text
  const byName = new Map(groups.map((g) => [folded(g.name), g]))
  return text.replace(/(^|\s)(-?)(from|to|cc|bcc|with):("[^"]*"?|\S+)/gi, (all, space, minus, key, value) => {
    const name = value.replace(/^"|"$/g, '')
    const group = !name.includes('@') && byName.get(folded(name))
    // A group of no one with an address stands for nobody: the name stays as typed.
    if (!group || !group.members.length) return all
    return space + group.members.map((m) => `${minus}${key}:${m.address}`).join(minus ? ' ' : ' OR ')
  })
}

/**
 * A day as people write it: 2026-10-01, 2026/10/01, 1.10.2026 or 1.10.26; its start, in local time.
 */
export function day(value: string) {
  let match = value.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/)
  if (match) return valid(+match[1], +match[2], +match[3])
  match = value.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/)
  if (match) return valid(match[3].length === 2 ? 2000 + +match[3] : +match[3], +match[2], +match[1])
  return null
}

function valid(year: number, month: number, date: number): Date | null {
  const result = new Date(year, month - 1, date)
  return result.getMonth() === month - 1 && result.getDate() === date ? result : null
}

/**
 * `older_than:` and `newer_than:`: 3d, 2w, 6m, 1y back from now.
 */
export function ago(value: string, now: Date) {
  const match = value.match(/^(\d+)([dwmy])$/i)
  return match ? new Date(now.getTime() - +match[1] * UNITS[match[2].toLowerCase()]) : null
}

/**
 * A size as Gmail takes it, in bytes: 5M, 100K, 2G or a number of bytes; null for what is none.
 */
export function bytes(value: string) {
  const match = value.match(/^(\d+(?:\.\d+)?)\s*([kmg]?)b?$/i)
  return match ? Math.round(+match[1] * 1024 ** ' kmg'.indexOf(match[2].toLowerCase() || ' ')) : null
}

// Who `me` is, as from:me, to:me and the like say it: the account's own addresses.
const isMe = (value: string) => value.toLowerCase() === 'me'

// What the copy on this Mac can tell of `is:` and `has:`.
const IS = new Set(['unread', 'read', 'starred', 'flagged', 'bulk'])
// Gmail's operators the copy cannot answer, which the server is asked: the whole message's size, Gmail's categories, a
// list's or a delivery's address.
const SERVERS = new Set(['larger', 'smaller', 'size', 'category', 'list', 'deliveredto'])

/**
 * Whether a query has an operator the copy on this Mac cannot answer, so that the server is asked rather than its words
 * looked for: larger:, smaller:, category:, list:, deliveredto:, is: and has: but for what the copy keeps, and label:
 * where the host has no labels (`labels` false), as there it is the server's keywords.
 */
export function serversOnly(text: string, { labels = false } = {}) {
  return tokens(text).some(({ key, value }) => {
    if (!value || !key) return false
    if (SERVERS.has(key)) return true
    if (key === 'is') return !IS.has(value.toLowerCase())
    if (key === 'has') return !/^(attachments?|tasks?)$/i.test(value)
    return key === 'label' && !labels
  })
}

/**
 * One term as an ImapFlow search query, or null for one that is not a term (then it is searched for as text); `own` the account's addresses, which `me` means.
 */
function criterion({ key, value }: Token, now: Date, own: string[] = []): SearchObject | null {
  if (!value) return null
  const anyOf = (list: SearchObject[]) => (list.length > 1 ? { or: list } : list[0])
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
    // As in Gmail, whom a message is to includes its Cc and Bcc.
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
    // Where a host has no labels, its keywords are what come nearest.
    case 'label':
      return { keyword: value }
    // A message with attachments is, nearly always, multipart/mixed.
    case 'has':
      return /^attachments?$/i.test(value) ? { header: { 'content-type': 'multipart/mixed' } } : null
    // IMAP has no key for an attachment's name: it is in the headers of the attachment's part, which are in the text of a
    // message with attachments.
    case 'filename':
      return { header: { 'content-type': 'multipart/mixed' }, or: [{ text: value }] }
    // The message with that Message-ID, as a task names the mail it came from.
    case 'rfc822msgid':
      return { header: { 'message-id': value.replace(/^<|>$/g, '') } }
    case 'is': {
      // Mail sent to many says so in its headers, as mail.ts's isBulk reads them.
      if (value.toLowerCase() === 'bulk') return { or: [{ header: { 'list-id': true } }, { header: { 'list-unsubscribe': true } }] }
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
      return date && (key === 'older_than' ? { before: calendarDay(date) } : { since: calendarDay(date) })
    }
  }
  return null
}

/**
 * A local day as the date IMAP names it: ImapFlow writes a Date's day in UTC, so local midnight east of Greenwich would
 * ask for the day before; midnight UTC of the same calendar day asks for this one.
 */
const calendarDay = (date: Date) => new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))

/**
 * Every one of `list`, which has one or more. ImapFlow has no AND: each next one goes in a one-armed OR, which passes it
 * through as it is.
 */
function all(list: SearchObject[]) {
  const joined = list.reduceRight((next: SearchObject | null, c) => {
    if (!next) return c
    // A term that is an OR itself leaves no room for the next one beside it, so it goes in twice turned round.
    return { ...('or' in c ? { not: { not: c } } : c), or: [next] }
  }, null)
  return (joined as SearchObject)
}

/**
 * The query, without its `in:` terms, as an ImapFlow search query; `own` the account's addresses, which `me` means.
 */
export function criteria(text: string, now: Date = new Date(), own: string[] = []): SearchObject {
  const one: (token: Token) => SearchObject = (token): SearchObject => {
    const c = criterion(token, now, own) ?? { text: token.raw.replace(/^-/, '') }
    return token.negated ? { not: c } : c
  }
  const groups = clauses(text)
  const list = groups.map((group) => (group.length > 1 ? { or: group.map(one) } : one(group[0])))
  // Hosts with a full-text index, Dovecot's among them, leave out words such as "with" and "this", so that each word
  // alone finds nothing; the words as they were typed together still find what has them.
  const plain: (group: Token[]) => boolean = ([token, other]): boolean => !other && !token.key && !token.negated && !token.raw.startsWith('"')
  const words = list.filter((c, i) => plain(groups[i]))
  if (words.length > 1) list.splice(0, list.length, { or: [all(words), { text: words.map((w) => w.text).join(' ') }] }, ...list.filter((c) => !words.includes(c)))
  return list.length ? all(list) : { all: true }
}

/**
 * The query as Gmail reads it: with: in its words, from, to or cc, which Gmail says with braces; is:bulk as the
 * categories Gmail sorts such mail into.
 */
export function forGmail(text: string) {
  return text
    .replace(/(^|\s)(-?)with:("[^"]*"?|\S+)/gi, (all, space, minus, value) => `${space}${minus}{from:${value} to:${value} cc:${value}}`)
    .replace(/(^|\s)(-?)is:bulk\b/gi, (all, space, minus) => `${space}${minus}{category:promotions category:updates category:forums}`)
}

const named = (people: Person | Person[] | null | undefined) => [people ?? []].flat().map((p) => `${p.name ?? ''} <${p.address ?? ''}>`).join(', ')

/**
 * Whether a message as the list shows it ({ from, to, cc, bcc, subject, snippet, date, seen, starred, bulk, attachment, labels, files })
 * is one the query finds, without its `in:` terms: as the copy on this Mac finds it, but for words, which are looked for
 * in what the message shows, its people, subject and the start of its text; `me` in from:, to:, cc:, bcc: and with: is one
 * of `own`, the account's addresses. For mail as it arrives, before it is kept.
 */
export function matches(text: string, message: Matched, now: Date = new Date(), own: string[] = []) {
  const has: (haystack: string | null | undefined, needle: string) => boolean = (haystack, needle): boolean => hasText(haystack, needle.replace(/^"|"$/g, ''))
  const lists: Record<'from' | 'to' | 'cc' | 'bcc' | 'with', (Person | Person[] | null | undefined)[]> = { from: [message.from], to: [message.to, message.cc, message.bcc], cc: [message.cc], bcc: [message.bcc], with: [message.from, message.to, message.cc] }
  const people = { from: named(message.from), to: named((lists.to.flat().filter(Boolean) as Person[])), cc: named(message.cc), bcc: named(message.bcc) }
  // `me`, as in to:me, is one of the account's own addresses, by the whole address.
  const mine = new Set(own.map((a) => a.toLowerCase()))
  const isMine = (key: keyof typeof lists) => lists[key].flat().some((p) => p?.address && mine.has(p.address.toLowerCase()))
  const shows = `${message.subject ?? ''} ${message.snippet ?? ''} ${people.from} ${people.to}`
  // A "phrase" is its words together and in order, as the copy finds it; each word on its own may be anywhere.
  const shown = ` ${(folded(shows).match(/[\p{L}\p{N}]+/gu) ?? []).join(' ')} `
  const words = (raw: string) => {
    const phrase = raw.replace(/^-/, '')
    // As the copy finds it: as typed, and as typed with ae, oe and ue for ä, ö and ü.
    return variants(phrase).some((variant) => {
      const list = variant.match(/[\p{L}\p{N}]+/gu) ?? []
      if (!list.length) return false
      // As the copy finds a bare word: as the start of a longer one, not inside it.
      return phrase.startsWith('"') ? shown.includes(` ${list.join(' ')} `) : list.every((w: string) => shown.includes(` ${w}`))
    })
  }
  const one = ({ key, value, raw }: Token) => {
    if (!value) return words(raw)
    switch (key) {
      case null:
        return words(raw)
      case 'from':
      case 'to':
      case 'cc':
      case 'bcc':
        return isMe(value) && mine.size ? isMine(key) : has(people[key], value)
      case 'with':
        return isMe(value) && mine.size ? isMine(key) : has(`${people.from} ${people.to}`, value)
      case 'subject':
        return has(message.subject, value)
      case 'has':
        return /^attachments?$/i.test(value) ? Boolean(message.attachment) : words(raw)
      case 'rfc822msgid':
        return message.messageId === `<${value.replace(/^<|>$/g, '')}>`
      // Gmail's labels, as the copy finds them: by their folders' paths, whatever their case, a - for a / or a space.
      case 'label': {
        const wanted = value.toLowerCase()
        return (message.labels ?? []).some((l) => l.toLowerCase() === wanted || l.toLowerCase().replace(/[\s/]/g, '-') === wanted.replace(/[\s/]/g, '-'))
      }
      // An attachment by its name, where it is known; mail as it arrives has not always had them read.
      case 'filename':
        return (message.files ?? []).some((f) => has(f.name, value))
      case 'is': {
        const flags: Record<string, boolean> = { unread: !message.seen, read: Boolean(message.seen), starred: Boolean(message.starred), flagged: Boolean(message.starred), bulk: Boolean(message.bulk) }
        return flags[value.toLowerCase()] ?? words(raw)
      }
      case 'before':
      case 'after':
      case 'since':
      case 'older_than':
      case 'newer_than': {
        const date = key.endsWith('_than') ? ago(value, now) : day(value)
        if (!date) return words(raw)
        return key === 'before' || key === 'older_than' ? new Date(message.date) < date : new Date(message.date) >= date
      }
    }
    return words(raw)
  }
  return clauses(text).every((group) => group.some((token) => one(token) !== token.negated))
}

// What only mail has: an event never has it, and has it turned around always.
const MAIL_ONLY = new Set(['cc', 'bcc', 'has', 'is', 'rfc822msgid'])

/**
 * Whether an event ({ summary, location, description, organizer, attendees, start, allDay }, people as { name, address })
 * is one the query finds: words and "phrases" in what it says, where and who, a word also as the start of a longer one;
 * from: whoever organizes it, to: whoever is invited, with: either, subject: its title, and before:, after:, older_than:
 * and newer_than: by when it starts. What only mail has (is:unread, has:attachment, cc:…) it never matches, and a query
 * naming folders with in:, but for in:anywhere, finds no events.
 */
export function matchesEvent(text: string, event: MatchedEvent, now: Date = new Date()) {
  const { places } = scope(text)
  if (places && !places.every((p) => p === 'anywhere')) return false
  const organizer = named(event.organizer ? [event.organizer] : [])
  const attendees = named(event.attendees ?? [])
  const all = folded([event.summary, event.location, event.description, organizer, attendees].join(' \n '))
  const known = [...new Set(all.match(/[\p{L}\p{N}]+/gu) ?? [])]
  const has: (haystack: string | null | undefined, needle: string) => boolean = (haystack, needle): boolean => hasText(haystack, needle.replace(/^"|"$/g, ''))
  const words = (raw: string) => {
    const phrase = raw.replace(/^-/, '')
    return variants(phrase).some((variant) => {
      const list = variant.match(/[\p{L}\p{N}]+/gu) ?? []
      if (phrase.startsWith('"')) return (all.match(/[\p{L}\p{N}]+/gu) ?? []).join(' ').includes(list.join(' '))
      return list.every((w: string) => known.some((k) => k.startsWith(w)))
    })
  }
  const start = new Date(event.allDay || event.start.length === 10 ? `${event.start.slice(0, 10)}T00:00:00` : event.start)
  const one = ({ key, value, raw }: Token) => {
    if (!value) return words(raw)
    switch (key) {
      case null:
        return words(raw)
      case 'from':
        return has(organizer, value)
      case 'to':
        return has(attendees, value)
      case 'with':
        return has(`${organizer} ${attendees}`, value)
      case 'subject':
        return has(event.summary, value)
      case 'before':
      case 'after':
      case 'since':
      case 'older_than':
      case 'newer_than': {
        const date = key.endsWith('_than') ? ago(value, now) : day(value)
        if (!date) return words(raw)
        return key === 'before' || key === 'older_than' ? start < date : start >= date
      }
    }
    return MAIL_ONLY.has(key) ? false : words(raw)
  }
  return clauses(text).every((group) => group.some((token) => one(token) !== token.negated))
}
