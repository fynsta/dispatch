import { getAccount, listAccounts, settings, updateSettings } from '../accounts/accounts.js'
import * as log from '../log.js'
import { deleteFilter, filters, saveFilter } from './mailbox.js'
import { t } from '../words.js'

// Blocking someone: a filter in every account that sends their mail to Trash, read, made where the account keeps its filters
// (Gmail, Outlook, Sieve, or Dispatch for other hosts), so it works with Dispatch closed wherever the host runs it.
// The filters made are kept by address in settings.blocked, { [address]: [{ accountId, id }] }, to take away on unblocking.

// A block matches the sender's address exactly; one made before `sender` was, and Gmail's read back, have it in `from`.
const isBlock = (address) => (rule) =>
  Object.keys(rule.when ?? {}).length === 1 && [rule.when.sender, rule.when.from].some((a) => a?.toLowerCase() === address) && rule.then?.trash

const ids = ({ rules = [], foreign = [] }) => [...rules, ...foreign].map((r) => r.id)

/** Blocks `address` in every account; answers with the accounts it could not be blocked in, and why. */
export async function block(address) {
  address = address.trim().toLowerCase()
  if (!address.includes('@')) throw new Error(t('That is no address.'))
  const made = []
  const failed = []
  // Blocked before: the filters made then are still the block where they are, and are kept for unblocking.
  const earlier = settings().blocked?.[address] ?? []
  for (const account of listAccounts()) {
    try {
      const before = new Set(ids(await filters(account)))
      const kept = earlier.find((e) => e.accountId === account.id && before.has(e.id))
      if (kept) {
        made.push(kept)
        continue
      }
      const after = await saveFilter(account, { when: { sender: address }, then: { trash: true, read: true } })
      // The host answers with all its filters; the one made is the block among those that are new, never one the user had.
      const rule = after.rules.filter((r) => !before.has(r.id)).find(isBlock(address))
      if (rule) made.push({ accountId: account.id, id: rule.id })
    } catch (error) {
      failed.push({ email: account.email, error: error.message })
      // One it can't be looked up in now may still be blocked there, and unblocking has to find it.
      made.push(...earlier.filter((e) => e.accountId === account.id))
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
  const left = []
  for (const entry of made) {
    try {
      await deleteFilter(getAccount(entry.accountId), entry.id)
    } catch (error) {
      // An account removed since took its filters with it.
      if (error.code !== 'NO_ACCOUNT' && !/not found|no such|404/i.test(error.message)) {
        failed.push({ accountId: entry.accountId, error: error.message })
        left.push(entry)
      }
    }
  }
  // A filter that wouldn't go stays remembered, so unblocking can be tried again.
  updateSettings({ blocked: left.length ? { ...rest, [address]: left } : rest })
  log.info('block: unblocked someone', { accounts: made.length, failed: failed.length })
  return { failed }
}
