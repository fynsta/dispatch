import { useState, type ReactNode } from 'react'
import { call, type Booked, type BookedEvent, type EventDraft, type TaskMail } from '../api'
import { EventKindIcon } from '../components/EventKindIcon'
import { MailCard } from '../components/MailCard'
import { locale, t } from '../i18n'
import { mac } from '../platform'
import { Confirm } from '../components/Confirm'
import { clock } from '../times'

/** A day by the clock of the place it is at, an airport or a hotel, '2026-12-09', in local time so its weekday and date are that day's. */
export const dayOf = (time: string) => new Date(`${time.slice(0, 10)}T12:00`)

/** A time of a booking's, as the clock where it happens says it; '' for a day without one. */
export const at = (time?: string) => (time && time.length > 10 ? clock(new Date(time)) : '')

/** A booking's day, as "Fri, 13 Nov". */
export const dayIn = (time: string) => dayOf(time).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' })

/** A booking's day in full, with its time where it has one, for what its event says: "Wed, 18 Nov 2026 15:00". */
export const whenIn = (time: string) => [dayOf(time).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }), at(time)].filter(Boolean).join(' ')

/** What a booking's event says, as Google writes it in the events Gmail makes: a paragraph of lines each, those given. */
export const said = (...paragraphs: (string | number | false | null | undefined)[][]) =>
  paragraphs
    .map((lines) => lines.filter((l) => l || l === 0).join('\n'))
    .filter(Boolean)
    .join('\n\n')

/** One end of what a booking spans, or the one time it has: a small label over the day or time, and a line under them. */
export function End({ label, main, sub, out }: { label?: string; main: string; sub?: string; out?: boolean }) {
  return (
    <span className={out ? 'booked-end booked-out' : 'booked-end'}>
      <span className="booked-label">{label}</span>
      <span className="booked-main">{main}</span>
      <span className="booked-sub">{sub}</span>
    </span>
  )
}

type Actions = {
  /** Where it is, for Directions. */
  address?: string
  /** Its event in the user's calendars, for Show in calendar; else the event Add to calendar makes of it. */
  event?: BookedEvent
  draft?: () => Partial<EventDraft>
  /** Until when Gmail may still put it in the calendar itself (Message's gmailAdds). */
  gmailAdds?: string
  onShowEvent?: (start: string, id: string) => void
  onAddEvent?: (draft: Partial<EventDraft>) => void
}

/**
 * A booking, as a card shows each: what it is and where at the top (`title`, `sub`), `children` in a row under them (its
 * days or times, with what is between them), the mail that says what became of it (`told`), and at the foot its details,
 * as its booking's number, with Directions, and Show in calendar where Gmail put it there or else Add to calendar. One
 * called off says so (`cancelled`, in words) and offers no Add to calendar.
 */
export function BookedCard({ kind, label, title, sub, details, children, told, cancelled, address, event, draft, gmailAdds, onShowEvent, onAddEvent }: Actions & { kind: keyof Booked; label: string; title: ReactNode; sub?: ReactNode; details?: ReactNode; children: ReactNode; told?: ReactNode; cancelled?: string }) {
  const shown = event && onShowEvent ? event : null
  const adds = !event && !cancelled && draft && onAddEvent
  return (
    <div className={cancelled ? 'booked booked-cancelled' : 'booked'} aria-label={cancelled ? `${label}, ${cancelled}` : label}>
      <div className="booked-head">
        <b>
          <EventKindIcon kind={kind} size={15} className="booked-icon" />
          {title}
        </b>
        {cancelled && <span className="booked-status">{cancelled}</span>}
        {sub && <span>{sub}</span>}
      </div>
      <div className="booked-row">{children}</div>
      {told}
      {(details || address || shown || adds) && (
        <div className="booked-foot">
          <span>{details}</span>
          <span className="booked-actions">
            {address && (
              <button type="button" className="ghost" title={mac ? t('Show in Maps') : t('Show on Google Maps')} onClick={() => call('POST /api/maps', { place: address }).catch(() => {})}>
                {t('Directions')}
              </button>
            )}
            {shown && (
              <button className="ghost" onClick={() => onShowEvent!(shown.start, shown.id)}>
                {t('Show in calendar')}
              </button>
            )}
            {adds && <AddToCalendar gmailAdds={gmailAdds} onAdd={() => adds(draft())} />}
          </span>
        </div>
      )}
    </div>
  )
}

/** The mail that says what became of a booking, under what it says of it (`label`, "Cancelled since"), which opens it. */
export const BookedMail = ({ label, mail, onOpen }: { label: string; mail: TaskMail; onOpen: (messageId: string) => void }) => (
  <div className="booked-mail">
    <span>{label}</span>
    <MailCard mail={mail} onOpen={(m) => onOpen(m.messageId)} />
  </div>
)

/** What is between a booking's ends, on a line from one to the other: "1 night", "3 h 16". */
export const Between = ({ children }: { children?: ReactNode }) => <span className="booked-between">{children}</span>

/**
 * Add to calendar, which asks first while Gmail may still put it in the calendar itself (`gmailAdds`), as adding it then
 * may add it twice.
 */
export function AddToCalendar({ label = t('Add to calendar'), gmailAdds, onAdd }: { label?: string; gmailAdds?: string; onAdd: () => void }) {
  const [asking, setAsking] = useState(false)
  return (
    <>
      <button type="button" className="ghost" onClick={() => (gmailAdds && Date.parse(gmailAdds) > Date.now() ? setAsking(true) : onAdd())}>
        {label}
      </button>
      {asking && <Confirm title={t('Gmail usually adds this itself')} detail={t('It does within a few minutes of the mail coming. Adding it now may add it twice.')} confirm={t('Add anyway')} cancel={t('Cancel')} onConfirm={onAdd} onClose={() => setAsking(false)} />}
    </>
  )
}
