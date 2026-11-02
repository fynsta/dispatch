import type { ReactNode } from 'react'

export type Tone = 'accent' | 'danger' | 'muted'

/**
 * A card above a message, also the head of an event: tile, kind label, title, `children` (each a `note-line`),
 * `actions` at the right (under the text when narrow) and `below` for what it expands.
 */
export function Note({
  className,
  tone,
  icon,
  label,
  title,
  children,
  actions,
  below,
  role,
  name,
}: {
  className?: string
  tone: Tone
  icon: ReactNode
  label: string
  title: ReactNode
  children?: ReactNode
  actions?: ReactNode
  below?: ReactNode
  role?: string
  /** Accessible name, for when label and title don't say it. */
  name?: string
}) {
  return (
    <div className={['note', tone, className].filter(Boolean).join(' ')} role={role} aria-label={name}>
      <div className="note-grid">
        <span className="note-tile" aria-hidden="true">
          {icon}
        </span>
        <div className="note-what">
          <span className="note-label">{label}</span>
          <div className="note-title">{title}</div>
          {children}
        </div>
        {actions && <div className="note-actions">{actions}</div>}
        {below && <div className="note-below">{below}</div>}
      </div>
    </div>
  )
}
