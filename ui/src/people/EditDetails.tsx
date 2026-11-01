import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import {
  birthdayFrom,
  birthdayParts,
  cleanDetails,
  detailsRefusal,
  KIND_NAMES,
  PHONE_KINDS,
  PLACE_KINDS,
  type ContactDetails,
  type Phone,
  type Place,
} from '../../../server/contacts/details.ts'
import { locale, t } from '../i18n'

/** Edit contact's details as typed: the birthday in its parts, the year left empty where it isn't known. */
export type DetailsDraft = Omit<ContactDetails, 'birthday'> & { birthday: { day: string; month: string; year: string } }

export const draftOf = (details: ContactDetails | null): DetailsDraft => {
  const parts = details?.birthday ? birthdayParts(details.birthday) : null
  return {
    phones: details?.phones ?? [],
    places: details?.places ?? [],
    websites: details?.websites ?? [],
    notes: details?.notes ?? '',
    birthday: { day: parts ? String(parts.day) : '', month: parts ? String(parts.month) : '', year: parts?.year ? String(parts.year) : '' },
  }
}

/** The details a draft makes, or why the server would refuse them, said; checked by the server's own rules. */
export function detailsOf(draft: DetailsDraft): { details: ContactDetails } | { refusal: string } {
  const { day, month, year } = draft.birthday
  const given = Boolean(day.trim() || month || year.trim())
  const birthday = given ? birthdayFrom({ day: Number(day), month: Number(month), year: year.trim() ? Number(year) : null }) : null
  if (given && (!birthday || (year.trim() && !/^\d{4}$/.test(year.trim())))) return { refusal: t('That birthday isn’t a day of the year.') }
  const typed = { ...draft, birthday }
  const refusal = detailsRefusal(typed)
  return refusal ? { refusal: t(refusal.text, refusal.values) } : { details: cleanDetails(typed) }
}

const blankPlace = (): Place => ({ kind: 'home', street: '', city: '', region: '', postalCode: '', country: '' })

