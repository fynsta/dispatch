/*
 * Gmail-style search syntax: words and "phrases" anywhere in a message, plus
 *   from:  to:  cc:  bcc:  with:  subject:  has:attachment  has:task  is:unread  is:read  is:starred  is:bulk
 *   before:2026-10-01  after:1.10.2026  older_than:2w  newer_than:3d  in:sent  rfc822msgid:<id@host>
 *   label:work  filename:pdf  larger:5M  smaller:100K  list:  deliveredto:  category:  is:important
 * Any term can be negated with a leading -, and `OR` (capitals) between two terms matches either; `me` in from:, to:,
 * cc:, bcc: and with: means the account's own addresses. Gmail evaluates all of it itself except `with:` (mail from, to
 * or cc someone) and `is:bulk` (mail sent to many: newsletters, lists, machine-sent), which are Dispatch's own. Other
 * hosts get an IMAP SEARCH (mail/criteria.ts writes both). `in:` selects the folders to search, for every host. `has:task` (mail that an open task was
 * made from) is also Dispatch's own: `withTasks` turns it into those Message-IDs before anything else reads the query.
 *
 * Events, tasks, people and feed items read the same language, each the terms it has (see their matchers); a term of
 * the language one doesn't read matches nothing there. `title:` is `subject:`; `is:done` and `is:open` are tasks'.
 */

import { fold as folded, has as hasText, variants } from './text/fold.ts'
import { bracketed, idQuery, ownBy } from './text/addresses.ts'
import { DAY_MS, dayOf, isDayOf, msOf } from './text/dates.ts'
import type { Person } from './api/mail.js'

export type Token = { negated: boolean; key: string | null; value: string; raw: string }

export type Matched = { from?: Person | null; to?: Person[]; cc?: Person[]; bcc?: Person[]; subject?: string | null; snippet?: string | null; date: string; seen?: boolean; starred?: boolean; bulk?: boolean; attachment?: boolean | number; labels?: string[]; files?: { name: string }[] | null; messageId?: string | null }

export type MatchedEvent = { summary?: string | null; location?: string | null; description?: string | null; organizer?: Person | null; attendees?: Person[]; start: string; allDay?: boolean; calendar?: string | null }

/** A task as searches read it: `due` a day (YYYY-MM-DD) or an instant, `list` its list's name. */
export type MatchedTask = { title: string; notes?: string | null; due?: string | null; done?: string | boolean | null; list?: string | null }

export type MatchedPerson = { name?: string | null; address: string; addresses?: string[]; organization?: string | null; domain?: string | null }

// Other names a key goes by, read as the key itself.
export const SYNONYMS: Record<string, string> = { title: 'subject' }

const UNITS: Record<string, number> = { d: DAY_MS, w: 7 * DAY_MS, m: 30 * DAY_MS, y: 365 * DAY_MS }
// The names `in:` accepts, mapped to folder roles.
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

/** Tokenizes the query into { negated, key, value, raw }; `key` is null for a plain word or phrase. */
export function tokens(text: string) {
  const found: Token[] = []
  for (const match of text.matchAll(/(-?)(?:([a-z_]+|rfc822msgid):)?(?:"([^"]*)"?|(\S+))/gi)) {
    const [raw, minus, key, quoted, bare] = match
    const value = quoted ?? bare ?? ''
    if (!value && !key) continue
    const named = key?.toLowerCase()
    found.push({ negated: Boolean(minus), key: named ? (SYNONYMS[named] ?? named) : null, value, raw })
  }
  return found
}

/** A search's plain words, without operators like from: or is:. */
export const plainWords = (text: string) =>
  tokens(text)
    .filter((token) => !token.key)
    .map((token) => token.raw)
    .join(' ')

/**
 * The query's terms except `in:`, as groups that must all match; a group is one term or terms joined by OR (any one
 * suffices). `a b OR c` is: a, and (b or c), as in Gmail.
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
 * Splits the `in:` terms from a query: `places` are the roles or folder names they named (null for none), `without`
 * those they excluded, and `text` the rest of the query.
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
 * Rewrites each `has:task` as rfc822msgid: terms for the Message-IDs (`ids`, see tasks `mailWithTasks`) of mail that open
 * tasks were made from: any of them, or with a leading - none of them. Every host and the cache can answer
 * rfc822msgid:. With no such mail, has:task matches nothing.
 */
