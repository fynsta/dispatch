import { randomUUID } from 'node:crypto'
import { findAccount, getAccount, saveAccount } from '../accounts/accounts.ts'
import { readData, writeData } from '../files.ts'
import { onForget } from '../forget.ts'
import { removeSecret, setSecret } from '../secrets.ts'
import * as carddav from './carddav.ts'
import { hostOf, typedUrl } from '../net/hosts.ts'
import * as ldap from './ldap.ts'
import { withContact, withName, withPhoto } from './vcard.ts'
import { asPicture, photoAt, type Picture } from './photos.ts'
import { recordId } from './duplicates.ts'
import * as log from '../log.ts'
import { pool } from '../scheduler.ts'
import { CONTACTS_EVERY, keeper, RETRY_FAILED_READ_AFTER } from './kept.ts'
import { t } from '../text/words.ts'
import { addressKey } from '../text/addresses.ts'
import type { AddressBook } from '../api/people.ts'
import type { People } from './sources.ts'
import { addSaved, noPeople } from './people.ts'
import { HOUR_MS } from '../text/dates.ts'

export type Book = AddressBook & { site?: string | null }
export type BookContents = Awaited<ReturnType<typeof carddav.contacts>>
export type Found = NonNullable<Awaited<ReturnType<typeof ldap.lookup>>>

export const addressBooks = (): Book[] => readData('address-books.json', [])
export const saveAddressBooks = (list: Book[]) => writeData('address-books.json', list)

const DIRECTORY_ANSWER_FRESH = HOUR_MS

const cached = keeper('address books')
const status: Map<string, { count?: number; writable?: boolean; error?: string; checked: string }> = new Map()
const ofBook = (id: string) => (key: string) => key.split(' ')[0] === id

export function list(): AddressBook[] {
  return addressBooks().map(({ id, kind, name, url, username, account, base, added }) => ({ id, kind, name, url, username: username ?? null, account: account ?? null, base: base ?? null, added, ...status.get(id) }))
}

const shown = (id: string) => list().find((b) => b.id === id) as AddressBook

