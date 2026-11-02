import { listAccounts } from '../accounts/accounts.ts'
import type { Account } from '../accounts/accounts.ts'
import * as addressBooks from './addressbooks.ts'
import { onForget } from '../forget.ts'
import { CONTACTS_SCOPE, PHOTO_SCOPE, PROFILE_SCOPE } from '../accounts/graph.ts'
import * as log from '../log.ts'
import { accessToken } from '../accounts/oauth.ts'
import { t } from '../words.ts'
import { waitingOf } from './writing.ts'
import type { Photo } from './vcard.ts'
import { recordId } from './duplicates.ts'
import type { ContactRecord, Where } from './duplicates.ts'
import { noDetails } from './details.ts'
import { expired, forgetChanges, googleList, graphDelta } from './changes.ts'
import type { ContactDetails } from './details.ts'
import { GOOGLE_DETAILS, googleDetails, OUTLOOK_DETAILS, outlookDetails } from './contactfields.ts'
import type { GoogleDetails } from './contactfields.ts'

// People's pictures (by address) and profiles for mail and the person panel. What one account knows shows in every
// account's mail.
// - Google: each account's own profile, its contacts and its other contacts (people it has mailed), from the People API:
//   pictures, names, other addresses, and contacts' organisations and titles. An account's list is loaded on first lookup.
// - Microsoft: each work account's own profile and its colleagues', from Graph, one person at a time. Graph serves
//   pictures only with a ProfilePhoto.Read.All token and titles and departments only with User.Read.All. Signing in
//   doesn't request either, so the admin approval mail needs never depends on them; an admin grants them separately,
//   and until then people show initials and colleagues their domain.
//   Outlook contacts are read like Google's once the account grants Contacts.Read (which users can grant themselves):
//   names, other addresses and organisations from every contact folder, as Outlook lists them under Your contacts.
// - Address books (addressbooks.ts): CardDAV people with their pictures, and LDAP directory people with the picture
//   the directory holds.
// Shared mailboxes ask nothing themselves; the account they were added through supplies contacts and colleagues.
// Password accounts only have the address books. Results are cached for hours, failures for minutes. An account's
// contact list is read whole once, then polled each minute for changes (changes.ts), so a contact saved or changed in
// Google or Outlook shows soon, with the previous list standing in meanwhile.
const FRESH = 6 * 3600_000
const LIST_FRESH = 60_000
const RETRY = 10 * 60_000
const PEOPLE = 'https://people.googleapis.com/v1/'
const GRAPH = 'https://graph.microsoft.com/v1.0/'
export { PHOTO_SCOPE, PROFILE_SCOPE }

/** Where a saved contact lives: an account's contact (by the provider's id) or a CardDAV book's card. */
export type Place = Where
/** Who someone is according to an account or address book; fields are set where known and `addresses` are their other addresses. */
export type Profile = {
  name?: string | null
  addresses?: string[]
  organization?: string | null
  title?: string | null
  department?: string | null
  saved?: boolean
  place?: Place
  photo?: Photo | null
  details?: ContactDetails | null
}
/** A saved contact without an address but with a birthday, or an account's own person. */
export type Unaddressed = { name: string; details: ContactDetails; place?: Place }
type Label = { id: string; name: string; members: { name: string; address: string }[] }
type GooglePeople = { pictures: Map<string, string>; profiles: Map<string, Profile>; groups: Label[]; allowed?: boolean; unaddressed?: Unaddressed[]; records?: ContactRecord[] }
/** An Outlook account's contacts: profiles by address, addressless birthday contacts, and full records. */
type OutlookPeople = { profiles: Map<string, Profile>; unaddressed: Unaddressed[]; records: ContactRecord[] }
/** A People API person, limited to the fields Dispatch requests. */
type GooglePerson = GoogleDetails & {
  resourceName: string
  names?: { displayName?: string }[]
  emailAddresses?: { value?: string }[]
  photos?: { url: string; default?: boolean }[]
  organizations?: { name?: string; title?: string; department?: string; metadata?: { primary?: boolean } }[]
  memberships?: { contactGroupMembership?: { contactGroupResourceName?: string } }[]
  metadata?: { sources?: { type?: string; updateTime?: string }[] }
}

