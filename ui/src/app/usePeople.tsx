import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  accountName,
  call,
  displayName,
  FEEDS,
  formatPerson,
  itemOf,
  type AddressBook,
  type ContactGroup,
  type Correspondent,
  type Cursor,
  type DirectoryPerson,
  type Draft,
  type Moved,
  type Page,
  type Person,
  type PersonFile,
  type PersonInfo,
  type Settings,
  type Summary,
} from '../api'
import type { ContactFields } from '../people/EditContact'
import { byNextBirthday, filterContacts, memberRows, sortByName, withAll, type ContactRow, type ContactsShown } from '../people/Contacts'
import { useGroups } from './useGroups'
import { blankDraft } from '../compose/drafts'
import type { ContactPlace, NewContactFields } from '../people/NewContact'
import { t, tn } from '../i18n'
import { named, type Command } from '../components/Palette'
import { rowsOf, type PersonRow } from '../people/PersonPanel'
import type { Thread } from '../mail/threads'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import { idsOf, KIND_NAMES } from './shared'
import { imagesAllowed } from '../mail/reading'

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
 * The person panel (see PERSON.md) and People (called Contacts in the code): who a conversation is with, what is known
 * about them, and actions on them (panel, context menu, . and ⌘K); the filtered list of everyone, including company
 * directory entries; the address books that Save to contacts can write to; and blocking.
 *
 * `listThread` is the selected conversation, used when the list leaves room for the panel beside it.
 */
