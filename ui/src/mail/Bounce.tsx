import { MailX } from 'lucide-react'
import { useState } from 'react'
import { call } from '../api'
import { useCalled } from '../useCalled'
import { t, tn } from '../i18n'
import { when } from '../calendar/meetingTimes'
import { Note } from '../components/Note'
import type { Bounce } from '../../../server/api/mail.js'
import { phrase } from '../../../server/text/i18n.ts'
import { domainOf } from '../../../server/text/addresses.ts'

// Delivery failure reasons, keyed by the codes bounce.ts derives from the report.
const WHY: Record<string, string> = {
  address: phrase('There is no such address.'),
  domain: phrase('{domain} takes no mail, or doesn’t exist.'),
  moved: phrase('The address has moved.'),
  off: phrase('The mailbox is turned off.'),
  full: phrase('The mailbox is full.'),
  large: phrase('The message is too large for their server.'),
  silent: phrase('Their server didn’t answer.'),
  late: phrase('It couldn’t be delivered in time.'),
  refused: phrase('Their server refused it.'),
  unproven: phrase('Their server refused it, as it couldn’t tell the message came from you.'),
}
// Reasons that suggest a typo, which is worth mentioning only for an address the user typed (not one given when booking).
const TYPO = new Set(['address', 'domain'])

/** Why delivery to one address failed, in words, and whether it is still being retried. */
function reasonFor({ address, action, reason }: Bounce['recipients'][number], typed: boolean) {
  const why = reason && WHY[reason] ? t(WHY[reason], { domain: domainOf(address) }) : action === 'delayed' ? '' : t('It couldn’t be delivered.')
  return [why, typed && reason && TYPO.has(reason) && t('Check the address for typos.'), action === 'delayed' && t('It is still being tried.')].filter(Boolean).join(' ')
}

/**
 * The event whose invitation bounced, as the calendars have it now: starts with what came with the message, then
 * asks again, since the message may have been read before the calendar had the event (e.g. a booking's invitation
 * that bounces immediately).
 */
function useInvitation(bounce: Bounce, at?: string) {
  const [invitation, setInvitation] = useState(bounce.invitation)
  const asked = JSON.stringify({ recipients: bounce.recipients.map((r) => ({ address: r.address })), original: { uid: bounce.original?.uid ?? null }, at })
  useCalled('POST /api/bounce/invitation', [JSON.parse(asked)], [asked], setInvitation)
  return invitation
}

type Props = {
  bounce: Bounce
  /** When it came back; the nearest event after that time is taken as the invitation's. */
  at?: string
  /** Called by Find message with the original message's Message-ID. */
  onFind?: (messageId: string) => void
  /** Called by Show in calendar with the event the invitation was for. */
  onShowEvent?: (start: string, id: string) => void
}

/**
 * A bounce card shown above the delivery report: who it couldn't go to and why, what their server said, and what
 * the original was. For the user's own message it offers Find message; for a calendar invitation it names the
 * event and offers Show in calendar; for one sent by a booking through their link (which they never wrote) it says
 * so and can cancel the booking.
 */
export function BounceCard({ bounce, at, onFind, onShowEvent }: Props) {
  const [cancelling, setCancelling] = useState(false)
  const [cancelled, setCancelled] = useState(false)
  const [error, setError] = useState('')
  const [one] = bounce.recipients
  const many = bounce.recipients.length > 1
  const title = bounce.delayed
    ? many
      ? tn(bounce.recipients.length, 'Not delivered yet to {n} address', 'Not delivered yet to {n} addresses')
      : t('Not delivered yet to {address}', { address: one.address })
    : many
      ? tn(bounce.recipients.length, 'Not delivered to {n} address', 'Not delivered to {n} addresses')
      : t('Not delivered to {address}', { address: one.address })
  const said = bounce.recipients.filter((r) => r.said)
  const { original } = bounce
  const invitation = useInvitation(bounce, at)
  const booked = Boolean(invitation?.booking)
  const event = invitation && { summary: invitation.summary || t('Untitled event'), when: when(invitation) }

  async function cancel() {
    setCancelling(true)
    setError('')
    try {
      await call('POST /api/booking/cancel', { token: invitation!.booking!, untold: bounce.recipients.map((r) => r.address) })
      setCancelled(true)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setCancelling(false)
    }
  }

  const actions = [
    invitation && booked && !cancelled && (
      <button key="cancel" className="ghost danger" disabled={cancelling} onClick={cancel}>
        {cancelling ? <span className="spinner" /> : t('Cancel booking')}
      </button>
    ),
    invitation && !cancelled && onShowEvent && (
      <button key="show" className="ghost" onClick={() => onShowEvent(invitation.start, invitation.id)}>
        {t('Show in calendar')}
      </button>
    ),
    !invitation && original?.messageId && onFind && (
      <button key="find" className="ghost" onClick={() => onFind(original.messageId!)}>
        {t('Find message')}
      </button>
    ),
  ].filter(Boolean)

  return (
    <Note
      className={bounce.delayed ? 'bounce delayed' : 'bounce'}
      tone={bounce.delayed ? 'muted' : 'danger'}
      icon={<MailX size={18} />}
      label={bounce.delayed ? t('Not delivered yet') : t('Not delivered')}
      title={<strong>{many ? tn(bounce.recipients.length, '{n} address', '{n} addresses') : one.address}</strong>}
      actions={actions.length > 0 && actions}
      role="note"
      name={title}
    >
      {bounce.recipients.map((r) => (
        <span key={r.address} className="note-line">
          {many && <span className="bounce-address">{r.address}: </span>}
          {reasonFor(r, !booked)}
        </span>
      ))}
      {event && booked && !cancelled && (
        <span className="note-line">{t('Someone booked “{summary}”, {when}, with this address. Your calendar sent the invitation, not you.', event)}</span>
      )}
      {event && booked && cancelled && <span className="note-line">{t('The booking is cancelled, and the meeting gone from your calendar.')}</span>}
      {event && !booked && <span className="note-line muted">{t('The invitation to “{summary}”, {when}', event)}</span>}
      {!invitation && original && (original.subject || original.date) && (
        <span className="note-line muted">
          {original.date
            ? t('Your message “{subject}”, {when}', { subject: original.subject || t('(no subject)'), when: when({ start: original.date, end: null, allDay: false }) })
            : t('Your message “{subject}”', { subject: original.subject || t('(no subject)') })}
        </span>
      )}
      {said.length > 0 && (
        <details className="bounce-said">
          <summary>{t('What their server said')}</summary>
          {said.map((r) => (
            <p key={r.address}>
              {many && <span className="bounce-address">{r.address}: </span>}
              {r.said}
              {r.status && <span className="muted"> ({r.status})</span>}
            </p>
          ))}
        </details>
      )}
      {error && <span className="note-line error">{error}</span>}
    </Note>
  )
}
