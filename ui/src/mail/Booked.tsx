import { useEffect, useState, type ReactNode } from 'react'
import { MapsButton } from '../components/MapsButton'
import { useCalled } from '../useCalled'
import { EventKindIcon } from '../components/EventKindIcon'
import { MailCard } from '../components/MailCard'
import { t, tx } from '../i18n'
import { Confirm } from '../components/Confirm'
import { clock, dayText } from '../times'
import type { Booked, BookedEvent, Message, Summary } from '../../../server/api/mail.js'
import type { EventDraft } from '../../../server/api/calendar.js'
import type { TaskMail } from '../../../server/api/tasks.js'

/** The bookings of one kind in a message; refetched when the calendars change (`version`) while one has no event yet, since Gmail adds events shortly after the mail arrives. */
export function useBooked<K extends keyof Booked>(kind: K, message: Message, summary: Summary, version: number) {
  const [booked, setBooked] = useState<Booked[K]>((message[kind] ?? []) as Booked[K])
  useEffect(() => setBooked((message[kind] ?? []) as Booked[K]), [message])
  const waiting = booked.some((b) => !b.event)
  useCalled('GET /api/bookings', version && waiting ? [{ account: summary.accountId, folder: summary.folder, uid: String(summary.uid) }] : null, [version], (found) => found[kind]?.length && setBooked(found[kind]))
  return booked
}

/** The date part of a booking time ('2026-12-09', the date at the airport or hotel) as local noon, so weekday and date are that day's. */
export const dayOf = (time: string) => new Date(`${time.slice(0, 10)}T12:00`)

/** The clock time of a booking time, as shown where it happens; '' when it has only a day. */
export const at = (time?: string) => (time && time.length > 10 ? clock(new Date(time)) : '')

/** A booking's day, as "Tomorrow" or "Fri, 13 Nov". */
export const dayIn = (time: string) => dayText(dayOf(time))

/** Details joined with " · ", skipping empty ones. */
export const detailLine = (...details: (ReactNode | false | undefined | '')[]) => details.filter(Boolean).flatMap((d, k) => (k ? [' · ', d] : [d]))

/** "Booking ABC123", the code in bold; nothing without one. */
export const bookingCode = (reference?: string) => reference && tx('Booking {codes}', { codes: <b key="codes">{reference}</b> })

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
      <BookedFoot details={details} address={address} event={event} gmailAdds={gmailAdds} onShowEvent={onShowEvent} onAdd={adds ? () => adds([draft()]) : undefined} />
    </div>
  )
}

/** A booking card's foot: `details` (such as the booking number), Directions, and Show in calendar or Add to calendar; nothing when it has none of these. */
export function BookedFoot({ details, address, event, gmailAdds, onShowEvent, onAdd }: Pick<Actions, 'address' | 'event' | 'gmailAdds' | 'onShowEvent'> & { details?: ReactNode; onAdd?: () => void }) {
  const shown = event && onShowEvent ? event : null
  if (!details && !address && !shown && !onAdd) return null
  return (
    <div className="booked-foot">
      <span>{details}</span>
      <span className="booked-actions">
        {address && (
          <MapsButton className="ghost" place={address}>
            {t('Directions')}
          </MapsButton>
        )}
        {shown && (
          <button className="ghost" onClick={() => onShowEvent!(shown.start, shown.id)}>
            {t('Show in calendar')}
          </button>
        )}
        {onAdd && <AddToCalendar gmailAdds={gmailAdds} onAdd={onAdd} />}
      </span>
    </div>
  )
}

/** What a card of the bookings in a message is given. */
export type BookedCardProps = {
  message: Message
  summary: Summary
  version: number
  onShowEvent?: (start: string, id: string) => void
  onAddEvents?: (drafts: Partial<EventDraft>[]) => void
  onOpenMail?: (messageId: string) => void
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
