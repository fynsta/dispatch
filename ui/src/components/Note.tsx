import type { ReactNode } from 'react'

/** The colour a note's tile and label take: an invitation's or an answer's, what went wrong, or neither. */
export type Tone = 'accent' | 'danger' | 'muted'

/**
 * A card above a message, and the head of an event: a tile in its colour, a label that says what kind it is, its title,
 * a line or two in one size (`children`, each a `note-line`), what can be done at the right, under them when narrow,
 * and `below` them, what it opens.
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
  /** What it is called to a screen reader, when its label and title don't say it. */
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
