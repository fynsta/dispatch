import { randomUUID } from 'node:crypto'
import { getDomain } from 'tldts'
import { getAccount } from '../accounts/accounts.ts'
import { getSecret } from '../secrets.ts'
import { absolute, escape, hostOf, hrefOf, nameOf, request as davRequest, responses, sameSite, textOf, writable, xml } from '../dav.ts'
import { readCards, readGroups, withMember, writeCard, writeGroup } from './vcard.ts'
import { t } from '../words.ts'

/*
 * Address books on a CardDAV server (RFC 6352), as iCloud, Fastmail, Nextcloud, mailbox.org and Posteo keep contacts: found
 * from the address signed in with, or a server the user gives, then from the server's principal and its address book home
 * (RFC 5397, 6764). Read whole, as Google's contacts are, since people are few enough; written to only to add someone.
 * Signs in with a username and password of its own (see addressbooks.js), or with those of a password account.
 */

// Contacts are asked for this many at a time.
const BATCH = 100
// Where contacts are, for hosts whose mail is elsewhere and that keep no /.well-known/carddav on their own domain.
const KNOWN = [
  { mail: /(^|\.)mail\.me\.com$|(^|\.)(icloud|me|mac)\.com$/i, url: 'https://contacts.icloud.com/' },
  { mail: /(^|\.)fastmail\.(com|fm)$/i, url: 'https://carddav.fastmail.com/dav/' },
  { mail: /(^|\.)mailbox\.org$/i, url: 'https://dav.mailbox.org/carddav/' },
  { mail: /(^|\.)posteo\.(de|net)$/i, url: 'https://posteo.de:8843/' },
]
const CARDDAV = 'urn:ietf:params:xml:ns:carddav'

export type AddressBook = import('../api/people.js').AddressBook
export type CardDavContact = import('./vcard.ts').Card & Kept
export type CardDavGroup = { uid: string | null; name: string; members: ({ address: string } | { uid: string })[] } & Kept
/** Where a card is, its ETag and its text.
 */
export type Kept = { book: string; href: string; etag: string | null; card: string }
/** A multistatus response as dav.js reads it; its props are the server's XML.
 */
export type DavResponse = { href: string; props: Record<string, any> }

/**
 * Who a book signs in as: the password account it belongs to, or its own username and password.
 */
function signIn(book: AddressBook) {
  if (book.account) {
    const account = getAccount(book.account)
    return { user: account.username || account.email, password: getSecret(account.id), what: 'contacts', whose: 'the account’s' }
  }
  return { user: (book.username as string), password: getSecret(book.id), what: 'contacts' }
}

// The password goes only to the site of the book's address, or while looking for it, of the server `site` names (see dav.js).
const request: (book: AddressBook, url: string, options?: { site?: string } & import('../dav.ts').RequestOptions) => ReturnType<typeof davRequest> = (book, url, { site, ...options } = {}): ReturnType<typeof davRequest> => davRequest({ ...signIn(book), site: site ?? book.url }, url, options)

/**
 * The addresses to try for a server: the one given, else where the host of `email` (or `host`, the mail server's) keeps
 * contacts. The password goes to each, so the website of the address's domain is one only where the mail server is that
 * domain's too.
 */
