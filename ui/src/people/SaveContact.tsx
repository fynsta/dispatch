import { Ask } from '../components/Confirm'
import { AllowAccess } from '../settings/Access'
import type { ServerError } from '../api'
import { t } from '../i18n'
import type { Account } from '../../../server/api/accounts.js'

/*
 * Prompt shown by Save to contacts or Keep a copy when the account lacks permission (see server/contacts/save-contact.ts):
 * the user signs in to Google or Microsoft again to grant `save-contacts`, then the contact is saved. Esc closes it.
 */
export function SaveContactAccess({ account, title, error, onAllowed, onClose }: { account: Account; title: string; error: ServerError; onAllowed: () => void; onClose: () => void }) {
  return (
    <Ask title={title} detail={error.message} cancel={t('Not now')} answers={[]} onClose={onClose}>
      <AllowAccess account={account} permission={error.permission} onAllowed={onAllowed} />
    </Ask>
  )
}
