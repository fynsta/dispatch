import { MailCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { call, type Message, type Receipt, type Summary } from '../api'
import { t } from '../i18n'
import { when } from '../calendar/meetingTimes'
import { Note } from '../components/Note'

/**
 * Messages whose request for a read receipt was answered while Dispatch runs, by ID, and how: the bodies kept in memory
 * still say they ask, until fetched again.
 */
const answered = new Map<string, 'sent' | 'refused'>()
// Those sent without asking, so a message shown twice at once sends one.
const sentAlone = new Set<string>()

/**
 * Where a message asks to know it was opened: a line saying who asks, with Send receipt and Don’t send; either way it
 * isn't asked again (see server/mail/receipts.js). With receipts set to Always, one the server says may go without asking
 * (`auto`) is sent as it shows. Once sent, the line says so.
 */
export function ReceiptAsk({ summary, message }: { summary: Summary; message: Message }) {
  const asks = message.asksReceipt!
  const [how, setHow] = useState(answered.get(summary.id))
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')

  async function answer(send: boolean, automatically = false) {
    setSending(true)
    setError('')
    try {
      await call('POST /api/receipt', { accountId: summary.accountId, folder: summary.folder, uid: summary.uid, send, automatically })
      const done = send ? 'sent' : 'refused'
      answered.set(summary.id, done)
      setHow(done)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSending(false)
    }
  }

  useEffect(() => {
    if (!asks.auto || answered.has(summary.id) || sentAlone.has(summary.id)) return
    sentAlone.add(summary.id)
    void answer(true, true)
  }, [summary.id])

  if (how === 'refused') return null
  const who = asks.name || asks.address
  return (
    <div className="images-off receipt-ask" role="note">
      <MailCheck size={15} />
      {how === 'sent' ? (
        <span>{t('Read receipt sent to {address}.', { address: asks.address })}</span>
      ) : (
        <>
          <span title={asks.address}>{error || t('{name} asks to know you opened this.', { name: who })}</span>
          <span className="spacer" />
          {sending ? (
            <span className="spinner" />
          ) : (
            (!asks.auto || error) && (
              <>
                <button className="link" onClick={() => answer(true)}>
                  {t('Send receipt')}
                </button>
                <button className="link" onClick={() => answer(false)}>
                  {t('Don’t send')}
                </button>
              </>
            )
          )}
        </>
      )}
    </div>
  )
}

/** A read receipt that came back: who opened, or deleted unopened, which of the user's messages, to find at a click. */
export function ReceiptCard({ receipt, onFind }: { receipt: Receipt; onFind?: (messageId: string) => void }) {
  const { by, disposition, original } = receipt
  const label = disposition === 'displayed' ? t('Opened') : disposition === 'deleted' ? t('Deleted unopened') : t('Received')
  const name =
    disposition === 'displayed' ? t('Opened by {address}', { address: by }) : disposition === 'deleted' ? t('Deleted unopened by {address}', { address: by }) : t('Received by {address}', { address: by })
  return (
    <Note
      className="receipt"
      tone={disposition === 'deleted' ? 'muted' : 'accent'}
      icon={<MailCheck size={18} />}
      label={label}
      title={<strong>{by}</strong>}
      actions={
        original?.messageId &&
        onFind && (
          <button className="ghost" onClick={() => onFind(original.messageId!)}>
            {t('Find message')}
          </button>
        )
      }
      role="note"
      name={name}
    >
      {disposition === 'displayed' && <span className="note-line">{t('Their mail app says it showed your message. It can’t say it was read.')}</span>}
      {original && (original.subject || original.date) && (
        <span className="note-line muted">
          {original.date
            ? t('Your message “{subject}”, {when}', { subject: original.subject || t('(no subject)'), when: when({ start: original.date, end: null, allDay: false }) })
            : t('Your message “{subject}”', { subject: original.subject || t('(no subject)') })}
        </span>
      )}
    </Note>
  )
}
