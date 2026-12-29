import { useState } from 'react'
import { accountName } from '../../../server/accounts/names.ts'
import { CloseButton, Dialog } from '../components/Dialog'
import { Select } from '../components/Select'
import { ContactForm, type ContactFields } from './ContactForm'
import { t } from '../i18n'
import type { Account } from '../../../server/api/accounts.ts'
import type { AddressBook } from '../../../server/api/people.ts'
import { providerOf } from '../../../server/mail/providers.ts'

export type ContactPlace = Account | AddressBook

export const placesFor = (accounts: Account[], books: AddressBook[], kept: 'contacts' | 'groups'): ContactPlace[] => [
  ...accounts.filter((a) => providerOf(a)[kept]),
  ...books.filter((b) => b.kind === 'carddav' && b.writable),
]

const placeKey = (place: ContactPlace) => ('email' in place ? `account:${place.id}` : `book:${place.id}`)

export function NewContactSheet({ places, onSave, onManage, onClose }: {
  places: ContactPlace[]
  onSave: (fields: ContactFields, place: ContactPlace) => Promise<void>
  onManage: () => void
  onClose: () => void
}) {
  const [where, setWhere] = useState(places[0] ? placeKey(places[0]) : '')
  const place = places.find((p) => placeKey(p) === where)

  return (
    <Dialog className="sheet new-contact" label={t('New contact')} onClose={onClose}>
      <CloseButton onClick={onClose} />
      <ContactForm title={t('New contact')} account={place && 'email' in place ? place : undefined} onSave={place && ((fields) => onSave(fields, place))} onCancel={onClose}>
        {places.length > 1 && (
          <label className="stacked">
            <span>{t('Save to')}</span>
            <Select value={where} onChange={(e) => setWhere(e.target.value)}>
              {places.map((p) => (
                <option key={placeKey(p)} value={placeKey(p)}>
                  {'email' in p ? accountName(p) : p.name}
                </option>
              ))}
            </Select>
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
      </ContactForm>
    </Dialog>
  )
}
