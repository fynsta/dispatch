import { SquareArrowOutUpRight, X } from 'lucide-react'
import type * as React from 'react'
import { Action } from '../components/Action'
import { AddressInput } from './AddressInput'
import { t } from '../i18n'
import { COMPOSING } from '../../../server/keys.ts'
import type { senderChoices } from './senders'
import type { Draft } from '../../../server/api/compose.js'

type Field = 'to' | 'cc' | 'bcc'

/** The composer's title bar: the subject, Open in its own window and Close. */
export function ComposerHead({ subject, onPopOut, onClose }: { subject: string; onPopOut?: () => void; onClose: () => void }) {
  return (
    <div className="composer-head">
      <span className="composer-title">{subject || t('New message')}</span>
      <span className="composer-head-actions">
        {onPopOut && <Action icon={<SquareArrowOutUpRight size={15} />} label={t('Open in its own window')} keys={COMPOSING['pop-out']} onClick={onPopOut} />}
        <Action icon={<X size={16} />} label={t('Close and keep the draft')} keys="Esc" onClick={onClose} />
      </span>
    </div>
  )
}

type FieldsProps = {
  draft: Draft
  initial: Draft
  senders: ReturnType<typeof senderChoices>
  setAddress: (field: Field) => (value: string) => void
  copies: boolean
  setCopies: (shown: boolean) => void
  subject: React.RefObject<HTMLInputElement | null>
  onSubject: (subject: string) => void
  spellcheck: boolean
}

/** From when there is more than one sender, To with Cc and Bcc once shown, and Subject. */
export function ComposerFields({ draft, initial, senders: { senders, senderKey, setSender }, setAddress, copies, setCopies, subject, onSubject, spellcheck }: FieldsProps) {
  // Moving a chip into Cc or Bcc shows them.
  const recipientFields = [
    { field: 'to', label: t('To'), value: draft.to, onChange: setAddress('to') },
    { field: 'cc', label: t('Cc'), value: draft.cc, onChange: (v: string) => (setAddress('cc')(v), setCopies(true)) },
    { field: 'bcc', label: t('Bcc'), value: draft.bcc, onChange: (v: string) => (setAddress('bcc')(v), setCopies(true)) },
  ] as const
  /** The recipient fields other than `field`, which a chip can move to. */
  const othersThan = (field: Field) => {
    const at = recipientFields.findIndex((f) => f.field === field)
    return recipientFields.filter((_, i) => i !== at).map((f, i) => ({ ...f, place: i < at ? ('above' as const) : ('below' as const) }))
  }
  return (
    <>
      {senders.length > 1 && (
        <label className="field">
          <span>{t('From')}</span>
          <select value={senderKey(draft.accountId, draft.from)} onChange={setSender}>
            {senders.map((s) => (
              <option key={senderKey(s.account.id, s.email)} value={senderKey(s.account.id, s.email)}>
                {s.name ? `${s.name} <${s.email}>` : s.email}
              </option>
            ))}
            {/* Keeps a draft's from address that is no longer a sender until another is picked. */}
            {draft.from && !senders.some((s) => s.account.id === draft.accountId && s.email === draft.from) && (
              <option value={senderKey(draft.accountId, draft.from)}>{draft.from}</option>
            )}
          </select>
        </label>
      )}
      {recipientFields
        .filter((f) => copies || f.field === 'to')
        .map(({ field, label, value }) => (
          <label key={field} className="field">
            <span>{label}</span>
            <AddressInput label={label} value={value} onChange={setAddress(field)} others={othersThan(field)} autoFocus={field === 'to' && !initial.to} />
            {field === 'to' && !copies && (
              <button className="link" onClick={() => setCopies(true)}>
                {t('Cc Bcc')}
              </button>
            )}
          </label>
        ))}
      <label className="field">
        <span>{t('Subject')}</span>
        <input ref={subject} value={draft.subject} onChange={(e) => onSubject(e.target.value)} spellCheck={spellcheck} />
      </label>
    </>
  )
}
