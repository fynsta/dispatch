import { recordId } from './duplicates.ts'
import type { ContactRecord } from './duplicates.ts'
import type { Photo } from './photos.ts'
import type { People, Profile } from './sources.ts'

/** A saved contact as its account or address book reads it. */
export type Saved = Omit<ContactRecord, 'id' | 'photo'> & { department?: string | null; photo: Photo | null }

/** People with no one in them yet, allowed to be read. */
export const noPeople = (): People => ({ profiles: new Map(), unaddressed: [], records: [], allowed: true })

/** Gives each of `addresses` that has no profile yet `profile`, with the others as its other addresses. */
export function addProfile(profiles: Map<string, Profile>, addresses: string[], profile: Profile) {
  for (const address of addresses) if (!profiles.has(address)) profiles.set(address, { ...profile, addresses: addresses.filter((a) => a !== address) })
}

/** Adds a saved contact to `people`: its record, its profile at each address, and, with no address but a birthday, the birthday. */
export function addSaved(people: People, { department, photo, ...contact }: Saved) {
  const { place, name, addresses, labels, organization, title, details } = contact
  people.records.push({ ...contact, id: recordId(place), photo: Boolean(photo) })
  if (!addresses.length && details.birthday) people.unaddressed.push({ name, details, place })
  addProfile(people.profiles, addresses, { name, labels, organization, title, department, saved: true, place, details, ...(photo && { photo }) })
}
