import type { ReactNode } from 'react'
import { t, tx } from '../i18n'

type Props = {
  label: string
  icon: ReactNode
  text: ReactNode
  /** Whether the message goes now or at a time still to be picked. */
  then: 'send' | 'later'
  onAnyway: () => void
  /** What puts it right, beside sending anyway. */
  children?: ReactNode
}

/** A question the composer asks before a message goes, above its foot: Esc goes back to writing, ↵ sends anyway. */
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
