import { getAccount, listAccounts } from '../accounts/accounts.ts'
import { onForget } from '../forget.ts'
import { settings, updateSettings } from '../settings.ts'
import { callOff, doer, say, told, wait } from '../contacts/writing.ts'
import * as log from '../log.ts'
import { deleteFilter, setBlocked } from './mailbox.ts'
import { unreachable } from '../reach.ts'
import { t } from '../words.ts'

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
export type Blocked = NonNullable<import('../api/settings.js').Settings['blocked']>
export type Old = Blocked[string][number]
export type Made = import('./mailbox.ts').Made
export type Action = import('../contacts/writing.ts').Action & { kind: 'blocked'; accountId: string; old: Old[] }

const line = (accountId: string) => `blocked ${accountId}`
const normal = (address: unknown) => String(address ?? '').trim().toLowerCase()
const blocked = (): Blocked => settings().blocked ?? {}
const madeFor = (accountId: string): Made[] => settings().blockFilters?.[accountId] ?? []
const keepMade = (accountId: string, made: Made[]) => updateSettings({ blockFilters: { ...settings().blockFilters, [accountId]: made } })
/** The filters of blocks made before that an account still has, of `byAddress` (as settings.blocked). */
const oldIn = (byAddress: Blocked, accountId: string) => Object.values(byAddress).flatMap((list) => list.filter((e) => e.accountId === accountId))

// A removed account's filters go with it; who is blocked stays blocked in the other accounts.
onForget((id: string) => {
  const { blocked: byAddress, blockFilters } = settings()
  const { [id]: _, ...otherFilters } = blockFilters ?? {}
  const without = (byAddress: Blocked) => Object.fromEntries(Object.entries(byAddress).map(([key, list]) => [key, list.filter((e) => e.accountId !== id)]))
  updateSettings({ ...(byAddress && { blocked: without(byAddress) }), ...(blockFilters && { blockFilters: otherFilters }) })
})

/**
 * Blocks `address` in every account: at once in the windows, and by filters as each account takes them.
 */
export function block(address: string) {
  address = normal(address)
  if (!address.includes('@')) throw new Error(t('That is no address.'))
  updateSettings({ blocked: { ...blocked(), [address]: blocked()[address] ?? [] } })
  update()
  told()
  return { blocked: true }
}

/**
 * Unblocks `address`: at once in the windows, and in the filters behind.
 */
export function unblock(address: string) {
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
function update(old: Old[] = [], accounts: import('../accounts/accounts.ts').Account[] = listAccounts()) {
  for (const account of accounts) {
    const off = (callOff((a) => a.kind === 'blocked' && a.accountId === account.id) as Action[])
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
  update([], listAccounts().filter((a: import('../accounts/accounts.ts').Account) => oldIn(blocked(), a.id).length || (someone && !settings().blockFilters?.[a.id])))
}

doer('blocked', {
  where(action: Action) {
    try {
      return getAccount(action.accountId).email
    } catch {
      return null
    }
  },
  async run(action: Action) {
    let account: import('../accounts/accounts.ts').Account
    try {
      account = getAccount(action.accountId)
    } catch (error) {
      // A removed account took its filters with it.
      if ((error as { code?: string }).code === 'NO_ACCOUNT') return
      throw error
    }
    const located = (error: Error) => (unreachable(error) ? Object.assign(error, { place: account.email, account: account.id }) : error)
    try {
      keepMade(account.id, await setBlocked(account, Object.keys(blocked()), madeFor(account.id)))
    } catch (error) {
      const failed = (error as Error & { made?: Made[] })
      if (failed.made) keepMade(account.id, failed.made)
      throw located(failed)
    }
    // The shared filters hold everyone now: the filters of blocks made before go.
    const old = [...action.old, ...oldIn(blocked(), account.id)]
    for (const entry of old) {
      try {
        await deleteFilter(account, entry.id)
      } catch (error) {
        if (unreachable(error)) throw located((error as Error))
        // One deleted elsewhere is gone already; another is left, as the shared filters block them anyway.
        if (!/not found|no such|404/i.test((error as Error).message)) log.warn('block: an old filter would not go', { account: account.id, error })
      }
    }
    if (old.length) updateSettings({ blocked: Object.fromEntries(Object.entries(blocked()).map(([address, list]) => [address, list.filter((e) => e.accountId !== account.id)])) })
    log.info('block: filters hold who is blocked', { account: account.id, old: old.length })
  },
  refused: (action: Action, error: Error) => say(t('{account} would not change its filters for blocked senders: {error}', { account: getAccount(action.accountId).email, error: error.message }), true),
})

// What waited when Dispatch last quit, from before blocked senders shared their filters: done as the shared ones are.
export type Before = { address: string; entries?: Old[] }
doer('block', { where: (action: Before) => action.address, run: async () => update(), refused: () => {} })
doer('unblock', { where: (action: Before) => action.address, run: async (action: Before) => update(action.entries), refused: () => {} })
