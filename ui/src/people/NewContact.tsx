import { useState, type FormEvent } from 'react'
import { accountName } from '../../../server/accounts/names.ts'
import { CloseButton, Dialog } from '../components/Dialog'
import { t } from '../i18n'
import { useWork } from '../useWork'
import type { Account } from '../../../server/api/accounts.js'
import type { AddressBook } from '../../../server/api/people.js'
import { providerOf } from '../../../server/mail/providers.ts'

export type NewContactFields = { name: string; address: string; organization: string }

/** Where a new contact can be saved: a Google or Microsoft account's contacts, or a writable CardDAV address book. */
export type ContactPlace = Account | AddressBook

/** Where contacts, or groups, can be kept: the accounts whose provider keeps them, then the address books that can be written to. */
export const placesFor = (accounts: Account[], books: AddressBook[], kept: 'contacts' | 'groups'): ContactPlace[] => [
  ...accounts.filter((a) => providerOf(a)[kept]),
  ...books.filter((b) => b.kind === 'carddav' && b.writable),
]

const placeKey = (place: ContactPlace) => ('email' in place ? `account:${place.id}` : `book:${place.id}`)

/**
 * Sheet to create a contact from a typed name, address and organisation, saved to the chosen place the same way as Save
 * to contacts (server/contacts/save-contact.ts). `start` prefills it from People's find field, as a name or an address.
 */
export function NewContactSheet({ places, start = '', onSave, onManage, onClose }: {
  places: ContactPlace[]
  start?: string
  /** Saves the contact; throws on failure and the sheet shows the message. */
  onSave: (fields: NewContactFields, place: ContactPlace) => Promise<void>
  onManage: () => void
  onClose: () => void
}) {
  const typed = start.trim()
  const [fields, setFields] = useState<NewContactFields>({ name: typed.includes('@') ? '' : typed, address: typed.includes('@') ? typed : '', organization: '' })
  const [where, setWhere] = useState(places[0] ? placeKey(places[0]) : '')
  const { busy, error, setError, run } = useWork()
  const place = places.find((p) => placeKey(p) === where)
  const set = (change: Partial<NewContactFields>) => (setFields((f) => ({ ...f, ...change })), setError(null))

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!place || !fields.address.trim() || busy) return
    run(() => onSave({ name: fields.name.trim(), address: fields.address.trim(), organization: fields.organization.trim() }, place))
  }

  return (
    <Dialog as="form" className="sheet new-contact" label={t('New contact')} onClose={onClose} onSubmit={submit} noValidate>
      <CloseButton onClick={onClose} />
      <h2>{t('New contact')}</h2>
      <label className="stacked">
        <span>{t('Name')}</span>
        <input value={fields.name} onChange={(e) => set({ name: e.target.value })} autoFocus={!fields.name} />
      </label>
      <label className="stacked">
        <span>{t('Address')}</span>
        <input type="email" value={fields.address} onChange={(e) => set({ address: e.target.value })} placeholder="name@example.com" spellCheck={false} autoFocus={Boolean(fields.name)} />
      </label>
      <label className="stacked">
        <span>{t('Organisation')}</span>
        <input value={fields.organization} onChange={(e) => set({ organization: e.target.value })} />
      </label>
      {places.length > 1 && (
        <label className="stacked">
          <span>{t('Save to')}</span>
          <select value={where} onChange={(e) => setWhere(e.target.value)}>
            {places.map((p) => (
              <option key={placeKey(p)} value={placeKey(p)}>
                {'email' in p ? accountName(p) : p.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {!places.length && (
        <p className="muted small">
          {t('Contacts are saved to a Google or Microsoft account, or to a CardDAV address book.')}{' '}
          <button type="button" className="link" onClick={onManage}>
            {t('Add an address book')}
          </button>
        </p>
      )}
      {error && (
        <p className="error small" role="alert">
          {error}
        </p>
      )}
      <div className="sheet-buttons">
        <button type="button" className="ghost" onClick={onClose}>
          {t('Cancel')}
        </button>
        <button type="submit" className="primary" disabled={!place || !fields.address.trim() || busy}>
          {busy && <span className="spinner inline" />}
          {t('Save')} <kbd>↵</kbd>
        </button>
      </div>
    </Dialog>
  )
}
