import type { Account } from '../accounts/accounts.ts'
import { addressKey } from '../text/addresses.ts'
import * as addressBooks from './addressbooks.ts'
import { onForget, onSignedInAgain } from '../forget.ts'
import * as log from '../log.ts'
import { waitingOf } from './writing.ts'
import { keepSavedNames } from './saved-names.ts'
import { recordId } from './duplicates.ts'
import type { ContactRecord, Where } from '../api/people.ts'
import { forgetChanges } from './changes.ts'
import { CONTACTS_EVERY, keeper, RETRY_FAILED_READ_AFTER } from './kept.ts'
import type { Keeping } from './kept.ts'
import { withSources } from './sources.ts'
import { noPeople } from './people.ts'
import type { ContactSource, Lookup, People, Profile, Unaddressed } from './sources.ts'
import type { AccountContacts } from '../api/people.ts'
import { HOUR_MS, MINUTE_MS } from '../text/dates.ts'

const FRESH = 6 * HOUR_MS

const inBooks = () => addressBooks.people().catch(noPeople)

export const savedInBooks = async () => (await inBooks()).profiles

export async function profileOf(address: string): Promise<Profile | undefined> {
  address = addressKey(address)
  if (!address.includes('@')) return
  const found: (Profile | undefined)[] = waitingOf('edit')
    .filter((e) => e.addresses.includes(address))
    .map(({ name, organization, title, addresses, labels }) => ({ name, organization, title, addresses: addresses.filter((a: string) => a !== address), labels }))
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
  const given = (v: unknown) => Boolean(v) && (typeof v !== 'object' || Object.keys(v as object).length > 0)
  return Object.assign({}, ...known.toReversed().map((p) => Object.fromEntries(Object.entries(p as Profile).filter(([, v]) => given(v)))))
}

export async function savedContacts(): Promise<Map<string, Profile>> {
  const lists = [...(await everyonesPeople()).map((p) => p.profiles), await savedInBooks()]
  const saved: Map<string, Profile> = new Map()
  const deleted = beingDeleted()
  for (const profiles of lists) for (const [address, profile] of profiles) if (profile.saved && !saved.has(address) && !deleted(address, profile.place)) saved.set(address, profile)
  for (const { address, name, organization, place } of waitingOf('save')) if (!saved.has(address) && !deleted(address, place)) saved.set(address, { saved: true, place, ...(name && { name }), ...(organization && { organization }) })
  for (const { address, name, organization, title, addresses, labels, details, place } of waitingOf('edit')) {
    const existing = saved.get(address)
    if (!existing) continue
    for (const a of [address, ...(existing.addresses ?? [])]) saved.delete(a)
    for (const a of addresses) saved.set(a, { ...existing, place, name, organization: organization || null, title: title || null, addresses: addresses.filter((o: string) => o !== a), labels, ...(details && { details }) })
  }
  keepSavedNames(saved)
  return saved
}

function beingDeleted() {
  const deletes = waitingOf('delete')
  return (address: string, place?: Where) =>
    deletes.some((d) => d.place.account === place?.account && d.place.book === place?.book && (d.place.contact ? d.place.contact === place?.contact : d.addresses.includes(address)))
}

export async function googleGroups() {
  const sourced = withSources()
  const found = await Promise.all(sourced.map(peopleOf))
  return sourced.flatMap(({ account }, i) => (found[i].groups ?? []).filter((g) => !((deleted.get(`${account.id} ${g.id}`) ?? 0) > Date.now())).map((g) => ({ ...g, account: account.id })))
}

// Google keeps listing a label for a while after it is deleted.
const DELETED_LISTED = 10 * MINUTE_MS
const deleted: Map<string, number> = new Map()

export const labelDeleted = (accountId: string, id: string) => void deleted.set(`${accountId} ${id}`, Date.now() + DELETED_LISTED)

