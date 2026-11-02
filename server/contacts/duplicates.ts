import { fold } from '../fold.ts'
import { placeLines } from './details.ts'
import type { ContactDetails, Phone, Place as Postal } from './details.ts'

// Which saved contacts are one person, what one contact is that holds all of theirs, and what a merge does in each
// account or address book: copies in one are merged into one, and the one left in each is given everything, so they stay
// in sync without a contact being deleted from another account. The server finds them (merge.ts) and merges them; the
// window shows what a merge would do, with the same `mergedOf` and `planOf`; links.ts keeps them in sync from then on,
// telling a change by its `fingerprint`.

/** Where a saved contact is kept: an account's contacts, by the provider's name for it, or a CardDAV book, by the card's address. */
export type Where = { account: string; contact?: string; book?: undefined } | { book: string; contact?: string; account?: undefined }

/** One saved contact as its account or address book keeps it. */
export type ContactRecord = {
  id: string
  place: Where
  name: string
  addresses: string[]
  organization: string | null
  title: string | null
  details: ContactDetails
  photo: boolean
  /** When the provider says it last changed, an ISO time; null where it doesn't say. */
  updated?: string | null
}

/** What a merge would write: the contact that is kept, with everything the others held. */
export type Merged = {
  name: string
  organization: string
  title: string
  addresses: string[]
  details: ContactDetails
}

export const recordId = (place: Where) => `${place.account ?? place.book} ${place.contact ?? ''}`

/** Numbers are the same when their last nine digits are, whatever is written before them: +49 69 1234567, 069 1234567. */
const SAME_NUMBER = 9
const MIN_DIGITS = 7

/** A phone number as it is compared, or null for one too short to say who has it. */
export function phoneKey(value: string): string | null {
  const digits = value.replace(/\D/g, '')
  return digits.length < MIN_DIGITS ? null : digits.slice(-SAME_NUMBER)
}

/** A name's words as they are compared: without case or accents, "Schmidt, Anna" as "Anna Schmidt". */
function words(name: string): string[] {
  const [family, given] = name.includes(',') ? name.split(',', 2) : [name, '']
  return fold(`${given} ${family}`).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
}

/** Names that may be one person's: one's words among the other's, an initial standing for a word; or one without a name. */
const fits = (a: string[], b: string[]) => within(a, b) || within(b, a)
const within = (short: string[], long: string[]) => short.length <= long.length && short.every((w) => long.some((l) => l === w || (w.length === 1 && l.startsWith(w))))
const hasAll = (long: string, short: string) => long.includes(short)

/** Two organisations that name different companies. */
const apart = (a: ContactRecord, b: ContactRecord) => {
  const [x, y] = [fold(a.organization).trim(), fold(b.organization).trim()]
  return Boolean(x && y && !hasAll(x, y) && !hasAll(y, x))
}

/** How much a contact holds, to keep the fullest when they are merged. */
const completeness = (r: ContactRecord) =>
  r.addresses.length + r.details.phones.length + r.details.places.length + r.details.websites.length + (r.details.birthday ? 1 : 0) + (r.details.notes ? 1 : 0) + (r.organization ? 1 : 0) + (r.title ? 1 : 0) + (r.photo ? 2 : 0)

/**
 * The saved contacts that are one person, in groups of two or more, the fullest of each first. Conservative: contacts
 * that share an address (as together.ts holds for people, and `ignored` leaves out those nobody reads), or are named
 * alike with at least two words and no different organisations, or share a phone number. Never two in one group whose
 * names can't be one person's, as a number or address a nameless contact shares with both would join them.
 */
