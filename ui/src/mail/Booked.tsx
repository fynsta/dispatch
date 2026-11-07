import { useState, type ReactNode } from 'react'
import { call } from '../api'
import { EventKindIcon } from '../components/EventKindIcon'
import { MailCard } from '../components/MailCard'
import { locale, t } from '../i18n'
import { mac } from '../platform'
import { Confirm } from '../components/Confirm'
import { clock } from '../times'
import type { Booked, BookedEvent } from '../../../server/api/mail.js'
import type { EventDraft } from '../../../server/api/calendar.js'
import type { TaskMail } from '../../../server/api/tasks.js'

/** The date part of a booking time ('2026-12-09', the date at the airport or hotel) as local noon, so weekday and date are that day's. */
export const dayOf = (time: string) => new Date(`${time.slice(0, 10)}T12:00`)

/** The clock time of a booking time, as shown where it happens; '' when it has only a day. */
export const at = (time?: string) => (time && time.length > 10 ? clock(new Date(time)) : '')

/** A booking's day, e.g. "Fri, 13 Nov". */
export const dayIn = (time: string) => dayOf(time).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' })

/** A booking's full day plus its time if any, for event descriptions: "Wed, 18 Nov 2026 15:00". */
export const whenIn = (time: string) => [dayOf(time).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }), at(time)].filter(Boolean).join(' ')

/** A booking event's description, formatted like the events Gmail creates: paragraphs of lines, skipping empty ones. */
export const said = (...paragraphs: (string | number | false | null | undefined)[][]) =>
  paragraphs
    .map((lines) => lines.filter((l) => l || l === 0).join('\n'))
    .filter(Boolean)
    .join('\n\n')

/** One end of a booking's span (or its single time): a small label over the day or time, with a line beneath. */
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
  /** The place, for Directions. */
  address?: string
  /** Its existing calendar event, for Show in calendar; without one, Add to calendar creates it from `draft`. */
  event?: BookedEvent
  draft?: () => Partial<EventDraft>
  /** Until when Gmail may still add it to the calendar itself (Message's gmailAdds). */
  gmailAdds?: string
  onShowEvent?: (start: string, id: string) => void
  onAddEvents?: (drafts: Partial<EventDraft>[]) => void
}

/**
 * A booking card: `title` and `sub` at the top, `children` in a row below (its days or times and what lies between),
 * `told` for the mail that changed it, and a foot with `details` (such as the booking number), Directions, and Show in
 * calendar (if the event exists) or Add to calendar. A cancelled booking shows the `cancelled` text and no Add to calendar.
 */
export function BookedCard({ kind, label, title, sub, details, children, told, cancelled, address, event, draft, gmailAdds, onShowEvent, onAddEvents }: Actions & { kind: keyof Booked; label: string; title: ReactNode; sub?: ReactNode; details?: ReactNode; children: ReactNode; told?: ReactNode; cancelled?: string }) {
  const shown = event && onShowEvent ? event : null
  const adds = !event && !cancelled && draft && onAddEvents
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
            {adds && <AddToCalendar gmailAdds={gmailAdds} onAdd={() => adds([draft()])} />}
          </span>
        </div>
      )}
    </div>
  )
}

/** A link to the mail that changed a booking or meeting (`label`, e.g. "Cancelled since"); clicking opens that mail. */
const BookedMail = ({ label, mail, onOpen }: { label: string; mail: TaskMail; onOpen: (messageId: string) => void }) => (
  <div className="booked-mail">
    <span>{label}</span>
    <MailCard mail={mail} onOpen={(m) => onOpen(m.messageId)} />
  </div>
)

/** Links to the earlier mail a booking or meeting changed from (`before`), and the later mail that changed or cancelled it (`since`). */
export const ChangedMail = ({ before = [], since = [], onOpen }: { before?: TaskMail[]; since?: { mail: TaskMail; cancelled?: boolean }[]; onOpen: (messageId: string) => void }) => (
  <>
    {before.map((mail) => (
      <BookedMail key={mail.messageId} label={t('Changed from')} mail={mail} onOpen={onOpen} />
    ))}
    {since.map(({ mail, cancelled }) => (
      <BookedMail key={mail.messageId} label={cancelled ? t('Cancelled since') : t('Changed since')} mail={mail} onOpen={onOpen} />
    ))}
  </>
)

/**
 * A value other mail changed: `was` struck through, unless it is empty, then `now` marked; only `now` where nothing
 * changed (`was` undefined or the same).
 */
export function Changed({ was, now }: { was?: string; now: string }) {
  if (was === undefined || was === now) return <>{now}</>
  return (
    <>
      {was && <s className="booked-was">{was}</s>} <span className="booked-now">{now}</span>
    </>
  )
}

/** The text on the line between a booking's two ends: "1 night", "3 h 16". */
export const Between = ({ children }: { children?: ReactNode }) => <span className="booked-between">{children}</span>

/** Add to calendar; asks for confirmation while Gmail may still add the event itself (`gmailAdds`), since it could be duplicated. */
export function AddToCalendar({ gmailAdds, onAdd }: { gmailAdds?: string; onAdd: () => void }) {
  const [asking, setAsking] = useState(false)
  return (
    <>
      <button type="button" className="ghost" onClick={() => (gmailAdds && Date.parse(gmailAdds) > Date.now() ? setAsking(true) : onAdd())}>
        {t('Add to calendar')}
      </button>
      {asking && <Confirm title={t('Gmail usually adds this itself')} detail={t('It does within a few minutes of the mail coming. Adding it now may add it twice.')} confirm={t('Add anyway')} cancel={t('Cancel')} onConfirm={onAdd} onClose={() => setAsking(false)} />}
    </>
  )
}