export function withTasks(text: string, ids: string[]) {
  const isTask = (t: Token) => t.key === 'has' && /^tasks?$/i.test(t.value)
  if (!tokens(text).some(isTask)) return text
  const terms = (ids.length ? ids : ['none@dispatch.invalid']).map(idQuery)
  const groups = clauses(text).flatMap((group) => {
    const others = group.filter((t) => !isTask(t)).map((t) => t.raw)
    const any = group.some((t) => isTask(t) && !t.negated) ? terms : []
    if (!group.some((t) => isTask(t) && t.negated)) return [[...others, ...any]]
    // Negated: the message must match none of the IDs, so each becomes its own term (all must hold); within an OR group, each is added to that group.
    return terms.map((term) => [...others, ...any, `-${term}`])
  })
  const places = tokens(text).filter((t) => t.key === 'in').map((t) => t.raw)
  return [...groups.map((group) => group.join(' OR ')), ...places].join(' ')
}

/**
 * Expands a contact group's name (see groups.ts) in from:, to:, cc:, bcc: or with: into each of its members: any of them,
 * or with a leading - none of them. A name containing @ is an address and stays; so does a name no group has.
 */
export function withGroups(text: string, groups: { name: string; members: { address: string }[] }[]) {
  if (!groups.length) return text
  const byName = new Map(groups.map((g) => [folded(g.name), g]))
  return text.replace(/(^|\s)(-?)(from|to|cc|bcc|with):("[^"]*"?|\S+)/gi, (all, space, minus, key, value) => {
    const name = value.replace(/^"|"$/g, '')
    const group = !name.includes('@') && byName.get(folded(name))
    // A group with no addressable members expands to nothing, so the name stays as typed.
    if (!group || !group.members.length) return all
    return space + group.members.map((m) => `${minus}${key}:${m.address}`).join(minus ? ' ' : ' OR ')
  })
}

/** Parses a day written as 2026-10-01, 2026/10/01, 1.10.2026 or 1.10.26 into its start in local time. */
export function day(value: string) {
  let match = value.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/)
  if (match) return valid(+match[1], +match[2], +match[3])
  match = value.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/)
  if (match) return valid(match[3].length === 2 ? 2000 + +match[3] : +match[3], +match[2], +match[1])
  return null
}

const valid = (year: number, month: number, date: number): Date | null => (isDayOf(year, month, date) ? new Date(year, month - 1, date) : null)

/** Parses `older_than:`/`newer_than:` values (3d, 2w, 6m, 1y) into the date that far back from `now`. */
export function ago(value: string, now: Date) {
  const match = value.match(/^(\d+)([dwmy])$/i)
  return match ? new Date(now.getTime() - +match[1] * UNITS[match[2].toLowerCase()]) : null
}

/** Parses a Gmail size (5M, 100K, 2G or plain bytes) into bytes; null if invalid. */
export function bytes(value: string) {
  const match = value.match(/^(\d+(?:\.\d+)?)\s*([kmg]?)b?$/i)
  return match ? Math.round(+match[1] * 1024 ** ' kmg'.indexOf(match[2].toLowerCase() || ' ')) : null
}

// `me` in from:me, to:me and similar means the account's own addresses.
export const isMe = (value: string) => value.toLowerCase() === 'me'

const IS = new Map<string, { field: 'seen' | 'starred' | 'bulk'; value: boolean }>([
  ['unread', { field: 'seen', value: false }],
  ['read', { field: 'seen', value: true }],
  ['starred', { field: 'starred', value: true }],
  ['flagged', { field: 'starred', value: true }],
  ['bulk', { field: 'bulk', value: true }],
])

/** What an `is:` value the local cache can answer asks of a summary: the field it reads, and the value it wants there. */
export const isTerm = (value: string) => IS.get(value.toLowerCase())
// Gmail operators the cache can't answer, so the server is asked: total message size, Gmail categories, and list or
// delivery addresses.
const SERVERS = new Set(['larger', 'smaller', 'size', 'category', 'list', 'deliveredto'])

/**
 * Whether the query has an operator the local cache can't answer, so the server must be asked instead: larger:,
 * smaller:, category:, list:, deliveredto:, is: and has: values the cache doesn't store, and label: on hosts without
 * labels (`labels` false), where it maps to the server's keywords.
 */
export function serversOnly(text: string, { labels = false } = {}) {
  return tokens(text).some(({ key, value }) => {
    if (!value || !key) return false
    if (SERVERS.has(key)) return true
    if (key === 'is') return !isTerm(value)
    if (key === 'has') return !/^(attachments?|tasks?)$/i.test(value)
    return key === 'label' && !labels
  })
}

