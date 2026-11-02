import type { ReactNode } from 'react'

/*
 * Building blocks of Settings → Calendars, Tasks and Address books: one group per account (plus one for items that
 * belong to no account), a title above a card of lines.
 */

/** A group: title with an optional action at its right (such as stop showing), above a card of `children`. */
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

/** A card line offering something not set up yet: explanatory text plus the button (`children`) that sets it up. */
export const Offer = ({ text, children }: { text: ReactNode; children: ReactNode }) => (
  <div className="connection-offer">
    <span className="muted small">{text}</span>
    {children}
  </div>
)

/** A switch at the right of a card line. */
export const LineSwitch = ({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) => (
  <span className="switch">
    <input type="checkbox" role="switch" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} />
  </span>
)