export function usePeople({
  inContacts,
  elsewhere,
  listThread,
  dayShown,
  roomForPerson,
  writingAccount,
  showDraft,
  searchFor,
  showView,
  showPeople,
  openFrom,
  quickLook,
  trust,
}: {
  inContacts: boolean
  elsewhere: boolean
  listThread: Thread | null
  dayShown: Date | null
  roomForPerson: () => boolean
  writingAccount: () => string | undefined
  showDraft: (shown: { draft: Draft }) => void
  searchFor: (text: string) => void
  /** Shows the All accounts inbox, where a search for someone runs. */
  showView: () => void
  /** Shows People from anywhere. */
  showPeople: () => void
  /** Opens a message's conversation, found by the search `query` from All accounts, so U returns to that search. */
  openFrom: (m: Summary, query: string) => void
  quickLook: (summary: Summary, index: number) => void
  trust: (address: string) => void
}) {
  const { openThread, openConversation, setMessages, setReading, latestLoad } = useList()
  /** Removes messages from the list and closes the reader if the open conversation contains any. */
  const dropMail = (ids: Set<string>) => {
    setMessages((ms) => ms.filter((m) => !ids.has(m.id)))
    if (openThread?.messages.some((m) => ids.has(m.id))) setReading(false)
  }
  /** Reloads the list, keeping the pages below the newest. */
  const reload = () => latestLoad.current('merge')
  const { accounts, settings, setSettings, saveSettings, notify, identities, desktop, bodies } = useData()
  const { setOverlay, remember } = useScreen()
  /** The account IDs as one string, which changes when accounts are added or removed; null until loaded. */
  const accountIds = accounts?.map((a) => a.id).join(' ') ?? null
  const canQuickLook = desktop.quickLook
  // Person panel state: the message N and P are on (whose people it shows); a person chosen with [ ] or a click instead;
  // known info by address; whether it overlays the conversation; and the keyboard row within it.
  const [focusedMessage, setFocusedMessage] = useState<Summary | null>(null)
  const [personPicked, setPersonPicked] = useState<string | null>(null)
  // A person clicked in the conversation who isn't in any header (e.g. the sender of mail forwarded inside it).
  const [clickedIn, setClickedIn] = useState<{ person: Person; threadId: string } | null>(null)
  const [people, setPeople] = useState<Record<string, PersonInfo>>({})
  const [personOver, setPersonOver] = useState(false)
  const [personRow, setPersonRow] = useState<number | null>(null)
  // Who messages were copied to, known only from their bodies, by message ID as the reader loads them.
  const [copiedTo, setCopiedTo] = useState<Record<string, Person[]>>({})
  // People (Contacts in the code): everyone (once /api/people answers), the filter text, and the picked one shown in the panel.
  const [contacts, setContacts] = useState<Correspondent[] | null>(null)
  const [contactFilter, setContactFilter] = useState('')
  const [contactFinding, setContactFinding] = useState(false)
  const [contactsShown, setContactsShown] = useState<ContactsShown>('all')
  // ID of the group selected in the sidebar while `contactsShown` is 'groups'.
  const [groupShown, setGroupShown] = useState<string | null>(null)
  // Directory entries matching People's filter, and the address books that Save to contacts may add to.
  const [directory, setDirectory] = useState<Correspondent[]>([])
  const [addressBooks, setAddressBooks] = useState<AddressBook[]>([])
  const { groups, setGroups, groupsChanged, groupPlaces, newGroup, addToGroup, takeOut, addPeople, renameGroup, groupCommands } = useGroups({ accounts, addressBooks, notify, setOverlay })
  const [contactIndex, setContactIndex] = useState(0)
  // Addresses checked in addition to the row the keys are on (X, ⇧J, ⇧K, ⌘A, or a click on the checkbox).
  const [marked, setMarked] = useState<Set<string>>(new Set())
  // Address of the saved contact being edited in the panel.
  const [editing, setEditing] = useState<string | null>(null)
  const contactField = useRef<HTMLInputElement>(null)
  // Someone to show once People opens, e.g. a guest of a clicked event.
  const wanted = useRef<string | null>(null)
  // The person whose menu is open (opened by clicking their profile or right-clicking), plus the group their row is under in People's Groups.
  const [personMenu, setPersonMenu] = useState<{ x: number; y: number; person: Person & { inGroup?: string } } | null>(null)
  // The group whose menu is open (right-click on it, or its … in the head).
  const [groupMenu, setGroupMenu] = useState<{ x: number; y: number; group: ContactGroup } | null>(null)

  // Contacts are refetched each time People is shown, since mail with someone new may have arrived; the filter resets.
  useEffect(() => {
    if (!inContacts || !accountIds) return
    setContactFilter(wanted.current ?? '')
    setContactFinding(wanted.current !== null)
    wanted.current = null
    setContactIndex(0)
    let current = true
    call('GET /api/people')
      .then((list) => current && setContacts(list))
      .catch((e) => notify((e as Error).message))
    call('GET /api/groups')
      .then((list) => current && setGroups(list))
      .catch(() => current && setGroups([]))
    return () => {
      current = false
    }
  }, [inContacts, accountIds, notify])

  // Filtering People also queries the directories once typing pauses; entries People doesn't already list are appended.
  useEffect(() => {
    const text = contactFilter.trim()
    if (!inContacts || text.length < 2 || !addressBooks.some((b) => b.kind === 'ldap')) return setDirectory([])
    let current = true
    const timer = setTimeout(() => {
      call('GET /api/directory', { q: text })
        .then((found) => current && setDirectory(found.map(fromDirectory)))
        .catch(() => current && setDirectory([]))
    }, 250)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [inContacts, contactFilter, addressBooks])

  const refreshAddressBooks = useCallback(() => {
    call('GET /api/address-books')
      .then(setAddressBooks)
      .catch(() => {})
  }, [])
  useEffect(refreshAddressBooks, [refreshAddressBooks])

  /** Call after address books changed: People and the panel's cached person info may be outdated. */
  function addressBooksChanged() {
    refreshAddressBooks()
    setPeople({})
    if (inContacts)
      call('GET /api/people')
        .then(setContacts)
        .catch(() => {})
  }

  const personSettings = settings.person ?? {}
  const ownAddresses = new Set([...(accounts ?? []).map((a) => a.email), ...Object.values(identities).flat().map((i) => i.email)])
  const isMe = (p: Person) => ownAddresses.has(p.address?.toLowerCase() ?? '')
  // In the mail list the panel shows the selected conversation's people, when the list leaves room for it. Feed items have nobody to show.
  const personThread = openThread ? (openThread.accountId === FEEDS ? null : openThread) : listThread
  const readList = openThread && openThread.accountId !== FEEDS ? (openConversation ?? openThread.messages) : (listThread?.messages ?? [])
  /** The person a message is about: its sender, or for the user's own message the first other recipient. */
  const personOfMessage = (m?: Summary | null) => (m ? (isMe(m.from) ? m.to.find((p) => p.address && !isMe(p)) : m.from) : undefined)
  const peopleHere = [
    ...new Map(
      readList
        .flatMap((m) => [m.from, ...m.to, ...(copiedTo[m.id] ?? [])])
        .concat(clickedIn && clickedIn.threadId === openThread?.id ? [clickedIn.person] : [])
        .filter((p) => p.address && !isMe(p))
        .map((p) => [p.address!.toLowerCase(), p]),
    ).values(),
  ]
  const focusedHere = focusedMessage && readList.some((m) => m.id === focusedMessage.id) ? focusedMessage : null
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
  // If the shown group was deleted (here or elsewhere), fall back to everyone.
  useEffect(() => {
    if (contactsShown === 'groups' && groups && !shownGroup) showContacts('all')
  }, [contactsShown, groups, shownGroup])
  const contactAt = Math.min(contactIndex, Math.max(shownContacts.length - 1, 0))
  // A just-saved new contact is selected once People lists them.
  const pickWhenListed = useRef<string | null>(null)
  useEffect(() => {
    const at = shownContacts.findIndex((c) => c.address === pickWhenListed.current)
    if (at >= 0) (setContactIndex(at), (pickWhenListed.current = null))
  }, [shownContacts])
  const pickedContact = inContacts && !elsewhere ? shownContacts[contactAt] : undefined
  const shownPerson: Person | undefined = pickedContact
    ? { name: pickedContact.name, address: pickedContact.address }
    : (peopleHere.find((p) => p.address!.toLowerCase() === personPicked) ??
      personOfMessage(focusedHere) ??
      personOfMessage(readList.findLast((m) => !m.draft && !isMe(m.from)) ?? readList.at(-1)))
  const shownAddress = shownPerson?.address?.toLowerCase() ?? null
  const personInfo = shownAddress ? (people[shownAddress] ?? null) : null
  // The day panel takes the person panel's place. In People the panel always shows the picked contact; elsewhere it
  // shows beside the conversation when there is room, and over it on I when there isn't.
  const personVisible =
    Boolean(pickedContact && !dayShown) ||
    Boolean(personThread && shownPerson && !dayShown && ((!personSettings.hidden && roomForPerson()) || personOver))
  const personRows = rowsOf(personInfo, { threadId: personThread?.latest.threadId ?? null, ids: idsOf(readList) })

  // Each conversation (or each selection in the list) resets the panel to its default person and clears the key row.
  useEffect(() => {
    setPersonPicked(null)
    setPersonRow(null)
    if (!personThread) setPersonOver(false)
  }, [personThread?.id])

  // Cached info shows at once and is refetched whenever someone is shown, since new mail may have arrived or newly
  // granted access may reveal more (`askedAgain`).
  const [askedAgain, setAskedAgain] = useState(0)
  useEffect(() => {
    if (!personVisible || !shownAddress) return
    let current = true
    call('GET /api/person', { address: shownAddress })
      .then((info) => current && setPeople((known) => ({ ...known, [shownAddress]: info })))
      .catch(() => {})
    return () => {
      current = false
    }
  }, [personVisible, shownAddress, askedAgain])

  // Number of people saved more than once; People offers to merge them above its list.
  const [duplicates, setDuplicates] = useState(0)
  useEffect(() => {
    if (inContacts)
      call('GET /api/contacts/duplicates')
        .then((groups) => setDuplicates(groups.length))
        .catch(() => {})
  }, [inContacts, askedAgain])

  function savePerson(changes: NonNullable<Settings['person']>) {
    const next = { ...settings.person, ...changes }
    setSettings((s) => ({ ...s, person: next }))
    call('POST /api/settings', { person: next }).catch((e) => notify(e.message))
  }

  /** I: hides or shows the panel when it fits beside the conversation; otherwise toggles it over the conversation. */
  function togglePerson() {
    if (personOver) return (setPersonOver(false), setPersonRow(null))
    if (roomForPerson()) savePerson({ hidden: !personSettings.hidden })
    else setPersonOver(true)
  }

  /** The panel's close button: hides it, whether beside or over the conversation. */
  function hidePerson() {
    if (personOver) return (setPersonOver(false), setPersonRow(null))
    savePerson({ hidden: true })
  }

  /** [ and ]: shows the previous or next person in the conversation. */
  function stepPerson(delta: number) {
    if (peopleHere.length < 2) return
    const at = peopleHere.findIndex((p) => p.address!.toLowerCase() === shownAddress)
    setPersonPicked(peopleHere[(at + delta + peopleHere.length) % peopleHere.length].address!.toLowerCase())
    setPersonRow(null)
  }

  /** ⇧I: moves into the panel's first row, showing it over the conversation if it doesn't fit beside it. */
  function intoPerson() {
    if (!personThread || !shownPerson) return false
    if (!personVisible || !roomForPerson()) setPersonOver(true)
    setPersonRow(0)
    return true
  }

  /** Writes to someone, from the shown conversation's account, else the account a new message would use. */
  function writeToPerson(person = shownPerson) {
    const id = personThread ? personThread.accountId : openThread && openThread.accountId !== FEEDS ? openThread.accountId : writingAccount()
    if (!person?.address || !id) return
    const address = person.address.toLowerCase()
    showDraft({ draft: { ...blankDraft(id, settings.signatures?.[id]), to: formatPerson({ name: people[address]?.name || person.name, address }) } })
  }

  /** Writes to every member of a group, from the account that holds it when it lives in one. */
  function writeToGroup(group: ContactGroup) {
    const id = accounts?.find((a) => a.email === group.where)?.id ?? writingAccount()
    if (!id) return
    showDraft({ draft: { ...blankDraft(id, settings.signatures?.[id]), to: group.members.map(formatPerson).join(', ') } })
  }

  /** Searches all accounts for mail with someone, from anywhere; the person panel closes its overlay and key row. */
  function searchWith(query: string) {
    setPersonOver(false)
    setPersonRow(null)
    showView()
    searchFor(query)
  }

  /**
   * Actions on a person, offered by their profile, the context menu, . and ⌘K. In ⌘K the labels name the person
   * (`named`); in a menu opened on them (`inMenu`) they don't, since it is clear who it is for.
   */
  function personCommands(person: Person & { inGroup?: string }, inMenu = false): Command[] {
    const address = person.address?.toLowerCase()
    if (!address) return []
    const name = people[address]?.name || displayName(person)
    const first = name.split(/\s+/)[0]
    const group = t('People')
    const says = (short: string, long: ReturnType<typeof named>) => (inMenu ? { label: short } : long)
    // For a member's row in People's Groups: the group that row is under.
    const inGroup = (groups ?? []).find((g) => g.id === person.inGroup)
    return [
      // C writes to them, except in People where C creates a contact.
      { id: 'person-write', ...says(t('Write a message'), named('Write to {name}', { name })), group, keys: inContacts ? undefined : 'C', run: () => writeToPerson(person) },
      { id: 'person-mail', ...says(t('All mail'), named('All mail with {name}', { name })), group, keys: `with:${address}`, run: () => searchWith(withAll({ address, addresses: people[address]?.addresses })) },
      { id: 'person-files', ...says(t('Files'), named('Files with {name}', { name })), group, run: () => searchWith(`with:${address} has:attachment`) },
      { id: 'person-copy', ...says(t('Copy address'), named('Copy {address}', { address })), group, run: () => copyAddress(address) },
      ...(!imagesAllowed(address, settings.imagesFrom ?? [])
        ? [{ id: 'person-images', ...says(t('Always show images'), named('Always show images from {name}', { name: first })), group, run: () => trust(address) }]
        : []),
      vips.includes(address)
        ? { id: 'person-vip', ...says(t('Remove from VIPs'), named('Remove {name} from VIPs', { name })), group, run: () => setVip(address, name, false) }
        : { id: 'person-vip', ...says(t('Make a VIP'), named('Make {name} a VIP', { name })), group, run: () => setVip(address, name, true) },
      ...(savable(address).length ? [{ id: 'person-save', ...says(t('Save to contacts'), named('Save {name} to contacts', { name })), group, run: () => chooseWhereToSave(person) }] : []),
      ...(people[address]?.savedIn ? [{ id: 'person-edit', ...says(t('Edit contact'), named('Edit {name}', { name })), group, keys: inContacts ? 'E' : undefined, run: () => editPerson(address) }] : []),
      ...(people[address]?.syncedWith.length ? [{ id: 'person-unlink', ...says(t('Stop syncing'), named('Stop syncing {name}', { name })), group, run: () => void stopSyncing(address, name) }] : []),
      ...(isSaved(address) === false && contacts?.some((c) => c.saved)
        ? [{ id: 'person-same', ...says(t('Same person as…'), named('{name} is the same person as…', { name })), group, run: () => sameAs({ name, address }) }]
        : []),
      ...(groupPlaces().length ? [{ id: 'person-group', ...says(t('Add to group…'), named('Add {name} to group…', { name })), group, keys: inContacts ? '⇧G' : undefined, run: () => void addToGroup([{ name, address }]) }] : []),
      ...(inGroup
        ? [{ id: 'person-ungroup', ...says(t('Remove from {group}', { group: inGroup.name }), named('Remove {name} from {group}', { name, group: inGroup.name })), group, run: () => void takeOut(inGroup, { name, address }) }]
        : []),
      settings.blocked?.[address]
        ? { id: 'person-unblock', ...says(t('Unblock'), named('Unblock {name}', { name })), group, run: () => unblockPerson(address) }
        : { id: 'person-block', ...says(t('Block'), named('Block {name}', { name })), group, run: () => blockPerson(address, name) },
    ]
  }

  const vips = settings.notifications?.vips ?? []

  /** Adds or removes a VIP; VIP mail always notifies (see Settings → Notifications). */
  function setVip(address: string, name: string, on: boolean) {
    const notifications = { ...settings.notifications, vips: on ? [...new Set([...vips, address])] : vips.filter((a) => a !== address) }
    setSettings((s) => ({ ...s, notifications }))
    call('POST /api/settings', { notifications }).catch((e) => notify((e as Error).message))
    notify(on ? t('{name} is a VIP: their mail always notifies', { name }) : t('{name} is no longer a VIP', { name }))
  }

  /** Places Save to contacts can add someone to (see `contactPlaces`); none when they are already saved or are a mailing list or automated sender. */
  function savable(address: string): ContactPlace[] {
    if (isSaved(address) !== false || people[address]?.bulk) return []
    return contactPlaces()
  }

  /** Whether someone is saved as a contact; undefined while unknown. */
  const isSaved = (address: string) => people[address]?.saved ?? shownContacts.find((c) => c.address === address || c.addresses?.includes(address))?.saved

  /** Edit contact: shows the contact's fields in the panel, over the conversation if it doesn't fit beside it. */
  function editPerson(address: string) {
    if (!inContacts) setPersonPicked(address)
    if (!personVisible) setPersonOver(true)
    setEditing(address)
  }

  /** Everywhere a contact can be saved: Google and Microsoft accounts, and writable CardDAV address books. */
  const contactPlaces = (): ContactPlace[] => [...(accounts ?? []).filter((a) => a.kind !== 'password'), ...addressBooks.filter((b) => b.kind === 'carddav' && b.writable)]

  /** Saves the panel's contact edits to where the contact is stored, then refreshes People and the panel. */
  async function saveEdits(address: string, fields: ContactFields) {
    await call('PATCH /api/contacts', { address, ...fields })
    setEditing(null)
    notify(t('Saved {name}', { name: fields.name || fields.addresses[0] }))
    contactsChanged()
  }

  /** Call after a contact changed: People and the panel refetch what they show. */
  function contactsChanged() {
    setPeople({})
    setAskedAgain((n) => n + 1)
    if (inContacts)
      call('GET /api/people')
        .then(setContacts)
        .catch(() => {})
  }

  /** Same person as…: adds an address no contact has as another address of a saved contact chosen in the palette. */
  function sameAs(person: Person) {
    const address = person.address!.toLowerCase()
    const saved = (contacts ?? []).filter((c) => c.saved && c.address !== address)
    setOverlay({
      name: 'palette',
      placeholder: t('Same person as…'),
      commands: saved.map((c) => ({
        id: `same ${c.address}`,
        label: c.name || c.address,
        group: [c.address, ...(c.addresses ?? [])].join(', '),
        run: async () => {
          try {
            const info = await call('GET /api/person', { address: c.address })
            await call('PATCH /api/contacts', {
              address: c.address,
              name: info.name,
              organization: info.organization ?? '',
              title: info.title ?? '',
              addresses: [c.address, ...info.addresses, address],
            })
            notify(t('{address} is {name}’s now', { address, name: c.name || c.address }))
            pickWhenListed.current = c.address
            contactsChanged()
          } catch (e) {
            notify((e as Error).message)
          }
        },
      })),
    })
  }

  /** Done for the newest message awaiting an answer: marks it as needing none, or archives it like E does (per Settings); Z undoes it. */
  async function doneWith(summary: Summary) {
    try {
      if (settings.answerDone === 'archive') {
        const { undo } = await call('POST /api/move', { items: [itemOf(summary)], to: 'archive' })
        remember({ run: async () => (await call('POST /api/restore', { moves: undo }), contactsChanged()) })
      } else {
        const marking = { accountId: summary.accountId, messageId: summary.messageId ?? '' }
        await call('POST /api/no-answer', { ...marking, value: true })
        remember({ run: async () => (await call('POST /api/no-answer', { ...marking, value: false }), contactsChanged()) })
      }
      notify(t('Marked done'), true)
    } catch (e) {
      notify((e as Error).message)
    }
    contactsChanged()
  }

  /** Opens the new-contact sheet; in People it starts with the find field's text. */
  function newContact() {
    setOverlay({ name: 'new-contact', start: inContacts ? contactFilter : '' })
  }

  /** Stops syncing the contact with its copies in other accounts; each copy stays as it is. */
  async function stopSyncing(address: string, name: string) {
    try {
      await call('POST /api/contacts/unlink', { address })
      notify(t('{name}’s copies are no longer kept in sync', { name: name || address }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** Called after duplicates were merged; Z undoes the merge until the server starts on it. */
  function merged(name: string, id: string) {
    notify(t('Merged {name}', { name }), true)
    remember({ run: () => call('POST /api/contacts/merge/undo', { id }).then(() => notify(t('Undone'))) })
  }

  /** Saves a new contact to `place` and selects them in People. Errors are thrown for the sheet to show, except a missing account permission, which is requested like Save to contacts does. */
  async function saveNewContact({ name, address, organization }: NewContactFields, place: ContactPlace) {
    address = address.toLowerCase()
    try {
      await call('POST /api/contacts/save', { ...('email' in place ? { accountId: place.id } : { bookId: place.id }), address, name, organization })
    } catch (e) {
      const error = e as Error & { access?: string }
      if (!error.access || !('email' in place)) throw error
      return setOverlay({ name: 'save-contact', account: place, person: { name, address }, organization, error: error.message })
    }
    setOverlay(null)
    saved(place, { name, address, organization }, true)
  }

  /** Marks someone saved in People and the panel and notifies. A new contact (`added`) is also listed in People, unfiltered, and selected. */
  function saved(place: ContactPlace, { name, address, organization }: NewContactFields, added = false) {
    setPeople((known) => (known[address] ? { ...known, [address]: { ...known[address], saved: true } } : known))
    setContacts((list) =>
      !added || list?.some((c) => c.address === address)
        ? (list?.map((c) => (c.address === address ? { ...c, saved: true } : c)) ?? null)
        : [...(list ?? []), { address, name, organization: organization || null, title: null, domain: address.split('@')[1] ?? null, saved: true, count: 0, fromYou: 0, fromThem: 0, last: null }],
    )
    setDirectory((list) => list.map((c) => (c.address === address ? { ...c, saved: true } : c)))
    if (added && inContacts) (setContactFilter(''), (pickWhenListed.current = address))
    const shown = name || address
    notify('email' in place ? t('Saved {name} to {account}’s contacts', { name: shown, account: accountName(place) }) : t('Saved {name} to {book}', { name: shown, book: place.name }))
  }

  /** Saves someone, first asking where when there is more than one place. */
  function chooseWhereToSave(person: Person) {
    const among = savable(person.address!.toLowerCase())
    if (among.length === 1) return saveToContacts(person, among[0])
    setOverlay({
      name: 'palette',
      placeholder: t('Save to the contacts of…'),
      commands: among.map((place) =>
        'email' in place
          ? { id: `save:${place.id}`, label: accountName(place), group: place.label ? place.email : KIND_NAMES[place.kind], run: () => saveToContacts(person, place) }
          : { id: `save:${place.id}`, label: place.name, group: t('Address books'), run: () => saveToContacts(person, place) },
      ),
    })
  }

  /** Adds someone to an account's contacts or an address book, asking for permission first if the account hasn't granted it. */
  async function saveToContacts(person: Person, place: ContactPlace, given?: string) {
    const address = person.address!.toLowerCase()
    const info = people[address]
    const contact = shownContacts.find((c) => c.address === address)
    const name = info?.name || contact?.name || displayName(person)
    const organization = given ?? info?.organization ?? contact?.organization ?? ''
    try {
      await call('POST /api/contacts/save', { ...('email' in place ? { accountId: place.id } : { bookId: place.id }), address, name, organization })
      saved(place, { name, address, organization })
    } catch (e) {
      const error = e as Error & { access?: string }
      if (error.access && 'email' in place) setOverlay({ name: 'save-contact', account: place, person: { name, address }, organization, error: error.message })
      else notify(error.message)
    }
  }

  async function refreshBlocked() {
    const { blocked } = await call('GET /api/settings')
    setSettings((s) => ({ ...s, blocked }))
  }

  /** Blocks someone: a filter in every account sends their future mail to Spam, and their existing mail moves there now. Z undoes both. */
  async function blockPerson(address: string, name: string) {
    try {
      // An account that rejects the filter reports it shortly after through a server notice.
      await call('POST /api/block', { address })
      await refreshBlocked()
      // Collect all their mail, not only the first page.
      const found: Summary[] = []
      let at: Cursor | null = null
      do {
        const page: Page = await call('GET /api/messages', { q: `from:${address}`, cursor: at ? JSON.stringify(at) : undefined })
        found.push(...page.messages)
        at = page.cursor
      } while (at && found.length < 5000)
      const gone = found.filter((m) => m.from.address?.toLowerCase() === address)
      dropMail(new Set(gone.map((m) => m.id)))
      const moved = gone.length ? call('POST /api/move', { items: gone.map(itemOf), to: 'spam' }) : Promise.resolve({ undo: [] as Moved[] })
      remember({
        run: async () => {
          await unblockPerson(address, false)
          const { undo } = await moved
          if (undo.length) await call('POST /api/restore', { moves: undo })
          reload()
          notify(t('{name} is no longer blocked', { name }))
        },
      })
      await moved
      notify(gone.length ? tn(gone.length, 'Blocked {name}; {n} message moved to Spam', 'Blocked {name}; {n} messages moved to Spam', { name }) : t('Blocked {name}', { name }), true)
    } catch (e) {
      notify((e as Error).message)
    }
  }

  async function unblockPerson(address: string, tell = true) {
    try {
      await call('POST /api/unblock', { address })
      await refreshBlocked()
      if (tell) notify(t('{name} is no longer blocked', { name: address }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** Opens a person's menu at `at`, else under their name in the panel (for .), else under the picked contact. */
  function openPersonMenu(person: (Person & { inGroup?: string }) | undefined, at?: { x: number; y: number }) {
    if (!person?.address) return
    const under = document.querySelector('.contacts [data-selected] .more') ?? document.querySelector('.person h2')
    const box = under?.getBoundingClientRect()
    setPersonMenu({ person, ...(at ?? (box ? { x: box.left, y: box.bottom + 4 } : { x: 200, y: 120 })) })
  }

  // Rows of the people checked with X, which the panel shows together with the row the keys are on.
  const markedRows = shownContacts.filter((c) => marked.has(c.address))
  const chosen = markedRows.length ? markedRows : pickedContact ? [pickedContact] : []
  const asPeople = (rows: ContactRow[]): Person[] => rows.map((c) => ({ name: c.name, address: c.address }))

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
    const at = Math.min(Math.max(contactAt + step, 0), Math.max(shownContacts.length - 1, 0))
    setMarked((m) => new Set([...m, ...[shownContacts[contactAt], shownContacts[at]].filter(Boolean).map((c) => c.address)]))
    setContactIndex(at)
  }

  /** Writes to everyone in `list`, from the account a new message would use. */
  function writeToPeople(list: Person[]) {
    const id = writingAccount()
    if (!id || !list.length) return
    showDraft({ draft: { ...blankDraft(id, settings.signatures?.[id]), to: list.map((p) => formatPerson({ name: people[p.address!]?.name || p.name, address: p.address! })).join(', ') } })
  }

  /** Runs a People shortcut by its ID in server/keys.ts: list navigation, actions on the picked person, and search. */
  function actContacts(id: string): boolean {
    switch (id) {
      case 'people-next':
        setContactIndex(Math.min(contactAt + 1, Math.max(shownContacts.length - 1, 0)))
        return true
      case 'people-previous':
        setContactIndex(Math.max(contactAt - 1, 0))
        return true
      case 'people-select':
        if (pickedContact) mark(pickedContact.address)
        return Boolean(pickedContact)
      case 'people-select-next':
      case 'people-select-previous':
        markOn(id === 'people-select-next' ? 1 : -1)
        return true
      case 'people-select-all':
        setMarked(new Set(shownContacts.map((c) => c.address)))
        return true
      case 'people-open':
        if (markedRows.length) searchWith(markedRows.map((c) => `with:${c.address}`).join(' OR '))
        else if (pickedContact) searchWith(withAll(pickedContact))
        return true
      case 'people-new':
        // C writes to everyone checked, else to the shown group, else creates a contact.
        if (markedRows.length) writeToPeople(asPeople(markedRows))
        else if (shownGroup) writeToGroup(shownGroup)
        else newContact()
        return true
      case 'people-group':
        if (shownGroup && !markedRows.length) addPeople(shownGroup, asPeople((contacts ?? []).filter((c) => c.saved || c.fromYou)))
        else if (chosen.length) void addToGroup(asPeople(chosen))
        return Boolean(chosen.length || shownGroup)
      case 'people-edit':
        if (pickedContact && people[pickedContact.address]?.savedIn) editPerson(pickedContact.address)
        return Boolean(pickedContact)
      case 'people-remove':
        if (!shownGroup || !chosen.length) return false
        for (const c of chosen) void takeOut(shownGroup, c)
        setMarked(new Set())
        return true
      case 'people-rename':
        if (shownGroup) renameGroup(shownGroup)
        return Boolean(shownGroup)
      case 'people-order':
        saveSettings({ peopleOrder: order === 'name' ? 'recent' : 'name' })
        return true
      case 'people-menu':
        openPersonMenu(shownPerson)
        return true
      case 'people-search':
        setContactFinding(true)
        contactField.current?.focus()
        return true
      case 'people-all':
      case 'people-unanswered':
      case 'people-saved':
      case 'people-birthdays':
        showContacts(id.slice('people-'.length) as ContactsShown)
        return true
      case 'people-groups': {
        // Cycles through the groups, starting with the first.
        const at = groups?.findIndex((g) => g === shownGroup) ?? -1
        const next = groups?.[(at + 1) % groups.length]
        if (next) showContacts('groups', next.id)
        return Boolean(next)
      }
      case 'people-close':
        // Esc clears the checked people first, then the edit, then the search.
        if (marked.size) setMarked(new Set())
        else if (editing) setEditing(null)
        else if (contactFinding) findContacts(false)
        else return false
        return true
    }
    return false
  }

  const showContacts = (shown: ContactsShown, group: string | null = null) => (setContactsShown(shown), setGroupShown(group), setContactIndex(0), setMarked(new Set()))

  /** Shows someone in People, found by address among everyone. */
  function showPerson(address: string) {
    if (settings.people === false) return
    setContactsShown('all')
    if (inContacts) (setContactFilter(address), setContactFinding(true), setContactIndex(0))
    else wanted.current = address
    showPeople()
  }

  /** Opens People's search, or closes it and clears the filter. */
  function findContacts(open: boolean) {
    setContactFinding(open)
    if (!open) (setContactFilter(''), setContactIndex(0))
  }

  /** Opens the conversation of a panel row (conversation or file), found by searching all mail with the person, so U returns to that search. */
  function openPersonRow(row: PersonRow) {
    const m = row.kind === 'conversation' ? row.summary : row.file.message
    setPersonRow(null)
    setPersonOver(false)
    openFrom(m, `with:${shownAddress}`)
  }

  async function quickLookPersonFile(file: PersonFile) {
    try {
      const message = await bodies.get(file.message)
      const attachment = message.attachments.find((a) => a.filename === file.name)
      if (attachment) quickLook(file.message, attachment.index)
      else notify(t('{file} is no longer in that message.', { file: file.name }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  function copyAddress(address: string) {
    navigator.clipboard
      ?.writeText(address)
      .then(() => notify(t('Copied {address}', { address })))
      .catch(() => {})
  }

  /** Keys while the keyboard is in the panel (after ⇧I): move between rows and act on the current one. */
  function onPersonKey(key: string): boolean {
    const row = personRow === null ? undefined : personRows[personRow]
    switch (key) {
      case 'j':
      case 'ArrowDown':
        setPersonRow((r) => Math.min((r ?? 0) + 1, Math.max(personRows.length - 1, 0)))
        return true
      case 'k':
      case 'ArrowUp':
        setPersonRow((r) => Math.max((r ?? 0) - 1, 0))
        return true
      case 'Enter':
      case 'o':
        if (row) openPersonRow(row)
        return true
      case ' ':
        if (row?.kind === 'file' && canQuickLook) quickLookPersonFile(row.file)
        return true
      case 'c':
        writeToPerson()
        return true
      case '.':
        openPersonMenu(shownPerson)
        return true
      case '/':
        setPersonRow(null)
        searchFor(`with:${shownAddress}`)
        return true
      case 'Escape':
      case 'I':
        setPersonRow(null)
        setPersonOver(false)
        return true
    }
    return false
  }

  return {
    isMe,
    personThread,
    peopleHere,
    shownPerson,
    personInfo,
    personVisible,
    personRows,
    personRow,
    setPersonRow,
    personOver,
    setPersonOver,
    pick: (address: string) => (setPersonPicked(address.toLowerCase()), setPersonRow(null)),
    /** Reader hooks: `focus` sets the message N and P are on (whose people the panel shows); `clicked` handles a person clicked in the message. */
    focus: (m: Summary) => (setFocusedMessage(m), setPersonPicked(null)),
    clicked: (p: Person) => {
      if (!p.address || isMe(p)) return
      setPersonPicked(p.address.toLowerCase())
      if (openThread) setClickedIn({ person: p, threadId: openThread.id })
      if (!personVisible) setPersonOver(true)
    },
    /** Records who a message was copied to, as stated in its body. */
    copied: (summary: Summary, cc: Person[]) => void (cc.length && setCopiedTo((known) => ({ ...known, [summary.id]: cc }))),
    savePerson,
    askAgain: () => setAskedAgain((n) => n + 1),
    togglePerson,
    hidePerson,
    stepPerson,
    intoPerson,
    writeToPerson,
    searchWith,
    personCommands,
    newGroup: () => newGroup(),
    saveToContacts,
    contactPlaces,
    newContact,
    saveNewContact,
    findDuplicates: () => setOverlay({ name: 'duplicates' }),
    stopSyncing,
    duplicates,
    merged,
    /** Bumped each time person info is refetched. */
    peopleVersion: askedAgain,
    unblockPerson,
    openPersonMenu,
    personMenu,
    closePersonMenu: () => setPersonMenu(null),
    actContacts,
    onPersonKey,
    openPersonRow,
    quickLookPersonFile,
    copyAddress,
    addressBooksChanged,
    /** Call after someone was blocked, saved or put in a group (here or in another window): refetches what shows of people. */
    peopleChanged: () => {
      refreshBlocked().catch(() => {})
      groupsChanged()
      setAskedAgain((n) => n + 1)
      if (inContacts)
        call('GET /api/people')
          .then(setContacts)
          .catch(() => {})
    },
    contacts: contacts && (contactsShown !== 'groups' || groups) ? shownContacts : null,
    /** Everyone, unfiltered, for the sidebar counts; null until /api/people answers. */
    everyone: contacts,
    writeToGroup,
    contactFilter,
    contactFinding,
    findContacts,
    filterContacts: (text: string) => (setContactFilter(text), setContactIndex(0), setMarked(new Set())),
    contactsShown,
    order,
    showOrder: (next: 'recent' | 'name') => saveSettings({ peopleOrder: next }),
    groups,
    shownGroup,
    showContacts,
    showPerson,
    contactAt,
    pickContact: setContactIndex,
    contactField,
    marked,
    mark,
    markedPeople: asPeople(markedRows),
    clearMarked: () => setMarked(new Set()),
    writeToPeople,
    addToGroup: (list: Person[]) => void addToGroup(list),
    newGroupOf: (list: Person[]) => newGroup(list),
    addPeople: (group: ContactGroup) => addPeople(group, asPeople((contacts ?? []).filter((c) => c.saved || c.fromYou))),
    takeOut,
    renameGroup,
    openGroupMenu: (group: ContactGroup, at: { x: number; y: number }) => setGroupMenu({ group, ...at }),
    groupMenu,
    groupMenuCommands: (group: ContactGroup) => groupCommands(group, asPeople((contacts ?? []).filter((c) => c.saved || c.fromYou)), () => writeToGroup(group), shownGroup?.id === group.id),
    closeGroupMenu: () => setGroupMenu(null),
    canGroup: groupPlaces().length > 0,
    canSave: (address: string) => savable(address.toLowerCase()).length > 0,
    saveShown: () => shownPerson && chooseWhereToSave(shownPerson),
    editing: editing && editing === shownAddress ? editing : null,
    editPerson,
    stopEditing: () => setEditing(null),
    saveEdits,
    doneWith,
    sameAs,
  }
}
