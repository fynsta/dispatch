import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { call } from '../api'
import { stepped } from '../listKeys'
import { byNextBirthday, filterContacts, memberRows, sortByName, type ContactRow, type ContactsShown } from '../people/contactList'
import type { NewContactFields } from '../people/NewContact'
import { useCalled } from '../useCalled'
import { useDirectory } from '../people/directory'
import { useData } from './data'
import { usePlace } from './places'
import { clamp } from '../../../server/numbers.ts'
import { sectionOn } from '../../../server/sections.ts'
import { workDomain } from '../../../server/text/addresses.ts'
import type { AddressBook, ContactGroup, Correspondent, DirectoryPerson } from '../../../server/api/people.js'

/** A company-directory entry as People lists it: no mail with them yet and not a saved contact. */
const fromDirectory = (p: DirectoryPerson): Correspondent => ({
  address: p.addresses[0],
  name: p.name,
  organization: p.organization,
  title: p.title,
  domain: null,
  saved: false,
  count: 0,
  fromYou: 0,
  fromThem: 0,
  last: null,
  directory: true,
})

/**
 * People's list: everyone (fetched each time People is shown, or while a mail search wants them), what is shown of
 * them (a filter, a group, the unanswered, saved or birthdays) with the directories' matches, the row the keys are on
 * and the people checked with X.
 */
export function usePeopleList({
  inContacts,
  elsewhere,
  everyoneWanted,
  groups,
  addressBooks,
  showPeople,
}: {
  inContacts: boolean
  /** The calendar or Tasks shows in People's place. */
  elsewhere: boolean
  everyoneWanted: boolean
  groups: ContactGroup[] | null
  addressBooks: AddressBook[]
  showPeople: () => void
}) {
  const { accounts, settings, notify } = useData()
  /** The account IDs as one string, which changes when accounts are added or removed; null until loaded. */
  const accountIds = accounts?.map((a) => a.id).join(' ') ?? null
  const [contacts, setContacts] = useState<Correspondent[] | null>(null)
  const [contactFilter, setContactFilter] = useState('')
  const [contactFinding, setContactFinding] = useState(false)
  // `group` is the ID of the group selected in the sidebar while `shown` is 'groups'.
  const [place, setPlace] = usePlace('people', { shown: 'all', group: null, person: null })
  const { shown: contactsShown, group: groupShown } = place
  const [directory, setDirectory] = useState<Correspondent[]>([])
  const [contactIndex, setContactIndex] = useState(0)
  // Addresses checked in addition to the row the keys are on (X, ⇧J, ⇧K, ⌘A, or a click on the checkbox).
  const [marked, setMarked] = useState<Set<string>>(new Set())
  const contactField = useRef<HTMLInputElement>(null)
  // Someone to show once People opens, e.g. a guest of a clicked event.
  const wanted = useRef<string | null>(null)
  // A just-saved new contact is selected once People lists them.
  const pickWhenListed = useRef<string | null>(null)
  // The person picked when People was left, picked again as it shows, or the first row once the list is in without them.
  const returnTo = useRef<string | null>(null)
  // The address of the one the keys are on, who stays picked when the list changes order around them.
  const following = useRef<string | null>(null)
  const pickFirst = () => ((following.current = null), setContactIndex(0))

  // Contacts are refetched each time People is shown, since mail with someone new may have arrived; the person picked
  // last is picked again once listed. A layout effect, to run before the one that picks them.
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

  // Filtering People also queries the directories once typing pauses; entries People doesn't already list are appended.
  const directoryAsked = inContacts && contactFilter.trim().length >= 2 && addressBooks.some((b) => b.kind === 'ldap') ? contactFilter.trim() : null
  useEffect(() => {
    if (!directoryAsked) setDirectory([])
  }, [directoryAsked])
  useDirectory(directoryAsked, (found) => setDirectory(found.map(fromDirectory)))

  /** Fetches everyone again while People shows, after someone changed. */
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
  // If the shown group was deleted (here or elsewhere), fall back to everyone.
  useEffect(() => {
    if (contactsShown === 'groups' && groups && !shownGroup) showContacts('all')
  }, [contactsShown, groups, shownGroup])
  const contactAt = clamp(contactIndex, 0, Math.max(shownContacts.length - 1, 0))
  // Before the list paints, so the panel never shows whoever took their row.
  useLayoutEffect(() => {
    const at = shownContacts.findIndex((c) => c.address === (pickWhenListed.current ?? following.current))
    if (at >= 0) (setContactIndex(at), (pickWhenListed.current = null))
    if (!returnTo.current || !contacts) return
    const back = shownContacts.findIndex((c) => c.address === returnTo.current)
    if (back >= 0) setContactIndex(back)
    returnTo.current = null
  }, [shownContacts, inContacts])
  useLayoutEffect(() => {
    // While the list is being fetched again it is empty, and they are still the one to come back to.
    if (shownContacts.length) following.current = shownContacts[contactAt].address
  }, [shownContacts, contactAt])
  const pickedContact = inContacts && !elsewhere ? shownContacts[contactAt] : undefined
  const pickedAddress = pickedContact?.address
  useEffect(() => {
    if (pickedAddress && !returnTo.current) setPlace((p) => ({ ...p, person: pickedAddress }))
  }, [pickedAddress])
  /** Where ↑ or ↓ (`by` −1 or 1) goes from the row the keys are on. */
  const steppedTo = (by: number) => stepped(contactAt, by, Math.max(shownContacts.length, 1))

  // Rows of the people checked with X, which the panel shows together with the row the keys are on.
  const markedRows = shownContacts.filter((c) => marked.has(c.address))

  /** Checks or unchecks someone in addition to the others checked. */
  const mark = (address: string, on = !marked.has(address)) =>
    setMarked((m) => {
      const next = new Set(m)
      if (on) next.add(address)
      else next.delete(address)
      return next
    })

  /** ⇧J and ⇧K: the one the keys are at and the next or previous, picked together. */
  function markOn(step: number) {
    const at = steppedTo(step)
    setMarked((m) => new Set([...m, ...[shownContacts[contactAt], shownContacts[at]].filter(Boolean).map((c) => c.address)]))
    setContactIndex(at)
  }

  /** Shows someone in People, found by address among everyone. */
  function showPerson(address: string) {
    if (!sectionOn(settings, 'people')) return
    setPlace({ shown: 'all', group: null, person: address })
    if (inContacts) (setContactFilter(address), setContactFinding(true), pickFirst())
    else wanted.current = address
    showPeople()
  }

  /** Opens People's search, or closes it and clears the filter. */
  function findContacts(open: boolean) {
    setContactFinding(open)
    if (!open) (setContactFilter(''), pickFirst())
  }

  /** Lists someone as saved; a new contact (`added`) is also listed in People, unfiltered, and picked once listed. */
  function listSaved({ name, address, organization }: NewContactFields, added: boolean) {
    setContacts((list) =>
      !added || list?.some((c) => c.address === address)
        ? (list?.map((c) => (c.address === address ? { ...c, saved: true } : c)) ?? null)
        : [...(list ?? []), { address, name, organization: organization || null, title: null, domain: workDomain(address), saved: true, count: 0, fromYou: 0, fromThem: 0, last: null }],
    )
    setDirectory((list) => list.map((c) => (c.address === address ? { ...c, saved: true } : c)))
    if (added && inContacts) (setContactFilter(''), (pickWhenListed.current = address))
  }

  return {
    /** Everyone, unfiltered; null until /api/people answers. */
    everyone: contacts,
    shownContacts,
    /** What People lists, null until it can say. */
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