/** The picture of whoever has `address`, if any source knows one: { url } from Google, { type, data } from Microsoft and CardDAV. */
export async function pictureOf(address: string): Promise<Photo | undefined> {
  address = address.toLowerCase()
  if (!address.includes('@')) return
  const accounts = accountList()
  for (const { pictures } of await Promise.all(accounts.filter((a) => a.kind === 'google').map(googlePeople))) {
    const url = pictures.get(address)
    if (url) return { url }
  }
  const card = (await savedInBooks()).get(address)?.photo
  if (card) return card
  for (const photo of await Promise.all(accounts.filter((a) => a.kind === 'microsoft' && !a.via).map((a) => microsoftPicture(a, address)))) {
    if (photo) return photo
  }
  return (await addressBooks.lookup(address))?.photo ?? undefined
}

const accountList = () => (listAccounts() as Account[])

/** The people in CardDAV books; empty when they can't be read. */
const savedInBooks = () => addressBooks.saved().catch(() => (new Map() as Map<string, Profile>))

/**
 * Who has `address`, as far as any source knows; `addresses` are the person's other addresses. Sources in priority order:
 * a Google contact, an Outlook or CardDAV contact, a Microsoft colleague, then a directory.
 */
export async function profileOf(address: string): Promise<Profile | undefined> {
  address = address.toLowerCase()
  if (!address.includes('@')) return
  const accounts = accountList()
  // A queued change to their contact already applies.
  const found: (Profile | undefined)[] = waitingOf('edit')
    .filter((e) => e.addresses.includes(address))
    .map(({ name, organization, title, addresses }) => ({ name, organization, title, addresses: addresses.filter((a: string) => a !== address) }))
  // Saved, place and details are left out here; savedContacts supplies them.
  for (const { profiles } of await Promise.all(accounts.filter((a) => a.kind === 'google').map(googlePeople))) {
    const { saved, place, details, ...profile }: Profile = profiles.get(address) ?? {}
    if (saved !== undefined) found.push(profile)
  }
  for (const { profiles } of await Promise.all(accounts.filter((a) => a.kind === 'microsoft' && !a.via).map(outlookContacts))) {
    const { saved, place, details, ...profile }: Profile = profiles.get(address) ?? {}
    if (saved !== undefined) found.push(profile)
  }
  {
    const { saved, photo, place, details, ...profile }: Profile = (await savedInBooks()).get(address) ?? {}
    if (saved !== undefined) found.push(profile)
  }
  found.push(...(await Promise.all(accounts.filter((a) => a.kind === 'microsoft' && !a.via).map((a) => microsoftProfile(a, address)))))
  {
    const { photo, ...profile }: Profile = (await addressBooks.lookup(address)) ?? {}
    if (profile.name) found.push({ ...profile, addresses: profile.addresses?.filter((a) => a !== address) })
  }
  const known = found.filter(Boolean)
  if (!known.length) return
  // Earlier sources win; later ones fill in what they lack.
  return Object.assign({}, ...known.toReversed().map((p) => Object.fromEntries(Object.entries(p as Profile).filter(([, v]) => v && (v as { length?: number }).length !== 0))))
}

/** The contacts saved in Google, Outlook and CardDAV, by address, as profileOf gives them; people who were only mailed aren't included. */
export async function savedContacts(): Promise<Map<string, Profile>> {
  const accounts = accountList()
  const lists = [
    ...(await Promise.all(accounts.filter((a) => a.kind === 'google').map(googlePeople))).map((p) => p.profiles),
    ...(await Promise.all(accounts.filter((a) => a.kind === 'microsoft' && !a.via).map(outlookContacts))).map((p) => p.profiles),
    await savedInBooks(),
  ]
  const saved: Map<string, Profile> = new Map()
  for (const profiles of lists) for (const [address, profile] of profiles) if (profile.saved && !saved.has(address)) saved.set(address, profile)
  // Queued saves already count as saved.
  for (const { address, name, organization, place } of waitingOf('save')) if (!saved.has(address)) saved.set(address, { saved: true, place, ...(name && { name }), ...(organization && { organization }) })
  // Queued edits already apply.
  for (const { address, name, organization, title, addresses, details, place } of waitingOf('edit')) {
    const existing = saved.get(address)
    if (!existing) continue
    for (const a of [address, ...(existing.addresses ?? [])]) saved.delete(a)
    for (const a of addresses) saved.set(a, { ...existing, place, name, organization: organization || null, title: title || null, addresses: addresses.filter((o: string) => o !== a), ...(details && { details }) })
  }
  return saved
}