export function candidates(email: string | null | undefined, given: string | null | undefined, host: string | null | undefined) {
  if (given) return [/^[a-z]+:\/\//i.test(given) ? given : `https://${given}`]
  const domain = String(email ?? '').split('@')[1]
  if (!domain) return []
  const hosts = ([host, domain].filter(Boolean) as string[])
  const known = KNOWN.find((k) => hosts.some((h) => k.mail.test(h)))
  const ownDomain = !host || getDomain(host) === getDomain(domain)
  return [...new Set([...(known ? [known.url] : []), ...(ownDomain ? [`https://${domain}/.well-known/carddav`] : []), ...(host ? [`https://${host}/.well-known/carddav`] : [])])]
}

/**
 * The home of the address books on the server at `url`: from its principal, which the server names.
 */
async function homeAt(book: AddressBook, url: string): Promise<string> {
  const ask = (props: string) => xml(`<d:propfind xmlns:d="DAV:" xmlns:c="${CARDDAV}"><d:prop>${props}</d:prop></d:propfind>`)
  // What the server names stays on its site, which the password is not sent beyond.
  const within = (address: string) => (sameSite(url, address) ? address : Promise.reject(new Error(t('{host} names a contacts server on another site, so Dispatch did not go there.', { host: hostOf(url) }))))
  const first = await request(book, url, { site: url, depth: 0, body: ask('<d:current-user-principal/><c:addressbook-home-set/>') })
  const [here] = responses(first.text, 'contacts')
  const home = hrefOf(here?.props['addressbook-home-set'])
  if (home) return within(absolute(home, first.url))
  const principal = hrefOf(here?.props['current-user-principal'])
  if (!principal) throw new Error(t('{host} keeps no contacts for this sign-in.', { host: hostOf(url) }))
  const second = await request(book, absolute(principal, first.url), { site: url, depth: 0, body: ask('<c:addressbook-home-set/>') })
  const found = hrefOf(responses(second.text, 'contacts')[0]?.props['addressbook-home-set'])
  if (!found) throw new Error(t('{host} keeps no contacts for this sign-in.', { host: hostOf(url) }))
  return within(absolute(found, second.url))
}

/**
 * Finds the server, at `given` or where the host of the address signed in with usually keeps it, and returns the home of its
 * address books, which the book keeps as its `url`. Throws what the first address tried answered when none has any.
 */
export async function find(book: AddressBook, given: string | null | undefined) {
  const account = book.account ? getAccount(book.account) : null
  const email = account?.email ?? book.username
  let failure
  const tried = candidates(email, given, account?.imap?.host)
  if (!tried.length) throw new Error(t('Give the address of the contacts server: Dispatch can’t tell it from that username.'))
  for (const url of tried) {
    try {
      const home = await homeAt(book, url)
      if ((await books({ ...book, url: home })).length) return home
      failure ??= new Error(t('{host} has no address books for this sign-in.', { host: hostOf(url) }))
    } catch (error) {
      // A wrong password says so, wherever it was tried.
      if ((error as { status?: number }).status === 401) throw error
      failure ??= error
    }
  }
  throw failure
}

/**
 * The address books in the home: [{ remote, name, writable }].
 */
export async function books(book: AddressBook): Promise<{ remote: string; name: string; writable: boolean }[]> {
  const body = xml(`<d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:displayname/><d:current-user-privilege-set/></d:prop></d:propfind>`)
  const { url, text } = await request(book, book.url, { depth: 1, body })
  return responses(text, 'contacts')
    .filter((r: DavResponse) => r.props.resourcetype && 'addressbook' in Object(r.props.resourcetype))
    .map((r: DavResponse) => ({ remote: absolute(r.href, url), name: nameOf(r.props, r.href, url), writable: writable(r.props) }))
}

/**
 * Everyone in every address book in the home: { books, contacts, groups }, each contact and group as vcard.js reads it,
 * with the `book` it is in.
 */
export async function contacts(book: AddressBook) {
  const found = await books(book)
  const contacts: CardDavContact[] = []
  const groups: CardDavGroup[] = []
  for (const { remote } of found) {
    const listing = xml('<d:propfind xmlns:d="DAV:"><d:prop><d:getetag/><d:resourcetype/></d:prop></d:propfind>')
    const { text } = await request(book, remote, { depth: 1, body: listing })
    const hrefs: string[] = responses(text, 'contacts')
      .filter((r: DavResponse) => !r.href.endsWith('/') && !(r.props.resourcetype && 'collection' in Object(r.props.resourcetype)))
      .map((r: DavResponse) => r.href)
    for (let i = 0; i < hrefs.length; i += BATCH) {
      const body = xml(`<c:addressbook-multiget xmlns:d="DAV:" xmlns:c="${CARDDAV}">
        <d:prop><d:getetag/><c:address-data/></d:prop>${hrefs
          .slice(i, i + BATCH)
          .map((h) => `<d:href>${escape(h)}</d:href>`)
          .join('')}
      </c:addressbook-multiget>`)
      const answer = await request(book, remote, { method: 'REPORT', depth: 1, body })
      for (const r of responses(answer.text, 'contacts')) {
        const text = textOf(r.props['address-data'])
        // Each keeps where its card is, its ETag and its text, to change it.
        const kept = { book: remote, href: absolute(r.href, answer.url), etag: textOf(r.props.getetag) || null, card: text }
        for (const card of readCards(text)) contacts.push({ ...card, ...kept })
        for (const group of readGroups(text)) groups.push({ ...group, ...kept })
      }
    }
  }
  return { books: found, contacts, groups }
}

/**
 * Adds someone to an address book as a new card, named by its UID; never over a card already there. Returns the UID.
 */
export async function add(book: AddressBook, remote: string, person: { name?: string; address: string; organization?: string }) {
  const uid = randomUUID()
  const href = new URL(`${uid}.vcf`, remote.endsWith('/') ? remote : `${remote}/`).href
  await request(book, href, { method: 'PUT', body: writeCard({ ...person, uid }), headers: { 'content-type': 'text/vcard; charset=utf-8', 'if-none-match': '*' } })
  return uid
}

/**
 * Adds a group of no one yet to an address book, as a card of its own; returns its UID.
 */
export async function addGroup(book: AddressBook, remote: string, name: string) {
  const uid = randomUUID()
  const href = new URL(`${uid}.vcf`, remote.endsWith('/') ? remote : `${remote}/`).href
  await request(book, href, { method: 'PUT', body: writeGroup({ uid, name }), headers: { 'content-type': 'text/vcard; charset=utf-8', 'if-none-match': '*' } })
  return uid
}

/**
 * Changes who is in a group (as `contacts` read it: its `href`, `etag` and `card`), adding `add` and taking out `remove`
 * (see vcard.js `withMember`), only if nobody changed the card meanwhile.
 */
export const changeGroup = (book: AddressBook, group: Kept, change: Parameters<typeof withMember>[1]) => rewrite(book, group, withMember(group.card, change))

/**
 * A card, as `contacts` read it, written anew as `body`, only if nobody changed it meanwhile.
 */
export async function rewrite(book: AddressBook, card: Pick<Kept, 'href' | 'etag'>, body: string) {
  const headers = { 'content-type': 'text/vcard; charset=utf-8', ...(card.etag && { 'if-match': card.etag }) }
  await request(book, card.href, { method: 'PUT', body, headers })
}

/**
 * A card, as `contacts` read it, deleted, only if nobody changed it meanwhile.
 */
export async function remove(book: AddressBook, card: Pick<Kept, 'href' | 'etag'>) {
  await request(book, card.href, { method: 'DELETE', headers: card.etag ? { 'if-match': card.etag } : {} })
}
