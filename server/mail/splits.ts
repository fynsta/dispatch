/*
 * A split inbox: saved searches marked `split` take the mail they find in the inbox into lists of their own, which the
 * UI shows as tabs above the list or under Inbox in the sidebar. A search saved in all accounts' inbox splits every
 * account's; one saved in an account's inbox splits that one. A message is in the first split, in the order the searches
 * are kept, that finds it; what none finds stays in the inbox's own list. A split with `notify` tells of new mail and
 * counts in the Dock's badge, as the inbox does; the others keep quiet.
 *
 * The lists and counts come from the copy of mail on this Mac (cache.js, `homeIn`), as { queries, homes, own }: the splits'
 * queries in order, which of them, by index, or -1 for the inbox's own list, are wanted, and the account's own
 * addresses, which `me` means.
 */

import { matches } from './query.ts'

export type SavedSearch = import('../api/settings.js').SavedSearch

export type Split = { queries: string[]; homes: number[]; own: string[] }

/**
 * The saved searches that split an account's inbox, in order.
 */
export const splitsOf: (searches: SavedSearch[] | undefined, accountId: string) => SavedSearch[] = (searches = [], accountId): SavedSearch[] =>
  searches.filter((s) => s.split && s.query?.trim() && !s.folder && (!s.role || s.role === 'inbox') && (!s.account || s.account === accountId))

/**
 * What of an account's inbox the split `id` has, or with none the inbox's own list: null when nothing splits it,
 * and no homes at all for a split that isn't this account's. `own` is the account's addresses, which `me` in a query
 * means, as in search.
 */
export function inboxOf(searches: SavedSearch[] | undefined, accountId: string, id: string | null | undefined, own: string[] = []): Split | null {
  const list = splitsOf(searches, accountId)
  if (!list.length) return id ? { queries: [], homes: [], own } : null
  const queries = list.map((s) => s.query)
  if (!id) return { queries, homes: [-1], own }
  const at = list.findIndex((s) => s.id === id)
  return { queries, homes: at < 0 ? [] : [at], own }
}

/**
 * What of an account's inbox tells of new mail and counts in the Dock: all of it but the quiet splits'; null for all of it.
 */
export function noisyOf(searches: SavedSearch[] | undefined, accountId: string, own: string[] = []): Split | null {
  const list = splitsOf(searches, accountId)
  if (!list.some((s) => !s.notify)) return null
  return { queries: list.map((s) => s.query), homes: [-1, ...list.flatMap((s, i) => (s.notify ? [i] : []))], own }
}

/**
 * The split a message arriving in an account's inbox goes to, or undefined for the inbox's own list; `own` the account's addresses.
 */
export const splitOf: (searches: SavedSearch[] | undefined, accountId: string, message: import('./query.ts').Matched, now?: Date, own?: string[]) => SavedSearch | undefined = (searches, accountId, message, now = new Date(), own = []): SavedSearch | undefined => splitsOf(searches, accountId).find((s) => matches(s.query, message, now, own))
