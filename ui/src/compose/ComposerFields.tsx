import type * as React from 'react'
import { AddressInput } from './AddressInput'
import { t } from '../i18n'
import { keyOf, shown, titled } from '../keys'
import type { senderChoices } from './senders'
import type { useRecipientFields } from './useRecipientFields'
import type { Draft } from '../../../server/api/compose.ts'

type Props = {
  draft: Draft
  initial: Draft
  senders: ReturnType<typeof senderChoices>
  recipients: ReturnType<typeof useRecipientFields>
  subject: React.RefObject<HTMLInputElement | null>
  onSubject: (subject: string) => void
  onDone: () => void
  spellcheck: boolean
}

export function ComposerFields({ draft, initial, senders: { senders, senderKey, setSender }, recipients: { fields, goTo }, subject, onSubject, onDone, spellcheck }: Props) {
  const openers = fields
    .filter(({ isOpen }) => !isOpen)
    .map(({ field, label, keys }) => (
      <button key={field} type="button" className="link" tabIndex={-1} title={titled(label, shown(keys))} onClick={() => goTo(field)}>
        {label}
      </button>
    ))

  function onSubjectKey(e: React.KeyboardEvent) {
    const key = keyOf(e)
    if (key !== '↵' && key !== 'Tab') return
    e.preventDefault()
    onDone()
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
            {draft.from && !senders.some((s) => s.account.id === draft.accountId && s.email === draft.from) && (
              <option value={senderKey(draft.accountId, draft.from)}>{draft.from}</option>
            )}
          </select>
        </label>
      )}
      {fields.map(
        ({ field, label, input, isOpen, value, onChange }, i) =>
          isOpen && (
            <label key={field} className="field">
              <span>{label}</span>
              <AddressInput ref={input} label={label} value={value} onChange={onChange} above={fields.slice(0, i)} below={fields.slice(i + 1)} autoFocus={field === 'to' && !initial.to} />
              {field === 'to' && openers}
            </label>
          ),
      )}
      <label className="field">
        <span>{t('Subject')}</span>
        <input ref={subject} value={draft.subject} onChange={(e) => onSubject(e.target.value)} onKeyDown={onSubjectKey} spellCheck={spellcheck} />
      </label>
    </>
  )
}
