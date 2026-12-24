import { call } from '../api'
import { t } from '../i18n'
import type { Command } from '../components/Palette'
import { failed } from '../toast'
import { windowItem } from '../components/inWindow'
import type { AppScope } from './scope'

type AccountScope = Pick<AppScope, 'data' | 'screen' | 'composer' | 'windows' | 'folderOps'>

export function accountMenu({ data, screen, composer, windows, folderOps }: AccountScope, accountId: string): Command[] {
  if (!data.accountOf(accountId)) return []
  const fetchNow = () => void call('POST /api/refresh', { accountId }).catch(failed(data.notify))
  const group = 'mail'
  return [
    { id: 'menu:write', label: t('New message'), group, run: () => composer.writeFrom(accountId) },
    { id: 'menu:read', label: t('Mark Inbox read'), group, run: () => folderOps.markInboxRead(accountId) },
    { id: 'menu:fetch', label: t('Fetch now'), group, run: fetchNow },
    ...windowItem(windows.inWindow({ account: accountId }), group),
    ...folderOps.folderMenu(accountId),
    { id: 'menu:settings', label: t('Account settings'), group: 'account', run: () => screen.openSettings('accounts', { name: 'settings', id: accountId }) },
  ]
}
