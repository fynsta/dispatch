import { randomUUID } from 'node:crypto'
import { getAccount } from '../accounts/accounts.ts'
import { loginOf } from '../accounts/names.ts'
import { getSecret } from '../secrets.ts'
import { absolute, discover, collectionName, etagsOf, hrefIn, isResource, multiget, request as davRequest, responses, syncCollection, syncedOrByEtags, writable, xml, type RequestOptions } from '../net/dav.ts'
import { readCards, readGroups, withContact, withMember, writeCard, writeGroup, type Card } from './vcard.ts'
import type { AddressBook } from '../api/people.js'

export type CardDavContact = Card & Kept
export type CardDavGroup = { uid: string | null; name: string; members: ({ address: string } | { uid: string })[] } & Kept
export type Kept = { book: string; href: string; etag: string | null; card: string }
export type DavResponse = { href: string; props: Record<string, any> }

function signIn(book: AddressBook) {
  if (book.account) {
    const account = getAccount(book.account)
    return { user: loginOf(account), password: getSecret(account.id), what: 'contacts', whose: 'the account’s' }
  }
  return { user: (book.username as string), password: getSecret(book.id), what: 'contacts' }
}

const request: (book: AddressBook, url: string, options?: { site?: string } & RequestOptions) => ReturnType<typeof davRequest> = (book, url, { site, ...options } = {}): ReturnType<typeof davRequest> => davRequest({ ...signIn(book), site: site ?? book.url }, url, options)

export function find(book: AddressBook, given: string | null | undefined) {
  const account = book.account ? getAccount(book.account) : null
  return discover('carddav', {
    email: account?.email ?? book.username,
    given,
    host: account?.imap?.host,
    ask: (url, options) => request(book, url, options),
    holds: async (home) => (await books({ ...book, url: home })).length > 0,
  })
}

export async function books(book: AddressBook): Promise<{ remote: string; name: string; writable: boolean }[]> {
  const body = xml(`<d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:displayname/><d:current-user-privilege-set/></d:prop></d:propfind>`)
  const { url, text } = await request(book, book.url, { depth: 1, body })
  return responses(text, 'contacts')
    .filter((r: DavResponse) => r.props.resourcetype && 'addressbook' in Object(r.props.resourcetype))
    .map((r: DavResponse) => ({ remote: absolute(r.href, url), name: collectionName(r.props, r.href, url), writable: writable(r.props) }))
}

export type Read = Map<string, { cursor: string | null; cards: Map<string, Kept> }>

export async function contacts(book: AddressBook, read: Read = new Map()) {
  const found = await books(book)
  const now: Read = new Map()
  for (const { remote } of found) now.set(remote, await changesIn(book, remote, read.get(remote)))
  const contacts: CardDavContact[] = []
  const groups: CardDavGroup[] = []
  for (const { cards } of now.values())
    for (const kept of cards.values()) {
      for (const card of readCards(kept.card)) contacts.push({ ...card, ...kept })
      for (const group of readGroups(kept.card)) groups.push({ ...group, ...kept })
    }
  return { books: found, contacts, groups, read: now }
}

const changesIn = (book: AddressBook, remote: string, was: { cursor: string | null; cards: Map<string, Kept> } | undefined) =>
  syncedOrByEtags<{ cursor: string | null; cards: Map<string, Kept> }>(
    was?.cursor ?? null,
    (token) => bySync(book, remote, token, token ? was!.cards : new Map()),
    () => byEtags(book, remote, was),
  )

async function bySync(book: AddressBook, remote: string, token: string | null, had: Map<string, Kept>) {
  const cards: Map<string, Kept> = new Map(had)
  const cursor = await syncCollection(remote, token, {
    what: 'contacts',
    report: (body) => request(book, remote, { method: 'REPORT', body }),
    async take({ gone, present, url }) {
      for (const r of gone) cards.delete(absolute(r.href, url))
      for (const kept of await fetchCards(book, remote, present.filter(isResource).map((r) => r.href))) cards.set(kept.href, kept)
    },
  })
  return { cursor, cards }
}

async function byEtags(book: AddressBook, remote: string, was: { cards: Map<string, Kept> } | undefined) {
  const { listed, url } = await etagsOf((options) => request(book, remote, options), 'contacts')
  const known = was?.cards ?? new Map()
  const cards: Map<string, Kept> = new Map()
  const changed: string[] = []
  for (const r of listed) {
    const had = known.get(absolute(r.href, url))
    if (had?.etag && had.etag === r.etag) cards.set(had.href, had)
    else changed.push(r.href)
  }
  for (const kept of await fetchCards(book, remote, changed)) cards.set(kept.href, kept)
  return { cursor: 'etags', cards }
}

const fetchCards = async (book: AddressBook, remote: string, hrefs: string[]): Promise<Kept[]> =>
  (await multiget((options) => request(book, remote, options), remote, hrefs, 'contacts')).map((r) => ({ book: remote, href: absolute(r.href, r.url), etag: r.etag, card: r.data }))

const VCARD = 'text/vcard; charset=utf-8'

async function putNew(book: AddressBook, remote: string, cardOf: (uid: string) => string) {
  const uid = randomUUID()
  const href = hrefIn(remote, `${uid}.vcf`)
  await request(book, href, { method: 'PUT', body: cardOf(uid), headers: { 'content-type': VCARD, 'if-none-match': '*' } })
  return uid
}

export const add = (book: AddressBook, remote: string, fields: Parameters<typeof withContact>[1]) =>
  putNew(book, remote, (uid) => withContact(writeCard({ uid, name: fields.name, address: fields.addresses[0], organization: fields.organization }), fields))

export const addGroup = (book: AddressBook, remote: string, name: string) => putNew(book, remote, (uid) => writeGroup({ uid, name }))

export const changeGroup = (book: AddressBook, group: Kept, change: Parameters<typeof withMember>[1]) => rewrite(book, group, withMember(group.card, change))

export async function rewrite(book: AddressBook, card: Pick<Kept, 'href' | 'etag'>, body: string) {
  const headers = { 'content-type': VCARD, ...(card.etag && { 'if-match': card.etag }) }
  await request(book, card.href, { method: 'PUT', body, headers })
}

export async function remove(book: AddressBook, card: Pick<Kept, 'href' | 'etag'>) {
  await request(book, card.href, { method: 'DELETE', headers: card.etag ? { 'if-match': card.etag } : {} })
}
