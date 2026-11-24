import { matchesPerson } from '../../../server/query.ts'
import { nextBirthday } from '../../../server/contacts/details.ts'
import { locale } from '../i18n'
import type { ContactGroup, Correspondent } from '../../../server/api/people.js'

/** Which list People shows: everyone, those awaiting your answer, saved contacts, those with a birthday, or one group's members. */
export type ContactsShown = 'all' | 'unanswered' | 'saved' | 'birthdays' | 'groups'

/** A row in People: a person, or a member of the group shown (`inGroup` is its ID). */
export type ContactRow = Correspondent & { inGroup?: string }

/** Contacts that match the search `filter` (`matchesPerson`), in their original order. */
export const filterContacts = <T extends Correspondent>(contacts: T[], filter: string) => contacts.filter((c) => matchesPerson(filter, c))

/** Search query for all mail with someone, across any of their addresses. */
export const withAll = ({ address, addresses = [] }: { address: string; addresses?: string[] }) => [address, ...addresses].map((a) => `with:${a}`).join(' OR ')

/** Sorts A to Z by name, falling back to the address. */
export const sortByName = <T extends Correspondent>(contacts: T[]) => contacts.toSorted((a, b) => (a.name || a.address).localeCompare(b.name || b.address, locale(), { sensitivity: 'base' }))

/** Someone People lists with no mail with them yet: `fields`, and nothing counted. */
export const correspondent = (fields: Pick<Correspondent, 'address' | 'name' | 'saved'> & Partial<Correspondent>): Correspondent => ({
  organization: null,
  title: null,
  domain: null,
  count: 0,
  fromYou: 0,
  fromThem: 0,
  last: null,
  ...fields,
})

/** A group's members sorted A to Z, enriched with the matching person from `contacts` where there is one. */
export function memberRows(group: ContactGroup, contacts: Correspondent[], filter: string): ContactRow[] {
  const known = new Map(contacts.flatMap((c) => [c.address, ...(c.addresses ?? [])].map((a) => [a, c])))
  // A member is listed under the address the group holds, even if the person has other addresses.
  const members = group.members.map((m): ContactRow => {
    const c = known.get(m.address)
    return c ? { ...c, address: m.address, addresses: [c.address, ...(c.addresses ?? [])].filter((a) => a !== m.address), inGroup: group.id } : { ...correspondent({ address: m.address, name: m.name, saved: true }), inGroup: group.id }
  })
  return sortByName(filterContacts(members, filter))
}

/** Contacts with a birthday, soonest first (today's first). */
export const byNextBirthday = <T extends Correspondent>(contacts: T[], now = new Date()) =>
  contacts.filter((c) => c.birthday).toSorted((a, b) => nextBirthday(a.birthday!, now).days - nextBirthday(b.birthday!, now).days)
