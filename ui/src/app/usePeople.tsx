import { useCallback, useEffect, useMemo, useState } from 'react'
import { inOrder } from '../order'
import { call } from '../api'
import { isFeed } from '../mail/threadFacts'
import { accountName } from '../../../server/accounts/names.ts'
import { displayName, firstNameOf, formatPerson } from '../../../server/text/addresses.ts'
import type { ContactFields } from '../people/EditContact'
import { withAll, type ContactRow, type ContactsShown } from '../people/contactList'
import { stepped } from '../listKeys'
import { useBlocking } from './useBlocking'
import { useContactSaving } from './useContactSaving'
import { useGroups } from './useGroups'
import { usePeopleList } from './usePeopleList'
import { t } from '../i18n'
import { named, type Command } from '../components/Palette'
import { below } from '../components/ContextMenu'
import { rowsOf, type PersonRow } from '../people/PersonPanel'
import { idsOf, threadsOf, type Thread } from '../mail/threads'
import type { Undo } from './shared'
import type { QuickLook } from '../mail/FileViewer'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import { imagesAllowed } from '../mail/reading'
import { useCalled } from '../useCalled'
import type { Account } from '../../../server/api/accounts.js'
import type { AddressBook, ContactGroup, PersonFile, PersonInfo } from '../../../server/api/people.js'
import type { Person, Summary } from '../../../server/api/mail.js'
import { toClipboard } from '../clipboard'
import type { Settings } from '../../../server/api/settings.js'

/**
 * The person panel (see PERSON.md) and People (called Contacts in the code): who a conversation is with, what is known
 * about them, and actions on them (panel, context menu, . and ⌘K); the filtered list of everyone, including company
 * directory entries; the address books that Save to contacts can write to; and blocking.
 *
 * `listThread` is the selected conversation, used when the list leaves room for the panel beside it.
 */
