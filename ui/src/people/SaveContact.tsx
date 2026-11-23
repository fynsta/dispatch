import { useEffect, useRef, type KeyboardEvent } from 'react'
import { Dialog } from '../components/Dialog'
import { AllowAccess } from '../settings/Access'
import type { ServerError } from '../useWork'
import { t } from '../i18n'
import type { Account } from '../../../server/api/accounts.js'

/*
 * Prompt shown by Save to contacts or Keep a copy when the account lacks permission (see server/contacts/save-contact.ts):
 * the user signs in to Google or Microsoft again to grant `save-contacts`, then the contact is saved. Esc closes it.
 */
export function SaveContactAccess({ account, title, error, onAllowed, onClose }: { account: Account; title: string; error: ServerError; onAllowed: () => void; onClose: () => void }) {
  const why = useRef<HTMLParagraphElement>(null)
  useEffect(() => why.current?.parentElement?.querySelector<HTMLButtonElement>('button.primary')?.focus(), [])

  function onKeyDown(e: KeyboardEvent) {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    onClose()
  }

  return (
    <Dialog high className="sheet confirm" label={title} onClose={onClose} onKeyDown={onKeyDown}>
      <h2>{title}</h2>
      <p ref={why} className="muted">
        {error.message}
      </p>
      <AllowAccess account={account} permission={error.permission} onAllowed={onAllowed} />
      <div className="confirm-actions">
        <button className="ghost" onClick={onClose}>
          {t('Not now')} <kbd>Esc</kbd>
        </button>
      </div>
    </Dialog>
  )
}
