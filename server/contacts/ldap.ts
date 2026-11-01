import { Client } from 'ldapts'
import { getSecret, hasSecret } from '../secrets.ts'
import { hostOf } from '../dav.ts'
import { t } from '../words.ts'

/*
 * A company's LDAP directory (RFC 4511), as OpenLDAP and Active Directory keep one: searched as recipients are typed and as
 * People is filtered, and asked who has an address for the person panel. Never read whole, since a directory may hold a
 * whole company. Signs in with a bind DN (or, for Active Directory, user@domain) and password, or anonymously.
 */

const TIMEOUT = 10_000
// A search answers with at most this many people.
const LIMIT = 25
// What a person's entry says, as OpenLDAP's inetOrgPerson and Active Directory name it.
const ATTRIBUTES = ['cn', 'displayName', 'givenName', 'sn', 'mail', 'mailAlternateAddress', 'proxyAddresses', 'title', 'o', 'company', 'department', 'ou']
const PHOTOS = ['jpegPhoto', 'thumbnailPhoto']

export type AddressBook = import('../api/people.js').AddressBook
export type Entry = import('ldapts').Entry

/** A filter's value with what filters treat as their own escaped (RFC 4515). */
export const escapeFilter = (value: unknown) => String(value).replace(/[\\*()\0]/g, (c) => `\\${c.charCodeAt(0).toString(16).padStart(2, '0')}`)

/**
 * The filter for people whose name or address has every word of `text`: their name's words or their address's start.
 */
export function searchFilter(text: string) {
  const words = String(text).trim().split(/\s+/).filter(Boolean).map(escapeFilter)
  const each = words.map((w) => `(|(cn=*${w}*)(displayName=*${w}*)(givenName=${w}*)(sn=${w}*)(mail=${w}*))`)
  return `(&(mail=*)${each.join('')})`
}

/** The filter for whoever has `address`, as their own or another of theirs. */
export const addressFilter = (address: string) => {
  const a = escapeFilter(address)
  return `(|(mail=${a})(mailAlternateAddress=${a})(proxyAddresses=smtp:${a}))`
}

/**
 * Runs `work` on a connection to the book's server, signed in as it says, then closes it.
 */
async function connected<T>(book: AddressBook, work: (client: Client) => Promise<T>): Promise<T> {
  const url = /^ldaps?:\/\//i.test(book.url) ? book.url : `ldaps://${book.url}`
  const client = new Client({ url, timeout: TIMEOUT, connectTimeout: TIMEOUT, strictDN: false })
  try {
    if (book.username) await client.bind(book.username, hasSecret(book.id) ? getSecret(book.id) : '')
    return await work(client)
  } catch (error) {
    throw explain((error as LdapError), url)
  } finally {
    await client.unbind().catch(() => {})
  }
}

export type LdapError = Error & { code?: number | string }

/**
 * An LDAP error in words.
 */
function explain(error: LdapError, url: string) {
  const host = hostOf(url.replace(/^ldaps?/i, 'http'))
  if (error.code === 49 || error.name === 'InvalidCredentialsError') return Object.assign(new Error(t('{host} did not accept that sign-in.', { host })), { status: 401 })
  if (/ECONNREFUSED|ENOTFOUND|EHOSTUNREACH/.test(String(error.code ?? error.message))) return new Error(t('Could not reach {host}.', { host }))
  if (/timeout/i.test(error.message) || error.name === 'TimeoutError') return new Error(t('{host} took too long to answer.', { host }))
  if (/certificate|self.signed|SSL|TLS/i.test(error.message)) return new Error(t('{host}’s certificate isn’t trusted: {error}', { host, error: error.message }))
  if (error.code === 32) return new Error(t('{host} has no entries under that base.', { host }))
  return new Error(t('{host}: {error}', { host, error: error.message }))
}

/**
 * Where people are searched for: the base given, else the first naming context the server names.
 */
async function baseOf(client: Client, book: AddressBook) {
  if (book.base) return book.base
  const { searchEntries } = await client.search('', { scope: 'base', filter: '(objectClass=*)', attributes: ['namingContexts', 'defaultNamingContext'] })
  const root = searchEntries[0]
  const base = [root?.defaultNamingContext, root?.namingContexts].flat().find(Boolean)
  if (!base) throw new Error(t('The directory names no base to search under; give one.'))
  return String(base)
}

