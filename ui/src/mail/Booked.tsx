import { useEffect, useState, type ReactNode } from 'react'
import { Clock } from 'lucide-react'
import { MapsButton } from '../components/MapsButton'
import { useCalled } from '../useCalled'
import { messageAsked } from '../api'
import { EventKindIcon } from '../components/EventKindIcon'
import { ToldBy } from '../components/ToldBy'
import { t, tx } from '../i18n'
import { Confirm } from '../components/Confirm'
import { lengthText } from '../times'
import type { Booked, BookedEvent } from '../../../server/api/bookings.ts'
import type { Message, Summary } from '../../../server/api/mail.ts'
import type { EventDraft } from '../../../server/api/calendar.ts'
import type { TaskMail } from '../../../server/api/tasks.ts'

export type BookedCardProps = {
  message: Message
  summary: Summary
  version: number
  onShowEvent?: (event: BookedEvent) => void
  onAddEvents?: (drafts: Partial<EventDraft>[]) => void
  onOpenMail?: (messageId: string) => void
}

type BookedActions = Pick<BookedCardProps, 'onShowEvent' | 'onAddEvents'> & {
  address?: string
  event?: BookedEvent
  draft?: () => Partial<EventDraft>
  gmailAdds?: string
}

export function useBooked<K extends keyof Booked>(kind: K, message: Message, summary: Summary, version: number) {
  const [booked, setBooked] = useState<Booked[K]>((message[kind] ?? []) as Booked[K])
  const [versionRead, setVersionRead] = useState(version)
  useEffect(() => void (setBooked((message[kind] ?? []) as Booked[K]), setVersionRead(version)), [message])
  const stale = booked.some((b) => !b.event) || version !== versionRead
  useCalled('GET /api/bookings', version && stale ? [messageAsked(summary)] : null, [version], (found) => found[kind]?.length && setBooked(found[kind]))
  return booked
}

export const detailLine = (...details: (ReactNode | false | undefined | '')[]) => details.filter(Boolean).flatMap((d, k) => (k ? [' · ', d] : [d]))

export const bookingCode = (reference?: string) => reference && tx('Booking {codes}', { codes: <b key="codes">{reference}</b> })

export function BookedEnd({ label, main, sub, out }: { label?: string; main: string; sub?: string; out?: boolean }) {
  return (
    <span className={out ? 'booked-end booked-out' : 'booked-end'}>
      <span className="booked-label caps-label">{label}</span>
      <span className="booked-main">{main}</span>
      <span className="booked-sub">{sub}</span>
    </span>
  )
}

export const isPast = (at: string | undefined) => Boolean(at && Date.parse(at) < Date.now())

export function BookedCard({ kind, label, title, sub, details, children, told, cancelled, ends, address, event, draft, gmailAdds, onShowEvent, onAddEvents }: BookedActions & { kind: keyof Booked; label: string; title: ReactNode; sub?: ReactNode; details?: ReactNode; children: ReactNode; told?: ReactNode; cancelled?: string; ends?: string }) {
  const over = isPast(ends)
  const adds = !over && !event && !cancelled && draft && onAddEvents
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
      <BookedFoot details={details} address={over ? undefined : address} event={event} gmailAdds={gmailAdds} onShowEvent={onShowEvent} onAdd={adds ? () => adds([draft()]) : undefined} />
    </div>
  )
}

export function BookedFoot({ details, address, event, gmailAdds, onShowEvent, onAdd }: Pick<BookedActions, 'address' | 'event' | 'gmailAdds' | 'onShowEvent'> & { details?: ReactNode; onAdd?: () => void }) {
  const show = event && onShowEvent && (() => onShowEvent(event))
  if (!details && !address && !show && !onAdd) return null
  return (
    <div className="booked-foot">
      <span>{details}</span>
      <span className="booked-actions">
        {address && (
          <MapsButton className="ghost" place={address}>
            {t('Directions')}
          </MapsButton>
        )}
        {show && (
          <button className="ghost" onClick={show}>
            {t('Show in calendar')}
          </button>
        )}
        {onAdd && <AddToCalendar gmailAdds={gmailAdds} onAdd={onAdd} />}
      </span>
    </div>
  )
}

export const ChangedMail = ({ before = [], since = [], onOpen }: { before?: TaskMail[]; since?: { mail: TaskMail; cancelled?: boolean }[]; onOpen: (messageId: string) => void }) => (
  <>
    {before.map((mail) => (
      <ToldBy key={mail.messageId} lead={t('Changed from')} mail={mail} earlier onOpen={onOpen} />
    ))}
    {since.map(({ mail, cancelled }) => (
      <ToldBy key={mail.messageId} lead={cancelled ? t('Canceled since') : t('Changed since')} mail={mail} onOpen={onOpen} />
    ))}
  </>
)

export function ChangedValue({ was, now }: { was?: string; now: string }) {
  if (was === undefined || was === now) return <>{now}</>
  return (
    <>
      {was && <s className="booked-was">{was}</s>} <span className="booked-now">{now}</span>
    </>
  )
}

export const BookedBetween = ({ children }: { children?: ReactNode }) => <span className="booked-between">{children}</span>

export const ChangeOver = ({ city, minutes }: { city: string; minutes: number }) => (
  <div className="booked-change">
    <span>
      <Clock size={12} aria-hidden="true" />
      {t('Change in {city} · {length}', { city, length: lengthText(minutes) })}
    </span>
  </div>
)

function AddToCalendar({ gmailAdds, onAdd }: { gmailAdds?: string; onAdd: () => void }) {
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
