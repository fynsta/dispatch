import type { ReactNode } from 'react'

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
