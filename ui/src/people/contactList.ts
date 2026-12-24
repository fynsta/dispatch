import { matchesPerson } from '../../../server/query.ts'
import { nextBirthday } from '../../../server/contacts/details.ts'
import { inNameOrder } from '../../../server/text/fold.ts'
import type { ContactGroup, Correspondent } from '../../../server/api/people.ts'

export type ContactsShown = 'all' | 'unanswered' | 'saved' | 'vips' | 'birthdays' | 'groups'

export type ContactRow = Correspondent & { inGroup?: string }

export const filterContacts = <T extends Correspondent>(contacts: T[], filter: string) => contacts.filter((c) => matchesPerson(filter, c))

export const addressesOf = ({ address, addresses = [] }: { address: string; addresses?: string[] }) => [address, ...addresses]

export const hasAddress = (person: { address: string; addresses?: string[] }, address: string) => addressesOf(person).includes(address)

export const withAll = (person: { address: string; addresses?: string[] }) => addressesOf(person).map((a) => `with:${a}`).join(' OR ')

export const sortByName = <T extends Correspondent>(contacts: T[]) => contacts.toSorted((a, b) => inNameOrder(a.name || a.address, b.name || b.address))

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

export function memberRows(group: ContactGroup, contacts: Correspondent[]): ContactRow[] {
  const known = new Map(contacts.flatMap((c) => addressesOf(c).map((a) => [a, c])))
  const members = group.members.map((m): ContactRow => {
    const c = known.get(m.address)
    return c ? { ...c, address: m.address, addresses: addressesOf(c).filter((a) => a !== m.address), inGroup: group.id } : { ...correspondent({ address: m.address, name: m.name, saved: true }), inGroup: group.id }
  })
  return sortByName(members)
}

export const isVip = (person: { address: string; addresses?: string[] }, vips: string[]) => addressesOf(person).some((a) => vips.includes(a))

export function vipRows(vips: string[], contacts: Correspondent[]): Correspondent[] {
  const known = contacts.filter((c) => isVip(c, vips))
  const unlisted = vips.filter((address) => !known.some((c) => hasAddress(c, address)))
  return [...known, ...unlisted.map((address) => correspondent({ address, name: '', saved: false }))]
}

export const byNextBirthday = <T extends Correspondent>(contacts: T[], now = new Date()) =>
  contacts.filter((c) => c.birthday).toSorted((a, b) => nextBirthday(a.birthday!, now).days - nextBirthday(b.birthday!, now).days)
