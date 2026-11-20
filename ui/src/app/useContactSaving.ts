import type { Dispatch, SetStateAction } from 'react'
import { call } from '../api'
import { ACCOUNT_KINDS, accountName } from '../../../server/accounts/names.ts'
import { displayName } from '../../../server/text/addresses.ts'
import { t } from '../i18n'
import type { ContactPlace, NewContactFields } from '../people/NewContact'
import { useData } from './data'
import { useScreen } from './screen'
import type { usePeopleList } from './usePeopleList'
import type { Account } from '../../../server/api/accounts.js'
import type { AddressBook, PersonInfo } from '../../../server/api/people.js'
import type { Person } from '../../../server/api/mail.js'
import { providerOf } from '../../../server/mail/providers.ts'

/**
 * Saving people as contacts: where someone can be saved, Save to contacts and the new-contact sheet, adding an address
 * to a contact, and a saved contact's copies in other accounts. `people` is what the panel knows of each address;
 * `contactsChanged` and `askAgain` have People and the panel fetch what they show again, and `afterSaving` follows
 * Save to contacts.
 */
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

  /** Whether someone is saved as a contact; undefined while unknown. */
  const isSaved = (address: string) => people[address]?.saved ?? shownContacts.find((c) => c.address === address || c.addresses?.includes(address))?.saved

  /** Everywhere a contact can be saved: Google and Microsoft accounts, and writable CardDAV address books. */
  const contactPlaces = (): ContactPlace[] => [...(accounts ?? []).filter((a) => providerOf(a).contacts), ...addressBooks.filter((b) => b.kind === 'carddav' && b.writable)]

  /** Places Save to contacts can add someone to (see `contactPlaces`); none when they are already saved or are a mailing list or automated sender. */
  function savable(address: string): ContactPlace[] {
    if (isSaved(address) !== false || people[address]?.bulk) return []
    return contactPlaces()
  }

  /** Whether Add to contact… can be offered: the address is no contact's, and there are contacts to add it to. */
  const canAddToContact = (address: string) => isSaved(address) === false && Boolean(contacts?.some((c) => c.saved))

  /** Add to contact…: adds an address no contact has as another address of a saved contact chosen in the palette. */
  function addToContact(person: Person) {
    const address = person.address!.toLowerCase()
    const saved = (contacts ?? []).filter((c) => c.saved && c.address !== address)
    setOverlay({
      name: 'palette',
      placeholder: t('Add {address} to…', { address }),
      commands: saved.map((c) => ({
        id: `add-to ${c.address}`,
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
      return askAccess(place, t('Save {name} to contacts', { name: name || address }), error, () => saveToContacts({ name, address }, place, organization))
    }
    setOverlay(null)
    saved(place, { name, address, organization }, true)
  }

  /** Marks someone saved in People and the panel and notifies. A new contact (`added`) is also listed in People, unfiltered, and selected. */
  function saved(place: ContactPlace, { name, address, organization }: NewContactFields, added = false) {
    setPeople((known) => (known[address] ? { ...known, [address]: { ...known[address], saved: true } } : known))
    list.listSaved({ name, address, organization }, added)
    const shown = name || address
    notify('email' in place ? t('Saved {name} to {account}’s contacts', { name: shown, account: accountName(place) }) : t('Saved {name} to {book}', { name: shown, book: place.name }))
  }

  /** Saves someone, first asking where when there is more than one place; the accounts their mail is in come first. */
  function chooseWhereToSave(person: Person) {
    const address = person.address!.toLowerCase()
    const mailIn = people[address]?.mailIn ?? []
    const rank = (place: ContactPlace) => ('email' in place && mailIn.includes(place.id) ? mailIn.indexOf(place.id) : mailIn.length)
    const among = savable(address).toSorted((a, b) => rank(a) - rank(b))
    if (among.length === 1) return saveToContacts(person, among[0])
    setOverlay({
      name: 'palette',
      placeholder: t('Save to the contacts of…'),
      commands: among.map((place) =>
        'email' in place
          ? { id: `save:${place.id}`, label: accountName(place), group: place.label ? place.email : ACCOUNT_KINDS[place.kind], run: () => saveToContacts(person, place) }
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
      afterSaving(address)
    } catch (e) {
      const error = e as Error & { access?: string }
      if (error.access && 'email' in place) askAccess(place, t('Save {name} to contacts', { name }), error, () => saveToContacts(person, place, organization))
      else notify(error.message)
    }
  }

  /** Asks the account to allow writing its contacts, then does `retry`. */
  const askAccess = (account: Account, title: string, error: Error, retry: () => void) => setOverlay({ name: 'save-contact', account, title, error: error.message, retry })

  /** Keeps a copy of someone's saved contact in an account their mail comes to, kept in sync with it. */
  async function keepCopy(address: string, name: string, account: Account) {
    try {
      await call('POST /api/contacts/copy', { address, accountId: account.id })
      notify(t('Saved a copy of {name} to {account}’s contacts', { name, account: accountName(account) }))
      askAgain()
    } catch (e) {
      const error = e as Error & { access?: string }
      if (error.access) askAccess(account, t('Keep a copy of {name} in {account}', { name, account: accountName(account) }), error, () => void keepCopy(address, name, account))
      else notify(error.message)
    }
  }

  /** Stops offering copies of someone's contact to the accounts. */
  async function keepApart(address: string, accountIds: string[]) {
    try {
      await call('POST /api/contacts/keep-apart', { address, accountIds })
      askAgain()
    } catch (e) {
      notify((e as Error).message)
    }
  }

  /** The accounts offered a copy of someone's saved contact (`copyTo`). */
  const copyAccounts = (address: string) => (people[address]?.copyTo ?? []).flatMap((id) => (accounts ?? []).filter((a) => a.id === id))

  return { contactPlaces, savable, canAddToContact, addToContact, stopSyncing, merged, saveNewContact, chooseWhereToSave, saveToContacts, keepCopy, keepApart, copyAccounts }
}
