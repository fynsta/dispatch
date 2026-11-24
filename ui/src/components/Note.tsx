import type { ReactNode } from 'react'

export type Tone = 'accent' | 'danger' | 'muted'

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
