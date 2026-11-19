import type { Account } from '../accounts/accounts.ts'
import * as addressBooks from './addressbooks.ts'
import { onForget, onSignedInAgain } from '../forget.ts'
import * as log from '../log.ts'
import { t } from '../text/words.ts'
import { waitingOf } from './writing.ts'
import { keepSavedNames } from './saved-names.ts'
import * as scheduler from '../scheduler.ts'
import { photoFrom } from './vcard.ts'
import type { Photo, PhotoData } from './vcard.ts'
import { recordId } from './duplicates.ts'
import type { ContactRecord, Where } from './duplicates.ts'
import { forgetChanges } from './changes.ts'
import { keeper } from './kept.ts'
import type { Keeping } from './kept.ts'
import { withSources } from './sources.ts'
import type { ContactSource, Lookup, People, Profile, Unaddressed } from './sources.ts'
import type { AccountContacts } from '../api/people.js'
import { mayRead, whenShownAgain } from '../onScreen.ts'

// People's pictures (by address) and profiles for mail and the person panel, and the contacts saved, from every
// account's contacts (sources.ts) and the address books. What one account knows shows in every account's mail.
// - An account's own people: its contact list, loaded on first lookup, read whole once, then polled every five minutes for
//   changes (changes.ts), so a contact saved or changed in Google or Outlook shows soon, with the previous list standing
//   in meanwhile; and, for a Microsoft account, colleagues looked up one at a time.
// - Address books (addressbooks.ts): CardDAV people with their pictures, and LDAP directory people with the picture
//   the directory holds.
// Results are kept for hours, failures for minutes.
const FRESH = 6 * 3600_000
const RETRY = 10 * 60_000
const DOWNLOADED_FRESH = 7 * 24 * 3600_000
const DOWNLOAD_TIMEOUT = 30_000
const MOST_REDIRECTS = 5

/** The picture of whoever has `address`, if any source knows one; one a source links to is downloaded once and kept, to show offline. */
export async function pictureOf(address: string): Promise<PhotoData | undefined> {
  const photo = await photoOf(address)
  if (!photo || !('url' in photo)) return photo
  const downloaded = await download(photo.url)
  return downloaded && { type: downloaded.type, data: downloaded.data }
}

// By the link a source gives: the picture there, with what the site said tells a later version from it.
const downloads = keeper('downloaded pictures')
type Downloaded = PhotoData & { etag?: string | null; modified?: string | null }

/**
 * The picture at `url`, asked again once a week at most, then downloaded only if the site says it changed; only over
 * https, as a card's link may point anywhere.
 */
const download = async (url: string) =>
  !secure(url) ? undefined : downloads.get<Downloaded | undefined>(url, async (last) => {
    const response = await fetchSecurely(url, {
      ...(last?.etag && { 'if-none-match': last.etag }),
      ...(last?.modified && { 'if-modified-since': last.modified }),
    })
    if (response?.status === 304 && last) return last
    const found = response && (await photoFrom(response))
    if (!found) throw new Error(t('The picture could not be downloaded.'))
    return { ...found, etag: response.headers.get('etag'), modified: response.headers.get('last-modified') }
  }, { fresh: DOWNLOADED_FRESH, retry: RETRY, fallback: undefined, failed: (error) => log.failing('pictures download', 'pictures: could not download one', { error }) })

const secure = (url: string) => url.startsWith('https://')

/** What `url` answers, following a few redirects, each only to https; null where one leads elsewhere. */
async function fetchSecurely(url: string, headers: Record<string, string>) {
  for (let hops = 0; hops <= MOST_REDIRECTS && secure(url); hops++) {
    const response = await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT) })
    const next = response.status >= 300 && response.status < 400 && response.headers.get('location')
    if (!next) return response
    url = new URL(next, url).href
  }
  return null
}

/** Downloads every picture the contacts link to, one at a time, and forgets those no longer linked to. */
export async function downloadPictures() {
  const links = new Set<string>()
  const add = (photo?: Photo | null) => photo && 'url' in photo && links.add(photo.url)
  for (const { pictures } of await everyonesPeople()) for (const photo of pictures?.values() ?? []) add(photo)
  for (const { photo } of (await savedInBooks()).values()) add(photo)
  downloads.drop((url) => !links.has(url))
  for (const url of links) await download(url)
}

/** The picture of whoever has `address` as its source gives it: { url } from Google, { type, data } from Microsoft and CardDAV. */
export async function photoOf(address: string): Promise<Photo | undefined> {
  address = address.toLowerCase()
  if (!address.includes('@')) return
  for (const { pictures } of await Promise.all(withSources().filter(({ source }) => source.listsPictures).map(peopleOf))) {
    const photo = pictures?.get(address)
    if (photo) return photo
  }
  const card = (await savedInBooks()).get(address)?.photo
  if (card) return card
  for (const photo of await lookedUp('pictures', address, (source) => source.picture)) if (photo) return photo
  return (await addressBooks.lookup(address))?.photo ?? undefined
}