export function duplicateGroups(records: ContactRecord[], ignored: (address: string) => boolean = () => false): ContactRecord[][] {
  const parent = records.map((_, i) => i)
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])))
  const named = records.map((r) => words(r.name))
  const members = records.map((_, i) => [i])
  const link = (i: number, j: number) => {
    const [a, b] = [root(i), root(j)]
    if (a === b || !members[a].every((x) => members[b].every((y) => fits(named[x], named[y])))) return
    parent[a] = b
    members[b].push(...members[a])
  }
  const bucket = (keys: (r: ContactRecord, i: number) => (string | null)[], linked: (i: number, j: number) => boolean) => {
    const found = new Map<string, number[]>()
    records.forEach((r, i) => {
      for (const key of new Set(keys(r, i))) if (key) found.set(key, [...(found.get(key) ?? []), i])
    })
    for (const members of found.values()) for (const [n, i] of members.entries()) for (const j of members.slice(n + 1)) if (linked(i, j)) link(i, j)
  }
  bucket((r) => r.addresses.filter((a) => !ignored(a)), () => true)
  bucket((_, i) => (named[i].length > 1 ? [[...named[i]].sort().join(' ')] : []), (i, j) => !apart(records[i], records[j]))
  bucket((r) => r.details.phones.map((p) => phoneKey(p.value)), () => true)
  const groups = new Map<number, ContactRecord[]>()
  records.forEach((r, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), r]))
  return [...groups.values()]
    .filter((g) => g.length > 1)
    .map((g) => g.toSorted((a, b) => completeness(b) - completeness(a)))
    .toSorted((a, b) => (a[0].name || a[0].addresses[0] || '').localeCompare(b[0].name || b[0].addresses[0] || ''))
}

/**
 * The fullest name where the others' words are among its own, an initial standing for a word ("Anna M. Schmidt" for
 * "Anna Schmidt", "Anna Weber" for "Anna W."); else the first.
 */
function fullestName(names: string[]): string {
  const given = names.map((n) => n.trim()).filter(Boolean)
  const letters = (n: string) => words(n).join('').length
  return given.reduce((kept, n) => (within(words(kept), words(n)) && letters(n) > letters(kept) ? n : kept), given[0] ?? '')
}

/** The longest of the values where one holds the others; else the first, as the contact kept comes first. */
function fullest(values: (string | null)[]): string {
  const given = values.map((v) => (v ?? '').trim()).filter(Boolean)
  return given.reduce((kept, v) => (fold(v) !== fold(kept) && hasAll(fold(v), fold(kept)) ? v : kept), given[0] ?? '')
}

/** The items of every list once, by `key`, the first of each kept, `better` taking the place of one kept. */
function union<T>(lists: T[][], key: (item: T) => string | null, better: (kept: T, other: T) => T = (kept) => kept): T[] {
  const found = new Map<string, T>()
  const keyless: T[] = []
  for (const item of lists.flat()) {
    const k = key(item)
    if (k === null) keyless.push(item)
    else found.set(k, found.has(k) ? better(found.get(k) as T, item) : item)
  }
  return [...found.values(), ...keyless]
}

const placeKey = (p: Postal) => placeLines(p).map(fold).join('|')
const siteKey = (site: string) => fold(site).replace(/^[a-z][a-z0-9+.-]*:\/\/(www\.)?/, '').replace(/\/$/, '')

/** A birthday with its year, where the same day is given with and without. */
function birthdayOf(birthdays: (string | null)[]): string | null {
  const given = birthdays.filter((b): b is string => Boolean(b))
  return given.find((b) => !b.startsWith('-') && given[0].slice(-5) === b.slice(-5)) ?? given[0] ?? null
}

/** Notes that hold each other are one; others follow one another. */
function notesOf(notes: string[]): string {
  const given = [...new Set(notes.map((n) => n.trim()).filter(Boolean))]
  return given.filter((n, i) => !given.some((o, j) => j !== i && hasAll(fold(o), fold(n)) && (fold(o) !== fold(n) || j < i))).join('\n\n')
}

/**
 * What one contact holds of all of `records`, the first being the one that is kept: its name, organisation and title
 * unless another has them fuller, and every address, number, postal address, website and note, each once.
 */
