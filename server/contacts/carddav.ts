import { randomUUID } from 'node:crypto'
import { getAccount } from '../accounts/accounts.ts'
import { loginOf } from '../accounts/names.ts'
import { getSecret } from '../secrets.ts'
import { absolute, discover, collectionName, request as davRequest, responses, syncCollection, syncedOrByEtags, textOf, writable, xml, type RequestOptions } from '../net/dav.ts'
import { readCards, readGroups, withMember, writeCard, writeGroup, type Card } from './vcard.ts'
import type { AddressBook } from '../api/people.js'
import { escapeHtml as escape } from '../text/escape.ts'

/*
 * CardDAV client (RFC 6352) for iCloud, Fastmail, Nextcloud, mailbox.org, Posteo and others. Discovers the server from the
 * sign-in address or a given URL, then the principal and address book home (RFC 5397, 6764). Reads everything once, then
 * only changes, via sync-collection (RFC 6578) or card ETags.
 * Signs in with the book's own credentials (see addressbooks.ts) or a password account's.
 */

// Contacts fetched per addressbook-multiget request.
const BATCH = 100
const CARDDAV = 'urn:ietf:params:xml:ns:carddav'

export type CardDavContact = Card & Kept
export type CardDavGroup = { uid: string | null; name: string; members: ({ address: string } | { uid: string })[] } & Kept
/** A card's address book, href, ETag and vCard text. */
export type Kept = { book: string; href: string; etag: string | null; card: string }
/** One response of a multistatus reply (see dav.ts); `props` is the server's parsed XML. */
export type DavResponse = { href: string; props: Record<string, any> }

/** The credentials a book signs in with: its password account's, or its own username and password. */
function signIn(book: AddressBook) {
  if (book.account) {
    const account = getAccount(book.account)
    return { user: loginOf(account), password: getSecret(account.id), what: 'contacts', whose: 'the account’s' }
  }
  return { user: (book.username as string), password: getSecret(book.id), what: 'contacts' }
}

// The password is sent only to the book's own site, or during discovery to the given `site` (see dav.ts).
const request: (book: AddressBook, url: string, options?: { site?: string } & RequestOptions) => ReturnType<typeof davRequest> = (book, url, { site, ...options } = {}): ReturnType<typeof davRequest> => davRequest({ ...signIn(book), site: site ?? book.url }, url, options)

/** Finds the server (at `given`, or where the sign-in address's host usually keeps it, see `discover`) and returns its address book home, which becomes the book's `url`. */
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

/** The address books in the home; `remote` is a book's URL. */
export async function books(book: AddressBook): Promise<{ remote: string; name: string; writable: boolean }[]> {
  const body = xml(`<d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:displayname/><d:current-user-privilege-set/></d:prop></d:propfind>`)
  const { url, text } = await request(book, book.url, { depth: 1, body })
  return responses(text, 'contacts')
    .filter((r: DavResponse) => r.props.resourcetype && 'addressbook' in Object(r.props.resourcetype))
    .map((r: DavResponse) => ({ remote: absolute(r.href, url), name: collectionName(r.props, r.href, url), writable: writable(r.props) }))
}

/**
 * The state of the last read, per address book URL: its cards by href and a cursor, which is the last sync-collection
 * token or 'etags' for a server without sync-collection. addressbooks.ts keeps it between reads.
 */
export type Read = Map<string, { cursor: string | null; cards: Map<string, Kept> }>

/**
 * Every contact and group in every address book of the home, parsed by vcard.ts, plus the new `read` state. Given the
 * previous `read`, fetches only changes: by sync-collection (RFC 6578) from each book's token, else by ETags.
 */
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

const isCard = (r: DavResponse) => !r.href.endsWith('/') && !(r.props.resourcetype && 'collection' in Object(r.props.resourcetype))
/** An address book's current cards, updating the previous read if there is one. */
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
      for (const kept of await fetchCards(book, remote, present.filter(isCard).map((r) => r.href))) cards.set(kept.href, kept)
    },
  })
  return { cursor, cards }
}

