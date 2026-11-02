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

// Pictures of people, by address, as Gmail and Outlook show them, and who they are, as the person panel shows it.
// What one account knows shows in every account's mail.
// - Google: each Google account's own, its contacts' and its other contacts' (the people it has mailed), from the People API:
//   pictures, names and other addresses, and contacts' organisations and titles. Each account's list is looked up when
//   someone is first asked for.
// - Microsoft: each work account's own and its colleagues', from Microsoft Graph, one person at a time. Graph serves pictures
//   only with a token for ProfilePhoto.Read.All, and titles and departments with one for User.Read.All, which signing in
//   doesn't ask for, so the admin approval that mail needs never depends on them: an admin allows them apart, and until then
//   everyone keeps their initials, and colleagues their domain.
//   Its own Outlook contacts, read as Google's are once the account allows Contacts.Read, which people may allow
//   themselves: their names, other addresses and organisations, for People and the person panel, from every contact
//   folder, as Outlook lists them all under Your contacts.
// - Address books (addressbooks.js): the people in CardDAV books, with their pictures, and who a company's LDAP directory says
//   someone is, with the picture it keeps.
// Shared mailboxes ask nothing of their own: the account they were added through has the contacts and colleagues.
// Password accounts have none to offer but those. What is found is kept for hours, what failed for minutes; an account's
// list of contacts is read whole once, then asked each minute only what changed (changes.ts), so one saved or changed in
// Google or Outlook shows soon, the last list standing in meanwhile.
const FRESH = 6 * 3600_000
const LIST_FRESH = 60_000
const RETRY = 10 * 60_000
const PEOPLE = 'https://people.googleapis.com/v1/'
const GRAPH = 'https://graph.microsoft.com/v1.0/'
export { PHOTO_SCOPE, PROFILE_SCOPE }

/**
 * Where a saved contact is kept: an account's contacts, by the provider's name for it once read, or a CardDAV book.
 */
export type Place = Where
/**
 * Who someone is, as an account or address book knows them, each where known; `addresses` their others.
 */
export type Profile = {
  name?: string | null
  addresses?: string[]
  organization?: string | null
  title?: string | null
  department?: string | null
  saved?: boolean
  place?: Place
  photo?: Photo | null
  /** What a saved contact holds besides. */
  details?: ContactDetails | null
}
/** A saved contact without an address who has a birthday, or an account's own person: who they are, and where kept. */
export type Unaddressed = { name: string; details: ContactDetails; place?: Place }
/** A Google label. */
type Label = { id: string; name: string; members: { name: string; address: string }[] }
type GooglePeople = { pictures: Map<string, string>; profiles: Map<string, Profile>; groups: Label[]; allowed?: boolean; unaddressed?: Unaddressed[]; records?: ContactRecord[] }
/** An Outlook account's contacts: by address, those without one that have a birthday, and each contact whole. */
type OutlookPeople = { profiles: Map<string, Profile>; unaddressed: Unaddressed[]; records: ContactRecord[] }
/**
 * A person as Google's People API gives them, with what Dispatch asks of them.
 */
type GooglePerson = GoogleDetails & {
  resourceName: string
  names?: { displayName?: string }[]
  emailAddresses?: { value?: string }[]
  photos?: { url: string; default?: boolean }[]
  organizations?: { name?: string; title?: string; department?: string; metadata?: { primary?: boolean } }[]
  memberships?: { contactGroupMembership?: { contactGroupResourceName?: string } }[]
  metadata?: { sources?: { type?: string; updateTime?: string }[] }
}

/**
 * The picture of whoever has `address`, if an account knows one: { url } where Google has it, { type, data } from Microsoft.
 */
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

/** The people in CardDAV books, none where they can't be read. */
const savedInBooks = () => addressBooks.saved().catch(() => (new Map() as Map<string, Profile>))

/**
 * Who has `address`, as far as an account knows: { name, addresses, organization, title, department }, each where known;
 * `addresses` are the person's others. A Google contact first, then an Outlook or CardDAV one, then a Microsoft colleague,
 * then who a directory says they are.
 */
