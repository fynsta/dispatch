import type { ReactNode } from 'react'

/** A one-line note above a message: an icon, its text, `actions` (link buttons) at the right and `below` for what it expands. */
export function Strip({
  className,
  icon,
  children,
  actions,
  below,
  busy,
}: {
  className?: string
  icon: ReactNode
  children: ReactNode
  actions?: ReactNode
  below?: ReactNode
  busy?: boolean
}) {
  return (
    <div className={['strip', className].filter(Boolean).join(' ')} role="note" aria-busy={busy || undefined}>
      {icon}
      {children}
      {actions && (
        <>
          <span className="spacer" />
          {actions}
        </>
      )}
      {below && <div className="strip-below">{below}</div>}
    </div>
  )
}
