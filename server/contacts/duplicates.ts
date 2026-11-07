import { fold } from '../text/fold.ts'
import { cleanLabels } from './address-labels.ts'
import type { AddressLabels } from './address-labels.ts'
import { placeLines } from './details.ts'
import type { ContactDetails, Phone, Place as Postal } from './details.ts'

// Duplicate detection and merge planning for saved contacts. Copies within one account or address book are merged into
// one, and the survivor in each place receives everything, so all places stay in sync and nothing is deleted from
// another account. The server finds and merges duplicates (merge.ts); the window previews a merge with the same
// `mergedOf` and `planOf`; links.ts keeps merged copies in sync afterwards, detecting changes by `fingerprint`.

/** Where a saved contact lives: an account's contact (by the provider's id) or a CardDAV book's card (by href). */
export type Where = { account: string; contact?: string; book?: undefined } | { book: string; contact?: string; account?: undefined }

export type ContactRecord = {
  id: string
  place: Where
  name: string
  addresses: string[]
  labels: AddressLabels
  organization: string | null
  title: string | null
  details: ContactDetails
  photo: boolean
  /** The provider's last-modified time (ISO); null when it gives none. */
  updated?: string | null
}

/** The surviving contact of a merge: everything the copies held. */
export type Merged = {
  name: string
  organization: string
  title: string
  addresses: string[]
  labels: AddressLabels
  details: ContactDetails
}

export const recordId = (place: Where) => `${place.account ?? place.book} ${place.contact ?? ''}`

// Numbers match on their last nine digits, ignoring prefixes: +49 69 1234567 equals 069 1234567.
const SAME_NUMBER = 9
const MIN_DIGITS = 7

/** The digits two phone numbers are compared by; null for numbers too short to identify anyone. */
export function phoneKey(value: string): string | null {
  const digits = value.replace(/\D/g, '')
  return digits.length < MIN_DIGITS ? null : digits.slice(-SAME_NUMBER)
}

/** A name's words for comparison: folded case and accents, "Schmidt, Anna" read as "Anna Schmidt". */
function words(name: string): string[] {
  const [family, given] = name.includes(',') ? name.split(',', 2) : [name, '']
  return fold(`${given} ${family}`).split(/[^\p{L}\p{N}]+/u).filter(Boolean)
}

/** Whether two names may be one person's: one's words are among the other's, an initial standing for a word; or one is empty. */
const fits = (a: string[], b: string[]) => within(a, b) || within(b, a)
const within = (short: string[], long: string[]) => short.length <= long.length && short.every((w) => long.some((l) => l === w || (w.length === 1 && l.startsWith(w))))
const hasAll = (long: string, short: string) => long.includes(short)

/** Whether the organisations are both set and neither contains the other. */
const apart = (a: ContactRecord, b: ContactRecord) => {
  const [x, y] = [fold(a.organization).trim(), fold(b.organization).trim()]
  return Boolean(x && y && !hasAll(x, y) && !hasAll(y, x))
}

/** How much a contact holds; the fullest is kept in a merge. */
const completeness = (r: ContactRecord) =>
  r.addresses.length + r.details.phones.length + r.details.places.length + r.details.websites.length + (r.details.birthday ? 1 : 0) + (r.details.notes ? 1 : 0) + (r.organization ? 1 : 0) + (r.title ? 1 : 0) + (r.photo ? 2 : 0)

/**
 * Groups of two or more saved contacts that are one person, the fullest first. Conservative: contacts match when they share
 * an address (except those `ignored`, e.g. addresses shared by several people, see together.ts), are named alike with at
 * least two words and no conflicting organisations, or share a phone number. Two contacts whose names can't be one person's
 * never end up in one group, even when a nameless contact shares a number or address with both.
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

/** The fullest name that contains the others' words, an initial standing for a word ("Anna M. Schmidt" over "Anna Schmidt", "Anna Weber" over "Anna W."); else the first. */
function fullestName(names: string[]): string {
  const given = names.map((n) => n.trim()).filter(Boolean)
  const letters = (n: string) => words(n).join('').length
  return given.reduce((kept, n) => (within(words(kept), words(n)) && letters(n) > letters(kept) ? n : kept), given[0] ?? '')
}

