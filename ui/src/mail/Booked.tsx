import { useEffect, useState, type ReactNode } from 'react'
import { MapsButton } from '../components/MapsButton'
import { useCalled } from '../useCalled'
import { messageAsked } from '../api'
import { EventKindIcon } from '../components/EventKindIcon'
import { MailCard } from '../components/MailCard'
import { t, tx } from '../i18n'
import { Confirm } from '../components/Confirm'
import type { Booked, BookedEvent, Message, Summary } from '../../../server/api/mail.js'
import type { EventDraft } from '../../../server/api/calendar.js'
import type { TaskMail } from '../../../server/api/tasks.js'

export function useBooked<K extends keyof Booked>(kind: K, message: Message, summary: Summary, version: number) {
  const [booked, setBooked] = useState<Booked[K]>((message[kind] ?? []) as Booked[K])
  useEffect(() => setBooked((message[kind] ?? []) as Booked[K]), [message])
  const waiting = booked.some((b) => !b.event)
  useCalled('GET /api/bookings', version && waiting ? [messageAsked(summary)] : null, [version], (found) => found[kind]?.length && setBooked(found[kind]))
  return booked
}

export const detailLine = (...details: (ReactNode | false | undefined | '')[]) => details.filter(Boolean).flatMap((d, k) => (k ? [' · ', d] : [d]))

export const bookingCode = (reference?: string) => reference && tx('Booking {codes}', { codes: <b key="codes">{reference}</b> })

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
  address?: string
  event?: BookedEvent
  draft?: () => Partial<EventDraft>
  gmailAdds?: string
  onShowEvent?: (start: string, id: string) => void
  onAddEvents?: (drafts: Partial<EventDraft>[]) => void
}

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

export type BookedCardProps = {
  message: Message
  summary: Summary
  version: number
  onShowEvent?: (start: string, id: string) => void
  onAddEvents?: (drafts: Partial<EventDraft>[]) => void
  onOpenMail?: (messageId: string) => void
}

const BookedMail = ({ label, mail, onOpen }: { label: string; mail: TaskMail; onOpen: (messageId: string) => void }) => (
  <div className="booked-mail">
    <span>{label}</span>
    <MailCard mail={mail} onOpen={(m) => onOpen(m.messageId)} />
  </div>
)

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

export function Changed({ was, now }: { was?: string; now: string }) {
  if (was === undefined || was === now) return <>{now}</>
  return (
    <>
      {was && <s className="booked-was">{was}</s>} <span className="booked-now">{now}</span>
    </>
  )
}

export const Between = ({ children }: { children?: ReactNode }) => <span className="booked-between">{children}</span>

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
