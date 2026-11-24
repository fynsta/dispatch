import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { call } from '../api'
import { stepped } from '../listKeys'
import { byNextBirthday, correspondent, filterContacts, memberRows, sortByName, type ContactRow, type ContactsShown } from '../people/contactList'
import type { NewContactFields } from '../people/NewContact'
import { useCalled } from '../useCalled'
import { useDirectory } from '../people/directory'
import { useData } from './data'
import { usePlace } from './places'
import { clamp } from '../../../server/numbers.ts'
import { sectionOn } from '../../../server/sections.ts'
import { workDomain } from '../../../server/text/addresses.ts'
import type { AddressBook, ContactGroup, Correspondent, DirectoryPerson } from '../../../server/api/people.js'

const fromDirectory = (p: DirectoryPerson) =>
  correspondent({ address: p.addresses[0], name: p.name, organization: p.organization, title: p.title, saved: false, directory: true })

export function usePeopleList({
  inContacts,
  elsewhere,
  everyoneWanted,
  groups,
  addressBooks,
  showPeople,
}: {
  inContacts: boolean
  elsewhere: boolean
  everyoneWanted: boolean
  groups: ContactGroup[] | null
  addressBooks: AddressBook[]
  showPeople: () => void
}) {
  const { accounts, accountIds, settings, notify } = useData()
  const [contacts, setContacts] = useState<Correspondent[] | null>(null)
  const [contactFilter, setContactFilter] = useState('')
  const [contactFinding, setContactFinding] = useState(false)
  const [place, setPlace] = usePlace('people', { shown: 'all', group: null, person: null })
  const { shown: contactsShown, group: groupShown } = place
  const [directory, setDirectory] = useState<Correspondent[]>([])
  const [contactIndex, setContactIndex] = useState(0)
  const [marked, setMarked] = useState<Set<string>>(new Set())
  const contactField = useRef<HTMLInputElement>(null)
  const wanted = useRef<string | null>(null)
  const pickWhenListed = useRef<string | null>(null)
  const returnTo = useRef<string | null>(null)
  const following = useRef<string | null>(null)
  const pickFirst = () => ((following.current = null), setContactIndex(0))

  useLayoutEffect(() => {
    if (!inContacts || !accountIds) return
    if (wanted.current !== null) (setContactFilter(wanted.current), setContactFinding(true))
    else returnTo.current = place.person
    wanted.current = null
    pickFirst()
  }, [inContacts, accountIds])
  useCalled('GET /api/people', (inContacts || everyoneWanted) && accountIds ? [] : null, [inContacts, everyoneWanted, accountIds], setContacts, {
    failed: (e) => (inContacts ? notify(e.message) : setContacts([])),
  })

  const directoryAsked = inContacts && contactFilter.trim().length >= 2 && addressBooks.some((b) => b.kind === 'ldap') ? contactFilter.trim() : null
  useEffect(() => {
    if (!directoryAsked) setDirectory([])
  }, [directoryAsked])
  useDirectory(directoryAsked, (found) => setDirectory(found.map(fromDirectory)))

  function listAgain() {
    if (inContacts)
      call('GET /api/people')
        .then(setContacts)
        .catch(() => {})
  }

  const order = settings.peopleOrder ?? 'recent'
  const shownGroup = contactsShown === 'groups' ? (groups?.find((g) => g.id === groupShown) ?? null) : null
  const shownContacts = useMemo((): ContactRow[] => {
    if (contactsShown === 'groups') return shownGroup ? memberRows(shownGroup, contacts ?? [], contactFilter) : []
    if (contactsShown === 'birthdays') return byNextBirthday(filterContacts(contacts ?? [], contactFilter))
    const listed = filterContacts(
      (contacts ?? []).filter((c) => contactsShown === 'all' || (contactsShown === 'saved' ? c.saved : c.unanswered)),
      contactFilter,
    )
    const sorted = order === 'name' && !contactFilter.trim() ? sortByName(listed) : listed
    const known = new Set(contacts?.flatMap((c) => [c.address, ...(c.addresses ?? [])]))
    return [...sorted, ...(contactsShown === 'all' ? directory.filter((c) => !known.has(c.address)) : [])]
  }, [contacts, contactFilter, contactsShown, directory, shownGroup, order])
  const showContacts = (shown: ContactsShown, group: string | null = null) => (setPlace({ shown, group, person: null }), pickFirst(), setMarked(new Set()))
  useEffect(() => {
    if (contactsShown === 'groups' && groups && !shownGroup) showContacts('all')
  }, [contactsShown, groups, shownGroup])
  const contactAt = clamp(contactIndex, 0, Math.max(shownContacts.length - 1, 0))
  useLayoutEffect(() => {
    const at = shownContacts.findIndex((c) => c.address === (pickWhenListed.current ?? following.current))
    if (at >= 0) (setContactIndex(at), (pickWhenListed.current = null))
    if (!returnTo.current || !contacts) return
    const back = shownContacts.findIndex((c) => c.address === returnTo.current)
    if (back >= 0) setContactIndex(back)
    returnTo.current = null
  }, [shownContacts, inContacts])
  useLayoutEffect(() => {
    if (shownContacts.length) following.current = shownContacts[contactAt].address
  }, [shownContacts, contactAt])
  const pickedContact = inContacts && !elsewhere ? shownContacts[contactAt] : undefined
  const pickedAddress = pickedContact?.address
  useEffect(() => {
    if (pickedAddress && !returnTo.current) setPlace((p) => ({ ...p, person: pickedAddress }))
  }, [pickedAddress])
  const steppedTo = (by: number) => stepped(contactAt, by, Math.max(shownContacts.length, 1))

  const markedRows = shownContacts.filter((c) => marked.has(c.address))

  const mark = (address: string, on = !marked.has(address)) =>
    setMarked((m) => {
      const next = new Set(m)
      if (on) next.add(address)
      else next.delete(address)
      return next
    })

  function markOn(step: number) {
    const at = steppedTo(step)
    setMarked((m) => new Set([...m, ...[shownContacts[contactAt], shownContacts[at]].filter(Boolean).map((c) => c.address)]))
    setContactIndex(at)
  }

  function showPerson(address: string) {
    if (!sectionOn(settings, 'people')) return
    setPlace({ shown: 'all', group: null, person: address })
    if (inContacts) (setContactFilter(address), setContactFinding(true), pickFirst())
    else wanted.current = address
    showPeople()
  }

  function findContacts(open: boolean) {
    setContactFinding(open)
    if (!open) (setContactFilter(''), pickFirst())
  }

  function listSaved({ name, address, organization }: NewContactFields, added: boolean) {
    setContacts((list) =>
      !added || list?.some((c) => c.address === address)
        ? (list?.map((c) => (c.address === address ? { ...c, saved: true } : c)) ?? null)
        : [...(list ?? []), correspondent({ address, name, organization: organization || null, domain: workDomain(address), saved: true })],
    )
    setDirectory((list) => list.map((c) => (c.address === address ? { ...c, saved: true } : c)))
    if (added && inContacts) (setContactFilter(''), (pickWhenListed.current = address))
  }

  return {
    everyone: contacts,
    shownContacts,
    listed: contacts && (contactsShown !== 'groups' || groups) ? shownContacts : null,
    listAgain,
    listSaved,
    pickWhenListed: (address: string) => void (pickWhenListed.current = address),
    contactFilter,
    filterContacts: (text: string) => (setContactFilter(text), pickFirst(), setMarked(new Set())),
    contactFinding,
    setContactFinding,
    findContacts,
    contactsShown,
    showContacts,
    shownGroup,
    order,
    contactAt,
    pickContact: setContactIndex,
    steppedTo,
    pickedContact,
    contactField,
    marked,
    setMarked,
    markedRows,
    mark,
    markOn,
    showPerson,
  }
}