/** Re-fetches only cards whose ETag changed; for servers without sync-collection. */
async function byEtags(book: AddressBook, remote: string, was: { cards: Map<string, Kept> } | undefined) {
  const listing = xml('<d:propfind xmlns:d="DAV:"><d:prop><d:getetag/><d:resourcetype/></d:prop></d:propfind>')
  const { text, url } = await request(book, remote, { depth: 1, body: listing })
  const listed = responses(text, 'contacts').filter(isCard)
  const known = was?.cards ?? new Map()
  const cards: Map<string, Kept> = new Map()
  const changed: string[] = []
  for (const r of listed) {
    const href = absolute(r.href, url)
    const had = known.get(href)
    if (had && had.etag && had.etag === (textOf(r.props.getetag) || null)) cards.set(href, had)
    else changed.push(r.href)
  }
  for (const kept of await fetchCards(book, remote, changed)) cards.set(kept.href, kept)
  return { cursor: 'etags', cards }
}

/** Fetches the cards at `hrefs`, `BATCH` per request. */
async function fetchCards(book: AddressBook, remote: string, hrefs: string[]) {
  const found: Kept[] = []
  for (let i = 0; i < hrefs.length; i += BATCH) {
    const body = xml(`<c:addressbook-multiget xmlns:d="DAV:" xmlns:c="${CARDDAV}">
      <d:prop><d:getetag/><c:address-data/></d:prop>${hrefs
        .slice(i, i + BATCH)
        .map((h) => `<d:href>${escape(h)}</d:href>`)
        .join('')}
    </c:addressbook-multiget>`)
    const answer = await request(book, remote, { method: 'REPORT', depth: 1, body })
    for (const r of responses(answer.text, 'contacts')) {
      if (/\s404\s/.test(r.status ?? '')) continue
      found.push({ book: remote, href: absolute(r.href, answer.url), etag: textOf(r.props.getetag) || null, card: textOf(r.props['address-data']) })
    }
  }
  return found
}

const VCARD = 'text/vcard; charset=utf-8'

/** Puts the card `cardOf(uid)` named by a new UID into the address book `remote`, never over an existing one (If-None-Match). Returns the UID. */
async function putNew(book: AddressBook, remote: string, cardOf: (uid: string) => string) {
  const uid = randomUUID()
  const href = new URL(`${uid}.vcf`, remote.endsWith('/') ? remote : `${remote}/`).href
  await request(book, href, { method: 'PUT', body: cardOf(uid), headers: { 'content-type': VCARD, 'if-none-match': '*' } })
  return uid
}

/** Creates a contact's card; returns its UID. */
export const add = (book: AddressBook, remote: string, person: { name?: string; address: string; organization?: string }) => putNew(book, remote, (uid) => writeCard({ ...person, uid }))

/** Creates an empty group as its own card; returns its UID. */
export const addGroup = (book: AddressBook, remote: string, name: string) => putNew(book, remote, (uid) => writeGroup({ uid, name }))

/** Adds and removes group members (see `withMember`); fails if the card changed meanwhile (If-Match). */
export const changeGroup = (book: AddressBook, group: Kept, change: Parameters<typeof withMember>[1]) => rewrite(book, group, withMember(group.card, change))

/** Replaces a card with `body`; fails if the card changed meanwhile (If-Match). */
export async function rewrite(book: AddressBook, card: Pick<Kept, 'href' | 'etag'>, body: string) {
  const headers = { 'content-type': VCARD, ...(card.etag && { 'if-match': card.etag }) }
  await request(book, card.href, { method: 'PUT', body, headers })
}

/** Deletes a card; fails if it changed meanwhile (If-Match). */
export async function remove(book: AddressBook, card: Pick<Kept, 'href' | 'etag'>) {
  await request(book, card.href, { method: 'DELETE', headers: card.etag ? { 'if-match': card.etag } : {} })
}
