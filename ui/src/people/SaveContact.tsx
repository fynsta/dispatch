import { useEffect, useRef, type KeyboardEvent } from 'react'
import { AllowAccess } from '../settings/Access'
import type { Account } from '../api'
import { t } from '../i18n'

/*
 * Save to contacts asks here for what the account hasn't allowed yet (see server/contacts/save-contact.ts): signing in to Google or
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
      <div ref={sheet} className="sheet confirm" role="dialog" aria-label={t('Save {name} to contacts', { name })} onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <h2>{t('Save {name} to contacts', { name })}</h2>
        <p className="muted">{error}</p>
        <AllowAccess account={account} permission="save-contacts" onAllowed={onAllowed} />
        <div className="confirm-actions">
          <button className="ghost" onClick={onClose}>
            {t('Not now')} <kbd>Esc</kbd>
          </button>
        </div>
      </div>
    </div>
  )
}