export function usePeople({
  inContacts,
  everyoneWanted,
  elsewhere,
  listThread,
  dayShown,
  roomForPerson,
  writingAccount,
  write,
  searchFor,
  showView,
  showPeople,
  openAlone,
  look,
  trust,
}: {
  inContacts: boolean
  /** Whether a mail search wants everyone, to find people beside its mail. */
  everyoneWanted: boolean
  elsewhere: boolean
  listThread: Thread | null
  dayShown: Date | null
  roomForPerson: () => boolean
  writingAccount: () => string | undefined
  /** Starts a new message from `accountId` to `to`, a recipient line. */
  write: (accountId: string, to: string) => void
  searchFor: (text: string) => void
  /** Shows the All accounts inbox, where a search for someone runs. */
  showView: () => void
  /** Shows People from anywhere. */
  showPeople: () => void
  /** Opens a message's conversation, found by the search `query` from All accounts, so U returns to that search. */
  openAlone: (m: Summary) => void
  look: QuickLook
  trust: (address: string) => void
}) {
  const { openThread, openConversation } = useList()
  const { accounts, settings, saveSettings, notify, ownAddresses, isOwn, bodies, k } = useData()
  const { setOverlay, remember } = useScreen()
  /** The account IDs as one string, which changes when accounts are added or removed; null until loaded. */
  const accountIds = accounts?.map((a) => a.id).join(' ') ?? null
  const shows = (file: PersonFile) => look.shows({ filename: file.name, contentType: file.type })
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
  // The address books that Save to contacts may add to.
  const [addressBooks, setAddressBooks] = useState<AddressBook[]>([])
  const { groups: unordered, setGroups, groupsChanged, groupPlaces, newGroup, addToGroup, takeOut, addPeople, renameGroup, groupCommands } = useGroups({ accounts, addressBooks, notify, setOverlay, k })
  const groupOrder = settings.sidebar?.order?.peopleGroups
  const groups = useMemo(() => unordered && inOrder(unordered, (g) => g.id, groupOrder), [unordered, groupOrder])
  const list = usePeopleList({ inContacts, elsewhere, everyoneWanted, groups, addressBooks, showPeople })
  const { everyone: contacts, shownContacts, contactFilter, contactFinding, findContacts, shownGroup, order, contactAt, pickedContact, marked, setMarked, markedRows, mark, markOn, showContacts } = list
  // Address of the saved contact being edited in the panel.
  const [editing, setEditing] = useState<string | null>(null)
  // The person whose menu is open (opened by clicking their profile or right-clicking), plus the group their row is under in People's Groups.
  const [personMenu, setPersonMenu] = useState<{ x: number; y: number; person: Person & { inGroup?: string } } | null>(null)
  // The group whose menu is open (right-click on it, or its … in the head).
  const [groupMenu, setGroupMenu] = useState<{ x: number; y: number; group: ContactGroup } | null>(null)

  useCalled('GET /api/groups', inContacts && accountIds ? [] : null, [inContacts, accountIds], setGroups, { failed: () => setGroups([]) })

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
    list.listAgain()
  }

  const personSettings = settings.person ?? {}
  // In the mail list the panel shows the selected conversation's people, when the list leaves room for it. Feed items have nobody to show.
  const personThread = openThread ? (isFeed(openThread) ? null : openThread) : listThread
  const readList = openThread && !isFeed(openThread) ? (openConversation ?? openThread.messages) : (listThread?.messages ?? [])
  /** The person a message is about: its sender, or for the user's own message the first other recipient. */
  const personOfMessage = (m?: Summary | null) => (m ? (isOwn(m.from) ? m.to.find((p) => p.address && !isOwn(p)) : m.from) : undefined)
  const peopleHere = [
    ...new Map(
      readList
        .flatMap((m) => [m.from, ...m.to, ...(copiedTo[m.id] ?? [])])
        .concat(clickedIn && clickedIn.threadId === openThread?.id ? [clickedIn.person] : [])
        .filter((p) => p.address && !isOwn(p))
        .map((p) => [p.address!.toLowerCase(), p]),
    ).values(),
  ]
  const focusedHere = focusedMessage && readList.some((m) => m.id === focusedMessage.id) ? focusedMessage : null
  const shownPerson: Person | undefined = pickedContact
    ? { name: pickedContact.name, address: pickedContact.address }
    : (peopleHere.find((p) => p.address!.toLowerCase() === personPicked) ??
      personOfMessage(focusedHere) ??
      personOfMessage(readList.findLast((m) => !m.draft && !isOwn(m.from)) ?? readList.at(-1)))
  const shownAddress = shownPerson?.address?.toLowerCase() ?? null
  const personInfo = shownAddress ? (people[shownAddress] ?? null) : null
  const mailWith = (address: string) => withAll({ address, addresses: people[address]?.addresses })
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
  useCalled('GET /api/person', personVisible && shownAddress ? [{ address: shownAddress }] : null, [personVisible, shownAddress, askedAgain], (info) =>
    setPeople((known) => ({ ...known, [shownAddress!]: info })),
  )

  // Number of people saved more than once; People offers to merge them above its list.
  const [duplicates, setDuplicates] = useState(0)
  useCalled('GET /api/contacts/duplicates', inContacts ? [] : null, [inContacts, askedAgain], (groups) => setDuplicates(groups.length))

  const { blockPerson, unblockPerson, refreshBlocked } = useBlocking({ listAgain: list.listAgain })
  const { contactPlaces, savable, canAddToContact, addToContact, stopSyncing, merged, saveNewContact, chooseWhereToSave, saveToContacts, keepCopy, keepApart, copyAccounts } = useContactSaving({
    people,
    setPeople,
    list,
    addressBooks,
    contactsChanged,
    askAgain: () => setAskedAgain((n) => n + 1),
    // The panel then shows their contact to fill in.
    afterSaving: (address) => address === shownAddress && personVisible && setEditing(address),
  })

  const savePerson = (changes: NonNullable<Settings['person']>) => saveSettings({ person: { ...settings.person, ...changes } })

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
    const id = personThread ? personThread.accountId : openThread && !isFeed(openThread) ? openThread.accountId : writingAccount()
    if (person?.address && id) write(id, recipientOf(person))
  }

  /** Someone as a recipient, by the name the panel knows them by. */
  const recipientOf = (p: Person) => {
    const address = p.address!.toLowerCase()
    return formatPerson({ name: people[address]?.name || p.name, address })
  }

  /** Writes to every member of a group, from the account that holds it when it lives in one. */
  function writeToGroup(group: ContactGroup) {
    const id = accounts?.find((a) => a.email === group.where)?.id ?? writingAccount()
    if (id) write(id, group.members.map(formatPerson).join(', '))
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
    const first = firstNameOf({ name, address })
    const group = t('People')
    const says = (short: string, long: ReturnType<typeof named>) => (inMenu ? { label: short } : long)
    // For a member's row in People's Groups: the group that row is under.
    const inGroup = (groups ?? []).find((g) => g.id === person.inGroup)
    return [
      // C writes to them, except in People where C creates a contact.
      { id: 'person-write', ...says(t('Write a message'), named('Write to {name}', { name })), group, keys: inContacts ? undefined : k('compose'), run: () => writeToPerson(person) },
      { id: 'person-mail', ...says(t('All mail'), named('All mail with {name}', { name })), group, keys: `with:${address}`, run: () => searchWith(mailWith(address)) },
      { id: 'person-files', ...says(t('Files'), named('Files with {name}', { name })), group, run: () => searchWith(`${mailWith(address)} has:attachment`) },
      { id: 'person-copy', ...says(t('Copy address'), named('Copy {address}', { address })), group, run: () => copyAddress(address) },
      ...(settings.images !== 'always' && !imagesAllowed(address, settings.imagesFrom ?? [], ownAddresses)
        ? [{ id: 'person-images', ...says(t('Always show images'), named('Always show images from {name}', { name: first })), group, run: () => trust(address) }]
        : []),
      vips.includes(address)
        ? { id: 'person-vip', ...says(t('Remove from VIPs'), named('Remove {name} from VIPs', { name })), group, run: () => setVip(address, name, false) }
        : { id: 'person-vip', ...says(t('Make a VIP'), named('Make {name} a VIP', { name })), group, run: () => setVip(address, name, true) },
      ...(savable(address).length ? [{ id: 'person-save', ...says(t('Save to contacts'), named('Save {name} to contacts', { name })), group, run: () => chooseWhereToSave(person) }] : []),
      ...(people[address]?.savedIn ? [{ id: 'person-edit', ...says(t('Edit contact'), named('Edit {name}', { name })), group, keys: inContacts ? k('people-edit') : undefined, run: () => editPerson(address) }] : []),
      ...copyAccounts(address).map((a) => ({
        id: `person-copy ${a.id}`,
        ...says(t('Keep a copy in {account}', { account: accountName(a) }), named('Keep a copy of {name} in {account}', { name, account: accountName(a) })),
        group,
        run: () => void keepCopy(address, name, a),
      })),
      ...(people[address]?.syncedWith.length ? [{ id: 'person-unlink', ...says(t('Stop syncing'), named('Stop syncing {name}', { name })), group, run: () => void stopSyncing(address, name) }] : []),
      ...(canAddToContact(address)
        ? [{ id: 'person-add-to', ...says(t('Add to contact…'), named('Add {name} to a contact…', { name })), group, run: () => addToContact({ name, address }) }]
        : []),
      ...(groupPlaces().length ? [{ id: 'person-group', ...says(t('Add to group…'), named('Add {name} to group…', { name })), group, keys: inContacts ? k('people-group') : undefined, run: () => void addToGroup([{ name, address }]) }] : []),
      ...(inGroup
        ? [{ id: 'person-ungroup', ...says(t('Remove from {group}', { group: inGroup.name }), named('Remove {name} from {group}', { name, group: inGroup.name })), group, run: () => void takeOut(inGroup, { name, address }) }]
        : []),
      settings.blocked?.[address]
        ? { id: 'person-unblock', ...says(t('Unblock'), named('Unblock {name}', { name })), group, run: () => unblockPerson(address, name) }
        : { id: 'person-block', ...says(t('Block'), named('Block {name}', { name })), group, danger: true, run: () => blockPerson(address, name) },
    ]
  }

  const vips = settings.notifications?.vips ?? []

  /** Adds or removes a VIP; VIP mail always notifies (see Settings → Notifications). */
  function setVip(address: string, name: string, on: boolean) {
    saveSettings({ notifications: { ...settings.notifications, vips: on ? [...new Set([...vips, address])] : vips.filter((a) => a !== address) } })
    notify(on ? t('{name} is a VIP: their mail always notifies', { name }) : t('{name} is no longer a VIP', { name }))
  }

  /** Edit contact: shows the contact's fields in the panel, over the conversation if it doesn't fit beside it. */
  function editPerson(address: string) {
    if (!inContacts) setPersonPicked(address)
    if (!personVisible) setPersonOver(true)
    setEditing(address)
  }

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
    list.listAgain()
  }

  /** Done for the newest message awaiting an answer: marks it as needing none, or archives it like E does (per Settings); Z undoes it. */
  async function doneWith(summary: Summary, markDone: (list: Thread[], undoneBy: (undo: Undo) => void) => unknown) {
    const done = (undo: Undo) => {
      remember({ run: async () => (await undo.run(), contactsChanged()) })
      notify(t('Marked done'), true)
    }
    try {
      if (settings.answerDone === 'archive') await markDone(threadsOf([summary]), done)
      else {
        const marking = { accountId: summary.accountId, messageId: summary.messageId ?? '' }
        await call('POST /api/no-answer', { ...marking, value: true })
        done({ run: async () => void (await call('POST /api/no-answer', { ...marking, value: false })) })
      }
    } catch (e) {
      notify((e as Error).message)
    }
    contactsChanged()
  }

  /** Opens the new-contact sheet; in People it starts with the find field's text. */
  function newContact() {
    setOverlay({ name: 'new-contact', start: inContacts ? contactFilter : '' })
  }

  /** Opens a person's menu at `at`, else under their name in the panel (for .), else under the picked contact. */
  function openPersonMenu(person: (Person & { inGroup?: string }) | undefined, at?: { x: number; y: number }) {
    if (!person?.address) return
    const under = document.querySelector('.contacts [data-selected] .more') ?? document.querySelector('.person h2')
    setPersonMenu({ person, ...(at ?? (under ? below(under) : { x: 200, y: 120 })) })
  }

  const chosen = markedRows.length ? markedRows : pickedContact ? [pickedContact] : []
  /** Searches all mail with those picked, or the one selected, at every address of theirs. */
  const searchChosen = () => chosen.length > 0 && searchWith(chosen.map(withAll).join(' OR '))
  const asPeople = (rows: ContactRow[]): Person[] => rows.map((c) => ({ name: c.name, address: c.address }))
  /** Who Add people offers for a group: those saved or written to. */
  const addable = () => asPeople((contacts ?? []).filter((c) => c.saved || c.fromYou))

  /** Writes to everyone in `list`, from the account a new message would use. */
  function writeToPeople(list: Person[]) {
    const id = writingAccount()
    if (id && list.length) write(id, list.map(recipientOf).join(', '))
  }

  /** Runs a People shortcut by its ID in server/keys.ts: list navigation, actions on the picked person, and search. */
  function actContacts(id: string): boolean {
    switch (id) {
      case 'people-next':
      case 'people-previous':
        list.pickContact(list.steppedTo(id === 'people-next' ? 1 : -1))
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
        searchChosen()
        return true
      case 'people-new':
        // C writes to everyone checked, else to the shown group, else creates a contact.
        if (markedRows.length) writeToPeople(asPeople(markedRows))
        else if (shownGroup) writeToGroup(shownGroup)
        else newContact()
        return true
      case 'people-group':
        if (shownGroup && !markedRows.length) addPeople(shownGroup, addable())
        else if (chosen.length) void addToGroup(asPeople(chosen))
        return Boolean(chosen.length || shownGroup)
      case 'people-edit': {
        if (!pickedContact) return false
        const person = people[pickedContact.address]
        if (person?.savedIn) editPerson(pickedContact.address)
        else if (person) notify(t('Save {name} to contacts to edit them.', { name: person.name || displayName(pickedContact) }))
        return true
      }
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
        list.setContactFinding(true)
        list.contactField.current?.focus()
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

  /** Opens the conversation of a panel row (conversation or file) on its own. */
  function openPersonRow(row: PersonRow) {
    const m = row.kind === 'conversation' ? row.summary : row.file.message
    setPersonRow(null)
    setPersonOver(false)
    openAlone(m)
  }

  async function quickLookPersonFile(file: PersonFile) {
    try {
      const message = await bodies.get(file.message)
      const attachment = message.attachments.find((a) => a.filename === file.name)
      if (attachment) look.open(file.message, attachment.index)
      else notify(t('{file} is no longer in that message.', { file: file.name }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  function copyAddress(address: string) {
    void toClipboard(address).then((copied) => copied && notify(t('Copied {address}', { address })))
  }

  /** Keys while the keyboard is in the panel (after ⇧I): the list's shortcut `id`s, or the arrows, move between rows and act on the current one. */
  function onPersonKey(id: string | undefined, key: string): boolean {
    const row = personRow === null ? undefined : personRows[personRow]
    const act = key === '↓' ? 'next' : key === '↑' ? 'previous' : key === '↵' ? 'open' : key === 'Space' ? 'look' : key === 'Esc' ? 'person-into' : id
    switch (act) {
      case 'next':
      case 'previous':
        setPersonRow((r) => stepped(r ?? 0, act === 'next' ? 1 : -1, Math.max(personRows.length, 1)))
        return true
      case 'open':
      case 'open-all':
        if (row) openPersonRow(row)
        return true
      case 'look':
        if (row?.kind === 'file' && shows(row.file)) quickLookPersonFile(row.file)
        return true
      case 'compose':
        writeToPerson()
        return true
      case 'menu':
      case 'person-menu':
        openPersonMenu(shownPerson)
        return true
      case 'search':
        setPersonRow(null)
        searchFor(mailWith(shownAddress!))
        return true
      case 'person-into':
        setPersonRow(null)
        setPersonOver(false)
        return true
    }
    return false
  }

  return {
    isOwn,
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
    /** Whether someone was picked in the conversation, over the person it shows first. */
    picked: personPicked !== null,
    /** Reader hooks: `focus` sets the message N and P are on (whose people the panel shows); `clicked` handles a person clicked in the message. */
    focus: (m: Summary) => (setFocusedMessage(m), setPersonPicked(null)),
    clicked: (p: Person) => {
      if (!p.address || isOwn(p)) return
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
    searchChosen,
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
    fileLook: { shows, open: quickLookPersonFile },
    copyAddress,
    addressBooksChanged,
    /** Call after someone was blocked, saved or put in a group (here or in another window): refetches what shows of people. */
    peopleChanged: () => {
      refreshBlocked().catch(() => {})
      groupsChanged()
      setAskedAgain((n) => n + 1)
      list.listAgain()
    },
    contacts: list.listed,
    /** Everyone, unfiltered, for the sidebar counts and a mail search's people; null until /api/people answers. */
    everyone: contacts,
    writeToGroup,
    contactFilter,
    contactFinding,
    findContacts,
    filterContacts: list.filterContacts,
    contactsShown: list.contactsShown,
    order,
    showOrder: (next: 'recent' | 'name') => saveSettings({ peopleOrder: next }),
    groups,
    shownGroup,
    showContacts,
    showPerson: list.showPerson,
    contactAt,
    pickContact: list.pickContact,
    contactField: list.contactField,
    marked,
    mark,
    markedPeople: asPeople(markedRows),
    clearMarked: () => setMarked(new Set()),
    writeToPeople,
    addToGroup: (list: Person[]) => void addToGroup(list),
    newGroupOf: (list: Person[]) => newGroup(list),
    addPeople: (group: ContactGroup) => addPeople(group, addable()),
    takeOut,
    renameGroup,
    openGroupMenu: (group: ContactGroup, at: { x: number; y: number }) => setGroupMenu({ group, ...at }),
    groupMenu,
    groupMenuCommands: (group: ContactGroup) => groupCommands(group, addable(), () => writeToGroup(group), shownGroup?.id === group.id),
    closeGroupMenu: () => setGroupMenu(null),
    canGroup: groupPlaces().length > 0,
    canSave: (address: string) => savable(address.toLowerCase()).length > 0,
    saveShown: () => shownPerson && chooseWhereToSave(shownPerson),
    canAddToContact: (address: string) => canAddToContact(address.toLowerCase()),
    /** The accounts the shown contact could be copied to, and what Keep a copy and Keep apart do there. */
    copyShownTo: shownAddress ? copyAccounts(shownAddress) : [],
    copyShown: (account: Account) => personInfo && keepCopy(personInfo.address, personInfo.name || personInfo.address, account),
    keepShownApart: () => personInfo && keepApart(personInfo.address, personInfo.copyTo),
    addShownToContact: () => shownPerson && addToContact(shownPerson),
    editing: editing && editing === shownAddress ? editing : null,
    editPerson,
    stopEditing: () => setEditing(null),
    saveEdits,
    doneWith,
  }
}
