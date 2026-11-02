import { getAccount, listAccounts } from '../accounts/accounts.ts'
import { onForget } from '../forget.ts'
import { settings, updateSettings } from '../settings.ts'
import { callOff, doer, say, told, wait } from '../contacts/writing.ts'
import * as log from '../log.ts'
import { deleteFilter, setBlocked } from './mailbox.ts'
import { unreachable } from '../reach.ts'
import { t } from '../words.ts'

// Blocking a sender: the address goes into settings.blocked, and every account gets filters that move blocked senders'
// mail to Spam (Trash on Gmail), marked read. They live wherever the account keeps filters (Gmail, Outlook, Sieve, or
// Dispatch itself for other hosts), so they work while Dispatch is closed. Senders share filters (one filter where the
// host allows many addresses; named “Blocked in Dispatch” in Outlook) so rules don't pile up per person
// (mailbox.setBlocked). Each account's filters are stored in settings.blockFilters, { [accountId]: [{ id, senders }] },
// and are hidden from the filter list in Settings.
// Legacy: blocks used to create one filter per person and account (settings.blocked, { [address]: [{ accountId, id }] });
// they are deleted once the account's shared filters cover the address, or when it is unblocked.

// Copy-first (see COPY-FIRST.md): settings.blocked changes immediately; the filters follow through the
// contacts/writing.ts queue, one line per account, and end up matching whoever is blocked at that time.
export type Blocked = NonNullable<import('../api/settings.js').Settings['blocked']>
export type Old = Blocked[string][number]
export type Made = import('./mailbox.ts').Made
export type Action = import('../contacts/writing.ts').Action & { kind: 'blocked'; accountId: string; old: Old[] }

const line = (accountId: string) => `blocked ${accountId}`
const normal = (address: unknown) => String(address ?? '').trim().toLowerCase()
const blocked = (): Blocked => settings().blocked ?? {}
const madeFor = (accountId: string): Made[] => settings().blockFilters?.[accountId] ?? []
const keepMade = (accountId: string, made: Made[]) => updateSettings({ blockFilters: { ...settings().blockFilters, [accountId]: made } })
/** The legacy per-person filters of `byAddress` (shaped like settings.blocked) that still exist in the account. */
const oldIn = (byAddress: Blocked, accountId: string) => Object.values(byAddress).flatMap((list) => list.filter((e) => e.accountId === accountId))

// Removing an account drops its filter records; blocked addresses stay blocked in the other accounts.
onForget((id: string) => {
  const { blocked: byAddress, blockFilters } = settings()
  const { [id]: _, ...otherFilters } = blockFilters ?? {}
  const without = (byAddress: Blocked) => Object.fromEntries(Object.entries(byAddress).map(([key, list]) => [key, list.filter((e) => e.accountId !== id)]))
  updateSettings({ ...(byAddress && { blocked: without(byAddress) }), ...(blockFilters && { blockFilters: otherFilters }) })
})

/** Blocks `address` in every account: immediately in the windows, via filters as each account accepts them. */
export function block(address: string) {
  address = normal(address)
  if (!address.includes('@')) throw new Error(t('That is no address.'))
  updateSettings({ blocked: { ...blocked(), [address]: blocked()[address] ?? [] } })
  update()
  told()
  return { blocked: true }
}

/** Unblocks `address`: immediately in the windows, then in the filters. */
export function unblock(address: string) {
  address = normal(address)
  const { [address]: old = [], ...rest } = blocked()
  updateSettings({ blocked: rest })
  update(old)
  told()
  return {}
}

/**
 * Queues an update of each account's blocked-sender filters to match who is blocked. `old` holds legacy filters of a
 * just-unblocked address to delete. Only one change is queued per account; it reads the blocked list when it runs.
 */
function update(old: Old[] = [], accounts: import('../accounts/accounts.ts').Account[] = listAccounts()) {
  for (const account of accounts) {
    const off = (callOff((a) => a.kind === 'blocked' && a.accountId === account.id) as Action[])
    const gone = [...off.flatMap((a) => a.old ?? []), ...old.filter((e) => e.accountId === account.id)]
    wait({ kind: 'blocked', line: line(account.id), accountId: account.id, old: gone })
  }
}

/** At startup, updates accounts whose filters may be out of date: those with legacy filters and those added after someone was blocked. */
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
      // The account was removed, and its filters with it.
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
    // The shared filters cover everyone now, so the legacy per-person filters can go.
    const old = [...action.old, ...oldIn(blocked(), account.id)]
    for (const entry of old) {
      try {
        await deleteFilter(account, entry.id)
      } catch (error) {
        if (unreachable(error)) throw located((error as Error))
        // Already deleted elsewhere is fine; other failures are only logged because the shared filters block the sender anyway.
        if (!/not found|no such|404/i.test((error as Error).message)) log.warn('block: an old filter would not go', { account: account.id, error })
      }
    }
    if (old.length) updateSettings({ blocked: Object.fromEntries(Object.entries(blocked()).map(([address, list]) => [address, list.filter((e) => e.accountId !== account.id)])) })
    log.info('block: filters hold who is blocked', { account: account.id, old: old.length })
  },
  refused: (action: Action, error: Error) => say(t('{account} would not change its filters for blocked senders: {error}', { account: getAccount(action.accountId).email, error: error.message }), true),
})

// Queued actions saved by older versions (before filters were shared); handled by the shared-filter update.
export type Before = { address: string; entries?: Old[] }
doer('block', { where: (action: Before) => action.address, run: async () => update(), refused: () => {} })
doer('unblock', { where: (action: Before) => action.address, run: async (action: Before) => update(action.entries), refused: () => {} })