/** The longest value that contains the others; else the first (the surviving contact's). */
function fullest(values: (string | null)[]): string {
  const given = values.map((v) => (v ?? '').trim()).filter(Boolean)
  return given.reduce((kept, v) => (fold(v) !== fold(kept) && hasAll(fold(v), fold(kept)) ? v : kept), given[0] ?? '')
}

/** The items of all lists, one per `key` (keyless items all stay); the first wins unless `better` picks the other. */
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

/** Prefers the birthday with a year when the same day is also given without one. */
function birthdayOf(birthdays: (string | null)[]): string | null {
  const given = birthdays.filter((b): b is string => Boolean(b))
  return given.find((b) => !b.startsWith('-') && given[0].slice(-5) === b.slice(-5)) ?? given[0] ?? null
}

/** Drops notes contained in another, then joins the rest with blank lines. */
function notesOf(notes: string[]): string {
  const given = [...new Set(notes.map((n) => n.trim()).filter(Boolean))]
  return given.filter((n, i) => !given.some((o, j) => j !== i && hasAll(fold(o), fold(n)) && (fold(o) !== fold(n) || j < i))).join('\n\n')
}

/**
 * Merges `records` into one contact; the first is the survivor. Name, organisation and title come from the first unless
 * another is fuller; lists are deduplicated unions; an address's label is the first record's that has one.
 */
export function mergedOf(records: ContactRecord[]): Merged {
  const all = (pick: (r: ContactRecord) => string | null) => fullest(records.map(pick))
  const addresses = [...new Set(records.flatMap((r) => r.addresses))]
  return {
    name: fullestName(records.map((r) => r.name)),
    organization: all((r) => r.organization),
    title: all((r) => r.title),
    addresses,
    labels: cleanLabels(Object.assign({}, ...records.toReversed().map((r) => r.labels)), addresses),
    details: {
      phones: union<Phone>(records.map((r) => r.details.phones), (p) => phoneKey(p.value) ?? fold(p.value), (kept, other) => (kept.kind === 'other' ? other : kept)),
      places: union<Postal>(records.map((r) => r.details.places), placeKey),
      birthday: birthdayOf(records.map((r) => r.details.birthday)),
      websites: union<string>(records.map((r) => r.details.websites), siteKey),
      notes: notesOf(records.map((r) => r.details.notes)),
    },
  }
}

const placeOf = (r: ContactRecord) => r.place.account ?? r.place.book

/**
 * What merging `records` (survivor first) does in each account or address book: the contact that `stays` (the survivor
 * in its own place, else the first there) absorbs those `gone`. Nothing is deleted across places.
 */
export function planOf(records: ContactRecord[]): { stays: ContactRecord; gone: ContactRecord[] }[] {
  const places = new Map<string, ContactRecord[]>()
  for (const r of records) places.set(placeOf(r), [...(places.get(placeOf(r)) ?? []), r])
  return [...places.values()].map(([stays, ...gone]) => ({ stays, gone }))
}

/** Whether contacts in different places already hold the same, as after a merge synced them: no longer duplicates. */
export function inSync(records: ContactRecord[]): boolean {
  if (planOf(records).some((p) => p.gone.length)) return false
  const merged = mergedOf(records)
  return records.every((r) => {
    const gain = gains(r, merged)
    const sameText = (a: string | null, b: string) => fold(a).trim() === fold(b).trim()
    return sameText(r.name, merged.name) && sameText(r.organization, merged.organization) && sameText(r.title, merged.title) && sameLabels(r.labels, merged.labels) && !gain.addresses.length && !gain.phones.length && !gain.places.length && !gain.websites.length && !gain.birthday && !gain.notes && (r.photo || !records.some((o) => o.photo))
  })
}

const labelList = (labels: AddressLabels) => JSON.stringify(Object.entries(labels).sort(([a], [b]) => a.localeCompare(b)))
const sameLabels = (a: AddressLabels, b: AddressLabels) => labelList(a) === labelList(b)

