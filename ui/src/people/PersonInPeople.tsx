import { Bookmark, Hash, Plus } from 'lucide-react'
import type { CSSProperties } from 'react'
import { msOf, whenOf, type Occurrence } from '../calendar/calendar'
import type { CalendarInfo, ContactGroup, PersonInfo } from '../api'
import { locale, t } from '../i18n'

/**
 * What People's panel shows of someone above their conversations besides what the reader's does: their meetings in the
 * calendars, those coming and those past, and a card to save them where they aren't saved.
 */
export function PersonInPeople({ info, calendars, onEvent, onSave }: {
  info: PersonInfo
  calendars: CalendarInfo[]
  onEvent: (event: Occurrence) => void
  /** Save to contacts, where they aren't saved and can be. */
  onSave?: () => void
}) {
  const first = info.name.split(/\s+/)[0] || info.address
  const colorOf = (id: string) => calendars.find((c) => c.id === id)?.color ?? 'var(--accent)'
  const now = new Date()
  const dayOf = (o: Occurrence) => {
    const start = new Date(msOf(o.start))
    return new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'short', year: start.getFullYear() === now.getFullYear() ? undefined : 'numeric' }).format(start)
  }
  const meeting = (o: Occurrence, past = false) => (
    <button key={o.id} className={past ? 'entry person-event person-event-past' : 'entry person-event'} style={{ '--event': colorOf(o.calendar) } as CSSProperties} onClick={() => onEvent(o)}>
      <span className="title">
        <span>{o.summary || t('Untitled event')}</span>
      </span>
      <span className="gist">{`${dayOf(o)} · ${whenOf(o)}`}</span>
    </button>
  )
  const { coming, past } = info.meetings
  return (
    <>
      {coming.length + past.length > 0 && (
        <section className="person-meetings">
          <h3>{t('Meetings')}</h3>
          {coming.map((o) => meeting(o))}
          {past.length > 0 && coming.length > 0 && <h4>{t('Past')}</h4>}
          {past.map((o) => meeting(o, true))}
        </section>
      )}
      {!info.savedIn && onSave && !info.saved && (
        <div className="person-unsaved">
          <span>{t('{name} isn’t among your contacts.', { name: first })}</span>
          <button onClick={onSave}>
            <Bookmark size={14} /> {t('Save')}
          </button>
        </div>
      )}
    </>
  )
}

/**
 * The foot of People's panel: the contact groups someone is in, with Add to group where groups can be kept, and where
 * their contact is kept.
 */
export function PersonFoot({ info, groups, onGroup, onAddToGroup }: {
  info: PersonInfo
  groups: ContactGroup[]
  onGroup: (group: ContactGroup) => void
  onAddToGroup?: () => void
}) {
  return (
    <>
      {(groups.length > 0 || (info.saved && onAddToGroup)) && (
        <section className="person-groups">
          <h3>{t('Groups')}</h3>
          <div className="person-chips">
            {groups.map((g) => (
              <button key={g.id} className="person-chip" title={g.where} onClick={() => onGroup(g)}>
                <Hash size={13} /> {g.name}
              </button>
            ))}
            {onAddToGroup && (
              <button className="person-chip person-chip-add" onClick={onAddToGroup}>
                <Plus size={13} /> {t('Add to group')}
              </button>
            )}
          </div>
        </section>
      )}
      {info.savedIn && (
        <p className="person-saved-in muted small">
          <Bookmark size={12} /> {t('Saved in {place}', { place: info.savedIn })}
        </p>
      )}
    </>
  )
}
