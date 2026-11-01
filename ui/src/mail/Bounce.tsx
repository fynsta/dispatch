import { MailX } from 'lucide-react'
import { useEffect, useState } from 'react'
import { call, type Bounce } from '../api'
import { phrase, t, tn } from '../i18n'
import { when } from '../calendar/meetingTimes'
import { Note } from '../components/Note'

// Why it couldn't go, as bounce.ts reads it from the report's code.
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
// An address mistyped is worth checking: one the user typed, not one someone gave when booking.
const TYPO = new Set(['address', 'domain'])

/** Why one address couldn't be delivered to, in words, and whether it is still being tried. */
function reasonFor({ address, action, reason }: Bounce['recipients'][number], typed: boolean) {
  const why = reason && WHY[reason] ? t(WHY[reason], { domain: address.split('@').pop() ?? '' }) : action === 'delayed' ? '' : t('It couldn’t be delivered.')
  return [why, typed && reason && TYPO.has(reason) && t('Check the address for typos.'), action === 'delayed' && t('It is still being tried.')].filter(Boolean).join(' ')
}

/**
 * The event whose invitation came back, as the calendars have it now: what came with the message, then asked again, as
 * the message may have been read ahead of the calendar having the event, as when a booking's invitation bounces at once.
 */
function useInvitation(bounce: Bounce, at?: string) {
  const [invitation, setInvitation] = useState(bounce.invitation)
  const asked = JSON.stringify({ recipients: bounce.recipients.map((r) => ({ address: r.address })), original: { uid: bounce.original?.uid ?? null }, at })
  useEffect(() => {
    let current = true
    call('POST /api/bounce/invitation', JSON.parse(asked))
      .then((found) => current && setInvitation(found))
      .catch(() => {})
    return () => {
      current = false
    }
  }, [asked])
  return invitation
}

type Props = {
  bounce: Bounce
  /** When it came back, which the event nearest after is taken for. */
  at?: string
  /** Find message clicked: the message it was, by its Message-ID. */
  onFind?: (messageId: string) => void
  /** Show in calendar clicked: the event whose invitation it was. */
  onShowEvent?: (start: string, id: string) => void
}

/**
 * Mail that came back, above the report that says so: to whom it couldn't go and why, in words; what their server said;
 * and what it was. A message of the user's own, Find message looks for in the mail; a calendar's invitation names its
 * event, to show, and one a booking through their link sent, which they never wrote, says so and cancels it at a click.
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