/** A label's name as Gmail's search takes it: lowercase, with `-` for each space and `/`. */
export const gmailLabel = (name: string) => name.toLowerCase().replace(/[\s/]/g, '-')

const named = (people: Person | Person[] | null | undefined) => [people ?? []].flat().map((p) => `${p.name ?? ''} <${p.address ?? ''}>`).join(', ')

const has = (haystack: string | null | undefined, needle: string) => hasText(haystack, needle.replace(/^"|"$/g, ''))

const DATED = new Set(['before', 'after', 'since', 'older_than', 'newer_than'])

/** Whether `at` is on the side of the day a before:, after:, since:, older_than: or newer_than: term names; null when its value names none. */
function onSide({ key, value }: Token, at: Date, now: Date) {
  const date = key?.endsWith('_than') ? ago(value, now) : day(value)
  if (!date) return null
  return key === 'before' || key === 'older_than' ? at < date : at >= date
}

/**
 * Whether `text` has a typed word or "phrase", like the cache: a phrase as whole words together and in order, each other
 * word as the start of one of its words, as typed or with ae/oe/ue for ä/ö/ü.
 */
function wordsIn(text: string) {
  const shown = ` ${(folded(text).match(/[\p{L}\p{N}]+/gu) ?? []).join(' ')} `
  return (raw: string) => {
    const phrase = raw.replace(/^-/, '')
    return variants(phrase).some((variant) => {
      const list = variant.match(/[\p{L}\p{N}]+/gu) ?? []
      if (!list.length) return false
      return phrase.startsWith('"') ? shown.includes(` ${list.join(' ')} `) : list.every((w) => shown.includes(` ${w}`))
    })
  }
}

/** Whether every group of the query has a term `one` holds for, a negated term holding where `one` doesn't. */
const holds = (text: string, one: (token: Token) => boolean) => clauses(text).every((group) => group.some((token) => one(token) !== token.negated))

/** Whether `text` has the search's plain words and "phrases" as mail is searched for them (`-`, OR); its other terms are left out. */
export function matchesWords(text: string, query: string) {
  const words = wordsIn(text)
  return holds(plainWords(query), (token) => words(token.raw))
}

/** Whether a message sent `at` is on the side of the query's date terms, its other terms taken to hold: for what IMAP, which reads only whole days, found. */
export const withinDates = (text: string, at: Date, now: Date = new Date()) =>
  holds(text, (token) => (token.key && DATED.has(token.key) ? (onSide(token, at, now) ?? !token.negated) : !token.negated))

// Every key of the language. A section reading none of a term's key never matches it, and always matches it negated; a key not here is words.
export const KEYS = new Set(['from', 'to', 'cc', 'bcc', 'with', 'subject', 'has', 'is', 'in', 'rfc822msgid', 'label', 'filename', ...DATED, ...SERVERS])

type Reads = Partial<Record<string, (value: string) => boolean>>

/** Whether the query holds for an item with words `words`, dated `at`, reading the terms `reads` holds by key. */
function reading(text: string, words: (raw: string) => boolean, at: Date | null, reads: Reads, now: Date) {
  return holds(text, (token) => {
    const { key, value, raw } = token
    if (!key || !value) return words(raw)
    if (DATED.has(key)) return (at && onSide(token, at, now)) ?? words(raw)
    const read = reads[key]
    return read ? read(value) : !KEYS.has(key) && words(raw)
  })
}

export const isAnywhere = (place: string) => PLACES[place.toLowerCase()] === 'anywhere'

/** The query's `in:` terms as groups, as `clauses` gives the rest: the places it names as one (any will do), each it excludes alone. */
export function placeClauses(text: string) {
  const named = tokens(text).filter((t) => t.key === 'in' && t.value)
  const wanted = named.filter((t) => !t.negated)
  return [...(wanted.length ? [wanted] : []), ...named.filter((t) => t.negated).map((t) => [t])]
}

/** Whether an item in the places named `names` (a calendar, a list) is where the query's `in:` terms send it. */
function placed(text: string, names: (string | null | undefined)[]) {
  const at = (value: string) => isAnywhere(value) || names.some((name) => has(name, value))
  return placeClauses(text).every((group) => group.some((t) => at(t.value) !== t.negated))
}

const timeOf = (at: string, allDay = at.length === 10) => (allDay ? dayOf(at.slice(0, 10)) : new Date(msOf(at)))