export function mergedOf(records: ContactRecord[]): Merged {
  const all = (pick: (r: ContactRecord) => string | null) => fullest(records.map(pick))
  return {
    name: fullestName(records.map((r) => r.name)),
    organization: all((r) => r.organization),
    title: all((r) => r.title),
    addresses: [...new Set(records.flatMap((r) => r.addresses))],
    details: {
      phones: union<Phone>(records.map((r) => r.details.phones), (p) => phoneKey(p.value) ?? fold(p.value), (kept, other) => (kept.kind === 'other' ? other : kept)),
      places: union<Postal>(records.map((r) => r.details.places), placeKey),
      birthday: birthdayOf(records.map((r) => r.details.birthday)),
      websites: union<string>(records.map((r) => r.details.websites), siteKey),
      notes: notesOf(records.map((r) => r.details.notes)),
    },
  }
}

/** Where a contact is kept, as a merge goes by: the account or the address book. */
const placeOf = (r: ContactRecord) => r.place.account ?? r.place.book

/**
 * What a merge of `records`, the one kept first, does in each account or address book: the one that `stays` there (the
 * one kept in its own, else the first there), and those `gone` into it. Nothing is deleted from one for another.
 */
export function planOf(records: ContactRecord[]): { stays: ContactRecord; gone: ContactRecord[] }[] {
  const places = new Map<string, ContactRecord[]>()
  for (const r of records) places.set(placeOf(r), [...(places.get(placeOf(r)) ?? []), r])
  return [...places.values()].map(([stays, ...gone]) => ({ stays, gone }))
}

/** Contacts in different places that hold the same already, as after a merge kept them in sync: no longer duplicates. */
export function inSync(records: ContactRecord[]): boolean {
  if (planOf(records).some((p) => p.gone.length)) return false
  const merged = mergedOf(records)
  return records.every((r) => {
    const g = gains(r, merged)
    const same = (a: string | null, b: string) => fold(a).trim() === fold(b).trim()
    return same(r.name, merged.name) && same(r.organization, merged.organization) && same(r.title, merged.title) && !g.addresses.length && !g.phones.length && !g.places.length && !g.websites.length && !g.birthday && !g.notes && (r.photo || !records.some((o) => o.photo))
  })
}

/** What a contact holds, as a linked copy's is kept between two readings of it (links.ts). */
export type Content = Pick<ContactRecord, 'name' | 'organization' | 'title' | 'addresses' | 'details' | 'photo'>
export const contentOf = ({ name, organization, title, addresses, details, photo }: Content): Content => ({ name, organization, title, addresses, details, photo })

/** Where a list differs between two readings: what was added, as written, and what was taken out, by its key. */
type ListEdit<T> = { add: T[]; remove: string[] }
/**
 * What changed in a contact between two readings of it, field by field: a name, organisation, title, birthday or note
 * given anew, and what was added to or taken out of its addresses, numbers, postal addresses and websites. `at`, when it
 * changed, decides between copies that both changed one field.
 */
export type Edits = {
  name?: string
  organization?: string | null
  title?: string | null
  birthday?: string | null
  notes?: string
  photo?: boolean
  addresses: ListEdit<string>
  phones: ListEdit<Phone>
  places: ListEdit<Postal>
  websites: ListEdit<string>
  at: string | null
}

const textKey = (value: string | null) => fold(value).trim()
const phoneOf = (p: Phone) => phoneKey(p.value) ?? textKey(p.value)
const addressKey = (a: string) => a.toLowerCase()

function listEdit<T>(before: T[], after: T[], key: (item: T) => string): ListEdit<T> {
  const had = new Set(before.map(key))
  const has = new Set(after.map(key))
  return { add: after.filter((item) => !had.has(key(item))), remove: [...had].filter((k) => !has.has(k)) }
}

