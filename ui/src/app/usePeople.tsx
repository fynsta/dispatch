import { useCallback, useEffect, useMemo, useState } from 'react'
import { inOrder } from '../order'
import { call } from '../api'
import { isFeed } from '../mail/threadFacts'
import { accountName } from '../../../server/accounts/names.ts'
import { displayName, firstNameOf, formatPerson } from '../../../server/text/addresses.ts'
import type { ContactFields } from '../people/ContactForm'
import { withAll, type ContactRow, type ContactsShown } from '../people/contactList'
import { stepped } from '../listKeys'
import { useBlocking } from './useBlocking'
import { useContactSaving } from './useContactSaving'
import { useGroups } from './useGroups'
import { useFilePicker } from '../useFilePicker'
import { CONTACT_ACCEPT } from '../../../server/mail/filekinds.ts'
import { usePeopleList } from './usePeopleList'
import { t } from '../i18n'
import { named, type Command } from '../components/Palette'
import { below } from '../components/ContextMenu'
import { rowsOf, type PersonRow } from '../people/PersonPanel'
import { correspondentOf, idsOf, newestFromOthers, othersAmong, threadsOf, type Thread } from '../mail/threads'
import type { Undo } from './screen'
import type { QuickLook } from '../mail/FileViewer'
import { useData } from './data'
import { useList } from './listing'
import { useScreen } from './screen'
import { imagesAllowed } from '../mail/reading'
import { useCalled } from '../useCalled'
import type { Account } from '../../../server/api/accounts.ts'
import type { AddressBook, ContactGroup, Correspondent, PersonFile, PersonInfo } from '../../../server/api/people.ts'
import type { Person } from '../../../server/api/person.ts'
import type { Summary } from '../../../server/api/mail.ts'
import { toClipboard } from '../clipboard'
import { personId } from '../list/entries'
import type { Settings } from '../../../server/api/settings.ts'

