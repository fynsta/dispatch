import { Cake, Globe, MapPin, NotebookText, Phone } from 'lucide-react'
import { birthdayParts, KIND_NAMES, nextBirthday, placeLines, placeText, siteLink, type ContactDetails } from '../../../server/contacts/details.js'
import { call } from '../api'
import { locale, t, tn } from '../i18n'
import { mac } from '../platform'

/**
 * What a saved contact holds besides, as lines of the person panel's facts: phone numbers, each copied by a click; postal
 * addresses, each shown in Maps; their birthday and how soon it is; websites; and their note.
 */
export function ContactFacts({ details, onCopy }: { details: ContactDetails; onCopy: (text: string) => void }) {
  return (
    <>
      {details.phones.length > 0 && (
        <div>
          <dt aria-label={t('Phone')}>
            <Phone size={15} />
          </dt>
          <dd className="person-lines">
            {details.phones.map((p, i) => (
              <button key={i} title={t('Copy number')} onClick={() => onCopy(p.value)}>
                <span>{p.value}</span>
                <span className="muted small">{t(KIND_NAMES[p.kind])}</span>
              </button>
            ))}
          </dd>
        </div>
      )}
      {details.places.length > 0 && (
        <div>
          <dt aria-label={t('Postal address')}>
            <MapPin size={15} />
          </dt>
          <dd className="person-lines">
            {details.places.map((p, i) => (
              <button key={i} title={mac ? t('Show in Maps') : t('Show on Google Maps')} onClick={() => call('POST /api/maps', { place: placeText(p) }).catch(() => {})}>
                <span className="person-place">{placeLines(p).join('\n')}</span>
                <span className="muted small">{t(KIND_NAMES[p.kind])}</span>
              </button>
            ))}
          </dd>
        </div>
      )}
      {details.birthday && <Birthday birthday={details.birthday} />}
      {details.websites.length > 0 && (
        <div>
          <dt aria-label={t('Website')}>
            <Globe size={15} />
          </dt>
          <dd className="person-sites">
            {details.websites.map((w) => (
              <a key={w} href={siteLink(w)} target="_blank" rel="noreferrer">
                {w.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '')}
              </a>
            ))}
          </dd>
        </div>
      )}
      {details.notes && (
        <div>
          <dt aria-label={t('Note')}>
            <NotebookText size={15} />
          </dt>
          <dd className="person-note">{details.notes}</dd>
        </div>
      )}
    </>
  )
}

/** Their birthday, the year where it is known, and when the next is while it is a month away or less. */
function Birthday({ birthday }: { birthday: string }) {
  const { year, month, day } = birthdayParts(birthday)
  const date = new Date(year ?? 2000, month - 1, day).toLocaleDateString(locale(), { day: 'numeric', month: 'long', ...(year && { year: 'numeric' }) })
  const next = nextBirthday(birthday)
  const age = next.turns
  const soon =
    next.days === 0
      ? age
        ? t('Turns {n} today', { n: age })
        : t('Their birthday is today')
      : next.days <= 31
        ? age
          ? tn(next.days, 'Turns {age} tomorrow', 'Turns {age} in {n} days', { age })
          : tn(next.days, 'Their birthday is tomorrow', 'Their birthday is in {n} days')
        : null
  return (
    <div>
      <dt aria-label={t('Birthday')}>
        <Cake size={15} />
      </dt>
      <dd>
        <div>{date}</div>
        {soon ? <div className={next.days <= 1 ? 'person-birthday-soon small' : 'muted small'}>{soon}</div> : age && <div className="muted small">{tn(age - 1, '{n} year old', '{n} years old')}</div>}
      </dd>
    </div>
  )
}