export async function add({ kind, url = '', username = '', password = '', base = '', account = null }: { kind: AddressBook['kind']; url?: string; username?: string; password?: string; base?: string; account?: string | null }) {
  url = String(url).trim()
  username = String(username).trim()
  base = String(base).trim()
  if (kind !== 'carddav' && kind !== 'ldap') throw new Error(t('An address book is CardDAV or LDAP.'))
  if (kind === 'ldap' && !url) throw new Error(t('Give the directory’s server, such as ldaps://ldap.example.com.'))
  if (kind === 'carddav' && !account && !(username && password)) throw new Error(t('Enter the contacts server’s username and password.'))
  if (kind === 'ldap') url = ldap.directoryUrl(url)
  const owner = account ? getAccount(account) : null
  const host = kind === 'carddav' && url ? hostOf(typedUrl(url)) : null
  const sameServer = (b: Book) => (kind === 'carddav' ? !host || b.site === host || hostOf(b.url) === host : b.url === url && (!base || b.base === base))
  const existing = addressBooks().find((b) => b.kind === kind && (owner ? b.account === owner.id : !b.account && b.username === (username || null) && sameServer(b)))
  const book: Book = { id: existing?.id ?? `book-${randomUUID()}`, kind, name: '', url: '', username: owner ? null : username || null, account: owner?.id ?? null, base: base || null, added: existing?.added ?? new Date().toISOString(), ...(kind === 'carddav' && { site: host ?? existing?.site ?? null }) }
  const trial = { ...book, id: `${book.id}-trying` }
  if (password) setSecret(trial.id, password)
  try {
    if (kind === 'carddav') {
      book.url = await carddav.find(trial, url || undefined)
      book.name = owner?.email ?? username
    } else {
      book.url = url
      book.base = (await ldap.check({ ...trial, url: book.url })).base
      book.name = ldap.directoryHost(book.url)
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

export function remove(id: string) {
  saveAddressBooks(addressBooks().filter((b) => b.id !== id))
  removeSecret(id)
  cached.drop(ofBook(id))
  status.delete(id)
}

export function takeOut(id: string) {
  const owner = findAccount(addressBooks().find((book) => book.id === id)?.account)
  remove(id)
  if (owner) saveAccount({ ...owner, contacts: null })
}

export function removeFor(accountId: string) {
  for (const book of addressBooks()) if (book.account === accountId) remove(book.id)
}
onForget(removeFor)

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

const forget = (id: string) => cached.expire(ofBook(id))

function contactsOf(book: Book) {
  const failures = `address book ${book.id}`
  return cached.get(book.id, (last?: BookContents) => carddav.contacts(book, last?.read), {
    fresh: CONTACTS_EVERY,
    retry: RETRY_FAILED_READ_AFTER,
    fallback: { books: [], contacts: [], groups: [], read: new Map() } as BookContents,
    found(value) {
      status.set(book.id, { count: new Set(value.contacts.flatMap((c) => c.addresses)).size, writable: value.books.some((b) => b.writable), checked: new Date().toISOString() })
      log.workingAgain(failures, 'address books', { book: book.id })
    },
    failed(error) {
      status.set(book.id, { checked: new Date().toISOString(), error: error.message })
      log.failing(failures, 'address books: could not read one', { book: book.id, error })
    },
  })
}

const cardBooks = () => addressBooks().filter((b) => b.kind === 'carddav')
const directories = () => addressBooks().filter((b) => b.kind === 'ldap')

export async function cardsOf() {
  return Promise.all(cardBooks().map(async (book) => ({ name: book.name, cards: [...new Map((await contactsOf(book)).contacts.map((c) => [c.href, c.card])).values()] })))
}

export async function people(): Promise<People> {
  const found = noPeople()
  const readOnly = new Set<string>()
  const books = cardBooks()
  for (const [i, { books: kept, contacts }] of (await Promise.all(books.map(contactsOf))).entries()) {
    for (const c of contacts) {
      const place = { book: books[i].id, contact: c.href }
      addSaved(found, { place, name: c.name, addresses: c.addresses, labels: c.labels, organization: c.organization, title: c.title, department: c.department, details: c.details, photo: c.photo, updated: c.updated })
      if (!kept.some((b) => b.remote === c.book && b.writable)) readOnly.add(recordId(place))
    }
  }
  return { ...found, records: found.records.filter((r) => !readOnly.has(r.id)) }
}

const groupId = (book: Book, group: { uid?: string | null; name?: string }) => `${book.id} ${group.uid ?? group.name}`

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

const queued = pool(3)

export async function lookup(address: string) {
  for (const book of directories()) {
    const found = await inDirectory(`${book.id} lookup ${address}`, book, () => ldap.lookup(book, address), undefined)
    if (found) return found
  }
}

const inDirectory = <T>(key: string, book: Book, work: () => Promise<T>, fallback: T): Promise<T> =>
  cached.get(key, () => queued(work), { fresh: DIRECTORY_ANSWER_FRESH, retry: RETRY_FAILED_READ_AFTER, fallback, failed: (error) => log.failing(`directory ${book.id}`, 'address books: could not ask a directory', { book: book.id, error }) })

export async function directoryGroups() {
  const found = await Promise.all(directories().map((book) => inDirectory(`${book.id} groups`, book, () => ldap.groups(book), []).then((list) => list.map((g) => ({ ...g, book: book.id })))))
  return found.flat()
}

export async function directoryMembers(address: string) {
  for (const group of await directoryGroups()) {
    if (group.address !== address) continue
    const book = directories().find((b) => b.id === group.book)
    if (book) return inDirectory(`${book.id} members ${address}`, book, () => ldap.members(book, address), [])
  }
  return null
}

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

export async function writable() {
  const found: { id: string; name: string }[] = []
  for (const book of cardBooks()) if ((await contactsOf(book)).books.some((b) => b.writable)) found.push({ id: book.id, name: book.name })
  return found
}

async function writeTo<T>(id: string, work: (book: Book) => Promise<T>) {
  const book = cardBooks().find((b) => b.id === id)
  if (!book) throw new Error(t('That address book is no longer there.'))
  try {
    return await work(book)
  } finally {
    forget(id)
  }
}

async function writableIn(book: Book) {
  const into = (await contactsOf(book)).books.find((b) => b.writable)
  if (!into) throw new Error(t('{name} has no address book that accepts new contacts.', { name: book.name }))
  return into
}

export const newGroup = (id: string, name: string) => writeTo(id, async (book) => groupId(book, { uid: await carddav.addGroup(book, (await writableIn(book)).remote, name) }))

export const changeGroup = (id: string, group: string, { add, remove }: { add?: { address: string; name?: string }; remove?: string }) =>
  writeTo(id, async (book) => {
    const { contacts, groups: found } = await contactsOf(book)
    const target = found.find((g) => groupId(book, g) === group)
    if (!target) throw new Error(t('That group is no longer there.'))
    const cards = (address: string) => contacts.filter((c) => c.book === target.book && c.uid && c.addresses.includes(address))
    if (add) {
      const address = addressKey(add.address)
      const uid = cards(address)[0]?.uid ?? (await carddav.add(book, target.book, { addresses: [address], name: add.name ?? '' }))
      await carddav.changeGroup(book, target, { add: `urn:uuid:${uid}` })
    }
    if (remove) {
      const address = addressKey(remove)
      await carddav.changeGroup(book, target, { remove: [`mailto:${address}`, ...cards(address).map((c) => `urn:uuid:${c.uid}`)] })
    }
  })

export const changeGroupCard = (id: string, group: string, { rename }: { rename?: string | null }) =>
  writeTo(id, async (book) => {
    const target = (await contactsOf(book)).groups.find((g) => groupId(book, g) === group)
    if (!target) throw new Error(t('That group is no longer there.'))
    await (rename ? carddav.rewrite(book, target, withName(target.card, rename)) : carddav.remove(book, target))
  })

const cardOf = (contacts: BookContents['contacts'], address: string, href?: string) => contacts.find((c) => (href ? c.href === href : c.addresses.includes(address)))

export const editContact = (id: string, address: string, fields: Parameters<typeof withContact>[1], href?: string) =>
  writeTo(id, async (book) => {
    const card = cardOf((await contactsOf(book)).contacts, address, href)
    if (!card) throw new Error(t('{name} is no longer in {book}.', { name: address, book: book.name }))
    await carddav.rewrite(book, card, withContact(card.card, fields))
  })

export const addContact = (id: string, person: Parameters<typeof carddav.add>[2]) =>
  writeTo(id, async (book) => {
    await carddav.add(book, (await writableIn(book)).remote, person)
  })

export const deleteContact = (id: string, address: string, href?: string, into?: string) =>
  writeTo(id, async (book) => {
    const { contacts, groups } = await contactsOf(book)
    const card = cardOf(contacts, address, href)
    if (!card) return
    const kept = into && contacts.find((c) => c.href === into)?.uid
    if (card.uid && (kept || !into))
      for (const group of groups.filter((g) => g.book === card.book && g.members.some((m) => 'uid' in m && m.uid === card.uid)))
        await carddav.changeGroup(book, group, { ...(kept && { add: `urn:uuid:${kept}` }), remove: [`urn:uuid:${card.uid}`] })
    await carddav.remove(book, card)
  })

export async function cardPicture(id: string, href: string): Promise<Picture | null> {
  const book = cardBooks().find((b) => b.id === id)
  const photo = book && (await contactsOf(book)).contacts.find((c) => c.href === href)?.photo
  if (!photo) return null
  const data = 'url' in photo ? await photoAt(photo.url) : photo
  return data && asPicture(data)
}

export const setCardPicture = (id: string, href: string, picture: Picture) =>
  writeTo(id, async (book) => {
    const card = (await contactsOf(book)).contacts.find((c) => c.href === href)
    if (!card) throw new Error(t('That contact is no longer in {book}.', { book: book.name }))
    await carddav.rewrite(book, card, withPhoto(card.card, picture))
  })
