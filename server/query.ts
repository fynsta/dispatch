import { fold as folded, foldedWords, has as hasText, placesOf, variants } from './text/fold.ts'
import { bracketed, idQuery, ownBy } from './text/addresses.ts'
import { DAY_MS, dayOf, isDayOf, msOf } from './text/dates.ts'
import { phrase } from './text/i18n.ts'
import { KB } from './text/sizes.ts'
import type { Person } from './api/person.ts'

export type Token = { negated: boolean; key: string | null; value: string; raw: string }

export type Matched = { from?: Person | null; to?: Person[]; cc?: Person[]; bcc?: Person[]; subject?: string | null; snippet?: string | null; date: string; seen?: boolean; starred?: boolean; bulk?: boolean; attachment?: boolean | number; labels?: string[]; files?: { name: string }[] | null; messageId?: string | null }

type MatchedEvent = { summary?: string | null; location?: string | null; description?: string | null; organizer?: Person | null; attendees?: Person[]; start?: string; allDay?: boolean; calendar?: string | null }

type MatchedTask = { title: string; notes?: string | null; due?: string | null; done?: string | boolean | null; list?: string | null }

type MatchedPerson = { name?: string | null; address: string; addresses?: string[]; organization?: string | null; domain?: string | null }

export const SYNONYMS: Record<string, string> = { title: 'subject' }

export const SEARCH_TERMS: { term: string; hint: string }[] = [
  { term: 'from:', hint: phrase('Mail from someone') },
  { term: 'from:vip', hint: phrase('Mail from your VIPs') },
  { term: 'to:', hint: phrase('Mail to someone, or copied to them') },
  { term: 'with:', hint: phrase('Mail from, to or copied to someone') },
  { term: 'cc:', hint: phrase('Mail copied to someone') },
  { term: 'bcc:', hint: phrase('Mail sent to someone as a blind copy') },
  { term: 'subject:', hint: phrase('Words in the subject') },
  { term: 'title:', hint: phrase('Words in a title or subject') },
  { term: 'has:attachment', hint: phrase('Mail with files') },
  { term: 'has:task', hint: phrase('Mail with a task not yet done') },
  { term: 'filename:', hint: phrase('Mail with a file of that name or kind') },
  { term: 'label:', hint: phrase('Mail with a Gmail label') },
  { term: 'larger:', hint: phrase('Mail bigger than 5M or 500K') },
  { term: 'smaller:', hint: phrase('Mail smaller than 5M or 500K') },
  { term: 'is:unread', hint: phrase('Unread mail') },
  { term: 'is:read', hint: phrase('Read mail') },
  { term: 'is:starred', hint: phrase('Starred mail') },
  { term: 'is:important', hint: phrase('Important mail') },
  { term: 'is:bulk', hint: phrase('Newsletters, lists and mail machines send') },
  { term: 'is:done', hint: phrase('Done tasks') },
  { term: 'is:open', hint: phrase('Tasks not yet done') },
  { term: 'in:inbox', hint: phrase('Only the inbox') },
  { term: 'in:sent', hint: phrase('Only Sent') },
  { term: 'in:drafts', hint: phrase('Only Drafts') },
  { term: 'in:done', hint: phrase('Only Done') },
  { term: 'in:snoozed', hint: phrase('Only Snoozed') },
  { term: 'in:spam', hint: phrase('Only Spam') },
  { term: 'in:trash', hint: phrase('Only Trash') },
  { term: 'in:anywhere', hint: phrase('Spam and Trash too') },
  { term: 'before:', hint: phrase('Mail from before a date') },
  { term: 'after:', hint: phrase('Mail from after a date') },
  { term: 'older_than:', hint: phrase('Older than 3d, 2w, 6m or 1y') },
  { term: 'newer_than:', hint: phrase('Newer than 3d, 2w, 6m or 1y') },
]

