import type { ReactNode } from 'react'

/** A one-line note above a message: an icon, its text, and `actions` (link buttons) at the right. */
export function Strip({ className, icon, children, actions, busy }: { className?: string; icon: ReactNode; children: ReactNode; actions?: ReactNode; busy?: boolean }) {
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
    </div>
  )
}
