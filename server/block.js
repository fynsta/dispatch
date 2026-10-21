import { getAccount, listAccounts, settings, updateSettings } from './accounts.js'
import * as log from './log.js'
import { deleteFilter, saveFilter } from './mailbox.js'

// Blocking someone: a filter in every account that sends their mail to Trash, made where the account keeps its filters
// (Gmail, Outlook, Sieve, or Dispatch for other hosts), so it works with Dispatch closed wherever the host runs it.
// The filters made are kept by address in settings.blocked, { [address]: [{ accountId, id }] }, to take away on unblocking.

const isBlock = (address) => (rule) => rule.when?.from?.toLowerCase() === address && rule.then?.trash && Object.keys(rule.when).length === 1

/** Blocks `address` in every account; answers with the accounts it could not be blocked in, and why. */
export async function block(address) {
  address = address.trim().toLowerCase()
  if (!address.includes('@')) throw new Error('That is no address.')
  const made = []
  const failed = []
  for (const account of listAccounts()) {
    try {
      const { rules } = await saveFilter(account, { when: { from: address }, then: { trash: true } })
      // The host answers with all its filters; the newest one that is this block is the one made.
      const rule = rules.filter(isBlock(address)).at(-1)
      if (rule) made.push({ accountId: account.id, id: rule.id })
    } catch (error) {
      failed.push({ email: account.email, error: error.message })
    }
  }
  if (made.length) updateSettings({ blocked: { ...settings().blocked, [address]: made } })
  log.info('block: blocked someone', { accounts: made.length, failed: failed.length })
  return { blocked: made.length > 0, failed }
}

/** Takes away the filters blocking `address`; one already deleted elsewhere is gone already. */
export async function unblock(address) {
  address = address.trim().toLowerCase()
  const { [address]: made = [], ...rest } = settings().blocked ?? {}
  const failed = []
  for (const { accountId, id } of made) {
    try {
      await deleteFilter(getAccount(accountId), id)
    } catch (error) {
      if (!/not found|no such|404/i.test(error.message)) failed.push({ accountId, error: error.message })
    }
  }
  updateSettings({ blocked: rest })
  log.info('block: unblocked someone', { accounts: made.length, failed: failed.length })
  return { failed }
}
