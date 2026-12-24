import type { Dispatch, SetStateAction } from 'react'
import { call, type ServerError } from '../api'
import { accountBeside, accountName } from '../../../server/accounts/names.ts'
import { displayName } from '../../../server/text/addresses.ts'
import { number, t, tn } from '../i18n'
import { named } from '../components/Palette'
import { placesFor, type ContactPlace } from '../people/NewContact'
import type { ContactFields } from '../people/ContactForm'
import { addressesOf, hasAddress } from '../people/contactList'
import { useData } from './data'
import { useScreen } from './screen'
import type { SavedContact, usePeopleList } from './usePeopleList'
import type { Account } from '../../../server/api/accounts.ts'
import type { AddressBook, PersonInfo } from '../../../server/api/people.ts'
import type { Answer } from '../../../server/api/routes.ts'
import type { Person } from '../../../server/api/person.ts'

export function useContactSaving({
  people,
  setPeople,
  list,
  addressBooks,
  contactsChanged,
  askAgain,
  afterSaving,
}: {
  people: Record<string, PersonInfo>
  setPeople: Dispatch<SetStateAction<Record<string, PersonInfo>>>
  list: Pick<ReturnType<typeof usePeopleList>, 'everyone' | 'shownContacts' | 'listSaved' | 'pickWhenListed'>
  addressBooks: AddressBook[]
  contactsChanged: () => void
  askAgain: () => void
  afterSaving: (address: string) => void
}) {
  const { accounts, notify } = useData()
  const { setOverlay, remember } = useScreen()
  const { everyone: contacts, shownContacts } = list

  const isSaved = (address: string) => people[address]?.saved ?? shownContacts.find((c) => hasAddress(c, address))?.saved

  const contactPlaces = () => placesFor(accounts ?? [], addressBooks, 'contacts')

  const target = (place: ContactPlace) => ('email' in place ? { accountId: place.id } : { bookId: place.id })

  const placeCommands = (places: ContactPlace[], run: (place: ContactPlace) => void) =>
    places.map((place) => ({
      id: `save:${place.id}`,
      label: 'email' in place ? accountName(place) : place.name,
      group: 'email' in place ? accountBeside(place) : t('Address books'),
      run: () => run(place),
    }))

  const saveIn = (place: ContactPlace, fields: Pick<ContactFields, 'name' | 'organization' | 'addresses'> & Partial<ContactFields>) =>
    call('POST /api/contacts/save', { ...target(place), ...fields })

  async function importContactFiles(files: File[]) {
    const places = contactPlaces()
    if (!places.length) return notify(t('Contacts are saved to a Google or Microsoft account, or to a CardDAV address book.'))
    const texts = await Promise.all(files.map((f) => f.text()))
    setOverlay({ name: 'palette', placeholder: t('Add contacts to…'), commands: placeCommands(places, (place) => void importInto(place, texts)) })
  }

  async function importInto(place: ContactPlace, files: string[]) {
    try {
      notify(importedNotice(await call('POST /api/contacts/import', { ...target(place), files }), 'email' in place ? accountName(place) : place.name))
    } catch (e) {
      if (!askedAccess(e, place, t('Import contacts'), () => void importInto(place, files))) notify((e as Error).message)
    }
  }

  function savable(address: string): ContactPlace[] {
    if (isSaved(address) !== false || people[address]?.bulk) return []
    return contactPlaces()
  }

  const canAddToContact = (address: string) => isSaved(address) === false && Boolean(contacts?.some((c) => c.saved))

  function addToContact(person: Person) {
    const address = person.address!.toLowerCase()
    const saved = (contacts ?? []).filter((c) => c.saved && c.address !== address)
    setOverlay({
      name: 'palette',
      placeholder: t('Add {address} to…', { address }),
      commands: saved.map((c) => ({
        id: `add-to ${c.address}`,
        label: c.name || c.address,
        group: addressesOf(c).join(', '),
        run: async () => {
          try {
            const info = await call('GET /api/person', { address: c.address })
            await call('PATCH /api/contacts', {
              address: c.address,
              name: info.name,
              organization: info.organization ?? '',
              title: info.title ?? '',
              addresses: [c.address, ...info.addresses, address],
              labels: info.labels,
            })
            notify(t('{address} is {name}’s now', { address, name: c.name || c.address }))
            list.pickWhenListed(c.address)
            contactsChanged()
          } catch (e) {
            notify((e as Error).message)
          }
        },
      })),
    })
  }

  async function stopSyncing(address: string, name: string) {
    try {
      await call('POST /api/contacts/unlink', { address })
      notify(t('{name}’s copies are no longer kept in sync', { name: name || address }))
    } catch (e) {
      notify((e as Error).message)
    }
  }

  function merged(name: string, id: string) {
    notify(t('Merged {name}', { name }), true)
    remember({ run: () => call('POST /api/contacts/merge/undo', { id }).then(() => notify(t('Undone'))) })
  }

  async function saveNewContact(fields: ContactFields, place: ContactPlace) {
    const { name, organization, addresses } = fields
    try {
      await saveIn(place, fields)
    } catch (e) {
      if (askedAccess(e, place, t('Save {name} to contacts', { name: name || addresses[0] }), () => void saveNewContact(fields, place).catch((again) => notify((again as Error).message)))) return
      throw e
    }
    setOverlay(null)
    saved(place, { name, address: addresses[0], organization }, true)
  }

  function saved(place: ContactPlace, { name, address, organization }: SavedContact, added = false) {
    setPeople((known) => (known[address] ? { ...known, [address]: { ...known[address], saved: true } } : known))
    list.listSaved({ name, address, organization }, added)
    const shown = name || address
    notify('email' in place ? t('Saved {name} to {account}’s contacts', { name: shown, account: accountName(place) }) : t('Saved {name} to {book}', { name: shown, book: place.name }))
  }

  function chooseWhereToSave(person: Person) {
    const address = person.address!.toLowerCase()
    const mailIn = people[address]?.mailIn ?? []
    const rank = (place: ContactPlace) => ('email' in place && mailIn.includes(place.id) ? mailIn.indexOf(place.id) : mailIn.length)
    const among = savable(address).toSorted((a, b) => rank(a) - rank(b))
    if (among.length === 1) return saveToContacts(person, among[0])
    setOverlay({
      name: 'palette',
      placeholder: t('Save to the contacts of…'),
      commands: placeCommands(among, (place) => void saveToContacts(person, place)),
    })
  }

  async function saveToContacts(person: Person, place: ContactPlace, given?: string) {
    const address = person.address!.toLowerCase()
    const info = people[address]
    const contact = shownContacts.find((c) => c.address === address)
    const name = info?.name || contact?.name || displayName(person)
    const organization = given ?? info?.organization ?? contact?.organization ?? ''
    try {
      await saveIn(place, { name, organization, addresses: [address] })
      saved(place, { name, address, organization })
      afterSaving(address)
    } catch (e) {
      if (!askedAccess(e, place, t('Save {name} to contacts', { name }), () => saveToContacts(person, place, organization))) notify((e as Error).message)
    }
  }

  function askedAccess(e: unknown, place: ContactPlace, title: string, retry: () => void) {
    const error = e as ServerError
    if (!error.access || !('email' in place)) return false
    setOverlay({ name: 'save-contact', account: place, title, error, retry })
    return true
  }

  async function keepCopy(address: string, name: string, account: Account) {
    try {
      await call('POST /api/contacts/copy', { address, accountId: account.id })
      notify(t('Saved a copy of {name} to {account}’s contacts', { name, account: accountName(account) }))
      askAgain()
    } catch (e) {
      if (!askedAccess(e, account, t('Keep a copy of {name} in {account}', { name, account: accountName(account) }), () => void keepCopy(address, name, account))) notify((e as Error).message)
    }
  }

  async function keepApart(address: string, accountIds: string[]) {
    try {
      await call('POST /api/contacts/keep-apart', { address, accountIds })
      askAgain()
    } catch (e) {
      notify((e as Error).message)
    }
  }

  const copyAccounts = (address: string) => (people[address]?.copyTo ?? []).flatMap((id) => (accounts ?? []).filter((a) => a.id === id))

  function savingCommands(person: { name: string; address: string }) {
    const { name, address } = person
    return [
      ...(savable(address).length ? [{ id: 'person-save', short: t('Save to contacts'), long: named('Save {name} to contacts', { name }), run: () => chooseWhereToSave(person) }] : []),
      ...copyAccounts(address).map((a) => ({
        id: `person-copy ${a.id}`,
        short: t('Keep a copy in {account}', { account: accountName(a) }),
        long: named('Keep a copy of {name} in {account}', { name, account: accountName(a) }),
        run: () => void keepCopy(address, name, a),
      })),
      ...(people[address]?.syncedWith.length ? [{ id: 'person-unlink', short: t('Stop syncing'), long: named('Stop syncing {name}', { name }), run: () => void stopSyncing(address, name) }] : []),
      ...(canAddToContact(address) ? [{ id: 'person-add-to', short: t('Add to contact…'), long: named('Add {name} to a contact…', { name }), run: () => addToContact(person) }] : []),
    ]
  }

  return { contactPlaces, importContactFiles, savable, canAddToContact, addToContact, stopSyncing, merged, saveNewContact, chooseWhereToSave, saveToContacts, keepCopy, keepApart, copyAccounts, savingCommands }
}

function importedNotice({ added, known, withoutAddress, failed }: Answer<'POST /api/contacts/import'>, place: string) {
  const also = [
    known && t('{n} already in your contacts', { n: number(known) }),
    withoutAddress && t('{n} without an email address', { n: number(withoutAddress) }),
    failed && t('{n} refused', { n: number(failed) }),
  ].filter(Boolean)
  return tn(added, 'Added {n} contact to {place}', 'Added {n} contacts to {place}', { n: number(added), place }) + (also.length ? ` (${also.join(', ')})` : '')
}
