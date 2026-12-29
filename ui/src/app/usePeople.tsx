import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { inOrder } from '../order'
import { call } from '../api'
import { displayName, firstNameOf, formatPerson } from '../../../server/text/addresses.ts'
import { contactOf, type ContactFields } from '../people/ContactForm'
import { addressesOf, isVip, withAll, type ContactRow, type ContactsShown } from '../people/contactList'
import { stepped } from '../listKeys'
import { useBlocking } from './useBlocking'
import { useContactSaving } from './useContactSaving'
import { useGroups } from './useGroups'
import { useFilePicker } from '../useFilePicker'
import { CONTACT_ACCEPT } from '../../../server/mail/filekinds.ts'
import { usePeopleList } from './usePeopleList'
import { usePersonPanel } from './usePersonPanel'
import { t } from '../i18n'
import { named, type Command } from '../components/Palette'
import { below, type MenuPlace } from '../components/ContextMenu'
import { threadsOf, type Thread } from '../mail/threads'
import type { Undo } from './screen'
import type { QuickLook } from '../mail/FileViewer'
import { useData } from './data'
import { useScreen } from './screen'
import { imagesAllowed } from '../mail/reading'
import { useCalled } from '../useCalled'
import type { Account } from '../../../server/api/accounts.ts'
import type { AddressBook, ContactGroup, Correspondent } from '../../../server/api/people.ts'
import type { Person } from '../../../server/api/person.ts'
import type { Summary } from '../../../server/api/mail.ts'
import { toClipboard } from '../clipboard'
import { personId } from '../list/entries'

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
  const { accounts, accountIds, settings, saveSettings, refreshSettings, notify, inOwnOrganisation, isOwn, k } = useData()
  const { setOverlay, remember, undoable } = useScreen()
  const [addressBooks, setAddressBooks] = useState<AddressBook[]>([])
  const { groups: unordered, setGroups, groupsChanged, groupPlaces, newGroup, addToGroup, takeOut, addPeople, renameGroup, groupCommands, groupingCommands } = useGroups({ accounts, addressBooks, notify, setOverlay, undoable, k })
  const groupOrder = settings.sidebar.order.peopleGroups
  const groups = useMemo(() => unordered && inOrder(unordered, (g) => g.id, groupOrder), [unordered, groupOrder])
  const list = usePeopleList({ inContacts, elsewhere, everyoneWanted, groups, showPeople })
  const { everyone: contacts, shownGroup, order, selection, pickedContact, markedRows, showContacts } = list
  const [editing, setEditing] = useState<string | null>(null)
  const [personMenu, setPersonMenu] = useState<{ person: Person & { inGroup?: string }; at: MenuPlace } | null>(null)
  const [groupMenu, setGroupMenu] = useState<{ group: ContactGroup; at: MenuPlace } | null>(null)

  useCalled('GET /api/groups', inContacts && accountIds ? [] : null, [inContacts, accountIds], setGroups, { failed: () => setGroups([]) })

  const refreshAddressBooks = useCallback(() => {
    call('GET /api/address-books')
      .then(setAddressBooks)
      .catch(() => {})
  }, [])
  useEffect(refreshAddressBooks, [refreshAddressBooks])

  const { people, setPeople, setPersonPicked, ...panel } = usePersonPanel({ listed: pickedContact ?? previewedPerson, dayShown, roomForPerson, openAlone, look })
  const { personThread, shownPerson, shownAddress, personInfo, personVisible, personRows, personRow, setPersonRow, setPersonOver, leavePerson, askAgain, peopleVersion, openPersonRow, fileLook } = panel
  const personGroups = personInfo ? (groups ?? []).filter((g) => g.members.some((m) => m.address === personInfo.address || personInfo.addresses.includes(m.address))) : []
  const mailWith = (address: string) => withAll({ address, addresses: people[address]?.addresses })

  const [duplicates, setDuplicates] = useState(0)
  useCalled('GET /api/contacts/duplicates', inContacts ? [] : null, [inContacts, peopleVersion], (groups) => setDuplicates(groups.length))

  const { unblockPerson, blockingCommands } = useBlocking({ listAgain: list.listAgain })
  const { contactPlaces, importContactFiles, savable, canAddToContact, addToContact, stopSyncing, merged, saveNewContact, deleteContact, chooseWhereToSave, saveToContacts, keepCopy, keepApart, copyAccounts, savingCommands } = useContactSaving({
    people,
    setPeople,
    list,
    addressBooks,
    contactsChanged,
    askAgain,
    afterSaving: (address) => address === shownAddress && personVisible && setEditing(address),
    afterDeleting: () => (setEditing(null), contactsChanged()),
  })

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
  const latestNotifications = useRef(settings.notifications)
  latestNotifications.current = settings.notifications

  const saveVips = async (change: (vips: string[]) => string[]) =>
    saveSettings({ notifications: { ...latestNotifications.current, vips: change(latestNotifications.current.vips) } })

  function setVips(list: { name: string; address: string; addresses?: string[] }[], on: boolean) {
    const changed = list.flatMap((p) => (on ? [p.address] : addressesOf(p))).filter((a) => vips.includes(a) !== on)
    const add = (known: string[]) => [...new Set([...known, ...changed])]
    const drop = (known: string[]) => known.filter((a) => !changed.includes(a))
    void undoable(saveVips(on ? add : drop), () => saveVips(on ? drop : add))
    const [{ name }] = list
    if (list.length > 1) notify(on ? t('{n} people are VIPs: their mail always notifies', { n: list.length }) : t('{n} people are no longer VIPs', { n: list.length }), true)
    else notify(on ? t('{name} is a VIP: their mail always notifies', { name }) : t('{name} is no longer a VIP', { name }), true)
  }

  function toggleVips(rows: ContactRow[]) {
    if (!rows.length) return false
    const on = !rows.every((c) => isVip(c, vips))
    setVips(rows.map((c) => ({ ...c, name: c.name || displayName(c) })), on)
    return true
  }

  function personCommands(person: Person & { inGroup?: string }, inMenu = false): Command[] {
    const address = person.address?.toLowerCase()
    if (!address) return []
    const name = people[address]?.name || displayName(person)
    const who = { name, address }
    const theirs = { ...who, addresses: people[address]?.addresses }
    const vip = isVip(theirs, vips)
    return [
      { id: 'person-write', short: t('Write a message'), long: named('Write to {name}', { name }), keys: inContacts ? undefined : k('compose'), run: () => writeToPerson(person) },
      { id: 'person-mail', short: t('All mail'), long: named('All mail with {name}', { name }), keys: `with:${address}`, run: () => searchWith(mailWith(address)) },
      { id: 'person-files', short: t('Files'), long: named('Files with {name}', { name }), run: () => searchWith(`${mailWith(address)} has:attachment`) },
      { id: 'person-copy', short: t('Copy address'), long: named('Copy {address}', { address }), run: () => copyAddress(address) },
      ...(settings.images !== 'always' && !imagesAllowed(address, settings.imagesFrom, inOwnOrganisation)
        ? [{ id: 'person-images', short: t('Always show images'), long: named('Always show images from {name}', { name: firstNameOf(who) }), run: () => trust(address) }]
        : []),
      {
        id: 'person-vip',
        ...(vip ? { short: t('Remove from VIPs'), long: named('Remove {name} from VIPs', { name }) } : { short: t('Make a VIP'), long: named('Make {name} a VIP', { name }) }),
        keys: inContacts ? k('people-vip') : undefined,
        run: () => setVips([theirs], !vip),
      },
      ...(people[address]?.savedIn ? [{ id: 'person-edit', short: t('Edit contact'), long: named('Edit {name}', { name }), keys: inContacts ? k('people-edit') : undefined, run: () => editPerson(address) }] : []),
      ...savingCommands(who),
      ...groupingCommands({ ...who, inGroup: person.inGroup }, inContacts),
      ...blockingCommands(who),
      ...(people[address]?.savedIn ? [{ id: 'person-delete', short: t('Delete contact…'), long: named('Delete {name} from contacts…', { name }), danger: true, run: () => deleteContact(who) }] : []),
    ].map(({ short, long, ...command }) => ({ ...command, ...(inMenu ? { label: short } : long), group: t('People') }))
  }

  function editPerson(address: string) {
    if (!inContacts) setPersonPicked(address)
    if (!personVisible) setPersonOver(true)
    setEditing(address)
  }

  async function saveEdits(address: string, fields: ContactFields) {
    const { details, ...was } = contactOf(people[address])
    await undoable(call('PATCH /api/contacts', { address, ...fields }), () => call('PATCH /api/contacts', { address: fields.addresses[0], ...was, ...(details && { details }) }).then(contactsChanged))
    setEditing(null)
    notify(t('Saved {name}', { name: fields.name || fields.addresses[0] }), true)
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
    refreshSettings()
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

  function openPersonMenu(person: (Person & { inGroup?: string }) | undefined, at = below(document.querySelector('.contacts [data-selected] .more') ?? document.querySelector('.person h2'))) {
    if (person?.address) setPersonMenu({ person, at })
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
      case 'people-vip':
        return toggleVips(chosen)
      case 'people-remove':
        if (!shownGroup || !chosen.length) return false
        takeOut(shownGroup, chosen)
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
      case 'people-vips':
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
        if (row?.kind === 'file' && fileLook.shows(row.file)) fileLook.open(row.file)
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
    ...panel,
    isOwn,
    personGroups,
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
    unblockPerson,
    openPersonMenu,
    personMenu,
    closePersonMenu: () => setPersonMenu(null),
    actContacts,
    onPersonKey,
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
    openGroupMenu: (group: ContactGroup, at: MenuPlace) => setGroupMenu({ group, at }),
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