/**
 * Whether the query's words hit an item's title, not only the rest of it: a message's subject, an event's or a feed
 * item's summary, a task's title, a person's name. False for a query without words.
 */
export const inTitle = (text: string, title: string | null | undefined) => Boolean(plainWords(text)) && matchesWords(title ?? '', text)

/**
 * Whether a list summary ({ from, to, cc, bcc, subject, snippet, date, seen, starred, bulk, attachment, labels, files })
 * matches the query, ignoring `in:` terms. Mirrors the cache's search except that words are matched only against what
 * the summary has: people, subject and the start of the text. `me` is one of `own`. For mail as it arrives, before it
 * is cached.
 */
export function matches(text: string, message: Matched, now: Date = new Date(), own: string[] = []) {
  const lists: Record<'from' | 'to' | 'cc' | 'bcc' | 'with', (Person | Person[] | null | undefined)[]> = { from: [message.from], to: [message.to, message.cc, message.bcc], cc: [message.cc], bcc: [message.bcc], with: [message.from, message.to, message.cc] }
  const people = { from: named(message.from), to: named((lists.to.flat().filter(Boolean) as Person[])), cc: named(message.cc), bcc: named(message.bcc) }
  // `me` (to:me) matches any of the account's own addresses, as a whole address.
  const isOwn = ownBy(own)
  const isMine = (key: keyof typeof lists) => lists[key].flat().some((p) => p && isOwn(p))
  const who = (key: keyof typeof lists, within: string) => (value: string) => (isMe(value) && own.length ? isMine(key) : has(within, value))
  const words = wordsIn(`${message.subject ?? ''} ${message.snippet ?? ''} ${people.from} ${people.to}`)
  return reading(text, words, new Date(message.date), {
    from: who('from', people.from),
    to: who('to', people.to),
    cc: who('cc', people.cc),
    bcc: who('bcc', people.bcc),
    with: who('with', `${people.from} ${people.to}`),
    subject: (value) => has(message.subject, value),
    has: (value) => (/^attachments?$/i.test(value) ? Boolean(message.attachment) : words(`has:${value}`)),
    rfc822msgid: (value) => message.messageId === bracketed(value),
    // Labels match folder paths like the cache: case-insensitively, with `-` standing for `/` or a space.
    label: (value) => (message.labels ?? []).some((l) => gmailLabel(l) === gmailLabel(value)),
    // Attachment name, where known; mail that is just arriving may not have its attachment names read yet.
    filename: (value) => (message.files ?? []).some((f) => has(f.name, value)),
    is: (value) => {
      const is = isTerm(value)
      return is ? Boolean(message[is.field]) === is.value : words(`is:${value}`)
    },
  }, now)
}

/**
 * Whether an event matches the query: words and "phrases" in its text, location and people; from: is the organizer,
 * to: the invitees, with: either, subject: the title, in: the calendar, and the dates its start.
 */
export function matchesEvent(text: string, event: MatchedEvent, now: Date = new Date()) {
  const organizer = named(event.organizer ? [event.organizer] : [])
  const attendees = named(event.attendees ?? [])
  const words = wordsIn([event.summary, event.location, event.description, organizer, attendees].join(' \n '))
  return placed(text, [event.calendar]) && reading(text, words, timeOf(event.start, Boolean(event.allDay)), {
    from: (value) => has(organizer, value),
    to: (value) => has(attendees, value),
    with: (value) => has(`${organizer} ${attendees}`, value),
    subject: (value) => has(event.summary, value),
  }, now)
}

/** Whether a task matches the query: words in its title and notes, subject: its title, in: its list, is:done or is:open, and the dates its due day. */
export function matchesTask(text: string, task: MatchedTask, now: Date = new Date()) {
  const states: Record<string, boolean> = { done: Boolean(task.done), open: !task.done }
  return placed(text, [task.list]) && reading(text, wordsIn(`${task.title} ${task.notes ?? ''}`), task.due ? timeOf(task.due) : null, {
    subject: (value) => has(task.title, value),
    is: (value) => states[value.toLowerCase()] ?? false,
  }, now)
}

/** Whether a person matches the query: words in their name, addresses and organisation, with: their name or an address. */
export function matchesPerson(text: string, person: MatchedPerson) {
  const known = [person.name, person.address, ...(person.addresses ?? [])].join(' ')
  return placed(text, []) && reading(text, wordsIn(`${known} ${person.organization ?? ''} ${person.domain ?? ''}`), null, {
    with: (value) => has(known, value),
  }, new Date())
}