/** The edits that make `before` into `after`, as two readings of one copy; `at` when it was read changed. */
export function editsOf(before: Content, after: Content, at: string | null = null): Edits {
  const edits: Edits = {
    addresses: listEdit(before.addresses, after.addresses, addressKey),
    phones: listEdit(before.details.phones, after.details.phones, phoneOf),
    places: listEdit(before.details.places, after.details.places, placeKey),
    websites: listEdit(before.details.websites, after.details.websites, siteKey),
    at,
  }
  if (textKey(before.name) !== textKey(after.name)) edits.name = after.name
  if (textKey(before.organization) !== textKey(after.organization)) edits.organization = after.organization
  if (textKey(before.title) !== textKey(after.title)) edits.title = after.title
  if (before.details.birthday !== after.details.birthday) edits.birthday = after.details.birthday
  if (textKey(before.details.notes) !== textKey(after.details.notes)) edits.notes = after.details.notes
  if (before.photo !== after.photo) edits.photo = after.photo
  return edits
}

/** Whether edits change nothing. */
export const unchanged = (e: Edits) => !Object.keys(e).some((k) => !['addresses', 'phones', 'places', 'websites', 'at'].includes(k)) && [e.addresses, e.phones, e.places, e.websites].every((l) => !l.add.length && !l.remove.length)

function applyList<T>(items: T[], edits: ListEdit<T>[], key: (item: T) => string): T[] {
  const removed = new Set(edits.flatMap((e) => e.remove))
  const kept = items.filter((item) => !removed.has(key(item)))
  return union([kept, ...edits.map((e) => e.add)], key)
}

/**
 * `content` with every copy's `edits` made to it, field by field, its own items written as it has them: lists gain what
 * any added and lose what any took out; where two gave one field anew, the one that changed last wins, else the first.
 */
export function applied(content: Content, edits: Edits[]): Content {
  const order = edits.toSorted((a, b) => (a.at ?? '').localeCompare(b.at ?? ''))
  const last = <K extends 'name' | 'organization' | 'title' | 'birthday' | 'notes' | 'photo'>(field: K, was: Edits[K]) => {
    const given = order.filter((e) => field in e)
    return given.length ? (given.at(-1) as Edits)[field] : was
  }
  const d = content.details
  return {
    name: last('name', content.name) as string,
    organization: last('organization', content.organization) as string | null,
    title: last('title', content.title) as string | null,
    photo: last('photo', content.photo) as boolean,
    addresses: applyList(content.addresses, order.map((e) => e.addresses), addressKey),
    details: {
      phones: applyList(d.phones, order.map((e) => e.phones), phoneOf),
      places: applyList(d.places, order.map((e) => e.places), placeKey),
      websites: applyList(d.websites, order.map((e) => e.websites), siteKey),
      birthday: last('birthday', d.birthday) as string | null,
      notes: last('notes', d.notes) as string,
    },
  }
}

/**
 * What a contact holds, as one string to tell whether it changed since it was last read: what a provider writes in its
 * own way (a number's spaces and kind, the order of addresses) is left out.
 */
export function fingerprint(r: Pick<ContactRecord, 'name' | 'organization' | 'title' | 'addresses' | 'details' | 'photo'>): string {
  const d = r.details
  const text = (value: string | null) => fold(value).trim()
  return JSON.stringify([
    text(r.name),
    text(r.organization),
    text(r.title),
    [...r.addresses].sort(),
    d.phones.map((p) => phoneKey(p.value) ?? text(p.value)).sort(),
    d.places.map(placeKey).sort(),
    d.websites.map(siteKey).sort(),
    d.birthday,
    text(d.notes),
    r.photo,
  ])
}

/** What a merge adds to a contact: the addresses, numbers, postal addresses and websites it didn't have, a birthday, a note. */
export function gains(kept: ContactRecord, merged: Merged) {
  const had = kept.details
  return {
    addresses: merged.addresses.filter((a) => !kept.addresses.includes(a)),
    phones: merged.details.phones.filter((p) => !had.phones.some((q) => (phoneKey(q.value) ?? q.value) === (phoneKey(p.value) ?? p.value))),
    places: merged.details.places.filter((p) => !had.places.some((q) => placeKey(q) === placeKey(p))),
    websites: merged.details.websites.filter((w) => !had.websites.some((q) => siteKey(q) === siteKey(w))),
    birthday: Boolean(merged.details.birthday && merged.details.birthday !== had.birthday),
    notes: merged.details.notes !== had.notes,
  }
}
