import { accountName } from '../../../server/accounts/names.ts'
import { labelsAreFolders } from '../../../server/mail/providers.ts'
import { Confirm } from '../components/Confirm'
import { t, tn } from '../i18n'
import type { Account } from '../../../server/api/accounts.js'
import type { Folder, FolderSize } from '../../../server/api/mail.js'

export type Trash = { account: Account; folder: Folder; size?: FolderSize }

const whatGoes = (account: Account, { messages }: FolderSize) =>
  !messages
    ? t('It holds no messages.')
    : labelsAreFolders(account)
      ? tn(messages, 'Its {n} message stays in All Mail.', 'Its {n} messages stay in All Mail.')
      : tn(messages, '{n} message will be deleted.', '{n} messages will be deleted.')

export function DeleteFolder({ account, folder, size, onConfirm, onClose }: { account: Account; folder: Folder; size?: FolderSize; onConfirm: () => void; onClose: () => void }) {
  return (
    <Confirm
      title={t('Delete {folder}?', { folder: folder.name })}
      detail={[size && size.folders > 1 ? tn(size.folders - 1, 'The {n} folder in it goes too.', 'The {n} folders in it go too.') : '', size ? whatGoes(account, size) : t('Counting…')]
        .filter(Boolean)
        .join(' ')}
      confirm={t('Delete {folder}', { folder: folder.name })}
      cancel={t('Keep')}
      danger
      waiting={!size}
      onConfirm={onConfirm}
      onClose={onClose}
    />
  )
}

export function ClearTrash({ trashes, onConfirm, onClose }: { trashes: Trash[]; onConfirm: () => void; onClose: () => void }) {
  const counted = trashes.every((trash) => trash.size)
  const total = trashes.reduce((sum, trash) => sum + (trash.size?.messages ?? 0), 0)
  if (trashes.length === 1) {
    const [{ account, size }] = trashes
    return (
      <Confirm
        title={t('Clear Trash of {account}?', { account: accountName(account) })}
        detail={
          size
            ? size.messages
              ? tn(size.messages, 'Its {n} message is deleted for good. This can’t be undone.', 'Its {n} messages are deleted for good. This can’t be undone.')
              : t('It holds no messages, so nothing is deleted for good. This can’t be undone.')
            : t('Everything in it is deleted for good. This can’t be undone.')
        }
        confirm={t('Delete for good')}
        cancel={t('Keep')}
        danger
        waiting={!size}
        onConfirm={onConfirm}
        onClose={onClose}
      />
    )
  }
  const each = trashes.map((trash) => t('{n} in {account}', { n: trash.size ? trash.size.messages : '…', account: accountName(trash.account) })).join(', ')
  return (
    <Confirm
      title={t('Clear Trash of all {n} accounts?', { n: trashes.length })}
      detail={t('Everything in each account’s Trash is deleted for good: {each}.', { each })}
      careful={
        counted
          ? tn(total, 'The {n} message goes at once, from every account, and can’t be brought back.', 'All {n} messages go at once, from every account, and can’t be brought back.')
          : t('All of it goes at once, from every account, and can’t be brought back.')
      }
      confirm={counted ? tn(total, 'Delete {n} message for good', 'Delete {n} messages for good') : t('Delete all for good')}
      cancel={t('Keep')}
      danger
      waiting={!counted}
      onConfirm={onConfirm}
      onClose={onClose}
    />
  )
}