export function usePeople({
  inContacts,
  everyoneWanted,
  elsewhere,
  previewedPerson,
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
  everyoneWanted: boolean
  elsewhere: boolean
  previewedPerson: Correspondent | null
  dayShown: Date | null
  roomForPerson: () => boolean
  writingAccount: () => string | undefined
  write: (accountId: string, to: string) => void
  searchFor: (text: string) => void
  showView: () => void
  showPeople: () => void
  openAlone: (m: Summary) => void
  look: QuickLook
  trust: (address: string) => void
}) {
  const { openThread, openConversation } = useList()
  const { accounts, accountIds, settings, saveSettings, notify, inOwnOrganisation, isOwn, bodies, k } = useData()
  const { setOverlay, remember } = useScreen()
  const shows = (file: PersonFile) => look.shows({ filename: file.name, contentType: file.type })
  const [focusedMessage, setFocusedMessage] = useState<Summary | null>(null)
  const [personPicked, setPersonPicked] = useState<string | null>(null)
  const [clickedIn, setClickedIn] = useState<{ person: Person; threadId: string } | null>(null)
  const [people, setPeople] = useState<Record<string, PersonInfo>>({})
  const [personOver, setPersonOver] = useState(false)
  const [personRow, setPersonRow] = useState<number | null>(null)
  const [copiedTo, setCopiedTo] = useState<Record<string, Person[]>>({})
  const [addressBooks, setAddressBooks] = useState<AddressBook[]>([])
  const { groups: unordered, setGroups, groupsChanged, groupPlaces, newGroup, addToGroup, takeOut, addPeople, renameGroup, groupCommands } = useGroups({ accounts, addressBooks, notify, setOverlay, k })
  const groupOrder = settings.sidebar.order.peopleGroups
  const groups = useMemo(() => unordered && inOrder(unordered, (g) => g.id, groupOrder), [unordered, groupOrder])
  const list = usePeopleList({ inContacts, elsewhere, everyoneWanted, groups, showPeople })
  const { everyone: contacts, shownGroup, order, selection, pickedContact, markedRows, showContacts } = list
  const [editing, setEditing] = useState<string | null>(null)
  const [personMenu, setPersonMenu] = useState<{ x: number; y: number; person: Person & { inGroup?: string } } | null>(null)
  const [groupMenu, setGroupMenu] = useState<{ x: number; y: number; group: ContactGroup } | null>(null)

  useCalled('GET /api/groups', inContacts && accountIds ? [] : null, [inContacts, accountIds], setGroups, { failed: () => setGroups([]) })

  const refreshAddressBooks = useCallback(() => {
    call('GET /api/address-books')
      .then(setAddressBooks)
      .catch(() => {})
  }, [])
  useEffect(refreshAddressBooks, [refreshAddressBooks])


  const personSettings = settings.person
  const personThread = openThread && !isFeed(openThread) ? openThread : null
  const readList = personThread ? (openConversation ?? personThread.messages) : []
  const clickedHere = clickedIn && clickedIn.threadId === personThread?.id ? [clickedIn.person] : []
  const peopleHere = othersAmong([...readList.flatMap((m) => [m.from, ...m.to, ...(copiedTo[m.id] ?? [])]), ...clickedHere], isOwn)
  const focusedHere = focusedMessage && readList.some((m) => m.id === focusedMessage.id) ? focusedMessage : null
  const newestHere = newestFromOthers(readList, isOwn) ?? readList.at(-1)
  const listedPerson = pickedContact ?? previewedPerson
  const shownPerson: Person | undefined = listedPerson
    ? { name: listedPerson.name, address: listedPerson.address }
    : (peopleHere.find((p) => p.address!.toLowerCase() === personPicked) ??
      (focusedHere && correspondentOf(focusedHere, isOwn)) ??
      (newestHere && correspondentOf(newestHere, isOwn)))
  const shownAddress = shownPerson?.address?.toLowerCase() ?? null
  const personInfo = shownAddress ? (people[shownAddress] ?? null) : null
  const personGroups = personInfo ? (groups ?? []).filter((g) => g.members.some((m) => m.address === personInfo.address || personInfo.addresses.includes(m.address))) : []
  const mailWith = (address: string) => withAll({ address, addresses: people[address]?.addresses })
  const personVisible = !dayShown && (Boolean(listedPerson) || Boolean(personThread && shownPerson && ((!personSettings.hidden && roomForPerson()) || personOver)))
  const personRows = rowsOf(personInfo, { threadId: personThread?.latest.threadId ?? null, ids: idsOf(readList) })

  useEffect(() => {
    setPersonPicked(null)
    setPersonRow(null)
    if (!personThread) setPersonOver(false)
  }, [personThread?.id])

  const [askedAgain, setAskedAgain] = useState(0)
  const askAgain = () => setAskedAgain((n) => n + 1)
  useCalled('GET /api/person', personVisible && shownAddress ? [{ address: shownAddress }] : null, [personVisible, shownAddress, askedAgain], (info) =>
    setPeople((known) => ({ ...known, [shownAddress!]: info })),
  )

  const [duplicates, setDuplicates] = useState(0)
  useCalled('GET /api/contacts/duplicates', inContacts ? [] : null, [inContacts, askedAgain], (groups) => setDuplicates(groups.length))

  const { blockPerson, unblockPerson, refreshBlocked } = useBlocking({ listAgain: list.listAgain })
  const { contactPlaces, importContactFiles, savable, canAddToContact, addToContact, stopSyncing, merged, saveNewContact, chooseWhereToSave, saveToContacts, keepCopy, keepApart, copyAccounts } = useContactSaving({
    people,
    setPeople,
    list,
    addressBooks,
    contactsChanged,
    askAgain,
    afterSaving: (address) => address === shownAddress && personVisible && setEditing(address),
  })

  const savePerson = (changes: NonNullable<Settings['person']>) => saveSettings({ person: { ...settings.person, ...changes } })

  function leavePerson() {
    setPersonOver(false)
    setPersonRow(null)
  }

  function togglePerson() {
    if (personOver) return leavePerson()
    if (roomForPerson()) savePerson({ hidden: !personSettings.hidden })
    else setPersonOver(true)
  }

  function hidePerson() {
    if (personOver) return leavePerson()
    savePerson({ hidden: true })
  }

  function stepPerson(delta: number) {
    if (peopleHere.length < 2) return
    const at = peopleHere.findIndex((p) => p.address!.toLowerCase() === shownAddress)
    setPersonPicked(peopleHere[stepped(at, delta, peopleHere.length, { wrap: true })].address!.toLowerCase())
    setPersonRow(null)
  }

  function intoPerson() {
    if (!personThread || !shownPerson) return false
    if (!personVisible || !roomForPerson()) setPersonOver(true)
    setPersonRow(0)
    return true
  }

  function writeToPerson(person = shownPerson) {
    const id = personThread?.accountId ?? writingAccount()
    if (person?.address && id) write(id, recipientOf(person))
  }

  const recipientOf = (p: Person) => {
    const address = p.address!.toLowerCase()
    return formatPerson({ name: people[address]?.name || p.name, address })
  }

  function writeToGroup(group: ContactGroup) {
    const id = accounts?.find((a) => a.email === group.where)?.id ?? writingAccount()
    if (id) write(id, group.members.map(formatPerson).join(', '))
  }

  function searchWith(query: string) {
    leavePerson()
    showView()
    searchFor(query)
  }

  const { vips } = settings.notifications

  function setVip(address: string, name: string, on: boolean) {
    saveSettings({ notifications: { ...settings.notifications, vips: on ? [...new Set([...vips, address])] : vips.filter((a) => a !== address) } })
    notify(on ? t('{name} is a VIP: their mail always notifies', { name }) : t('{name} is no longer a VIP', { name }))
  }

  function personCommands(person: Person & { inGroup?: string }, inMenu = false): Command[] {
    const address = person.address?.toLowerCase()
    if (!address) return []
    const name = people[address]?.name || displayName(person)
    const first = firstNameOf({ name, address })
    const group = t('People')
    const says = (short: string, long: ReturnType<typeof named>) => (inMenu ? { label: short } : long)
    const inGroup = (groups ?? []).find((g) => g.id === person.inGroup)
    return [
      { id: 'person-write', ...says(t('Write a message'), named('Write to {name}', { name })), group, keys: inContacts ? undefined : k('compose'), run: () => writeToPerson(person) },
      { id: 'person-mail', ...says(t('All mail'), named('All mail with {name}', { name })), group, keys: `with:${address}`, run: () => searchWith(mailWith(address)) },
      { id: 'person-files', ...says(t('Files'), named('Files with {name}', { name })), group, run: () => searchWith(`${mailWith(address)} has:attachment`) },
      { id: 'person-copy', ...says(t('Copy address'), named('Copy {address}', { address })), group, run: () => copyAddress(address) },
      ...(settings.images !== 'always' && !imagesAllowed(address, settings.imagesFrom, inOwnOrganisation)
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
      settings.blocked[address]
        ? { id: 'person-unblock', ...says(t('Unblock'), named('Unblock {name}', { name })), group, run: () => unblockPerson(address, name) }
        : { id: 'person-block', ...says(t('Block'), named('Block {name}', { name })), group, danger: true, run: () => blockPerson(address, name) },
    ]
  }

  function editPerson(address: string) {
    if (!inContacts) setPersonPicked(address)
    if (!personVisible) setPersonOver(true)
    setEditing(address)
  }

  async function saveEdits(address: string, fields: ContactFields) {
    await call('PATCH /api/contacts', { address, ...fields })
    setEditing(null)
    notify(t('Saved {name}', { name: fields.name || fields.addresses[0] }))
    contactsChanged()
  }

  function contactsChanged() {
    setPeople({})
    askAgain()
    list.listAgain()
  }

  function addressBooksChanged() {
    refreshAddressBooks()
    contactsChanged()
  }

  function peopleChanged() {
    refreshBlocked().catch(() => {})
    groupsChanged()
    askAgain()
    list.listAgain()
  }

  function mailChanged() {
    askAgain()
    list.listAgain()
  }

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

  const { open: pickContacts, input: contactsInput } = useFilePicker((files) => void importContactFiles(files), { multiple: true, accept: CONTACT_ACCEPT, label: t('Contacts to import') })

  const newContact = () => setOverlay({ name: 'new-contact' })

  function openPersonMenu(person: (Person & { inGroup?: string }) | undefined, at?: { x: number; y: number }) {
    if (!person?.address) return
    const under = document.querySelector('.contacts [data-selected] .more') ?? document.querySelector('.person h2')
    setPersonMenu({ person, ...(at ?? (under ? below(under) : { x: 200, y: 120 })) })
  }

  const chosen = markedRows.length ? markedRows : pickedContact ? [pickedContact] : []
  const searchChosen = () => chosen.length > 0 && searchWith(chosen.map(withAll).join(' OR '))
  const asPeople = (rows: ContactRow[]): Person[] => rows.map((c) => ({ name: c.name, address: c.address }))
  const addable = () => asPeople((contacts ?? []).filter((c) => c.saved || c.fromYou))

  function writeToPeople(list: Person[]) {
    const id = writingAccount()
    if (id && list.length) write(id, list.map(recipientOf).join(', '))
  }

  function actContacts(id: string): boolean {
    switch (id) {
      case 'people-next':
      case 'people-previous':
        selection.step(id === 'people-next' ? 1 : -1)
        return true
      case 'people-select':
        if (pickedContact) selection.check(personId(pickedContact.address))
        return Boolean(pickedContact)
      case 'people-select-next':
      case 'people-select-previous':
        selection.extend(id === 'people-select-next' ? 1 : -1)
        return true
      case 'people-select-all':
        selection.checkAll()
        return true
      case 'people-open':
        searchChosen()
        return true
      case 'people-new':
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
        selection.uncheckAll()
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
      case 'people-all':
      case 'people-unanswered':
      case 'people-saved':
      case 'people-birthdays':
        showContacts(id.slice('people-'.length) as ContactsShown)
        return true
      case 'people-groups': {
        const at = groups?.findIndex((g) => g === shownGroup) ?? -1
        const next = groups?.[stepped(at, 1, groups.length, { wrap: true })]
        if (next) showContacts('groups', next.id)
        return Boolean(next)
      }
      case 'people-close':
        if (selection.checked.size) selection.uncheckAll()
        else if (editing) setEditing(null)
        else return false
        return true
    }
    return false
  }

  function openPersonRow(row: PersonRow) {
    leavePerson()
    openAlone(row.kind === 'conversation' ? row.summary : row.file.message)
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

  const copyAddress = (address: string) => void toClipboard(address, t('Copied {address}', { address }))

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
        searchWith(mailWith(shownAddress!))
        return true
      case 'person-into':
        leavePerson()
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
    personGroups,
    personVisible,
    personRows,
    personRow,
    setPersonRow,
    personOver,
    setPersonOver,
    pick: (address: string) => (setPersonPicked(address.toLowerCase()), setPersonRow(null)),
    picked: personPicked !== null,
    focus: (m: Summary) => (setFocusedMessage(m), setPersonPicked(null)),
    clicked: (p: Person) => {
      if (!p.address || isOwn(p)) return
      setPersonPicked(p.address.toLowerCase())
      if (openThread) setClickedIn({ person: p, threadId: openThread.id })
      if (!personVisible) setPersonOver(true)
    },
    copied: (summary: Summary, cc: Person[]) => void (cc.length && setCopiedTo((known) => ({ ...known, [summary.id]: cc }))),
    savePerson,
    askAgain,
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
    importContactFiles,
    pickContacts,
    contactsInput,
    newContact,
    saveNewContact,
    findDuplicates: () => setOverlay({ name: 'duplicates' }),
    stopSyncing,
    duplicates,
    merged,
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
    peopleChanged,
    mailChanged,
    contacts: list.listed,
    everyone: contacts,
    writeToGroup,
    directories: addressBooks.some((b) => b.kind === 'ldap'),
    contactsShown: list.contactsShown,
    order,
    showOrder: (next: 'recent' | 'name') => saveSettings({ peopleOrder: next }),
    groups,
    shownGroup,
    showContacts,
    showPerson: list.showPerson,
    selection,
    markedPeople: asPeople(markedRows),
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
