import { getAccount, listAccounts, settings, updateSettings } from '../accounts/accounts.js'
import { callOff, doer, rewrite, say, told, wait, waitingOf } from '../contacts/writing.js'
import * as log from '../log.js'
import { deleteFilter, filters, saveFilter } from './mailbox.js'
import { unreachable } from './reach.js'
import { t } from '../words.js'

// Blocking someone: a filter in every account that sends their mail to Trash, read, made where the account keeps its filters
// (Gmail, Outlook, Sieve, or Dispatch for other hosts), so it works with Dispatch closed wherever the host runs it.
// The filters made are kept by address in settings.blocked, { [address]: [{ accountId, id }] }, to take away on unblocking.

// A block matches the sender's address exactly; one made before `sender` was, and Gmail's read back, have it in `from`.
const isBlock = (address) => (rule) =>
  Object.keys(rule.when ?? {}).length === 1 && [rule.when.sender, rule.when.from].some((a) => a?.toLowerCase() === address) && rule.then?.trash

const ids = ({ rules = [], foreign = [] }) => [...rules, ...foreign].map((r) => r.id)

// Blocking is copy-first (see COPY-FIRST.md): the address is in settings.blocked at once, and the filters are made behind,
// in every account at once, by contacts/writing.js's queue, on a line of the address's own. Unblocking the same way.
const line = (address) => `block ${address}`
const normal = (address) => String(address ?? '').trim().toLowerCase()
const blocked = () => settings().blocked ?? {}

/** Blocks `address` in every account: at once in the windows, and by filters as each account takes one. */
export function block(address) {
  address = normal(address)
  if (!address.includes('@')) throw new Error(t('That is no address.'))
  // An unblock still waiting is called off, and the filters it was to take away are the block again.
  const off = callOff((a) => a.kind === 'unblock' && a.address === address)
  updateSettings({ blocked: { ...blocked(), [address]: [...(blocked()[address] ?? []), ...off.flatMap((a) => a.entries)] } })
  // Blocked before, its filters are looked for again, and made where one has gone or was refused.
  if (!off.length && !waitingOf('block').some((a) => a.address === address)) wait({ kind: 'block', line: line(address), address })
  told()
  return { blocked: true }
}

/** Unblocks `address`: at once in the windows, its filters taken away behind. */
export function unblock(address) {
  address = normal(address)
  const off = callOff((a) => a.kind === 'block' && a.address === address)
  const { [address]: made = [], ...rest } = blocked()
  updateSettings({ blocked: rest })
  // A block being done hands the filters it makes still to this.
  const making = !off.length && waitingOf('block').some((a) => a.address === address)
  if (made.length || making) wait({ kind: 'unblock', line: line(address), address, entries: made })
  told()
  return {}
}

/** A filter made for `address`: the block's, or, unblocked meanwhile, that of the unblock waiting to take it away. */
function made(address, entry) {
  if (blocked()[address]) return updateSettings({ blocked: { ...blocked(), [address]: [...blocked()[address], entry] } })
  const unblocking = waitingOf('unblock').find((a) => a.address === address)
  rewrite((a) => (a.id === unblocking?.id ? { ...a, entries: [...a.entries, entry] } : a))
}

doer('block', {
  where: (action) => action.address,
  async run(action) {
    const { address } = action
    let away = null
    const refused = []
    await Promise.all(
      listAccounts()
        .filter((account) => !action.refused?.includes(account.id))
        .map(async (account) => {
          try {
            const before = new Set(ids(await filters(account)))
            if ((blocked()[address] ?? []).some((e) => e.accountId === account.id && before.has(e.id))) return
            const after = await saveFilter(account, { when: { sender: address }, then: { trash: true, read: true } })
            // The host answers with all its filters; the one made is the block among those that are new, never one the user had.
            const rule = after.rules.filter((r) => !before.has(r.id)).find(isBlock(address))
            if (rule) made(address, { accountId: account.id, id: rule.id })
          } catch (error) {
            if (unreachable(error)) return void (away = Object.assign(error, { place: account.email, account: account.id }))
            refused.push(account.id)
            say(t('{account} would not block {name}: {error}', { account: account.email, name: address, error: error.message }))
          }
        }),
    )
    log.info('block: blocked someone', { refused: refused.length, waiting: Boolean(away) })
    // Taken by no account, they aren't blocked.
    if (!away && refused.length && !blocked()[address]?.length) {
      const { [address]: none, ...rest } = blocked()
      updateSettings({ blocked: rest })
    }
    if (!away) return
    // Tried again later, where it couldn't be reached alone.
    rewrite((a) => (a.id === action.id ? { ...a, refused: [...(a.refused ?? []), ...refused] } : a))
    throw away
  },
  refused: (action, error) => say(t('Could not block {name}: {error}', { name: action.address, error: error.message })),
})

doer('unblock', {
  where: (action) => action.address,
  async run(action) {
    const { address } = action
    const left = []
    let away = null
    for (const entry of action.entries) {
      try {
        await deleteFilter(getAccount(entry.accountId), entry.id)
      } catch (error) {
        // An account removed since took its filters with it, and one deleted elsewhere is gone already.
        if (error.code === 'NO_ACCOUNT' || /not found|no such|404/i.test(error.message)) continue
        if (unreachable(error)) {
          away ??= Object.assign(error, { place: getAccount(entry.accountId).email, account: entry.accountId })
          left.push(entry)
          continue
        }
        // A filter that wouldn't go is the block still there: they show blocked again, to unblock again.
        say(t('{account} would not unblock {name}: {error}', { account: getAccount(entry.accountId).email, name: address, error: error.message }), true)
        updateSettings({ blocked: { ...blocked(), [address]: [...(blocked()[address] ?? []), entry] } })
      }
    }
    log.info('block: unblocked someone', { entries: action.entries.length, waiting: left.length })
    if (!away) return
    rewrite((a) => (a.id === action.id ? { ...a, entries: left } : a))
    throw away
  },
  refused: (action, error) => say(t('Could not unblock {name}: {error}', { name: action.address, error: error.message }), true),
})