const UNITS: Record<string, number> = { d: DAY_MS, w: 7 * DAY_MS, m: 30 * DAY_MS, y: 365 * DAY_MS }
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

export function tokens(text: string) {
  const found: Token[] = []
  for (const match of text.matchAll(/(-?)(?:([a-z_]+|rfc822msgid):)?(?:"([^"]*)"?|(\S+))/gi)) {
    const [raw, minus, key, quoted, bare] = match
    const value = quoted ?? bare ?? ''
    if (!value && !key) continue
    const term = key?.toLowerCase()
    found.push({ negated: Boolean(minus), key: term ? (SYNONYMS[term] ?? term) : null, value, raw })
  }
  return found
}

export const plainWords = (text: string) =>
  tokens(text)
    .filter((token) => !token.key)
    .map((token) => token.raw)
    .join(' ')

export const soughtTokens = (query: string) => tokens(query).filter((t) => !t.key && !t.negated && t.raw !== 'OR')

const soughtWords = (query: string) => soughtTokens(query).flatMap((t) => t.value.match(/[\p{L}\p{N}]+/gu) ?? [])

export const soughtIn = (text: string, query: string) => placesOf(text, soughtWords(query), { wordStart: true })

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

const orNone = (found: string[]) => (found.length ? found : ['none@dispatch.invalid'])

export function withTasks(text: string, ids: string[]) {
  const isTask = (t: Token) => t.key === 'has' && asksForTasks(t.value)
  if (!tokens(text).some(isTask)) return text
  const terms = orNone(ids).map(idQuery)
  const groups = clauses(text).flatMap((group) => {
    const others = group.filter((t) => !isTask(t)).map((t) => t.raw)
    const any = group.some((t) => isTask(t) && !t.negated) ? terms : []
    if (!group.some((t) => isTask(t) && t.negated)) return [[...others, ...any]]
    return terms.map((term) => [...others, ...any, `-${term}`])
  })
  const places = tokens(text).filter((t) => t.key === 'in').map((t) => t.raw)
  return [...groups.map((group) => group.join(' OR ')), ...places].join(' ')
}

export const vipGroup = (vips: string[]) => ({ name: 'vip', members: orNone(vips).map((address) => ({ address })) })

export function withGroups(text: string, groups: { name: string; members: { address: string }[] }[]) {
  if (!groups.length) return text
  const byName = new Map(groups.map((g) => [folded(g.name), g]))
  return text.replace(/(^|\s)(-?)(from|to|cc|bcc|with):("[^"]*"?|\S+)/gi, (all, space, minus, key, value) => {
    const name = value.replace(/^"|"$/g, '')
    const group = !name.includes('@') && byName.get(folded(name))
    if (!group || !group.members.length) return all
    return space + group.members.map((m) => `${minus}${key}:${m.address}`).join(minus ? ' ' : ' OR ')
  })
}

export function day(value: string) {
  let match = value.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/)
  if (match) return valid(+match[1], +match[2], +match[3])
  match = value.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/)
  if (match) return valid(match[3].length === 2 ? 2000 + +match[3] : +match[3], +match[2], +match[1])
  return null
}

const valid = (year: number, month: number, date: number): Date | null => (isDayOf(year, month, date) ? new Date(year, month - 1, date) : null)

function ago(value: string, now: Date) {
  const match = value.match(/^(\d+)([dwmy])$/i)
  return match ? new Date(now.getTime() - +match[1] * UNITS[match[2].toLowerCase()]) : null
}

export function bytes(value: string) {
  const match = value.match(/^(\d+(?:\.\d+)?)\s*([kmg]?)b?$/i)
  return match ? Math.round(+match[1] * KB **' kmg'.indexOf(match[2].toLowerCase() || ' ')) : null
}

export const isMe = (value: string) => value.toLowerCase() === 'me'