/** The fields of what a contact holds besides, in Edit contact: phone numbers, postal addresses, birthday, websites, note. */
export function EditDetails({ draft, onChange }: { draft: DetailsDraft; onChange: (draft: DetailsDraft) => void }) {
  // The line just added, which takes the focus.
  const [added, setAdded] = useState<string | null>(null)
  const set = (change: Partial<DetailsDraft>) => onChange({ ...draft, ...change })
  const at = <T,>(list: T[], i: number, value: T) => list.map((v, j) => (j === i ? value : v))
  const months = Array.from({ length: 12 }, (_, i) => new Date(2000, i, 1).toLocaleDateString(locale(), { month: 'long' }))
  const remove = (label: string, onClick: () => void) => (
    <button type="button" className="icon small" title={t('Remove')} aria-label={label} onClick={onClick}>
      <X size={13} />
    </button>
  )
  const add = (label: string, onClick: () => void) => (
    <button type="button" className="ghost contact-details-add" onClick={onClick}>
      <Plus size={14} /> {label}
    </button>
  )

  return (
    <>
      <div className="stacked">
        <span>{t('Phone numbers')}</span>
        {draft.phones.map((p, i) => (
          <div key={i} className="contact-details-row">
            <select aria-label={t('Kind')} value={p.kind} onChange={(e) => set({ phones: at(draft.phones, i, { ...p, kind: e.target.value as Phone['kind'] }) })}>
              {PHONE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(KIND_NAMES[k])}
                </option>
              ))}
            </select>
            <input type="tel" value={p.value} aria-label={t('Phone number')} autoFocus={added === `phone ${i}`} onChange={(e) => set({ phones: at(draft.phones, i, { ...p, value: e.target.value }) })} />
            {remove(t('Remove this number'), () => set({ phones: draft.phones.filter((_, j) => j !== i) }))}
          </div>
        ))}
        {add(t('Add a number'), () => (setAdded(`phone ${draft.phones.length}`), set({ phones: [...draft.phones, { kind: draft.phones.length ? 'home' : 'mobile', value: '' }] })))}
      </div>

      <div className="stacked">
        <span>{t('Postal addresses')}</span>
        {draft.places.map((p, i) => {
          const change = (field: Partial<Place>) => set({ places: at(draft.places, i, { ...p, ...field }) })
          return (
            <div key={i} className="contact-details-place">
              <div className="contact-details-row">
                <select aria-label={t('Kind')} value={p.kind} onChange={(e) => change({ kind: e.target.value as Place['kind'] })}>
                  {PLACE_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {t(KIND_NAMES[k])}
                    </option>
                  ))}
                </select>
                <span className="contact-details-gap" />
                {remove(t('Remove this postal address'), () => set({ places: draft.places.filter((_, j) => j !== i) }))}
              </div>
              <textarea rows={2} value={p.street} placeholder={t('Street')} aria-label={t('Street')} autoFocus={added === `place ${i}`} onChange={(e) => change({ street: e.target.value })} />
              <div className="contact-details-row">
                <input className="contact-details-short" value={p.postalCode} placeholder={t('Postal code')} aria-label={t('Postal code')} onChange={(e) => change({ postalCode: e.target.value })} />
                <input value={p.city} placeholder={t('City')} aria-label={t('City')} onChange={(e) => change({ city: e.target.value })} />
              </div>
              <div className="contact-details-row">
                <input value={p.region} placeholder={t('Region')} aria-label={t('Region')} onChange={(e) => change({ region: e.target.value })} />
                <input value={p.country} placeholder={t('Country')} aria-label={t('Country')} onChange={(e) => change({ country: e.target.value })} />
              </div>
            </div>
          )
        })}
        {add(t('Add a postal address'), () => (setAdded(`place ${draft.places.length}`), set({ places: [...draft.places, blankPlace()] })))}
      </div>

      <div className="stacked">
        <span>{t('Birthday')}</span>
        <div className="contact-details-row">
          <input
            className="contact-details-short"
            inputMode="numeric"
            value={draft.birthday.day}
            placeholder={t('Day')}
            aria-label={t('Day')}
            onChange={(e) => set({ birthday: { ...draft.birthday, day: e.target.value.replace(/\D/g, '').slice(0, 2) } })}
          />
          <select aria-label={t('Month')} value={draft.birthday.month} onChange={(e) => set({ birthday: { ...draft.birthday, month: e.target.value } })}>
            <option value="">{t('Month')}</option>
            {months.map((name, i) => (
              <option key={name} value={String(i + 1)}>
                {name}
              </option>
            ))}
          </select>
          <input
            className="contact-details-short"
            inputMode="numeric"
            value={draft.birthday.year}
            placeholder={t('Year')}
            aria-label={t('Year, if known')}
            onChange={(e) => set({ birthday: { ...draft.birthday, year: e.target.value.replace(/\D/g, '').slice(0, 4) } })}
          />
          {(draft.birthday.day || draft.birthday.month || draft.birthday.year) && remove(t('Remove the birthday'), () => set({ birthday: { day: '', month: '', year: '' } }))}
        </div>
      </div>

      <div className="stacked">
        <span>{t('Websites')}</span>
        {draft.websites.map((w, i) => (
          <div key={i} className="contact-details-row">
            <input type="url" value={w} aria-label={t('Website')} spellCheck={false} autoFocus={added === `site ${i}`} onChange={(e) => set({ websites: at(draft.websites, i, e.target.value) })} />
            {remove(t('Remove this website'), () => set({ websites: draft.websites.filter((_, j) => j !== i) }))}
          </div>
        ))}
        {add(t('Add a website'), () => (setAdded(`site ${draft.websites.length}`), set({ websites: [...draft.websites, ''] })))}
      </div>

      <label className="stacked">
        <span>{t('Note')}</span>
        <textarea rows={3} value={draft.notes} onChange={(e) => set({ notes: e.target.value })} />
      </label>
    </>
  )
}
