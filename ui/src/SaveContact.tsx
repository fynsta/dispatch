import { useEffect, useRef, type KeyboardEvent } from 'react'
import { AllowAccess } from './Access'
import type { Account } from './api'

/*
 * Save to contacts asks here for what the account hasn't allowed yet (see server/save-contact.js): signing in to Google or
 * Microsoft again for the `save-contacts` permission, after which it saves them. Esc leaves it.
 */
export function SaveContactAccess({ account, name, error, onAllowed, onClose }: { account: Account; name: string; error: string; onAllowed: () => void; onClose: () => void }) {
  const sheet = useRef<HTMLDivElement>(null)
  useEffect(() => sheet.current?.querySelector<HTMLButtonElement>('button.primary')?.focus(), [])

  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    onClose()
  }

  return (
    <div className="scrim high" onMouseDown={onClose}>
      <div ref={sheet} className="sheet confirm" role="dialog" aria-label={`Save ${name} to contacts`} onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <h2>Save {name} to contacts</h2>
        <p className="muted">{error}</p>
        <AllowAccess account={account} permission="save-contacts" onAllowed={onAllowed} />
        <div className="confirm-actions">
          <button className="ghost" onClick={onClose}>
            Not now <kbd>Esc</kbd>
          </button>
        </div>
      </div>
    </div>
  )
}