/** A linked copy's content, snapshotted between two reads (links.ts). */
export type Content = Pick<ContactRecord, 'name' | 'organization' | 'title' | 'addresses' | 'labels' | 'details' | 'photo'>
export const contentOf = ({ name, organization, title, addresses, labels, details, photo }: Content): Content => ({ name, organization, title, addresses, labels, details, photo })

/** A list's difference between two reads: items added (in full) and removed (by key). */
type ListEdit<T> = { add: T[]; remove: string[] }
/**
 * What changed in a contact between two reads: new values for name, organisation, title, birthday and notes, and items
 * added to or removed from addresses, phones, places and websites, and the new label of each address whose label
 * changed ('' for none). `at` is the change time; the later edit wins when two copies changed one field.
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
  labels: AddressLabels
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

/** The edits that turn `before` into `after`, two reads of one copy; `at` is when it changed. */
export function editsOf(before: Content, after: Content, at: string | null = null): Edits {
  const edits: Edits = {
    addresses: listEdit(before.addresses, after.addresses, addressKey),
    phones: listEdit(before.details.phones, after.details.phones, phoneOf),
    places: listEdit(before.details.places, after.details.places, placeKey),
    websites: listEdit(before.details.websites, after.details.websites, siteKey),
    labels: Object.fromEntries([...new Set([...Object.keys(before.labels), ...Object.keys(after.labels)])].flatMap((a) => (before.labels[a] === after.labels[a] ? [] : [[a, after.labels[a] ?? '']]))),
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

export const unchanged = (e: Edits) =>
  !Object.keys(e).some((k) => !['addresses', 'phones', 'places', 'websites', 'labels', 'at'].includes(k)) && [e.addresses, e.phones, e.places, e.websites].every((l) => !l.add.length && !l.remove.length) && !Object.keys(e.labels).length

function applyList<T>(items: T[], edits: ListEdit<T>[], key: (item: T) => string): T[] {
  const removed = new Set(edits.flatMap((e) => e.remove))
  const kept = items.filter((item) => !removed.has(key(item)))
  return union([kept, ...edits.map((e) => e.add)], key)
}

/**
 * `content` with all copies' `edits` applied. Lists gain what any edit added and lose what any removed, keeping the
 * content's own item forms; for a field set by several edits, the latest `at` wins.
 */
export function applied(content: Content, edits: Edits[]): Content {
  const order = edits.toSorted((a, b) => (a.at ?? '').localeCompare(b.at ?? ''))
  const last = <K extends 'name' | 'organization' | 'title' | 'birthday' | 'notes' | 'photo'>(field: K, unedited: Edits[K]) => {
    const given = order.filter((e) => field in e)
    return given.length ? (given.at(-1) as Edits)[field] : unedited
  }
  const d = content.details
  const addresses = applyList(content.addresses, order.map((e) => e.addresses), addressKey)
  return {
    name: last('name', content.name) as string,
    organization: last('organization', content.organization) as string | null,
    title: last('title', content.title) as string | null,
    photo: last('photo', content.photo) as boolean,
    addresses,
    labels: cleanLabels(Object.assign({ ...content.labels }, ...order.map((e) => e.labels)), addresses),
    details: {
      phones: applyList(d.phones, order.map((e) => e.phones), phoneOf),
      places: applyList(d.places, order.map((e) => e.places), placeKey),
      websites: applyList(d.websites, order.map((e) => e.websites), siteKey),
      birthday: last('birthday', d.birthday) as string | null,
      notes: last('notes', d.notes) as string,
    },
  }
}

/** A string identifying a contact's content, to detect changes between reads; ignores provider formatting (number spacing and kind, address order). */
export function fingerprint(r: Content): string {
  const d = r.details
  const text = (value: string | null) => fold(value).trim()
  return JSON.stringify([
    text(r.name),
    text(r.organization),
    text(r.title),
    [...r.addresses].sort(),
    labelList(r.labels),
    d.phones.map((p) => phoneKey(p.value) ?? text(p.value)).sort(),
    d.places.map(placeKey).sort(),
    d.websites.map(siteKey).sort(),
    d.birthday,
    text(d.notes),
    r.photo,
  ])
}

/** What a merge adds to a contact: addresses, phones, places and websites it lacked, and whether the birthday or notes change. */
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
