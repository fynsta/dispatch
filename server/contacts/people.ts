import { recordId } from './duplicates.ts'
import type { ContactRecord } from '../api/people.ts'
import type { Photo } from './photos.ts'
import type { People, Profile } from './sources.ts'

export type Saved = Omit<ContactRecord, 'id' | 'photo'> & { department?: string | null; photo: Photo | null }

export const noPeople = (): People => ({ profiles: new Map(), unaddressed: [], records: [], allowed: true })

export function addProfile(profiles: Map<string, Profile>, addresses: string[], profile: Profile) {
  for (const address of addresses) if (!profiles.has(address)) profiles.set(address, { ...profile, addresses: addresses.filter((a) => a !== address) })
}

export function addSaved(people: People, { department, photo, ...contact }: Saved) {
  const { place, name, addresses, labels, organization, title, details } = contact
  people.records.push({ ...contact, id: recordId(place), photo: Boolean(photo) })
  if (!addresses.length && details.birthday) people.unaddressed.push({ name, details, place })
  addProfile(people.profiles, addresses, { name, labels, organization, title, department, saved: true, place, details, ...(photo && { photo }) })
}
