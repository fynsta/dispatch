import type { ReactNode } from 'react'

/** A line offering something to do: a sentence, and the buttons (`children`) that do it, below it where there is no room. */
export const Offer = ({ text, children }: { text: ReactNode; children: ReactNode }) => (
  <div className="offer">
    <span className="offer-text">{text}</span>
    <div className="offer-actions">{children}</div>
  </div>
)
