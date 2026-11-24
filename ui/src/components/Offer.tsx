import type { ReactNode } from 'react'

export const Offer = ({ text, children }: { text: ReactNode; children: ReactNode }) => (
  <div className="offer">
    <span className="offer-text">{text}</span>
    <div className="offer-actions">{children}</div>
  </div>
)
