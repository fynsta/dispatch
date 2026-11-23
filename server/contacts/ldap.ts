import { Client, type Entry } from 'ldapts'
import { getSecret, hasSecret } from '../secrets.ts'
import { hostOf } from '../net/hosts.ts'
import { refusal } from '../refusal.ts'
import { t } from '../text/words.ts'
import type { AddressBook } from '../api/people.js'

/*
 * Company LDAP directories (RFC 4511; OpenLDAP and Active Directory), searched for recipients and People and queried for
 * the person panel. Never read whole, since a directory may hold a whole company. Binds with a DN (or user@domain for
 * Active Directory) and password, or anonymously.
 */

const TIMEOUT = 10_000
// Maximum people per search.
const LIMIT = 25
// Person attributes, using OpenLDAP inetOrgPerson and Active Directory names.
const ATTRIBUTES = ['cn', 'displayName', 'givenName', 'sn', 'mail', 'mailAlternateAddress', 'proxyAddresses', 'title', 'o', 'company', 'department', 'ou']
const PHOTOS = ['jpegPhoto', 'thumbnailPhoto']

/** Escapes a filter value (RFC 4515). */
export const escapeFilter = (value: unknown) => String(value).replace(/[\\*()\0]/g, (c) => `\\${c.charCodeAt(0).toString(16).padStart(2, '0')}`)

/** The filter for people matching every word of `text` in a name word or at the start of their address. */
export function searchFilter(text: string) {
  const words = String(text).trim().split(/\s+/).filter(Boolean).map(escapeFilter)
  const each = words.map((w) => `(|(cn=*${w}*)(displayName=*${w}*)(givenName=${w}*)(sn=${w}*)(mail=${w}*))`)
  return `(&(mail=*)${each.join('')})`
}

/** The filter for whoever has `address` as primary or alternate address. */
export const addressFilter = (address: string) => {
  const escaped = escapeFilter(address)
  return `(|(mail=${escaped})(mailAlternateAddress=${escaped})(proxyAddresses=smtp:${escaped}))`
}

/** A directory's address as typed, with ldaps:// when it names no scheme. */
export const directoryUrl = (typed: string) => (/^ldaps?:\/\//i.test(typed) ? typed : `ldaps://${typed}`)

/** The server of a directory's address. */
export const directoryHost = (url: string) => hostOf(url.replace(/^ldaps?/i, 'http'))

/** Runs `work` on a bound connection to the book's server, then closes it. */
async function connected<T>(book: AddressBook, work: (client: Client) => Promise<T>): Promise<T> {
  const url = directoryUrl(book.url)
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

/** Turns an LDAP error into a user-facing one. */
function explain(error: LdapError, url: string) {
  const host = directoryHost(url)
  if (error.code === 49 || error.name === 'InvalidCredentialsError') return refusal(401, t('{host} did not accept that sign-in.', { host }))
  if (/ECONNREFUSED|ENOTFOUND|EHOSTUNREACH/.test(String(error.code ?? error.message))) return new Error(t('Couldn’t reach {host}.', { host }))
  if (/timeout/i.test(error.message) || error.name === 'TimeoutError') return new Error(t('{host} took too long to answer.', { host }))
  if (/certificate|self.signed|SSL|TLS/i.test(error.message)) return new Error(t('{host}’s certificate isn’t trusted: {error}', { host, error: error.message }))
  if (error.code === 32) return new Error(t('{host} has no entries under that base.', { host }))
  return new Error(t('{host}: {error}', { host, error: error.message }))
}

/** The search base: the book's, else the server's default or first naming context. */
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

/** The mail addresses among Exchange's `proxyAddresses`, those written `smtp:`; Graph gives them alike. */
export const mailProxies = (proxies: string[]) => proxies.filter((p) => /^smtp:/i.test(p)).map((p) => p.slice(5))

/** A directory entry as a person; `addresses` has the primary address first. */
export function personOf(entry: Partial<Entry>) {
  const addresses = [
    ...all(entry.mail),
    ...all(entry.mailAlternateAddress),
    ...mailProxies(all(entry.proxyAddresses)),
  ].map((a) => a.toLowerCase())
  return {
    name: one(entry.displayName) || one(entry.cn) || [one(entry.givenName), one(entry.sn)].filter(Boolean).join(' '),
    addresses: [...new Set(addresses)],
    organization: one(entry.company) || one(entry.o),
    department: one(entry.department) || one(entry.ou),
    title: one(entry.title),
  }
}

/** Binds and resolves the search base, proving the book works. */
export const check = (book: AddressBook) => connected(book, async (client) => ({ base: await baseOf(client, book) }))

/** People matching every word of `text` (see `searchFilter`), at most `limit`. */
export function search(book: AddressBook, text: string, limit = LIMIT) {
  if (!String(text).trim()) return Promise.resolve([])
  return connected(book, async (client) => {
    const { searchEntries } = await client.search(await baseOf(client, book), { scope: 'sub', filter: searchFilter(text), attributes: ATTRIBUTES, sizeLimit: limit })
    return searchEntries.map(personOf).filter((p) => p.addresses.length)
  })
}

// Groups with a mail address: OpenLDAP groupOfNames and groupOfUniqueNames, Active Directory distribution groups.
const GROUP_CLASSES = ['group', 'groupOfNames', 'groupOfUniqueNames']
const GROUP_FILTER = `(&(mail=*)(|${GROUP_CLASSES.map((c) => `(objectClass=${c})`).join('')}))`
const memberDns = (entry: Partial<Entry>) => [...all(entry.member), ...all(entry.uniqueMember)]

/** The directory's groups with an address, at most `limit`; `size` is the member count. */
export function groups(book: AddressBook, limit = 500) {
  return connected(book, async (client) => {
    const { searchEntries } = await client.search(await baseOf(client, book), { scope: 'sub', filter: GROUP_FILTER, attributes: ['cn', 'displayName', 'mail', 'member', 'uniqueMember'], sizeLimit: limit })
    // GROUP_FILTER finds only groups with an address.
    return searchEntries.map((e) => ({ name: one(e.displayName) || one(e.cn) || '', address: (one(e.mail) as string).toLowerCase(), size: memberDns(e).length }))
  })
}

/** The members of the group at `address` who have an address of their own, at most `limit`. */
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

/** Who has `address`, with their picture ({ type, data }) if the directory has one; undefined when nobody does. */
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
