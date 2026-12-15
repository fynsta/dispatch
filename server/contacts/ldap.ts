import { Client, type Entry } from 'ldapts'
import { getSecret, hasSecret } from '../secrets.ts'
import { hostOf } from '../net/hosts.ts'
import { refusal } from '../refusal.ts'
import { t } from '../text/words.ts'
import { mailProxies } from '../text/addresses.ts'
import type { AddressBook } from '../api/people.ts'
import { SECOND_MS } from '../text/dates.ts'

const TIMEOUT = 10 * SECOND_MS
const PEOPLE_PER_SEARCH = 25
const PEOPLE_PER_GROUP = 500
const ATTRIBUTES = ['cn', 'displayName', 'givenName', 'sn', 'mail', 'mailAlternateAddress', 'proxyAddresses', 'title', 'o', 'company', 'department', 'ou']
const PHOTOS = ['jpegPhoto', 'thumbnailPhoto']

export const escapeFilter = (value: unknown) => String(value).replace(/[\\*()\0]/g, (c) => `\\${c.charCodeAt(0).toString(16).padStart(2, '0')}`)

export function searchFilter(text: string) {
  const words = String(text).trim().split(/\s+/).filter(Boolean).map(escapeFilter)
  const each = words.map((w) => `(|(cn=*${w}*)(displayName=*${w}*)(givenName=${w}*)(sn=${w}*)(mail=${w}*))`)
  return `(&(mail=*)${each.join('')})`
}

export const addressFilter = (address: string) => {
  const escaped = escapeFilter(address)
  return `(|(mail=${escaped})(mailAlternateAddress=${escaped})(proxyAddresses=smtp:${escaped}))`
}

export const directoryUrl = (typed: string) => (/^ldaps?:\/\//i.test(typed) ? typed : `ldaps://${typed}`)

export const directoryHost = (url: string) => hostOf(url.replace(/^ldaps?/i, 'http'))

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

function explain(error: LdapError, url: string) {
  const host = directoryHost(url)
  if (error.code === 49 || error.name === 'InvalidCredentialsError') return refusal(401, t('{host} did not accept that sign-in.', { host }))
  if (/ECONNREFUSED|ENOTFOUND|EHOSTUNREACH/.test(String(error.code ?? error.message))) return new Error(t('Couldn’t reach {host}.', { host }))
  if (/timeout/i.test(error.message) || error.name === 'TimeoutError') return new Error(t('{host} took too long to answer.', { host }))
  if (/certificate|self.signed|SSL|TLS/i.test(error.message)) return new Error(t('{host}’s certificate isn’t trusted: {error}', { host, error: error.message }))
  if (error.code === 32) return new Error(t('{host} has no entries under that base.', { host }))
  return new Error(t('{host}: {error}', { host, error: error.message }))
}

async function baseOf(client: Client, book: AddressBook) {
  if (book.base) return book.base
  const { searchEntries } = await client.search('', { scope: 'base', filter: '(objectClass=*)', attributes: ['namingContexts', 'defaultNamingContext'] })
  const root = searchEntries[0]
  const base = [root?.defaultNamingContext, root?.namingContexts].flat().find(Boolean)
  if (!base) throw new Error(t('Enter a base to search under.'))
  return String(base)
}

const all = (value: unknown) => (value == null ? [] : [value].flat().map(String).filter(Boolean))
const one = (value: unknown) => all(value)[0] || null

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

export const check = (book: AddressBook) => connected(book, async (client) => ({ base: await baseOf(client, book) }))

export function search(book: AddressBook, text: string) {
  if (!String(text).trim()) return Promise.resolve([])
  return connected(book, async (client) => {
    const { searchEntries } = await client.search(await baseOf(client, book), { scope: 'sub', filter: searchFilter(text), attributes: ATTRIBUTES, sizeLimit: PEOPLE_PER_SEARCH })
    return searchEntries.map(personOf).filter((p) => p.addresses.length)
  })
}

const GROUP_CLASSES = ['group', 'groupOfNames', 'groupOfUniqueNames']
const GROUP_FILTER = `(&(mail=*)(|${GROUP_CLASSES.map((c) => `(objectClass=${c})`).join('')}))`
const memberDns = (entry: Partial<Entry>) => [...all(entry.member), ...all(entry.uniqueMember)]

export function groups(book: AddressBook) {
  return connected(book, async (client) => {
    const { searchEntries } = await client.search(await baseOf(client, book), { scope: 'sub', filter: GROUP_FILTER, attributes: ['cn', 'displayName', 'mail', 'member', 'uniqueMember'], sizeLimit: PEOPLE_PER_GROUP })
    return searchEntries.map((e) => ({ name: one(e.displayName) || one(e.cn) || '', address: (one(e.mail) as string).toLowerCase(), size: memberDns(e).length }))
  })
}

export function members(book: AddressBook, address: string) {
  return connected(book, async (client) => {
    const base = await baseOf(client, book)
    const { searchEntries } = await client.search(base, { scope: 'sub', filter: `(&${GROUP_FILTER}${addressFilter(address)})`, attributes: ['member', 'uniqueMember'], sizeLimit: 1 })
    const found: { name: string; address: string }[] = []
    for (const dn of memberDns(searchEntries[0] ?? {}).slice(0, PEOPLE_PER_GROUP)) {
      const entry = (await client.search(dn, { scope: 'base', attributes: ATTRIBUTES }).catch(() => ({ searchEntries: [] }))).searchEntries[0]
      const person = entry && personOf(entry)
      if (person?.addresses.length) found.push({ name: person.name, address: person.addresses[0] })
    }
    return found
  })
}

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