export async function profileOf(address: string): Promise<Profile | undefined> {
  address = address.toLowerCase()
  if (!address.includes('@')) return
  const accounts = accountList()
  // A change to their contact that waits to be made shows already.
  const found: (Profile | undefined)[] = waitingOf('edit')
    .filter((e) => e.addresses.includes(address))
    .map(({ name, organization, title, addresses }) => ({ name, organization, title, addresses: addresses.filter((a: string) => a !== address) }))
  // What a saved contact holds besides, savedContacts gives.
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
  // What the first knows wins, and what it doesn't know the next may.
  return Object.assign({}, ...known.toReversed().map((p) => Object.fromEntries(Object.entries(p as Profile).filter(([, v]) => v && (v as { length?: number }).length !== 0))))
}

/**
 * The contacts saved in Google accounts, in Outlook and in CardDAV address books, by address, as profileOf gives each; the
 * people only mailed are not among them.
 */
export async function savedContacts(): Promise<Map<string, Profile>> {
  const accounts = accountList()
  const lists = [
    ...(await Promise.all(accounts.filter((a) => a.kind === 'google').map(googlePeople))).map((p) => p.profiles),
    ...(await Promise.all(accounts.filter((a) => a.kind === 'microsoft' && !a.via).map(outlookContacts))).map((p) => p.profiles),
    await savedInBooks(),
  ]
  const saved: Map<string, Profile> = new Map()
  for (const profiles of lists) for (const [address, profile] of profiles) if (profile.saved && !saved.has(address)) saved.set(address, profile)
  // Saved to contacts, they are, while the account or address book still waits to take them.
  for (const { address, name, organization, place } of waitingOf('save')) if (!saved.has(address)) saved.set(address, { saved: true, place, ...(name && { name }), ...(organization && { organization }) })
  // And changed, while it waits to be.
  for (const { address, name, organization, title, addresses, details, place } of waitingOf('edit')) {
    const was = saved.get(address)
    if (!was) continue
    for (const a of [address, ...(was.addresses ?? [])]) saved.delete(a)
    for (const a of addresses) saved.set(a, { ...was, place, name, organization: organization || null, title: title || null, addresses: addresses.filter((o: string) => o !== a), ...(details && { details }) })
  }
  return saved
}

/** The labels of every Google account, each { id, name, account, members: [{ name, address }] }. */
export async function googleGroups() {
  const accounts = accountList().filter((a) => a.kind === 'google')
  const found = await Promise.all(accounts.map(googlePeople))
  return accounts.flatMap((account, i) => (found[i].groups ?? []).filter((g) => !((deleted.get(`${account.id} ${g.id}`) ?? 0) > Date.now())).map((g) => ({ ...g, account: account.id })))
}

// Google lists a label for a while after it is deleted.
const DELETED_LISTED = 10 * 60_000
const deleted: Map<string, number> = new Map() // `${account id} ${label}` → until when it is left out

/** A label the account deleted, left out while Google may still list it. */
export const labelDeleted = (accountId: string, id: string) => void deleted.set(`${accountId} ${id}`, Date.now() + DELETED_LISTED)

export type Kept<T = unknown> = { found?: Promise<T>; value: Promise<T>; until?: number; ok?: boolean }
const kept: Map<string, Kept> = new Map() // `${what} ${account id}…` → { value: Promise, until }, `until` set once the value is in
export type ReadNote = { count?: number; error?: string; allowed?: boolean }
// How each account's contacts were last read, for the Address books sheet: { count, error, allowed, checked } by account id.
const read: Map<string, ReadNote & { checked: string }> = new Map()
const noteRead = (account: Account, note: ReadNote) => read.set(account.id, { allowed: true, ...note, checked: new Date().toISOString() })
const savedCount = (profiles: Map<string, Profile>) => new Set([...profiles].filter(([, p]) => p.saved).map(([a]) => a)).size

/**
 * The contacts of every Google and Microsoft account as the Address books sheet lists them: { account, count, error,
 * allowed, checked }, `allowed` false while the account hasn't allowed Dispatch its contacts. Reads those not read yet.
 */
export async function accountContacts(): Promise<import('../api/people.js').AccountContacts[]> {
  const accounts = accountList().filter((a) => a.kind === 'google' || (a.kind === 'microsoft' && !a.via))
  await Promise.all(accounts.map((a) => (a.kind === 'google' ? googlePeople(a) : outlookContacts(a))))
  return accounts.map((a) => ({ account: a.id, count: null, error: null, allowed: true, checked: null, ...read.get(a.id) }))
}