/** The people in CardDAV books; empty when they can't be read. */
const savedInBooks = () => addressBooks.saved().catch(() => (new Map() as Map<string, Profile>))

/**
 * Who has `address`, as far as any source knows; `addresses` are the person's other addresses. Sources in priority order:
 * a Google contact, an Outlook or CardDAV contact, a Microsoft colleague, then a directory.
 */
export async function profileOf(address: string): Promise<Profile | undefined> {
  address = address.toLowerCase()
  if (!address.includes('@')) return
  // A queued change to their contact already applies.
  const found: (Profile | undefined)[] = waitingOf('edit')
    .filter((e) => e.addresses.includes(address))
    .map(({ name, organization, title, addresses, labels }) => ({ name, organization, title, addresses: addresses.filter((a: string) => a !== address), labels }))
  // Saved, place and details are left out here; savedContacts supplies them.
  for (const { profiles } of await everyonesPeople()) {
    const { saved, place, details, ...profile }: Profile = profiles.get(address) ?? {}
    if (saved !== undefined) found.push(profile)
  }
  {
    const { saved, photo, place, details, ...profile }: Profile = (await savedInBooks()).get(address) ?? {}
    if (saved !== undefined) found.push(profile)
  }
  found.push(...(await lookedUp('profiles', address, (source) => source.profile)))
  {
    const { photo, ...profile }: Profile = (await addressBooks.lookup(address)) ?? {}
    if (profile.name) found.push({ ...profile, addresses: profile.addresses?.filter((a) => a !== address) })
  }
  const known = found.filter(Boolean)
  if (!known.length) return
  // Earlier sources win; later ones fill in what they lack.
  const given = (v: unknown) => Boolean(v) && (typeof v !== 'object' || Object.keys(v as object).length > 0)
  return Object.assign({}, ...known.toReversed().map((p) => Object.fromEntries(Object.entries(p as Profile).filter(([, v]) => given(v)))))
}

/** The contacts saved in Google, Outlook and CardDAV, by address, as profileOf gives them; people who were only mailed aren't included. */
export async function savedContacts(): Promise<Map<string, Profile>> {
  const lists = [...(await everyonesPeople()).map((p) => p.profiles), await savedInBooks()]
  const saved: Map<string, Profile> = new Map()
  for (const profiles of lists) for (const [address, profile] of profiles) if (profile.saved && !saved.has(address)) saved.set(address, profile)
  // Queued saves already count as saved.
  for (const { address, name, organization, place } of waitingOf('save')) if (!saved.has(address)) saved.set(address, { saved: true, place, ...(name && { name }), ...(organization && { organization }) })
  // Queued edits already apply.
  for (const { address, name, organization, title, addresses, labels, details, place } of waitingOf('edit')) {
    const existing = saved.get(address)
    if (!existing) continue
    for (const a of [address, ...(existing.addresses ?? [])]) saved.delete(a)
    for (const a of addresses) saved.set(a, { ...existing, place, name, organization: organization || null, title: title || null, addresses: addresses.filter((o: string) => o !== a), labels, ...(details && { details }) })
  }
  keepSavedNames(saved)
  return saved
}

/** The labels of every Google account with their members and account id. */
export async function googleGroups() {
  const sourced = withSources()
  const found = await Promise.all(sourced.map(peopleOf))
  return sourced.flatMap(({ account }, i) => (found[i].groups ?? []).filter((g) => !((deleted.get(`${account.id} ${g.id}`) ?? 0) > Date.now())).map((g) => ({ ...g, account: account.id })))
}

// Google keeps listing a label for a while after it is deleted.
const DELETED_LISTED = 10 * 60_000
const deleted: Map<string, number> = new Map() // `${account id} ${label}` → timestamp until which it is hidden

/** Hides a deleted label while Google may still list it. */
export const labelDeleted = (accountId: string, id: string) => void deleted.set(`${accountId} ${id}`, Date.now() + DELETED_LISTED)

// By `${account id} …`: its people, what it allows to be read, and whom it looked up.
const kept = keeper('people')
const ofAccount = (accountId: string) => (key: string) => key.startsWith(`${accountId} `)
export type ReadNote = { count?: number; error?: string; allowed?: boolean }
// The outcome of each account's last contact read (by account id), for the Address books sheet.
const read: Map<string, ReadNote & { checked: string }> = new Map()
const noteRead = (account: Account, note: ReadNote) => read.set(account.id, { allowed: true, ...note, checked: new Date().toISOString() })
const savedCount = (profiles: Map<string, Profile>) => new Set([...profiles].filter(([, p]) => p.saved).map(([a]) => a)).size

/** The Address books sheet's rows for every Google and Microsoft account; `allowed` is false until the account permits contacts. Reads accounts not yet read. */
export async function accountContacts(): Promise<AccountContacts[]> {
  const sourced = withSources()
  await Promise.all(sourced.map(peopleOf))
  return sourced.map(({ account }) => ({ account: account.id, count: null, error: null, allowed: true, checked: null, ...read.get(account.id) }))
}