const kept = keeper('people')
const ofAccount = (accountId: string) => (key: string) => key.startsWith(`${accountId} `)
export type ReadNote = { count?: number; error?: string; allowed?: boolean }
const read: Map<string, ReadNote & { checked: string }> = new Map()
const noteRead = (account: Account, note: ReadNote) => read.set(account.id, { allowed: true, ...note, checked: new Date().toISOString() })
const savedCount = (profiles: Map<string, Profile>) => new Set([...profiles].filter(([, p]) => p.saved).map(([a]) => a)).size

export async function accountContacts(): Promise<AccountContacts[]> {
  const sourced = withSources()
  await Promise.all(sourced.map(peopleOf))
  return sourced.map(({ account }) => ({ account: account.id, count: null, error: null, allowed: true, checked: null, ...read.get(account.id) }))
}

export async function readContactsAgain(account: Account) {
  forget(account.id)
  return (await accountContacts()).find((c) => c.account === account.id) as AccountContacts
}

export const readSoon = (accountId: string) => kept.expire((key) => key === `${accountId} people`)

export function forget(accountId: string) {
  kept.drop(ofAccount(accountId))
  read.delete(accountId)
  forgetChanges(accountId)
}
onForget(forget)
onSignedInAgain(forget)

function keep<T>(key: string, account: Account, work: () => Promise<T>, fallback: T, keeping: Partial<Keeping<T>> = {}): Promise<T> {
  const failures = `contacts ${account.id}`
  return kept.get(`${account.id} ${key}`, work, {
    fresh: FRESH,
    retry: RETRY_FAILED_READ_AFTER,
    fallback,
    ...keeping,
    found(value) {
      keeping.found?.(value)
      log.workingAgain(failures, 'contacts', { account: account.id })
    },
    failed(error) {
      keeping.failed?.(error)
      log.failing(failures, 'contacts: could not look them up', { account: account.id, error })
    },
  })
}

const NONE: People = { profiles: new Map(), unaddressed: [], records: [], allowed: true }

const allows = async (account: Account, source: ContactSource, what: Lookup, keeping: Partial<Keeping<boolean>> = {}) => !source.allows || keep(`allows ${what}`, account, () => source.allows!(account, what), false, keeping)

export async function peopleOf({ account, source }: { account: Account; source: ContactSource }): Promise<People> {
  if (!(await allows(account, source, 'people', { failed: (error) => noteRead(account, { error: error.message }) }))) {
    if (!read.get(account.id)?.error) noteRead(account, { allowed: false })
    return NONE
  }
  return keep('people', account, () => source.people(account), NONE, {
    fresh: CONTACTS_EVERY,
    found: (found) => noteRead(account, { count: savedCount(found.profiles), allowed: found.allowed }),
    failed: (error) => noteRead(account, { error: error.message }),
  })
}

export const everyonesPeople = () => Promise.all(withSources().map(peopleOf))

export const lookedUp = <T>(what: 'pictures' | 'profiles', address: string, lookUp: (source: ContactSource) => ((account: Account, address: string) => Promise<T | undefined>) | undefined) =>
  Promise.all(
    withSources().map(async ({ account, source }) => {
      const look = lookUp(source)
      if (!look || !(await allows(account, source, what))) return
      return keep(`${what} ${address}`, account, () => look(account, address), undefined)
    }),
  )

export async function unaddressed(): Promise<Unaddressed[]> {
  return [...(await everyonesPeople()).flatMap((p) => p.unaddressed), ...(await inBooks()).unaddressed]
}

export async function recordAt(place: Where): Promise<ContactRecord | undefined> {
  if (place.account) forget(place.account)
  else await addressBooks.refresh(place.book!).catch(() => {})
  return (await savedRecords()).find((r) => r.id === recordId(place))
}

export async function savedRecords(): Promise<ContactRecord[]> {
  return [...(await everyonesPeople()).flatMap((p) => p.records), ...(await inBooks()).records]
}
