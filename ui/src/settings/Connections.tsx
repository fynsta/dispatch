import type { ReactNode } from 'react'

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
