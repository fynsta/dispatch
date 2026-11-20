import { CircleAlert, RotateCw, Trash2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { accountName } from '../../../server/accounts/names.ts'
import { AccountBadge } from '../components/AccountBadge'
import type { Account } from '../../../server/api/accounts.js'

/** An account's card title: its badge and name. */
export const AccountTitle = ({ account }: { account: Account }) => (
  <>
    <AccountBadge account={account} /> {accountName(account)}
  </>
)

type RowAction = { title: string; label: string; run: () => void }

/**
 * A card line for a calendar, task list or address book: what marks it, its name, its address, why it failed or how it
 * stands, and fetching it again or removing it, which is clicked twice. `children` go at its end.
 */
export function SourceRow({ mark, name, url, error, status, busy, disabled, refresh, remove, children }: {
  mark: ReactNode
  name: ReactNode
  url?: string
  error?: string | null
  status?: ReactNode
  busy?: boolean
  disabled?: boolean
  refresh?: RowAction
  remove?: RowAction
  children?: ReactNode
}) {
  const [confirming, setConfirming] = useState(false)
  return (
    <div className="source-row" aria-busy={busy || undefined}>
      {mark}
      <div className="source-about">
        {name}
        {url && (
          <span className="muted small source-url" title={url}>
            {url}
          </span>
        )}
        {error ? (
          <span className="small source-error">
            <CircleAlert size={12} /> {error}
          </span>
        ) : (
          status && <span className="muted small">{status}</span>
        )}
      </div>
      {refresh && (
        <button className="icon" title={refresh.title} aria-label={refresh.label} disabled={disabled} onClick={refresh.run}>
          <RotateCw size={15} />
        </button>
      )}
      {remove &&
        (confirming ? (
          <button className="ghost danger" onClick={() => (setConfirming(false), remove.run())}>
            {remove.title}
          </button>
        ) : (
          <button className="icon" title={remove.title} aria-label={remove.label} disabled={disabled} onClick={() => setConfirming(true)}>
            <Trash2 size={15} />
          </button>
        ))}
      {children}
    </div>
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
