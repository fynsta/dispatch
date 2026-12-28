import { useMemo, useState } from 'react'
import { addressIn, addressKey, formatPerson, personIn } from '../../../server/text/addresses.ts'
import { tn } from '../i18n'
import { useAsked } from '../useCalled'
import { useDirectory } from './directory'
import { aboutGroup, useGroupAddresses } from './groups'
import { groupStartsWith, isTaken, loadContacts, loadGroups, suggest, suggestGroups } from './suggestions'
import type { Contact, ContactGroup, GroupAddress } from '../../../server/api/people.ts'
import type { Person } from '../../../server/api/person.ts'

const MOST_SUGGESTED = 8
const DIRECTORY_FROM = 2

export type Suggestion = { key: string; name: string; note: string; people: Person[] }

const asContact = (name: string, address: string): Contact => ({ name, address, weight: 0, yours: [] })

const personSuggested = (person: Contact, group?: GroupAddress): Suggestion => ({
  key: person.address,
  name: person.name || person.address,
  note: [group && aboutGroup(group), person.name && person.address].filter(Boolean).join(' · '),
  people: [person],
})

const groupSuggested = ({ id, name, where, members }: ContactGroup): Suggestion => ({
  key: `group ${id}`,
  name,
  note: `${tn(members.length, '{n} person', '{n} people')} · ${where}`,
  people: members,
})

export function useRecipientSuggestions(term: string, entries: string[], open: boolean) {
  const [contacts, setContacts] = useState<Contact[]>([])
  const [groups, setGroups] = useState<ContactGroup[]>([])
  const groupAddresses = useGroupAddresses()
  useAsked(loadContacts, [], setContacts)
  useAsked(loadGroups, [], setGroups)
  const known = useMemo(() => {
    const listed = new Set(contacts.map((c) => c.address))
    return [...contacts, ...[...groupAddresses.values()].filter((g) => !listed.has(g.address)).map((g) => asContact(g.name, g.address))]
  }, [contacts, groupAddresses])

  const [directory, setDirectory] = useState<{ term: string; people: Contact[] }>({ term: '', people: [] })
  const asked = open && term.length >= DIRECTORY_FROM && !term.includes('@') && directory.term !== term ? term : null
  useDirectory(asked, (found) => setDirectory({ term: asked!, people: found.map((p) => asContact(p.name, p.addresses[0])) }))

  function matching(): Suggestion[] {
    const taken = new Set(entries.map(addressIn))
    const people = suggest(known, term, taken)
    const others = directory.term === term ? directory.people.filter((p) => !isTaken(taken, p.address) && !people.some((k) => k.address === p.address)) : []
    const inGroups = suggestGroups(groups, term, taken)
    return [
      ...inGroups.filter((g) => groupStartsWith(g, term)).map(groupSuggested),
      ...people.map((p) => personSuggested(p, groupAddresses.get(p.address))),
      ...inGroups.filter((g) => !groupStartsWith(g, term)).map(groupSuggested),
      ...others.map((p) => personSuggested(p)),
    ].slice(0, MOST_SUGGESTED)
  }

  function withKnownName(entry: string) {
    const person = !personIn(entry).name && known.find((p) => addressKey(p.address) === addressIn(entry))
    return person ? formatPerson(person) : entry
  }

  return { suggestions: open ? matching() : [], withKnownName }
}
