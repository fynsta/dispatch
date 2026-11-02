import { Bookmark, Hash, Plus, RefreshCw } from 'lucide-react'
import type { CSSProperties } from 'react'
import { msOf, whenOf, type Occurrence } from '../calendar/calendar'
import type { CalendarInfo, ContactGroup, PersonInfo } from '../api'
import { locale, t } from '../i18n'

/** What People's panel adds above the conversations compared with the reader's person panel: meetings (upcoming and past) and a card to save the person if unsaved. */
export function PersonInPeople({ info, calendars, onEvent, onSave }: {
  info: PersonInfo
  calendars: CalendarInfo[]
  onEvent: (event: Occurrence) => void
  /** Save to contacts; set only when the person is unsaved and can be saved. */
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

/** Foot of the People panel: the groups the person is in (with Add to group where groups are supported) and where their contact is stored and synced. */
export function PersonFoot({ info, groups, onGroup, onAddToGroup, onStopSyncing }: {
  info: PersonInfo
  groups: ContactGroup[]
  onGroup: (group: ContactGroup) => void
  onAddToGroup?: () => void
  /** Stops syncing the contact's copies across accounts. */
  onStopSyncing?: () => void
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
      {info.savedIn && <SavedIn info={info} onStopSyncing={onStopSyncing} />}
    </>
  )
}

/** One line listing every account and address book holding a synced copy of the contact, all treated as equals; Stop syncing appears when there are several. */
function SavedIn({ info, onStopSyncing }: { info: PersonInfo; onStopSyncing?: () => void }) {
  const places = [info.savedIn as string, ...info.syncedWith]
  const synced = places.length > 1
  const Icon = synced ? RefreshCw : Bookmark
  return (
    <p className="person-saved-in muted small">
      <Icon size={12} />
      <span>
        {t('Saved in {place}', { place: new Intl.ListFormat(locale(), { type: 'conjunction' }).format(places) })}
        {synced && onStopSyncing && (
          <button className="link" onClick={onStopSyncing}>
            {t('Stop syncing')}
          </button>
        )}
      </span>
    </p>
  )
}
