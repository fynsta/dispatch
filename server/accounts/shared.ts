import { getAccount, listAccounts, saveAccount } from './accounts.ts'
import { settings, updateSettings } from '../settings.ts'
import { needsAccess } from './apis.ts'
import { SHARED_READ_SCOPE, SHARED_SEND_SCOPE } from './graph.ts'
import * as log from '../log.ts'
import { isAddress } from '../mail/addresses.ts'
import * as mail from '../mail/mail.ts'
import { mayUse } from './oauth.ts'
import { phrase, t } from '../words.ts'

/*
 * Microsoft shared mailboxes (see GROUPS.md), each an account of its own with `via` the ID of the Microsoft account it was
 * added through, which has Full Access to it. It has no sign-in or secret: its tokens are that account's (oauth.js), IMAP
 * logs in with its address as the user, as Microsoft has it for shared mailboxes, Graph asks for `users/<its address>/…`
 * (apis.js), and sending goes from it (send.js). Its notifications start off, as a team's inbox has mail for everyone.
 */

export type Account = import('./accounts.ts').Account

/**
 * Adds the shared mailbox at `email` through the Microsoft account `parentId`, once it opens; the same one again replaces it.
 */
export async function addShared(parentId: string, email: string, name = '') {
  const parent = getAccount(parentId)
  email = String(email ?? '').trim().toLowerCase()
  if (parent.kind !== 'microsoft' || parent.via) throw new Error(t('Shared mailboxes are added through a Microsoft account.'))
  if (!isAddress(email)) throw new Error(t('That is no address.'))
  if (email === parent.email) throw new Error(t('{address} is this account’s own mailbox.', { address: email }))
  const other = listAccounts().find((a: Account) => a.email === email && a.via !== parent.id)
  if (other) throw new Error(t('{address} is in Dispatch already.', { address: email }))
  if (!(await mayUse(parent, [SHARED_READ_SCOPE, SHARED_SEND_SCOPE])))
    throw needsAccess('microsoft', phrase('Microsoft hasn’t allowed Dispatch to open shared mailboxes for this account yet.'), 'shared')

  const known = listAccounts().find((a: Account) => a.email === email)
  const account = { ...(known && { id: known.id }), kind: ('microsoft' as const), via: parent.id, name: name.trim() || known?.name || '', email, username: email, imap: parent.imap, smtp: parent.smtp }
  try {
    const client = await mail.connection({ ...account, id: known?.id ?? `${parent.id}-trying` })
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

/**
 * The shared mailboxes added through the account `id`, which go with it.
 */
export const sharedOf = (id: string): Account[] => listAccounts().filter((a: Account) => a.via === id)

let accountsChanged = () => {}
/**
 * `listener` hears when a shared mailbox's account changes by itself, as when sending from it was refused.
 */
export const onAccountsChanged = (listener: () => void) => (accountsChanged = listener)

/**
 * Remembers that Exchange refused to send from the shared mailbox (`refused`), as `sendRefused`, when, so the composer
 * warns before the next message from it; or that a message went, which forgets it, and whether it went only on the
 * mailbox's behalf (`onBehalf`), as `sendsOnBehalf`, since when, which the UI says once. No API says what a member may
 * send as, so this is all Dispatch knows of it.
 */
export function sendRefused(account: Pick<Account, 'id'>, refused: boolean, { onBehalf = false } = {}) {
  const current: Account | undefined = listAccounts().find((a: Account) => a.id === account.id)
  if (!current?.via) return
  const behalf = refused ? current.sendsOnBehalf : onBehalf ? (current.sendsOnBehalf ?? new Date().toISOString()) : undefined
  if (Boolean(current.sendRefused) === refused && current.sendsOnBehalf === behalf) return
  saveAccount({ ...current, sendRefused: refused ? new Date().toISOString() : undefined, sendsOnBehalf: behalf })
  log.info(refused ? 'shared: sending was refused' : onBehalf ? 'shared: sending on its behalf' : 'shared: sending as it', { account: current.id })
  accountsChanged()
}