/** The labels of every Google account with their members and account id. */
export async function googleGroups() {
  const accounts = accountList().filter((a) => a.kind === 'google')
  const found = await Promise.all(accounts.map(googlePeople))
  return accounts.flatMap((account, i) => (found[i].groups ?? []).filter((g) => !((deleted.get(`${account.id} ${g.id}`) ?? 0) > Date.now())).map((g) => ({ ...g, account: account.id })))
}

// Google keeps listing a label for a while after it is deleted.
const DELETED_LISTED = 10 * 60_000
const deleted: Map<string, number> = new Map() // `${account id} ${label}` → timestamp until which it is hidden

/** Hides a deleted label while Google may still list it. */
export const labelDeleted = (accountId: string, id: string) => void deleted.set(`${accountId} ${id}`, Date.now() + DELETED_LISTED)

export type Kept<T = unknown> = { found?: Promise<T>; value: Promise<T>; until?: number; ok?: boolean }
const kept: Map<string, Kept> = new Map() // `${what} ${account id}…` → cached value; `until` is set once it resolves
export type ReadNote = { count?: number; error?: string; allowed?: boolean }
// The outcome of each account's last contact read (by account id), for the Address books sheet.
const read: Map<string, ReadNote & { checked: string }> = new Map()
const noteRead = (account: Account, note: ReadNote) => read.set(account.id, { allowed: true, ...note, checked: new Date().toISOString() })
const savedCount = (profiles: Map<string, Profile>) => new Set([...profiles].filter(([, p]) => p.saved).map(([a]) => a)).size

/** The Address books sheet's rows for every Google and Microsoft account; `allowed` is false until the account permits contacts. Reads accounts not yet read. */
export async function accountContacts(): Promise<import('../api/people.js').AccountContacts[]> {
  const accounts = accountList().filter((a) => a.kind === 'google' || (a.kind === 'microsoft' && !a.via))
  await Promise.all(accounts.map((a) => (a.kind === 'google' ? googlePeople(a) : outlookContacts(a))))
  return accounts.map((a) => ({ account: a.id, count: null, error: null, allowed: true, checked: null, ...read.get(a.id) }))
}

/** Re-reads an account's contacts now, e.g. after permission is granted. */
export async function readContactsAgain(account: Account) {
  forget(account.id)
  return (await accountContacts()).find((c) => c.account === account.id) as import('../api/people.js').AccountContacts
}

/** Drops the cached contact lists so the next read asks for changes again. */
export function readSoon(accountId: string) {
  for (const key of kept.keys()) if (/^(google|outlook) /.test(key) && key.split(' ')[1] === accountId) kept.delete(key)
}

/** Drops the account's cached pictures and contact reads, after it signs in again or is removed; contacts are re-read whole. */
export function forget(accountId: string) {
  for (const key of kept.keys()) if (key.split(' ')[1] === accountId) kept.delete(key)
  read.delete(accountId)
  forgetChanges(accountId)
}
onForget(forget)

/**
 * Caches what `work` finds for hours; if it fails, `fallback` stands in for ten minutes. An account's contact `list`
 * is cached for a minute, and the last result stands in while it is re-read or when that fails.
 */
