import { matchesPerson } from '../../../server/query.ts'
import { nextBirthday } from '../../../server/contacts/details.ts'
import { locale } from '../i18n'
import type { ContactGroup, Correspondent } from '../../../server/api/people.js'

export type ContactsShown = 'all' | 'unanswered' | 'saved' | 'birthdays' | 'groups'

export type ContactRow = Correspondent & { inGroup?: string }

export const filterContacts = <T extends Correspondent>(contacts: T[], filter: string) => contacts.filter((c) => matchesPerson(filter, c))

export const withAll = ({ address, addresses = [] }: { address: string; addresses?: string[] }) => [address, ...addresses].map((a) => `with:${a}`).join(' OR ')

export const sortByName = <T extends Correspondent>(contacts: T[]) => contacts.toSorted((a, b) => (a.name || a.address).localeCompare(b.name || b.address, locale(), { sensitivity: 'base' }))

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

export function memberRows(group: ContactGroup, contacts: Correspondent[], filter: string): ContactRow[] {
  const known = new Map(contacts.flatMap((c) => [c.address, ...(c.addresses ?? [])].map((a) => [a, c])))
  const members = group.members.map((m): ContactRow => {
    const c = known.get(m.address)
    return c ? { ...c, address: m.address, addresses: [c.address, ...(c.addresses ?? [])].filter((a) => a !== m.address), inGroup: group.id } : { ...correspondent({ address: m.address, name: m.name, saved: true }), inGroup: group.id }
  })
  return sortByName(filterContacts(members, filter))
}

export const byNextBirthday = <T extends Correspondent>(contacts: T[], now = new Date()) =>
  contacts.filter((c) => c.birthday).toSorted((a, b) => nextBirthday(a.birthday!, now).days - nextBirthday(b.birthday!, now).days)
