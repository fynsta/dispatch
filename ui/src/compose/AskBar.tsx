import type { ReactNode } from 'react'
import { listed, t, tx } from '../i18n'

export type AskRow = { label: string; icon: ReactNode; text: ReactNode; fixes?: ReactNode }

type Props = {
  rows: AskRow[]
  then: 'send' | 'later'
  onAnyway: () => void
}

export function AskBar({ rows, then, onAnyway }: Props) {
  return (
    <div className="ask ask-stack" role="alertdialog" aria-label={listed([...new Set(rows.map((row) => row.label))])}>
      {rows.map(({ label, icon, text, fixes }, i) => (
        <div key={i} className="ask-row" role="group" aria-label={label}>
          <span className="ask-text">
            {icon}
            <span>{text}</span>
          </span>
          {fixes}
        </div>
      ))}
      <span className="ask-actions">
        <span className="muted small">{tx('{key} to keep writing', { key: <kbd key="key">Esc</kbd> })}</span>
        <button className="primary" autoFocus onClick={onAnyway}>
          {then === 'send' ? t('Send anyway') : t('Send later anyway')} <kbd>↵</kbd>
        </button>
      </span>
    </div>
  )
}
