import { randomUUID } from 'node:crypto'
import { getAccount } from '../accounts/accounts.ts'
import { readData, writeData } from '../files.ts'
import { onForget } from '../forget.ts'
import { removeSecret, setSecret } from '../secrets.ts'
import * as carddav from './carddav.ts'
import { hostOf } from '../dav.ts'
import * as ldap from './ldap.ts'
import { pictureFrom, withContact, withName, withPhoto } from './vcard.ts'
import type { Picture } from './vcard.ts'
import { recordId } from './duplicates.ts'
import type { ContactRecord } from './duplicates.ts'
import * as log from '../log.ts'
import { t } from '../words.ts'

/*
 * Address books beyond the accounts' own contacts: CardDAV books (iCloud, Fastmail, Nextcloud…), whose people count as
 * saved contacts, and company LDAP directories, searched for recipients, People and the person panel.
 * A CardDAV book is read whole once, then polled each minute for changes; directory answers are cached for an hour.
 * Passwords are stored like accounts' passwords.
 */

export type AddressBook = import('../api/people.js').AddressBook
/** A book as address-books.json stores it; `site` is the host a CardDAV book was discovered from. */
export type Book = AddressBook & { site?: string | null }
export type Profile = import('./pictures.ts').Profile
export type BookContents = Awaited<ReturnType<typeof carddav.contacts>>
export type Found = NonNullable<Awaited<ReturnType<typeof ldap.lookup>>>

export const addressBooks = (): Book[] => readData('address-books.json', [])
export const saveAddressBooks = (list: Book[]) => writeData('address-books.json', list)

const FRESH = 60_000
const RETRY = 10 * 60_000
const LOOKUP = 3600_000

const read: Map<string, { value: Promise<BookContents>; until?: number }> = new Map() // CardDAV book id → pending read, reusable until `until`
const last: Map<string, BookContents> = new Map() // CardDAV book id → last read contents, including the sync state for asking only changes
const status: Map<string, { count?: number; writable?: boolean; error?: string; checked: string }> = new Map() // book id → outcome of the last read
const looked: Map<string, { value: Promise<Found | undefined>; until: number }> = new Map() // `${book id} ${address}` → cached directory lookup

/** The address books for Settings, without passwords, with `count`, `writable` or `error` once a book was read. */
export function list(): AddressBook[] {
  return addressBooks().map(({ id, kind, name, url, username, account, base, added }) => ({ id, kind, name, url, username: username ?? null, account: account ?? null, base: base ?? null, added, ...status.get(id) }))
}

/** A listed book that must exist: both callers have just added or found it. */
const shown = (id: string) => list().find((b) => b.id === id) as AddressBook

/**
 * Adds an address book once it answers. CardDAV: at `url` or discovered from the address, signing in with `username` and
 * `password` or as the password account `account`. LDAP: at `url`, under `base` or the one the server names, bound as
 * `username` or anonymously. Adding the same book again replaces it.
 */
