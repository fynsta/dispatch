import { getAccount, listAccounts, saveAccount, settings, updateSettings } from './accounts.js'
import { needsAccess } from './apis.js'
import { SHARED_READ_SCOPE, SHARED_SEND_SCOPE } from './graph.js'
import * as log from './log.js'
import * as mail from './mail.js'
import { mayUse } from './oauth.js'

/*
 * Microsoft shared mailboxes (see GROUPS.md), each an account of its own with `via` the ID of the Microsoft account it was
 * added through, which has Full Access to it. It has no sign-in or secret: its tokens are that account's (oauth.js), IMAP
 * logs in with its address as the user, as Microsoft has it for shared mailboxes, Graph asks for `users/<its address>/…`
 * (apis.js), and sending goes from it (send.js). Its notifications start off, as a team's inbox has mail for everyone.
 */

/** Adds the shared mailbox at `email` through the Microsoft account `parentId`, once it opens; the same one again replaces it. */
export async function addShared(parentId, email, name = '') {
  const parent = getAccount(parentId)
  email = String(email ?? '').trim().toLowerCase()
  if (parent.kind !== 'microsoft' || parent.via) throw new Error('Shared mailboxes are added through a Microsoft account.')
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('That is no address.')
  if (email === parent.email) throw new Error(`${email} is this account’s own mailbox.`)
  const other = listAccounts().find((a) => a.email === email && a.via !== parent.id)
  if (other) throw new Error(`${email} is in Dispatch already.`)
  if (!(await mayUse(parent, [SHARED_READ_SCOPE, SHARED_SEND_SCOPE])))
    throw needsAccess('microsoft', 'Microsoft hasn’t allowed Dispatch to open shared mailboxes for this account yet.', 'shared')

  const known = listAccounts().find((a) => a.email === email)
  const account = { ...(known && { id: known.id }), kind: 'microsoft', via: parent.id, name: name.trim() || known?.name || '', email, username: email, imap: parent.imap, smtp: parent.smtp }
  try {
    const client = await mail.connection({ ...account, id: known?.id ?? `${parent.id}-trying` })
    await client.logout()
  } catch (error) {
    log.warn('shared: could not open a shared mailbox', { account: parent.id, error })
    if (error.authenticationFailed) throw new Error(`Your organisation hasn’t given you access to ${email}, or there is no such mailbox. An Exchange admin can give you Full Access to it.`)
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

/** The shared mailboxes added through the account `id`, which go with it. */
export const sharedOf = (id) => listAccounts().filter((a) => a.via === id)