const all = (value: unknown) => (value == null ? [] : [value].flat().map(String).filter(Boolean))
const one = (value: unknown) => all(value)[0] || null

/**
 * A directory entry as who someone is: { name, addresses, organization, department, title }, `addresses` theirs, the main first.
 */
export function personOf(entry: Partial<Entry>) {
  const addresses = [
    ...all(entry.mail),
    ...all(entry.mailAlternateAddress),
    ...all(entry.proxyAddresses)
      .filter((p) => /^smtp:/i.test(p))
      .map((p) => p.slice(5)),
  ].map((a) => a.toLowerCase())
  return {
    name: one(entry.displayName) || one(entry.cn) || [one(entry.givenName), one(entry.sn)].filter(Boolean).join(' '),
    addresses: [...new Set(addresses)],
    organization: one(entry.company) || one(entry.o),
    department: one(entry.department) || one(entry.ou),
    title: one(entry.title),
  }
}

/** Signs in and finds where to search, to say the book works: { base }. */
export const check = (book: AddressBook) => connected(book, async (client) => ({ base: await baseOf(client, book) }))

/**
 * The people whose name or address has every word of `text`, at most LIMIT of them.
 */
export function search(book: AddressBook, text: string, limit = LIMIT) {
  if (!String(text).trim()) return Promise.resolve([])
  return connected(book, async (client) => {
    const { searchEntries } = await client.search(await baseOf(client, book), { scope: 'sub', filter: searchFilter(text), attributes: ATTRIBUTES, sizeLimit: limit })
    return searchEntries.map(personOf).filter((p) => p.addresses.length)
  })
}

// A group with an address, as OpenLDAP's groupOfNames and groupOfUniqueNames and Active Directory's distribution groups are.
const GROUP_CLASSES = ['group', 'groupOfNames', 'groupOfUniqueNames']
const GROUP_FILTER = `(&(mail=*)(|${GROUP_CLASSES.map((c) => `(objectClass=${c})`).join('')}))`
const memberDns = (entry: Partial<Entry>) => [...all(entry.member), ...all(entry.uniqueMember)]

/**
 * The directory's groups that have an address, at most `limit`: { name, address, size }, `size` how many are in each.
 */
export function groups(book: AddressBook, limit = 500) {
  return connected(book, async (client) => {
    const { searchEntries } = await client.search(await baseOf(client, book), { scope: 'sub', filter: GROUP_FILTER, attributes: ['cn', 'displayName', 'mail', 'member', 'uniqueMember'], sizeLimit: limit })
    // GROUP_FILTER finds only groups with an address.
    return searchEntries.map((e) => ({ name: one(e.displayName) || one(e.cn) || '', address: (one(e.mail) as string).toLowerCase(), size: memberDns(e).length }))
  })
}

/**
 * The people in the group with `address` who have an address of their own, at most `limit`: { name, address } each.
 */
export function members(book: AddressBook, address: string, limit = 500) {
  return connected(book, async (client) => {
    const base = await baseOf(client, book)
    const { searchEntries } = await client.search(base, { scope: 'sub', filter: `(&${GROUP_FILTER}${addressFilter(address)})`, attributes: ['member', 'uniqueMember'], sizeLimit: 1 })
    const found: { name: string; address: string }[] = []
    for (const dn of memberDns(searchEntries[0] ?? {}).slice(0, limit)) {
      const entry = (await client.search(dn, { scope: 'base', attributes: ATTRIBUTES }).catch(() => ({ searchEntries: [] }))).searchEntries[0]
      const person = entry && personOf(entry)
      if (person?.addresses.length) found.push({ name: person.name, address: person.addresses[0] })
    }
    return found
  })
}

/**
 * Who has `address`, with their picture as { type, data } where the directory keeps one; undefined for nobody.
 */
export function lookup(book: AddressBook, address: string) {
  return connected(book, async (client) => {
    const { searchEntries } = await client.search(await baseOf(client, book), {
      scope: 'sub',
      filter: addressFilter(address),
      attributes: [...ATTRIBUTES, ...PHOTOS],
      explicitBufferAttributes: PHOTOS,
      sizeLimit: 1,
    })
    const [entry] = searchEntries
    if (!entry) return
    const photo = PHOTOS.map((p) => [entry[p]].flat()[0]).find((p): p is Buffer => Buffer.isBuffer(p) && p.length > 0)
    return { ...personOf(entry), photo: photo ? { type: 'image/jpeg', data: photo } : null }
  })
}