export async function add({ kind, url = '', username = '', password = '', base = '', account = null }: { kind: AddressBook['kind']; url?: string; username?: string; password?: string; base?: string; account?: string | null }) {
  url = String(url).trim()
  username = String(username).trim()
  base = String(base).trim()
  if (kind !== 'carddav' && kind !== 'ldap') throw new Error(t('An address book is CardDAV or LDAP.'))
  if (kind === 'ldap' && !url) throw new Error(t('Give the directory’s server, such as ldaps://ldap.example.com.'))
  if (kind === 'carddav' && !account && !(username && password)) throw new Error(t('Give the username and password the contacts server signs in with.'))
  if (kind === 'ldap' && !/^ldaps?:\/\//i.test(url)) url = `ldaps://${url}`
  const owner = account ? getAccount(account) : null
  // The same sign-in at one CardDAV host, or the same directory (and base, if given), is the same book. One username may
  // sign in at several hosts, so a named server counts as another book than one discovered elsewhere.
  const host = kind === 'carddav' && url ? hostOf(/^[a-z]+:\/\//i.test(url) ? url : `https://${url}`) : null
  const sameServer = (b: Book) => (kind === 'carddav' ? !host || b.site === host || hostOf(b.url) === host : b.url === url && (!base || b.base === base))
  const existing = addressBooks().find((b) => b.kind === kind && (owner ? b.account === owner.id : !b.account && b.username === (username || null) && sameServer(b)))
  const book: Book = { id: existing?.id ?? `book-${randomUUID()}`, kind, name: '', url: '', username: owner ? null : username || null, account: owner?.id ?? null, base: base || null, added: existing?.added ?? new Date().toISOString(), ...(kind === 'carddav' && { site: host ?? existing?.site ?? null }) }
  // Tried with the new password before it replaces the stored one.
  const trial = { ...book, id: `${book.id}-trying` }
  if (password) setSecret(trial.id, password)
  try {
    if (kind === 'carddav') {
      book.url = await carddav.find(trial, url || undefined)
      book.name = owner?.email ?? username
    } else {
      book.url = url
      book.base = (await ldap.check({ ...trial, url: book.url })).base
      book.name = hostOf(book.url.replace(/^ldaps?/i, 'http'))
    }
  } finally {
    removeSecret(trial.id)
  }
  if (password) setSecret(book.id, password)
  else if (kind === 'ldap' && !username) removeSecret(book.id)
  saveAddressBooks(existing ? addressBooks().map((b) => (b.id === existing.id ? book : b)) : [...addressBooks(), book])
  forget(book.id)
  log.info('address books: added one', { kind })
  if (kind === 'carddav') await contactsOf(book)
  else status.set(book.id, { checked: new Date().toISOString() })
  return shown(book.id)
}

/** Removes an address book and its password. */
export function remove(id: string) {
  saveAddressBooks(addressBooks().filter((b) => b.id !== id))
  removeSecret(id)
  forget(id)
  last.delete(id)
  status.delete(id)
}

/** Removes the address books that sign in as account `accountId`. */
export function removeFor(accountId: string) {
  for (const book of addressBooks()) if (book.account === accountId) remove(book.id)
}
onForget(removeFor)

/** Re-reads a CardDAV book, or checks that an LDAP directory answers. */
export async function refresh(id: string) {
  const book = addressBooks().find((b) => b.id === id)
  if (!book) throw new Error(t('That address book is no longer there.'))
  forget(id)
  if (book.kind === 'carddav') await contactsOf(book)
  else
    await ldap.check(book).then(
      () => status.set(id, { checked: new Date().toISOString() }),
      (error) => status.set(id, { checked: new Date().toISOString(), error: error.message }),
    )
  return shown(id)
}

function forget(id: string) {
  read.delete(id)
  for (const key of looked.keys()) if (key.split(' ')[0] === id) looked.delete(key)
  for (const key of grouped.keys()) if (key.split(' ')[0] === id) grouped.delete(key)
}

/**
 * A CardDAV book's address books and people. Re-reads at most each minute, asking only for changes (carddav.ts); after a
 * failure it serves the last contents, or none, for ten minutes.
 */
function contactsOf(book: Book) {
  const entry = read.get(book.id)
  if (entry && (!entry.until || entry.until > Date.now())) return entry.value
  const failures = `address book ${book.id}`
  const fresh: { value: Promise<BookContents>; until?: number } = {
    value: carddav.contacts(book, last.get(book.id)?.read).then(
      (value) => {
        fresh.until = Date.now() + FRESH
        last.set(book.id, value)
        status.set(book.id, { count: new Set(value.contacts.flatMap((c) => c.addresses)).size, writable: value.books.some((b) => b.writable), checked: new Date().toISOString() })
        if (log.recovered(failures)) log.info('address books: working again', { book: book.id })
        return value
      },
      (error) => {
        fresh.until = Date.now() + RETRY
        status.set(book.id, { checked: new Date().toISOString(), error: error.message })
        log.failing(failures, 'address books: could not read one', { book: book.id, error })
        return last.get(book.id) ?? { books: [], contacts: [], groups: [], read: new Map() }
      },
    ),
  }
  read.set(book.id, fresh)
  return fresh.value
}

const cardBooks = () => addressBooks().filter((b) => b.kind === 'carddav')
const directories = () => addressBooks().filter((b) => b.kind === 'ldap')

/** The raw vCards of each CardDAV book, deduplicated by href, for exporting a book's contacts. */
export async function cardsOf() {
  return Promise.all(cardBooks().map(async (book) => ({ name: book.name, cards: [...new Map((await contactsOf(book)).contacts.map((c) => [c.href, c.card])).values()] })))
}

/** The people in CardDAV books by address, as saved-contact profiles (see pictures.ts). */
export async function saved() {
  const people = new Map<string, Profile>()
  const books = cardBooks()
  for (const [i, { contacts }] of (await Promise.all(books.map(contactsOf))).entries()) {
    for (const card of contacts) {
      for (const address of card.addresses) {
        if (people.has(address)) continue
        people.set(address, {
          name: card.name,
          addresses: card.addresses.filter((a) => a !== address),
          organization: card.organization,
          title: card.title,
          department: card.department,
          photo: card.photo,
          saved: true,
          place: { book: books[i].id, contact: card.href },
          details: card.details,
        })
      }
    }
  }
  return people
}

/** People in CardDAV books who have no address (for their birthdays). */
export async function unaddressed(): Promise<import('./pictures.ts').Unaddressed[]> {
  const books = cardBooks()
  return (await Promise.all(books.map(contactsOf))).flatMap(({ contacts }, i) => contacts.filter((c) => !c.addresses.length).map((c) => ({ name: c.name, details: c.details, place: { book: books[i].id } })))
}

/** Every card in a writable address book of the CardDAV books, as a full record with its place. */
export async function records(): Promise<ContactRecord[]> {
  const books = cardBooks()
  return (await Promise.all(books.map(contactsOf))).flatMap(({ books: kept, contacts }, i) =>
    contacts
      .filter((c) => kept.some((b) => b.remote === c.book && b.writable))
      .map((c) => {
        const place = { book: books[i].id, contact: c.href }
        return { id: recordId(place), place, name: c.name, addresses: c.addresses, organization: c.organization, title: c.title, details: c.details, photo: Boolean(c.photo), updated: c.updated }
      }),
  )
}

const groupId = (book: Book, group: { uid?: string | null; name?: string }) => `${book.id} ${group.uid ?? group.name}`

/**
 * The groups in CardDAV books. A member referenced by card UID resolves to that card's first address; one referenced by
 * address keeps it. Members without an address are dropped.
 */
export async function groups() {
  const found: { id: string; name: string; book: string; members: { name: string; address: string }[] }[] = []
  for (const book of cardBooks()) {
    const { contacts, groups = [] } = await contactsOf(book)
    const byUid = new Map(contacts.filter((c) => c.uid).map((c) => [`${c.book} ${c.uid}`, c]))
    for (const group of groups) {
      const members = group.members
        .map((m) => {
          if ('address' in m && m.address) {
            const address = m.address
            return { name: contacts.find((c) => c.addresses.includes(address))?.name ?? '', address }
          }
          const card = 'uid' in m ? byUid.get(`${group.book} ${m.uid}`) : undefined
          return card && { name: card.name, address: card.addresses[0] }
        })
        .filter((m): m is { name: string; address: string } => Boolean(m))
      found.push({ id: groupId(book, group), name: group.name, book: book.id, members })
    }
  }
  return found
}

// Every row of a list asks for a picture, so directory queries run a few at a time instead of one connection per row.
const AT_ONCE = 3
let running = 0
const waiting: (() => void)[] = []
async function queued<T>(work: () => Promise<T>) {
  if (running >= AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve))
  running++
  try {
    return await work()
  } finally {
    running--
    waiting.shift()?.()
  }
}

/** Finds who has `address` in a directory (cached for an hour); undefined when nobody does. */
export async function lookup(address: string) {
  for (const book of directories()) {
    const key = `${book.id} ${address}`
    let entry = looked.get(key)
    if (!entry || entry.until < Date.now()) {
      entry = { value: queued(() => ldap.lookup(book, address)).catch((error) => (log.failing(`directory ${book.id}`, 'address books: could not ask a directory', { book: book.id, error }), undefined)), until: Date.now() + LOOKUP }
      looked.set(key, entry)
    }
    const found = await entry.value
    if (found) return found
  }
}

const grouped: Map<string, { until: number; value: Promise<unknown[]> }> = new Map() // `${book id}` or `${book id} ${address}` → cached result
/** What `work` finds in a directory, cached for an hour; after a failure, empty for ten minutes. */
function inDirectory<T>(key: string, book: Book, work: () => Promise<T[]>): Promise<T[]> {
  const entry = grouped.get(key)
  if (entry && entry.until > Date.now()) return entry.value as Promise<T[]>
  const fresh: { until: number; value: Promise<T[]> } = { until: Date.now() + LOOKUP, value: queued(work).catch((error) => (log.failing(`directory ${book.id}`, 'address books: could not ask a directory', { book: book.id, error }), (fresh.until = Date.now() + RETRY), [])) }
  grouped.set(key, fresh)
  return fresh.value
}

/** The directory groups that have an address, across all directories. */
export async function directoryGroups() {
  const found = await Promise.all(directories().map((book) => inDirectory(book.id, book, () => ldap.groups(book)).then((list) => list.map((g) => ({ ...g, book: book.id })))))
  return found.flat()
}

/** The members of the directory group at `address`, from the first directory that has it; null if none does. */
export async function directoryMembers(address: string) {
  for (const group of await directoryGroups()) {
    if (group.address !== address) continue
    const book = directories().find((b) => b.id === group.book)
    if (book) return inDirectory(`${book.id} ${address}`, book, () => ldap.members(book, address))
  }
  return null
}

/** People in the directories whose name or address contains every word of `text`, one per address. */
export async function search(text: string) {
  const found = await Promise.all(
    directories().map((book) =>
      ldap.search(book, text).catch((error) => {
        log.failing(`directory ${book.id}`, 'address books: could not search a directory', { book: book.id, error })
        return []
      }),
    ),
  )
  const people = new Map()
  for (const person of found.flat()) if (!people.has(person.addresses[0])) people.set(person.addresses[0], person)
  return [...people.values()]
}

/** The CardDAV books a new contact can be saved to: those with a writable address book. */
export async function writable() {
  const found: { id: string; name: string }[] = []
  for (const book of cardBooks()) if ((await contactsOf(book)).books.some((b) => b.writable)) found.push({ id: book.id, name: book.name })
  return found
}

/**
 * Runs `work` on the CardDAV book `id`, then invalidates the cached read even if `work` failed, so a card changed
 * elsewhere meanwhile is written against its current ETag.
 */
async function writeTo<T>(id: string, work: (book: Book) => Promise<T>) {
  const book = cardBooks().find((b) => b.id === id)
  if (!book) throw new Error(t('That address book is no longer there.'))
  try {
    return await work(book)
  } finally {
    forget(id)
  }
}

/** The first writable address book in a CardDAV book. */
async function writableIn(book: Book) {
  const into = (await contactsOf(book)).books.find((b) => b.writable)
  if (!into) throw new Error(t('{name} has no address book Dispatch may add to.', { name: book.name }))
  return into
}

/** Creates an empty group in the first writable address book of `id`; returns its group id, as `groups` lists it. */
export const newGroup = (id: string, name: string) => writeTo(id, async (book) => groupId(book, { uid: await carddav.addGroup(book, (await writableIn(book)).remote, name) }))

/** Adds someone to a group (creating their card first if the group's address book lacks one) or removes an address from it. */
export const changeGroup = (id: string, group: string, { add, remove }: { add?: { address: string; name?: string }; remove?: string }) =>
  writeTo(id, async (book) => {
    const { contacts, groups: found } = await contactsOf(book)
    const target = found.find((g) => groupId(book, g) === group)
    if (!target) throw new Error(t('That group is no longer there.'))
    const cards = (address: string) => contacts.filter((c) => c.book === target.book && c.uid && c.addresses.includes(address))
    if (add) {
      const address = String(add.address).trim().toLowerCase()
      const uid = cards(address)[0]?.uid ?? (await carddav.add(book, target.book, { address, name: add.name ?? '' }))
      await carddav.changeGroup(book, target, { add: `urn:uuid:${uid}` })
    }
    if (remove) {
      const address = String(remove).trim().toLowerCase()
      await carddav.changeGroup(book, target, { remove: [`mailto:${address}`, ...cards(address).map((c) => `urn:uuid:${c.uid}`)] })
    }
  })

/** Renames a group of the book `id` (by its id from `groups`), or deletes it when `rename` is empty. */
export const changeGroupCard = (id: string, group: string, { rename }: { rename?: string | null }) =>
  writeTo(id, async (book) => {
    const target = (await contactsOf(book)).groups.find((g) => groupId(book, g) === group)
    if (!target) throw new Error(t('That group is no longer there.'))
    await (rename ? carddav.rewrite(book, target, withName(target.card, rename)) : carddav.remove(book, target))
  })

/** Rewrites the card at `href`, or else the one with `address`, in the book `id` with `fields` (see `withContact`). */
export const editContact = (id: string, address: string, fields: Parameters<typeof withContact>[1], href?: string) =>
  writeTo(id, async (book) => {
    const card = (await contactsOf(book)).contacts.find((c) => (href ? c.href === href : c.addresses.includes(address)))
    if (!card) throw new Error(t('{name} is no longer in {book}.', { name: address, book: book.name }))
    await carddav.rewrite(book, card, withContact(card.card, fields))
  })

/** Adds a card to the book's first writable address book. */
export const addContact = (id: string, person: Parameters<typeof carddav.add>[2]) =>
  writeTo(id, async (book) => {
    await carddav.add(book, (await writableIn(book)).remote, person)
  })

/** Deletes the card at `href` from the book `id` after moving its group memberships to the card at `into`; a missing card is a no-op. */
export const deleteContact = (id: string, href: string, into: string) =>
  writeTo(id, async (book) => {
    const { contacts, groups } = await contactsOf(book)
    const card = contacts.find((c) => c.href === href)
    if (!card) return
    const kept = contacts.find((c) => c.href === into)
    if (card.uid && kept?.uid)
      for (const group of groups.filter((g) => g.book === card.book && g.members.some((m) => 'uid' in m && m.uid === card.uid)))
        await carddav.changeGroup(book, group, { add: `urn:uuid:${kept.uid}`, remove: [`urn:uuid:${card.uid}`] })
    await carddav.remove(book, card)
  })

/** The picture on the card at `href` in the book `id`, or null. */
export async function cardPicture(id: string, href: string): Promise<Picture | null> {
  const book = cardBooks().find((b) => b.id === id)
  const photo = book && (await contactsOf(book)).contacts.find((c) => c.href === href)?.photo
  if (!photo) return null
  return 'url' in photo ? pictureFrom(await fetch(photo.url)) : { type: photo.type, data: photo.data.toString('base64') }
}

export const setCardPicture = (id: string, href: string, picture: Picture) =>
  writeTo(id, async (book) => {
    const card = (await contactsOf(book)).contacts.find((c) => c.href === href)
    if (!card) throw new Error(t('That contact is no longer in {book}.', { book: book.name }))
    await carddav.rewrite(book, card, withPhoto(card.card, picture))
  })