function keep<T>(key: string, account: Account, work: () => Promise<T>, fallback: T, list = false): Promise<T> {
  const entry = (kept.get(key) as Kept<T> | undefined)
  if (entry && (!entry.until || entry.until > Date.now())) return entry.found && !entry.until ? entry.found : entry.value
  const failures = `pictures ${account.id}`
  const next: Kept<T> = {
    found: list && entry?.ok ? entry.value : undefined,
    value: work().then(
      (value) => {
        next.until = Date.now() + (list ? LIST_FRESH : FRESH)
        next.ok = true
        if (log.recovered(failures)) log.info('pictures: working again', { account: account.id })
        return value
      },
      (error) => {
        next.until = Date.now() + RETRY
        next.ok = next.found !== undefined
        log.failing(failures, 'pictures: could not look them up', { account: account.id, error })
        return next.found ?? fallback
      },
    ),
  }
  kept.set(key, next)
  return next.found ?? next.value
}

const googlePeople = (account: Account) =>
  keep(
    `google ${account.id}`,
    account,
    () =>
      contacts(account).then(
        (found) => (noteRead(account, { count: savedCount(found.profiles), allowed: found.allowed }), found),
        (error) => {
          noteRead(account, { error: error.message })
          throw error
        },
      ),
    ({ pictures: new Map(), profiles: new Map(), groups: [] } as GooglePeople),
    true,
  )

