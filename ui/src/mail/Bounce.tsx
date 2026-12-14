import { MailX } from 'lucide-react'
import { useState } from 'react'
import { call } from '../api'
import { useCalled } from '../useCalled'
import { t, tn } from '../i18n'
import { spanText } from '../times'
import { Note } from '../components/Note'
import { YourMessage } from './Receipt'
import type { BookedEvent } from '../../../server/api/bookings.ts'
import type { Bounce } from '../../../server/api/mail.ts'
import { domainOf } from '../../../server/text/addresses.ts'
import { notDelivered, WHY } from '../../../server/mail/reportWords.ts'
const TYPO = new Set(['address', 'domain'])

function reasonFor({ address, action, reason }: Bounce['recipients'][number], typed: boolean) {
  const why = reason && WHY[reason] ? t(WHY[reason], { domain: domainOf(address) }) : action === 'delayed' ? '' : t('It couldn’t be delivered.')
  return [why, typed && reason && TYPO.has(reason) && t('Check the address for typos.'), action === 'delayed' && t('It is still being tried.')].filter(Boolean).join(' ')
}

function useInvitation(bounce: Bounce, at?: string) {
  const [invitation, setInvitation] = useState(bounce.invitation)
  const asked = JSON.stringify({ recipients: bounce.recipients.map((r) => ({ address: r.address })), original: { uid: bounce.original?.uid ?? null }, at })
  useCalled('POST /api/bounce/invitation', [JSON.parse(asked)], [asked], setInvitation)
  return invitation
}

type Props = {
  bounce: Bounce
  at?: string
  onFind?: (messageId: string) => void
  onShowEvent?: (event: Pick<BookedEvent, 'start' | 'id'>) => void
}

export function BounceCard({ bounce, at, onFind, onShowEvent }: Props) {
  const [cancelling, setCancelling] = useState(false)
  const [cancelled, setCancelled] = useState(false)
  const [error, setError] = useState('')
  const [one] = bounce.recipients
  const many = bounce.recipients.length > 1
  const title = notDelivered(bounce, { t, tn })
  const said = bounce.recipients.filter((r) => r.said)
  const { original } = bounce
  const invitation = useInvitation(bounce, at)
  const booked = Boolean(invitation?.booking)
  const event = invitation && { summary: invitation.summary || t('Untitled event'), when: spanText(invitation, { inSentence: true }) }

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
      <button key="show" className="ghost" onClick={() => onShowEvent(invitation)}>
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
      {event && booked && cancelled && <span className="note-line">{t('The booking is canceled, and the meeting gone from your calendar.')}</span>}
      {event && !booked && <span className="note-line muted">{t('The invitation to “{summary}”, {when}', event)}</span>}
      {!invitation && original && <YourMessage original={original} />}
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
