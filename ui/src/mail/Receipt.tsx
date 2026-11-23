import { MailCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { call } from '../api'
import { t } from '../i18n'
import { subjectOf } from './threads'
import { describe } from '../times'
import { Note } from '../components/Note'
import { Strip } from '../components/Strip'
import type { Message, Receipt, Summary } from '../../../server/api/mail.js'

/** Read-receipt requests answered during this run, by message ID (cached message bodies still say they ask until refetched). */
const answered = new Map<string, 'sent' | 'refused'>()
// Receipts sent automatically, so a message shown twice at once sends only one.
const sentAlone = new Set<string>()

/**
 * The line shown when a message asks for a read receipt: who asks, with Send receipt and Don’t send; either answer
 * is final (see server/mail/receipts.ts). With receipts set to Always, a request the server marks `auto` is sent
 * as soon as it shows. Once sent, the line says so.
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
    <Strip
      className="receipt-ask"
      icon={<MailCheck size={15} />}
      actions={
        how !== 'sent' &&
        (sending ? (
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
        ))
      }
    >
      {how === 'sent' ? <span>{t('Read receipt sent to {address}.', { address: asks.address })}</span> : <span title={asks.address}>{error || t('{name} asks to know you opened this.', { name: who })}</span>}
    </Strip>
  )
}

/** A read receipt that came back: who opened or deleted unopened which of the user's messages, with a button to find it. */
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
      {original && <YourMessage original={original} />}
    </Note>
  )
}

/** The line naming the user's message that a receipt or a bounce is about: its subject and when it went. */
export function YourMessage({ original: { subject, date } }: { original: { subject: string; date: string | null } }) {
  if (!subject && !date) return null
  const named = subjectOf(subject)
  return (
    <span className="note-line muted">
      {date ? t('Your message “{subject}”, {when}', { subject: named, when: describe(new Date(date), new Date(), { inSentence: true }) }) : t('Your message “{subject}”', { subject: named })}
    </span>
  )
}
