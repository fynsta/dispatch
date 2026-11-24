import { findAccount, getAccount, listAccounts, saveAccount, type Account } from '../accounts/accounts.ts'
import { settings, updateSettings } from '../settings.ts'
import { needsAccess } from '../accounts/apis.ts'
import { SHARED_READ_SCOPE, SHARED_SEND_SCOPE } from '../accounts/graph.ts'
import * as log from '../log.ts'
import { addressKey, isAddress } from '../text/addresses.ts'
import { mayUse } from '../accounts/oauth.ts'
import { t } from '../text/words.ts'
import { phrase } from '../text/i18n.ts'
import * as mailImap from './imap.ts'

export async function addShared(parentId: string, email: string, name = '') {
  const parent = getAccount(parentId)
  email = addressKey(email)
  if (parent.kind !== 'microsoft' || parent.via) throw new Error(t('Shared mailboxes are added through a Microsoft account.'))
  if (!isAddress(email)) throw new Error(t('That is no address.'))
  if (email === parent.email) throw new Error(t('{address} is this account’s own mailbox.', { address: email }))
  const other = listAccounts().find((candidate: Account) => candidate.email === email && candidate.via !== parent.id)
  if (other) throw new Error(t('{address} is in Dispatch already.', { address: email }))
  if (!(await mayUse(parent, [SHARED_READ_SCOPE, SHARED_SEND_SCOPE])))
    throw needsAccess('microsoft', phrase('Microsoft hasn’t allowed Dispatch to open shared mailboxes for this account yet.'), 'shared')

  const known = listAccounts().find((candidate: Account) => candidate.email === email)
  const account = { ...(known && { id: known.id }), kind: ('microsoft' as const), via: parent.id, name: name.trim() || known?.name || '', email, username: email, imap: parent.imap, smtp: parent.smtp }
  try {
    const client = await mailImap.connection({ ...account, id: known?.id ?? `${parent.id}-trying` })
    await client.logout()
  } catch (error) {
    log.warn('shared: could not open a shared mailbox', { account: parent.id, error })
    if ((error as { authenticationFailed?: boolean }).authenticationFailed) throw new Error(t('Your organisation hasn’t given you access to {address}, or there is no such mailbox. An Exchange admin can give you Full Access to it.', { address: email }))
    throw error
  }
  const saved = saveAccount(account)
  if (!known) {
    const { notifications = {} } = settings()
    updateSettings({ notifications: { ...notifications, left: [...new Set([...(notifications.left ?? []), saved.id])] } })
  }
  log.info('shared: added a shared mailbox', { account: saved.id, via: parent.id })
  return saved
}

export const sharedOf = (id: string): Account[] => listAccounts().filter((candidate: Account) => candidate.via === id)

let accountsChanged = () => {}
export const onAccountsChanged = (listener: () => void) => (accountsChanged = listener)

export function sendRefused(account: Pick<Account, 'id'>, refused: boolean, { onBehalf = false } = {}) {
  const current = findAccount(account.id)
  if (!current?.via) return
  const behalf = refused ? current.sendsOnBehalf : onBehalf ? (current.sendsOnBehalf ?? new Date().toISOString()) : undefined
  if (Boolean(current.sendRefused) === refused && current.sendsOnBehalf === behalf) return
  saveAccount({ ...current, sendRefused: refused ? new Date().toISOString() : undefined, sendsOnBehalf: behalf })
  log.info(refused ? 'shared: sending was refused' : onBehalf ? 'shared: sending on its behalf' : 'shared: sending as it', { account: current.id })
  accountsChanged()
}
