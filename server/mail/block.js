import { getAccount, listAccounts } from '../accounts/accounts.js'
import { onForget } from '../forget.js'
import { settings, updateSettings } from '../settings.js'
import { callOff, doer, say, told, wait } from '../contacts/writing.js'
import * as log from '../log.js'
import { deleteFilter, setBlocked } from './mailbox.js'
import { unreachable } from '../reach.js'
import { t } from '../words.js'

// Blocking someone: their address in settings.blocked, and in every account the filters that send blocked senders' mail
// to Spam (Trash on Gmail), read, kept where the account keeps its filters (Gmail, Outlook, Sieve, or Dispatch for other hosts), so they
// work with Dispatch closed wherever the host runs them. Blocked senders share them, one filter where the host takes them
// all, named “Blocked in Dispatch” in Outlook, so an account's rules don't fill with one per person (mailbox.setBlocked).
// What each account's hold is kept in settings.blockFilters, { [accountId]: [{ id, senders }] }, and they are left out of
// the filters Settings lists.
// Blocks made before kept a filter of their own per person and account, in settings.blocked, { [address]: [{ accountId, id }] }:
// they go once the account's shared filters hold the address, or it is unblocked.

// Blocking is copy-first (see COPY-FIRST.md): the address is in settings.blocked at once, and the filters change behind,
// by contacts/writing.js's queue, on a line of each account's own, to hold who is blocked by the time they are done.
const line = (accountId) => `blocked ${accountId}`
const normal = (address) => String(address ?? '').trim().toLowerCase()
const blocked = () => settings().blocked ?? {}
const madeFor = (accountId) => settings().blockFilters?.[accountId] ?? []
const keepMade = (accountId, made) => updateSettings({ blockFilters: { ...settings().blockFilters, [accountId]: made } })
/** The filters of blocks made before that an account still has, of `byAddress` (as settings.blocked). */
const oldIn = (byAddress, accountId) => Object.values(byAddress).flatMap((list) => list.filter((e) => e.accountId === accountId))

// A removed account's filters go with it; who is blocked stays blocked in the other accounts.
onForget((id) => {
  const { blocked: byAddress, blockFilters } = settings()
  const { [id]: _, ...otherFilters } = blockFilters ?? {}
  const without = (byAddress) => Object.fromEntries(Object.entries(byAddress).map(([key, list]) => [key, list.filter((e) => e.accountId !== id)]))
  updateSettings({ ...(byAddress && { blocked: without(byAddress) }), ...(blockFilters && { blockFilters: otherFilters }) })
})

/** Blocks `address` in every account: at once in the windows, and by filters as each account takes them. */
export function block(address) {
  address = normal(address)
  if (!address.includes('@')) throw new Error(t('That is no address.'))
  updateSettings({ blocked: { ...blocked(), [address]: blocked()[address] ?? [] } })
  update()
  told()
  return { blocked: true }
}

/** Unblocks `address`: at once in the windows, and in the filters behind. */
export function unblock(address) {
  address = normal(address)
  const { [address]: old = [], ...rest } = blocked()
  updateSettings({ blocked: rest })
  update(old)
  told()
  return {}
}

/**
 * Has every account's filters for blocked senders brought to who is blocked, behind; `old` are filters of blocks made before,
 * of someone unblocked, to take away with it. One change waits per account, as it reads who is blocked when it is done.
 */
function update(old = [], accounts = listAccounts()) {
  for (const account of accounts) {
    const off = callOff((a) => a.kind === 'blocked' && a.accountId === account.id)
    const gone = [...off.flatMap((a) => a.old ?? []), ...old.filter((e) => e.accountId === account.id)]
    wait({ kind: 'blocked', line: line(account.id), accountId: account.id, old: gone })
  }
}

/**
 * At the start: the accounts whose filters for blocked senders may not hold who is blocked are brought to it, those with
 * filters of blocks made before, and those added since someone was blocked.
 */
export function check() {
  const someone = Object.keys(blocked()).length > 0
  update([], listAccounts().filter((a) => oldIn(blocked(), a.id).length || (someone && !settings().blockFilters?.[a.id])))
}

doer('blocked', {
  where(action) {
    try {
      return getAccount(action.accountId).email
    } catch {
      return null
    }
  },
  async run(action) {
    let account
    try {
      account = getAccount(action.accountId)
    } catch (error) {
      // A removed account took its filters with it.
      if (error.code === 'NO_ACCOUNT') return
      throw error
    }
    const located = (error) => (unreachable(error) ? Object.assign(error, { place: account.email, account: account.id }) : error)
    try {
      keepMade(account.id, await setBlocked(account, Object.keys(blocked()), madeFor(account.id)))
    } catch (error) {
      if (error.made) keepMade(account.id, error.made)
      throw located(error)
    }
    // The shared filters hold everyone now: the filters of blocks made before go.
    const old = [...action.old, ...oldIn(blocked(), account.id)]
    for (const entry of old) {
      try {
        await deleteFilter(account, entry.id)
      } catch (error) {
        if (unreachable(error)) throw located(error)
        // One deleted elsewhere is gone already; another is left, as the shared filters block them anyway.
        if (!/not found|no such|404/i.test(error.message)) log.warn('block: an old filter would not go', { account: account.id, error })
      }
    }
    if (old.length) updateSettings({ blocked: Object.fromEntries(Object.entries(blocked()).map(([address, list]) => [address, list.filter((e) => e.accountId !== account.id)])) })
    log.info('block: filters hold who is blocked', { account: account.id, old: old.length })
  },
  refused: (action, error) => say(t('{account} would not change its filters for blocked senders: {error}', { account: getAccount(action.accountId).email, error: error.message }), true),
})

// What waited when Dispatch last quit, from before blocked senders shared their filters: done as the shared ones are.
doer('block', { where: (action) => action.address, run: () => update(), refused: () => {} })
doer('unblock', { where: (action) => action.address, run: (action) => update(action.entries), refused: () => {} })
