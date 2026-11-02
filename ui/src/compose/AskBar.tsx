import type { ReactNode } from 'react'
import { t, tx } from '../i18n'

type Props = {
  label: string
  icon: ReactNode
  text: ReactNode
  /** Whether the message is sent now or at a time still to be picked. */
  then: 'send' | 'later'
  onAnyway: () => void
  /** Buttons that fix the problem, beside "send anyway". */
  children?: ReactNode
}

/** Confirmation bar above the composer's foot, shown before a message goes: Esc returns to writing, ↵ sends anyway. */
export function AskBar({ label, icon, text, then, onAnyway, children }: Props) {
  return (
    <div className="ask" role="alertdialog" aria-label={label}>
      {icon}
      <span>{text}</span>
      <span className="ask-actions">
        <span className="muted small">{tx('{key} to keep writing', { key: <kbd key="key">Esc</kbd> })}</span>
        {children}
        <button className="primary" autoFocus onClick={onAnyway}>
          {then === 'send' ? t('Send anyway') : t('Send later anyway')} <kbd>↵</kbd>
        </button>
      </span>
    </div>
  )
}
