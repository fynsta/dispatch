import type { CSSProperties } from 'react'
import { hueOf } from '../../../server/colors.ts'
import { domainOf } from '../../../server/text/addresses.ts'
import type { Account } from '../../../server/api/accounts.js'

/** The account's initial on its color: from its label, else its domain (which tells one person's accounts apart better than their name). */
export function AccountBadge({ account, large }: { account: Account; large?: boolean }) {
  const letter = (account.label || domainOf(account.email)).trim()[0]?.toUpperCase()
  return (
    <span className={large ? 'badge large' : 'badge'} style={{ '--hue': hueOf(account) } as CSSProperties} aria-hidden>
      {letter}
    </span>
  )
}