/**
 * Reads an account's contacts again now, as after allowing them.
 */
export async function readContactsAgain(account: Account) {
  forget(account.id)
  return (await accountContacts()).find((c) => c.account === account.id) as import('../api/people.js').AccountContacts
}

/** Has the account's contacts asked again at their next read, for what changed since. */
export function readSoon(accountId: string) {
  for (const key of kept.keys()) if (/^(google|outlook) /.test(key) && key.split(' ')[1] === accountId) kept.delete(key)
}

/**
 * Drops what is known of the account's pictures, after it signs in again or goes, and what was read of its contacts, so
 * they are read whole next.
 */
export function forget(accountId: string) {
  for (const key of kept.keys()) if (key.split(' ')[1] === accountId) kept.delete(key)
  read.delete(accountId)
  forgetChanges(accountId)
}
onForget(forget)

/**
 * What `work` finds, kept for hours; if it fails, `fallback` stands in for minutes. An account's `list` of contacts is
 * kept for a quarter of an hour, and the last one found stands in while it is read again, or when that fails.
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

/**
 * What an account's contacts say of each address: { pictures, profiles }, maps by address.
 */
async function contacts(account: Account): Promise<GooglePeople> {
  const token = await accessToken(account)
  // Google's People API answers in JSON of its own.
  const get: (path: string, params: string[][]) => Promise<any> = async (path, params): Promise<any> => {
    const response = await fetch(`${PEOPLE}${path}?${new URLSearchParams(params)}`, { headers: { authorization: `Bearer ${token}` } })
    const body = await response.json().catch(() => ({}))
    if (response.ok) return body
    const scope = body.error?.details?.some((d: { reason?: string }) => d.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT')
    throw Object.assign(new Error(body.error?.message ?? t('{name} answered {status}.', { name: 'Google', status: response.status })), { scope, expired: expired(body) })
  }
  // A list of people, read whole the first time and then only what changed (changes.ts).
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

  // The first picture and profile each address has win: the account's own, then a contact's, then another contact's.
  const pictures: GooglePeople['pictures'] = new Map()
  const profiles: GooglePeople['profiles'] = new Map()
  // Saved contacts without an address, and the account's own person, by their birthdays alone.
  const unaddressed: Unaddressed[] = []
  // Each saved contact whole, as two of them for one person are told apart (duplicates.ts).
  const records: ContactRecord[] = []
  const add = (person: GooglePerson, saved = false) => {
    const addresses = ((person.emailAddresses ?? []).map((e) => e.value?.toLowerCase()).filter(Boolean) as string[])
    // A default photo is Google's letter on a colour, which the initials Dispatch shows already are.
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
        // Where a saved contact is kept, to change it, and what it holds besides.
        ...(saved && { place: { account: account.id, contact: person.resourceName }, details }),
      })
    }
  }
  // Other contacts, the people mailed but not saved, have no organisations to give.
  const fields = 'names,emailAddresses,photos,organizations'
  const me = await get('people/me', [['personFields', `${fields},birthdays`]])
  add(me)
  // The account's own birthday, as Google's Birthdays calendar shows it.
  const born = googleDetails(me).birthday
  if (born) unaddressed.push({ name: me.names?.[0]?.displayName ?? '', details: { ...noDetails(), birthday: born } })
  let allowed = true
  // The account's labels, and who is in each: the first address of each contact in it, with their name.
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
    // With the profile as a source too, other contacts carry the picture of the person's Google profile.
    const sources = [['sources', 'READ_SOURCE_TYPE_CONTACT'], ['sources', 'READ_SOURCE_TYPE_PROFILE']]
    for (const person of await changed('otherContacts', [['readMask', 'names,emailAddresses,photos,metadata'], ...sources], 'otherContacts')) add(person)
  } catch (error) {
    // Signed in before Dispatch asked for contacts, or with them unticked: the account's own picture is all there is.
    if (!((error as { scope?: boolean }).scope)) throw error
    allowed = false
    log.info('pictures: no access to contacts, only to the account’s own picture; signing in again allows it', { account: account.id })
  }
  log.info('pictures: looked up', { account: account.id, found: pictures.size, people: profiles.size, groups: groups.length })
  return { pictures, profiles, groups, allowed, unaddressed, records }
}

