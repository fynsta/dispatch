import type { ReactNode } from 'react'

/*
 * What Settings → Calendars, Tasks and Address books are made of: a group for each account and for what isn't an
 * account's, its name above a card of its lines, as Accounts lists accounts.
 */

/** A group: its name and, at the right, what it does as a whole (stop showing), above a card of `children`. */
export function Connection({ title, action, busy, children }: { title: ReactNode; action?: ReactNode; busy?: boolean; children: ReactNode }) {
  return (
    <section className="calendar-group" aria-busy={busy || undefined}>
      <h3>
        {title}
        {action}
      </h3>
      <div className="settings-card">{children}</div>
    </section>
  )
}

/** A line of a card that offers what isn't there yet: what it says, and the button that asks for it. */
export const Offer = ({ text, children }: { text: ReactNode; children: ReactNode }) => (
  <div className="connection-offer">
    <span className="muted small">{text}</span>
    {children}
  </div>
)

/** Whether one line shows, at its right, as Settings' switches look. */
export const LineSwitch = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) => (
  <span className="switch">
    <input type="checkbox" role="switch" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} />
  </span>
)