/**
 * Reads the saved contacts now and every few minutes, so mail names people as they are saved even when nothing else
 * reads them, and downloads their pictures, to show offline.
 */
export function keepContactsCurrent() {
  const read = async () => {
    await savedContacts().catch((error) => log.warn('contacts: could not read the saved names', { error }))
    await downloadPictures().catch((error) => log.warn('contacts: could not download the pictures', { error }))
  }
  void read()
  scheduler.every(addressBooks.CONTACTS_EVERY, () => mayRead('contacts') && void read())
  whenShownAgain('contacts', read)
}

/** Re-reads an account's contacts now, e.g. after permission is granted. */
export async function readContactsAgain(account: Account) {
  forget(account.id)
  return (await accountContacts()).find((c) => c.account === account.id) as AccountContacts
}

/** Reads the accounts' contact lists again when next asked, asking for changes. */
export const readSoon = (accountId: string) => kept.expire((key) => key === `${accountId} people`)

/** Drops the account's cached pictures and contact reads, after it signs in again or is removed; contacts are re-read whole. */
export function forget(accountId: string) {
  kept.drop(ofAccount(accountId))
  read.delete(accountId)
  forgetChanges(accountId)
}
onForget(forget)
onSignedInAgain(forget)

/** What `work` finds about the account's people, kept for hours, or as long as `keeping` says; a failure is logged. */
function keep<T>(key: string, account: Account, work: () => Promise<T>, fallback: T, keeping: Partial<Keeping<T>> = {}): Promise<T> {
  const failures = `pictures ${account.id}`
  return kept.get(`${account.id} ${key}`, work, {
    fresh: FRESH,
    retry: RETRY,
    fallback,
    ...keeping,
    found(value) {
      keeping.found?.(value)
      if (log.recovered(failures)) log.info('pictures: working again', { account: account.id })
    },
    failed(error) {
      keeping.failed?.(error)
      log.failing(failures, 'pictures: could not look them up', { account: account.id, error })
    },
  })
}

const NONE: People = { profiles: new Map(), unaddressed: [], records: [], allowed: true }

/** Whether the account allows its source to read `what`, asked as rarely as answers are. */
const allows = async (account: Account, source: ContactSource, what: Lookup, keeping: Partial<Keeping<boolean>> = {}) => !source.allows || keep(`allows ${what}`, account, () => source.allows!(account, what), false, keeping)

/** An account's people, read again every five minutes with the last read standing in; none until the account allows them. */
async function peopleOf({ account, source }: { account: Account; source: ContactSource }): Promise<People> {
  // A failed ask whether it is allowed is reported as an error, not as "not allowed".
  if (!(await allows(account, source, 'people', { failed: (error) => noteRead(account, { error: error.message }) }))) {
    if (!read.get(account.id)?.error) noteRead(account, { allowed: false })
    return NONE
  }
  return keep('people', account, () => source.people(account), NONE, {
    fresh: addressBooks.CONTACTS_EVERY,
    found: (found) => noteRead(account, { count: savedCount(found.profiles), allowed: found.allowed }),
    failed: (error) => noteRead(account, { error: error.message }),
  })
}

/** Every account's people. */
const everyonesPeople = () => Promise.all(withSources().map(peopleOf))

/** What the accounts that look people up one by one find for `address`, where they are allowed to. */
const lookedUp = <T>(what: 'pictures' | 'profiles', address: string, lookUp: (source: ContactSource) => ((account: Account, address: string) => Promise<T | undefined>) | undefined) =>
  Promise.all(
    withSources().map(async ({ account, source }) => {
      const look = lookUp(source)
      if (!look || !(await allows(account, source, what))) return
      return keep(`${what} ${address}`, account, () => look(account, address), undefined)
    }),
  )

/** Saved contacts without an address but with a birthday, across all accounts and address books. */
export async function unaddressed(): Promise<Unaddressed[]> {
  return [...(await everyonesPeople()).flatMap((p) => p.unaddressed), ...(await addressBooks.unaddressed().catch(() => []))]
}

/**
 * The saved contact at `place` as its account or address book has it now, after a fresh read (an account is re-read
 * whole, since Google can take minutes to show a change via its sync token). Undefined when it is gone.
 */
export async function recordAt(place: Where): Promise<ContactRecord | undefined> {
  if (place.account) forget(place.account)
  else await addressBooks.refresh(place.book!).catch(() => {})
  return (await savedRecords()).find((r) => r.id === recordId(place))
}

/** Every saved contact as a full record, from Google and Outlook accounts and the writable CardDAV books. */
export async function savedRecords(): Promise<ContactRecord[]> {
  return [...(await everyonesPeople()).flatMap((p) => p.records), ...(await addressBooks.records().catch(() => []))]
}
