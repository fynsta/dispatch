import type { CSSProperties } from 'react'
import { hueOf } from '../../../server/colors.ts'
import { domainOf } from '../../../server/text/addresses.ts'
import type { Account } from '../../../server/api/accounts.js'

export function AccountBadge({ account, large }: { account: Account; large?: boolean }) {
  const letter = (account.label || domainOf(account.email)).trim()[0]?.toUpperCase()
  return (
    <span className={large ? 'badge large' : 'badge'} style={{ '--hue': hueOf(account) } as CSSProperties} aria-hidden>
      {letter}
    </span>
  )
}