const FLAGS = new Map<string, { field: 'seen' | 'starred' | 'bulk'; value: boolean }>([
  ['unread', { field: 'seen', value: false }],
  ['read', { field: 'seen', value: true }],
  ['starred', { field: 'starred', value: true }],
  ['flagged', { field: 'starred', value: true }],
  ['bulk', { field: 'bulk', value: true }],
])

export const flagOf = (value: string) => FLAGS.get(value.toLowerCase())

const SERVERS = new Set(['larger', 'smaller', 'size', 'category', 'list', 'deliveredto'])

export function serversOnly(text: string, { labels = null }: { labels?: string | null } = {}) {
  return tokens(text).some(({ key, value }) => {
    if (!value || !key) return false
    if (SERVERS.has(key)) return true
    if (key === 'is') return !flagOf(value)
    if (key === 'has') return !asksForFiles(value) && !asksForTasks(value)
    return key === 'label' && !labels
  })
}

export const gmailLabel = (name: string) => name.toLowerCase().replace(/[\s/]/g, '-')

export const named = (people: Person | Person[] | null | undefined) =>
  [people ?? []]
    .flat()
    .map((p) => `${p.name ?? ''} <${p.address ?? ''}>`)
    .join(', ')

const has = (haystack: string | null | undefined, needle: string) => hasText(haystack, needle.replace(/^"|"$/g, ''))

const DATED = new Set(['before', 'after', 'since', 'older_than', 'newer_than'])

export const isDated = (text: string) => tokens(text).some((token) => token.key && DATED.has(token.key))

export function dateLimit({ key, value }: Pick<Token, 'key' | 'value'>, now: Date) {
  if (!key || !DATED.has(key)) return null
  const date = key.endsWith('_than') ? ago(value, now) : day(value)
  return date && { date, before: key === 'before' || key === 'older_than' }
}

function onSide(token: Token, at: Date, now: Date) {
  const limit = dateLimit(token, now)
  return limit && (limit.before ? at < limit.date : at >= limit.date)
}

export const asksForFiles = (value: string) => /^attachments?$/i.test(value)

const asksForTasks = (value: string) => /^tasks?$/i.test(value)

function wordsIn(text: string) {
  const shown = ` ${foldedWords(text).join(' ')} `
  return (raw: string) => {
    const phrase = raw.replace(/^-/, '')
    return variants(phrase).some((variant) => {
      const list = foldedWords(variant)
      if (!list.length) return false
      return phrase.startsWith('"') ? shown.includes(` ${list.join(' ')} `) : list.every((w) => shown.includes(` ${w}`))
    })
  }
}

const holds = (text: string, one: (token: Token) => boolean) => clauses(text).every((group) => group.some((token) => one(token) !== token.negated))

export function matchesWords(text: string, query: string) {
  const words = wordsIn(text)
  return holds(plainWords(query), (token) => words(token.raw))
}

export const withinDates = (text: string, at: Date, now: Date = new Date()) =>
  holds(text, (token) => (token.key && DATED.has(token.key) ? (onSide(token, at, now) ?? !token.negated) : !token.negated))

export const PEOPLE_HEADERS = { from: ['from'], to: ['to', 'cc', 'bcc'], cc: ['cc'], bcc: ['bcc'], with: ['from', 'to', 'cc', 'bcc'] } as const

type PeopleKey = keyof typeof PEOPLE_HEADERS

export const PEOPLE_KEYS = Object.keys(PEOPLE_HEADERS) as PeopleKey[]

export const isPeopleKey = (key: string | null): key is PeopleKey => key !== null && Object.hasOwn(PEOPLE_HEADERS, key)

export const peopleNamed = (text: string) => new Set(tokens(text).filter((t) => !t.negated && isPeopleKey(t.key)).map((t) => t.value.toLowerCase()))

export const KEYS = new Set([...PEOPLE_KEYS, 'subject', 'has', 'is', 'in', 'rfc822msgid', 'label', 'filename', ...DATED, ...SERVERS])

type Reads = Partial<Record<string, (value: string) => boolean>>

