import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { call } from '../api'
import { stepped } from '../listKeys'
import { byNextBirthday, correspondent, memberRows, sortByName, type ContactRow, type ContactsShown } from '../people/contactList'
import type { NewContactFields } from '../people/NewContact'
import { useCalled } from '../useCalled'
import { useData } from './data'
import { usePlace } from './places'
import { clamp } from '../../../server/numbers.ts'
import { sectionOn } from '../../../server/sections.ts'
import { workDomain } from '../../../server/text/addresses.ts'
import type { ContactGroup, Correspondent } from '../../../server/api/people.js'

export function usePeopleList({
  inContacts,
  elsewhere,
  everyoneWanted,
  groups,
  showPeople,
}: {
  inContacts: boolean
  elsewhere: boolean
  everyoneWanted: boolean
  groups: ContactGroup[] | null
  showPeople: () => void
}) {
  const { accountIds, settings, notify } = useData()
  const [contacts, setContacts] = useState<Correspondent[] | null>(null)
  const [place, setPlace] = usePlace('people', { shown: 'all', group: null, person: null })
  const { shown: contactsShown, group: groupShown } = place
  // Someone shown who isn't among everyone, as a company directory's entry found by a search, listed after them.
  const [visiting, setVisiting] = useState<Correspondent | null>(null)
  const [contactIndex, setContactIndex] = useState(0)
  const [marked, setMarked] = useState<Set<string>>(new Set())
  const wanted = useRef<string | null>(null)
  const pickWhenListed = useRef<string | null>(null)
  const returnTo = useRef<string | null>(null)
  const following = useRef<string | null>(null)
  const pickFirst = () => ((following.current = null), setContactIndex(0))

  useLayoutEffect(() => {
    if (!inContacts || !accountIds) return
    if (wanted.current !== null) pickWhenListed.current = wanted.current
    else returnTo.current = place.person
    wanted.current = null
    pickFirst()
  }, [inContacts, accountIds])
  useCalled('GET /api/people', (inContacts || everyoneWanted) && accountIds ? [] : null, [inContacts, everyoneWanted, accountIds], setContacts, {
    failed: (e) => (inContacts ? notify(e.message) : setContacts([])),
  })

  function listAgain() {
    if (inContacts)
      call('GET /api/people')
        .then(setContacts)
        .catch(() => {})
  }

  const order = settings.peopleOrder ?? 'recent'
  const shownGroup = contactsShown === 'groups' ? (groups?.find((g) => g.id === groupShown) ?? null) : null
  const shownContacts = useMemo((): ContactRow[] => {
    if (contactsShown === 'groups') return shownGroup ? memberRows(shownGroup, contacts ?? []) : []
    if (contactsShown === 'birthdays') return byNextBirthday(contacts ?? [])
    const listed = (contacts ?? []).filter((c) => contactsShown === 'all' || (contactsShown === 'saved' ? c.saved : c.unanswered))
    const sorted = order === 'name' ? sortByName(listed) : listed
    const known = contacts?.some((c) => c.address === visiting?.address || c.addresses?.includes(visiting?.address ?? ''))
    return [...sorted, ...(contactsShown === 'all' && visiting && !known ? [visiting] : [])]
  }, [contacts, contactsShown, visiting, shownGroup, order])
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

  function showPerson(address: string, person?: Correspondent) {
    if (!sectionOn(settings, 'people')) return
    setPlace({ shown: 'all', group: null, person: address })
    setVisiting(person ?? correspondent({ address, name: '', saved: false }))
    if (inContacts) pickWhenListed.current = address
    else wanted.current = address
    showPeople()
  }

  function listSaved({ name, address, organization }: NewContactFields, added: boolean) {
    setContacts((list) =>
      !added || list?.some((c) => c.address === address)
        ? (list?.map((c) => (c.address === address ? { ...c, saved: true } : c)) ?? null)
        : [...(list ?? []), correspondent({ address, name, organization: organization || null, domain: workDomain(address), saved: true })],
    )
    setVisiting((v) => (v?.address === address ? { ...v, saved: true } : v))
    if (added && inContacts) pickWhenListed.current = address
  }

  return {
    everyone: contacts,
    shownContacts,
    listed: contacts && (contactsShown !== 'groups' || groups) ? shownContacts : null,
    listAgain,
    listSaved,
    pickWhenListed: (address: string) => void (pickWhenListed.current = address),
    contactsShown,
    showContacts,
    shownGroup,
    order,
    contactAt,
    pickContact: setContactIndex,
    steppedTo,
    pickedContact,
    marked,
    setMarked,
    markedRows,
    mark,
    markOn,
    showPerson,
  }
}
