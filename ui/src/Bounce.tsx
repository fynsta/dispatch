import { MailX } from 'lucide-react'
import type { Bounce } from './api'
import { phrase, t, tn } from './i18n'
import { when } from './Invite'

// Why it couldn't go, as bounce.js reads it from the report's code.
const WHY: Record<string, string> = {
  address: phrase('There is no such address. Check it for typos.'),
  domain: phrase('{domain} takes no mail, or doesn’t exist. Check the address for typos.'),
  moved: phrase('The address has moved.'),
  off: phrase('The mailbox is turned off.'),
  full: phrase('The mailbox is full.'),
  large: phrase('The message is too large for their server.'),
  silent: phrase('Their server didn’t answer.'),
  late: phrase('It couldn’t be delivered in time.'),
  refused: phrase('Their server refused it.'),
  unproven: phrase('Their server refused it, as it couldn’t tell the message came from you.'),
}

/** Why one address couldn't be delivered to, in words, and whether it is still being tried. */
function reasonFor({ address, action, reason }: Bounce['recipients'][number]) {
  const why = reason && WHY[reason] ? t(WHY[reason], { domain: address.split('@').pop() ?? '' }) : action === 'delayed' ? '' : t('It couldn’t be delivered.')
  return [why, action === 'delayed' && t('It is still being tried.')].filter(Boolean).join(' ')
}

/**
 * Mail that came back, above the report that says so: to whom it couldn't go and why, in words; what their server said;
 * and the message it was, which Find message looks for in the mail.
 */
export function BounceCard({ bounce, onFind }: { bounce: Bounce; onFind?: (messageId: string) => void }) {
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
  const original = bounce.original
  return (
    <div className={bounce.delayed ? 'bounce delayed' : 'bounce'} role="note" aria-label={title}>
      <MailX size={18} className="bounce-icon" />
      <div className="bounce-what">
        <strong>{title}</strong>
        {bounce.recipients.map((r) => (
          <div key={r.address}>
            {many && <span className="bounce-address">{r.address}: </span>}
            {reasonFor(r)}
          </div>
        ))}
        {original && (original.subject || original.date) && (
          <div className="muted small">
            {original.date
              ? t('Your message “{subject}”, {when}', { subject: original.subject || t('(no subject)'), when: when({ start: original.date, end: null, allDay: false }) })
              : t('Your message “{subject}”', { subject: original.subject || t('(no subject)') })}
          </div>
        )}
        {said.length > 0 && (
          <details className="bounce-said small">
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
      </div>
      {original?.messageId && onFind && (
        <button className="ghost" onClick={() => onFind(original.messageId!)}>
          {t('Find message')}
        </button>
      )}
    </div>
  )
}