function holdsFor(text: string, words: (raw: string) => boolean, at: Date | null, reads: Reads, now: Date) {
  return holds(text, (token) => {
    const { key, value, raw } = token
    if (!key || !value) return words(raw)
    if (DATED.has(key)) return (at && onSide(token, at, now)) ?? words(raw)
    const read = reads[key]
    return read ? read(value) : !KEYS.has(key) && words(raw)
  })
}

export const isAnywhere = (place: string) => PLACES[place.toLowerCase()] === 'anywhere'

export function placeClauses(text: string) {
  const places = tokens(text).filter((t) => t.key === 'in' && t.value)
  const wanted = places.filter((t) => !t.negated)
  return [...(wanted.length ? [wanted] : []), ...places.filter((t) => t.negated).map((t) => [t])]
}

function placed(text: string, names: (string | null | undefined)[]) {
  const at = (value: string) => isAnywhere(value) || names.some((name) => has(name, value))
  return placeClauses(text).every((group) => group.some((t) => at(t.value) !== t.negated))
}

const timeOf = (at: string, allDay = at.length === 10) => (allDay ? dayOf(at.slice(0, 10)) : new Date(msOf(at)))

export function matches(text: string, message: Matched, now: Date = new Date(), own: string[] = []) {
  const isOwn = ownBy(own)
  const people = (key: PeopleKey) => PEOPLE_HEADERS[key].flatMap((header) => message[header] ?? [])
  const who = (key: PeopleKey) => (value: string) => (isMe(value) && own.length ? people(key).some(isOwn) : has(named(people(key)), value))
  const words = wordsIn(`${message.subject ?? ''} ${message.snippet ?? ''} ${named(people('with'))}`)
  return holdsFor(text, words, new Date(message.date), {
    ...Object.fromEntries(PEOPLE_KEYS.map((key) => [key, who(key)])),
    subject: (value) => has(message.subject, value),
    has: (value) => (asksForFiles(value) ? Boolean(message.attachment) : words(`has:${value}`)),
    rfc822msgid: (value) => message.messageId === bracketed(value),
    label: (value) => (message.labels ?? []).some((l) => gmailLabel(l) === gmailLabel(value)),
    filename: (value) => (message.files ?? []).some((f) => has(f.name, value)),
    is: (value) => {
      const flag = flagOf(value)
      return flag ? Boolean(message[flag.field]) === flag.value : words(`is:${value}`)
    },
  }, now)
}

export function matchesEvent(text: string, event: MatchedEvent, now: Date = new Date()) {
  const organizer = named(event.organizer)
  const attendees = named(event.attendees)
  const words = wordsIn([event.summary, event.location, event.description, organizer, attendees].join(' \n '))
  return placed(text, [event.calendar]) && holdsFor(text, words, event.start ? timeOf(event.start, Boolean(event.allDay)) : null, {
    from: (value) => has(organizer, value),
    to: (value) => has(attendees, value),
    with: (value) => has(`${organizer} ${attendees}`, value),
    subject: (value) => has(event.summary, value),
  }, now)
}

export function matchesTask(text: string, task: MatchedTask, now: Date = new Date()) {
  const states: Record<string, boolean> = { done: Boolean(task.done), open: !task.done }
  return placed(text, [task.list]) && holdsFor(text, wordsIn(`${task.title} ${task.notes ?? ''}`), task.due ? timeOf(task.due) : null, {
    subject: (value) => has(task.title, value),
    is: (value) => states[value.toLowerCase()] ?? false,
  }, now)
}

export function matchesPerson(text: string, person: MatchedPerson) {
  const known = [person.name, person.address, ...(person.addresses ?? [])].join(' ')
  return placed(text, []) && holdsFor(text, wordsIn(`${known} ${person.organization ?? ''} ${person.domain ?? ''}`), null, {
    with: (value) => has(known, value),
  }, new Date())
}