/** The saved contacts without an address that have a birthday, in every account and address book, each { name, details, place }. */
export async function unaddressed(): Promise<Unaddressed[]> {
  const accounts = accountList()
  return [
    ...(await Promise.all(accounts.filter((a) => a.kind === 'google').map(googlePeople))).flatMap((p) => p.unaddressed ?? []),
    ...(await Promise.all(accounts.filter((a) => a.kind === 'microsoft' && !a.via).map(outlookContacts))).flatMap((p) => p.unaddressed),
    ...(await addressBooks.unaddressed().catch(() => [])),
  ]
}

/**
 * The saved contact at `place` as its account or address book has it now, read again first: an account's whole, as Google
 * says a change can take minutes to show by its sync token. Undefined where it is gone.
 */
export async function recordAt(place: Place): Promise<ContactRecord | undefined> {
  if (place.account) forget(place.account)
  else await addressBooks.refresh(place.book!).catch(() => {})
  return (await savedRecords()).find((r) => r.id === recordId(place))
}

/** Every saved contact, whole, in Google and Outlook accounts and in the CardDAV books Dispatch may write to. */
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

/**
 * A Microsoft account's Outlook contacts, once it allows Contacts.Read; none until then: { profiles, unaddressed }, by
 * address, and those without one that have a birthday.
 */
async function outlookContacts(account: Account): Promise<OutlookPeople> {
  const none: OutlookPeople = { profiles: new Map(), unaddressed: [], records: [] }
  // Whether it may is asked of Microsoft; what went wrong asking says so, rather than that it isn't allowed.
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

/**
 * Whether Microsoft gives the account a token for `scope`; it refuses with an AADSTS error until it is allowed, by `who`.
 */
async function allowed(account: Account, scope: string, name: string, who = 'an admin') {
  try {
    await accessToken(account, scope)
    return true
  } catch (error) {
    if (!/AADSTS\d+/.test((error as Error).message)) throw error
    log.info(`pictures: no ${name} for this account, which ${who} can allow`, { account: account.id })
    return false
  }
}

async function graphPicture(account: Account, address: string): Promise<Photo | undefined> {
  const token = await accessToken(account, PHOTO_SCOPE)
  // Graph finds other people by the name they sign in with, in most organisations their address; the account itself is "me".
  const who = address === account.email ? 'me' : `users/${encodeURIComponent(address).replace('%40', '@')}`
  const response = await fetch(`${GRAPH}${who}/photo/$value`, { headers: { authorization: `Bearer ${token}` } })
  // 404: nobody of that name in the organisation, or nobody with a picture; 400: no name Graph can look up.
  if (response.status === 404 || response.status === 400) return
  if (!response.ok) {
    const { error } = await response.json().catch(() => ({}))
    throw new Error(error?.message ?? t('{name} answered {status}.', { name: 'Microsoft', status: response.status }))
  }
  return { type: response.headers.get('content-type') ?? 'image/jpeg', data: Buffer.from(await response.arrayBuffer()) }
}

/**
 * The contacts in the account's Outlook, each address of each with their name, organisation, title and department: those
 * in its Contacts folder, then in each folder under it, and the folders under those.
 */
async function graphContacts(account: Account): Promise<OutlookPeople> {
  const token = await accessToken(account, CONTACTS_SCOPE)
  // Graph answers in JSON of its own.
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
  // A folder's contacts by Graph's delta, only what changed after the first time (changes.ts); listed whole where Graph
  // doesn't answer it.
  const inFolder = (id: string) =>
    graphDelta(account.id, id, `${GRAPH}me/contactFolders/${encodeURIComponent(id)}/contacts/delta?$select=${fields}`, page).catch((error) => {
      if ([400, 404, 405, 501].includes(error.status)) return all(`me/contactFolders/${encodeURIComponent(id)}/contacts?$select=${fields}&$top=500`)
      throw error
    })
  // Graph's delta goes by folder: the Contacts folder's ID is what its contacts say they are in; without one it is
  // listed whole, which for a folder without contacts is little.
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

/**
 * A colleague as Graph knows them: their name, title, department and organisation, and their other addresses.
 */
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
  // As for pictures, by the name they sign in with; else by their address, which may differ from it.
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