/** Everything a Google account knows about people: pictures, profiles, labels and records. */
async function contacts(account: Account): Promise<GooglePeople> {
  const token = await accessToken(account)
  const get: (path: string, params: string[][]) => Promise<any> = async (path, params): Promise<any> => {
    const response = await fetch(`${PEOPLE}${path}?${new URLSearchParams(params)}`, { headers: { authorization: `Bearer ${token}` } })
    const body = await response.json().catch(() => ({}))
    if (response.ok) return body
    const scope = body.error?.details?.some((d: { reason?: string }) => d.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT')
    throw Object.assign(new Error(body.error?.message ?? t('{name} answered {status}.', { name: 'Google', status: response.status })), { scope, expired: expired(body) })
  }
  // A people list, read whole the first time and then only changes (changes.ts).
  const changed = (path: string, params: string[][], field: string) => googleList(account.id, path, field, (more) => get(path, [...params, ...more]))
  const all: (path: string, params: string[][], field: string) => Promise<any[]> = async (path, params, field): Promise<any[]> => {
    const people = []
    let pageToken: string | undefined
    do {
      const page = await get(path, [...params, ['pageSize', '1000'], ...(pageToken ? [['pageToken', pageToken]] : [])])
      people.push(...(page[field] ?? []))
      pageToken = page.nextPageToken
    } while (pageToken)
    return people
  }

  // The first picture and profile per address win: the account's own, then a contact's, then an other contact's.
  const pictures: GooglePeople['pictures'] = new Map()
  const profiles: GooglePeople['profiles'] = new Map()
  // Saved contacts without an address, and the account's own person, kept for their birthdays.
  const unaddressed: Unaddressed[] = []
  // Full saved contacts, for duplicate detection (duplicates.ts).
  const records: ContactRecord[] = []
  const add = (person: GooglePerson, saved = false) => {
    const addresses = ((person.emailAddresses ?? []).map((e) => e.value?.toLowerCase()).filter(Boolean) as string[])
    // Google's default photo is a letter on a colour, which duplicates the initials Dispatch already shows.
    const photo = person.photos?.find((p) => !p.default)
    const organization = person.organizations?.find((o) => o.metadata?.primary) ?? person.organizations?.[0]
    const details = saved ? googleDetails(person) : null
    if (saved && details) {
      const place = { account: account.id, contact: person.resourceName }
      records.push({ id: recordId(place), place, name: person.names?.[0]?.displayName ?? '', addresses: [...new Set(addresses)], organization: organization?.name ?? null, title: organization?.title ?? null, details, photo: Boolean(photo), updated: person.metadata?.sources?.find((s) => s.type === 'CONTACT')?.updateTime ?? null })
    }
    if (details && !addresses.length && details.birthday) unaddressed.push({ name: person.names?.[0]?.displayName ?? '', details, place: { account: account.id, contact: person.resourceName } })
    for (const address of addresses) {
      if (photo && !pictures.has(address)) pictures.set(address, photo.url)
      if (profiles.has(address)) continue
      profiles.set(address, {
        name: person.names?.[0]?.displayName,
        addresses: addresses.filter((a) => a !== address),
        organization: organization?.name,
        title: organization?.title,
        department: organization?.department,
        saved,
        ...(saved && { place: { account: account.id, contact: person.resourceName }, details }),
      })
    }
  }
  // Other contacts (people mailed but not saved) have no organisations.
  const fields = 'names,emailAddresses,photos,organizations'
  const me = await get('people/me', [['personFields', `${fields},birthdays`]])
  add(me)
  // The account's own birthday, for the Birthdays calendar.
  const born = googleDetails(me).birthday
  if (born) unaddressed.push({ name: me.names?.[0]?.displayName ?? '', details: { ...noDetails(), birthday: born } })
  let allowed = true
  // The account's labels with their members: each member contact's first address and name.
  const groups: Label[] = []
  try {
    const connections: GooglePerson[] = await changed('people/me/connections', [['personFields', `${fields},memberships,metadata,${GOOGLE_DETAILS}`]], 'connections')
    for (const person of connections) add(person, true)
    const labels: { resourceName: string; name: string; formattedName?: string }[] = (await all('contactGroups', [['groupFields', 'name,groupType']], 'contactGroups')).filter((g) => g.groupType === 'USER_CONTACT_GROUP')
    for (const label of labels) {
      const members = connections
        .filter((p) => p.memberships?.some((m) => m.contactGroupMembership?.contactGroupResourceName === label.resourceName))
        .map((p) => ({ name: p.names?.[0]?.displayName ?? '', address: p.emailAddresses?.[0]?.value?.toLowerCase() }))
        .filter((m): m is { name: string; address: string } => Boolean(m.address))
      groups.push({ id: label.resourceName, name: label.formattedName || label.name, members })
    }
    // Including the profile source gives other contacts the picture from the person's Google profile.
    const sources = [['sources', 'READ_SOURCE_TYPE_CONTACT'], ['sources', 'READ_SOURCE_TYPE_PROFILE']]
    for (const person of await changed('otherContacts', [['readMask', 'names,emailAddresses,photos,metadata'], ...sources], 'otherContacts')) add(person)
  } catch (error) {
    // Signed in before Dispatch asked for contacts, or with that permission unticked: only the account's own picture is available.
    if (!((error as { scope?: boolean }).scope)) throw error
    allowed = false
    log.info('pictures: no access to contacts, only to the account’s own picture; signing in again allows it', { account: account.id })
  }
  log.info('pictures: looked up', { account: account.id, found: pictures.size, people: profiles.size, groups: groups.length })
  return { pictures, profiles, groups, allowed, unaddressed, records }
}

/** Saved contacts without an address but with a birthday, across all accounts and address books. */
export async function unaddressed(): Promise<Unaddressed[]> {
  const accounts = accountList()
  return [
    ...(await Promise.all(accounts.filter((a) => a.kind === 'google').map(googlePeople))).flatMap((p) => p.unaddressed ?? []),
    ...(await Promise.all(accounts.filter((a) => a.kind === 'microsoft' && !a.via).map(outlookContacts))).flatMap((p) => p.unaddressed),
    ...(await addressBooks.unaddressed().catch(() => [])),
  ]
}

/**
 * The saved contact at `place` as its account or address book has it now, after a fresh read (an account is re-read
 * whole, since Google can take minutes to show a change via its sync token). Undefined when it is gone.
 */
export async function recordAt(place: Place): Promise<ContactRecord | undefined> {
  if (place.account) forget(place.account)
  else await addressBooks.refresh(place.book!).catch(() => {})
  return (await savedRecords()).find((r) => r.id === recordId(place))
}

/** Every saved contact as a full record, from Google and Outlook accounts and the writable CardDAV books. */
export async function savedRecords(): Promise<ContactRecord[]> {
  const accounts = accountList()
  return [
    ...(await Promise.all(accounts.filter((a) => a.kind === 'google').map(googlePeople))).flatMap((p) => p.records ?? []),
    ...(await Promise.all(accounts.filter((a) => a.kind === 'microsoft' && !a.via).map(outlookContacts))).flatMap((p) => p.records),
    ...(await addressBooks.records().catch(() => [])),
  ]
}

async function microsoftPicture(account: Account, address: string) {
  if (!(await keep(`microsoft ${account.id}`, account, () => allowed(account, PHOTO_SCOPE, 'ProfilePhoto.Read.All'), false))) return
  return keep(`microsoft ${account.id} ${address}`, account, () => graphPicture(account, address), undefined)
}

/** A Microsoft account's Outlook contacts; empty until the account grants Contacts.Read. */
async function outlookContacts(account: Account): Promise<OutlookPeople> {
  const none: OutlookPeople = { profiles: new Map(), unaddressed: [], records: [] }
  // Asks Microsoft whether the permission is granted; a failed ask is reported as an error, not as "not allowed".
  const may = () => allowed(account, CONTACTS_SCOPE, 'Contacts.Read', 'signing in again').catch((error) => (noteRead(account, { error: error.message }), Promise.reject(error)))
  if (!(await keep(`contacts ${account.id}`, account, may, false))) {
    if (!read.get(account.id)?.error) noteRead(account, { allowed: false })
    return none
  }
  return keep(
    `outlook ${account.id}`,
    account,
    () =>
      graphContacts(account).then(
        (found) => (noteRead(account, { count: savedCount(found.profiles) }), found),
        (error) => {
          noteRead(account, { error: error.message })
          throw error
        },
      ),
    none,
    true,
  )
}

async function microsoftProfile(account: Account, address: string) {
  if (!(await keep(`profiles ${account.id}`, account, () => allowed(account, PROFILE_SCOPE, 'User.Read.All'), false))) return
  return keep(`profile ${account.id} ${address}`, account, () => graphProfile(account, address), undefined)
}

/** Whether Microsoft issues the account a token for `scope`; until `approver` grants it, Microsoft refuses with an AADSTS error. */
async function allowed(account: Account, scope: string, name: string, approver = 'an admin') {
  try {
    await accessToken(account, scope)
    return true
  } catch (error) {
    if (!/AADSTS\d+/.test((error as Error).message)) throw error
    log.info(`pictures: no ${name} for this account, which ${approver} can allow`, { account: account.id })
    return false
  }
}

async function graphPicture(account: Account, address: string): Promise<Photo | undefined> {
  const token = await accessToken(account, PHOTO_SCOPE)
  // Graph finds other people by their sign-in name, which in most organisations is their address; the account itself is "me".
  const user = address === account.email ? 'me' : `users/${encodeURIComponent(address).replace('%40', '@')}`
  const response = await fetch(`${GRAPH}${user}/photo/$value`, { headers: { authorization: `Bearer ${token}` } })
  // 404: no such user in the organisation, or no picture; 400: not a name Graph can look up.
  if (response.status === 404 || response.status === 400) return
  if (!response.ok) {
    const { error } = await response.json().catch(() => ({}))
    throw new Error(error?.message ?? t('{name} answered {status}.', { name: 'Microsoft', status: response.status }))
  }
  return { type: response.headers.get('content-type') ?? 'image/jpeg', data: Buffer.from(await response.arrayBuffer()) }
}

/** The account's Outlook contacts from its Contacts folder and all folders below it, with name, organisation, title and department per address. */
async function graphContacts(account: Account): Promise<OutlookPeople> {
  const token = await accessToken(account, CONTACTS_SCOPE)
  const page: (url: string) => Promise<any> = async (url): Promise<any> => {
    const response = await fetch(url, { headers: { authorization: `Bearer ${token}`, prefer: 'odata.maxpagesize=500' } })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw Object.assign(new Error(body.error?.message ?? t('{name} answered {status}.', { name: 'Microsoft', status: response.status })), { status: response.status })
    return body
  }
  const all: (path: string) => Promise<any[]> = async (path): Promise<any[]> => {
    const found = []
    for (let url = `${GRAPH}${path}`; url; ) {
      const body = await page(url)
      found.push(...(body.value ?? []))
      url = body['@odata.nextLink']
    }
    return found
  }
  const fields = `id,displayName,emailAddresses,companyName,jobTitle,department,lastModifiedDateTime,${OUTLOOK_DETAILS}`
  // A folder's contacts via Graph's delta (changes.ts), which after the first read returns only changes; falls back to a
  // full listing where delta isn't supported.
  const inFolder = (id: string) =>
    graphDelta(account.id, id, `${GRAPH}me/contactFolders/${encodeURIComponent(id)}/contacts/delta?$select=${fields}`, page).catch((error) => {
      if ([400, 404, 405, 501].includes(error.status)) return all(`me/contactFolders/${encodeURIComponent(id)}/contacts?$select=${fields}&$top=500`)
      throw error
    })
  // Delta works per folder. The Contacts folder's id is its contacts' parentFolderId; without a contact there is nothing
  // to find it by, so it is listed whole, which is cheap for an empty folder.
  const home = (await page(`${GRAPH}me/contacts?$select=parentFolderId&$top=1`)).value?.[0]?.parentFolderId
  const contacts = home ? await inFolder(home) : await all(`me/contacts?$select=${fields}&$top=500`)
  const folders = await all('me/contactFolders?$select=id&$top=100')
  for (let i = 0; i < folders.length; i++) {
    contacts.push(...(await inFolder(folders[i].id)))
    folders.push(...(await all(`me/contactFolders/${encodeURIComponent(folders[i].id)}/childFolders?$select=id&$top=100`)))
  }
  const profiles: Map<string, Profile> = new Map()
  const unaddressed: Unaddressed[] = []
  const records: ContactRecord[] = []
  for (const contact of contacts) {
    const addresses: string[] = [...new Set((contact.emailAddresses ?? []).map((e: { address?: string }) => e.address?.toLowerCase()).filter((a: string | undefined) => a?.includes('@')) as string[])]
    const details = outlookDetails(contact)
    const place = { account: account.id, contact: contact.id }
    records.push({ id: recordId(place), place, name: contact.displayName ?? '', addresses, organization: contact.companyName || null, title: contact.jobTitle || null, details, photo: false, updated: contact.lastModifiedDateTime ?? null })
    if (!addresses.length && details.birthday) unaddressed.push({ name: contact.displayName ?? '', details, place })
    for (const address of addresses) {
      if (profiles.has(address)) continue
      profiles.set(address, {
        name: contact.displayName,
        addresses: addresses.filter((a) => a !== address),
        organization: contact.companyName,
        title: contact.jobTitle,
        department: contact.department,
        saved: true,
        place,
        details,
      })
    }
  }
  log.info('pictures: looked up Outlook contacts', { account: account.id, folders: folders.length + 1, people: profiles.size })
  return { profiles, unaddressed, records }
}

/** A colleague from Graph: name, title, department, organisation and other addresses. */
async function graphProfile(account: Account, address: string): Promise<Profile | undefined> {
  const token = await accessToken(account, PROFILE_SCOPE)
  const select = '$select=displayName,jobTitle,department,companyName,mail,proxyAddresses'
  const get: (url: string) => Promise<any> = async (url): Promise<any> => {
    const response = await fetch(url, { headers: { authorization: `Bearer ${token}` } })
    if (response.status === 404 || response.status === 400) return
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body.error?.message ?? t('{name} answered {status}.', { name: 'Microsoft', status: response.status }))
    return body
  }
  // As for pictures, look up by sign-in name, else by mail address, which may differ.
  const user =
    (await get(`${GRAPH}users/${encodeURIComponent(address).replace('%40', '@')}?${select}`)) ??
    (await get(`${GRAPH}users?$filter=${encodeURIComponent(`mail eq '${address.replace(/'/g, "''")}'`)}&${select}`))?.value?.[0]
  if (!user) return
  const addresses: string[] = [user.mail, ...(user.proxyAddresses ?? []).filter((p: string) => /^smtp:/i.test(p)).map((p: string) => p.slice(5))].filter(Boolean)
  return {
    name: user.displayName,
    addresses: [...new Set(addresses.map((a) => a.toLowerCase()))].filter((a) => a !== address),
    organization: user.companyName,
    title: user.jobTitle,
    department: user.department,
  }
}
