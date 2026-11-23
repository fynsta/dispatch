/*
 * Split inbox: saved searches marked `split` pull matching inbox mail into their own lists, shown as tabs above the list
 * or under Inbox in the sidebar. A search saved for all accounts splits every account's inbox; one saved for an account
 * splits only that one. A message belongs to the first split (in saved order) that matches it; the rest stays in the
 * inbox's own list. A split with `notify` notifies and counts in the Dock badge; the others are quiet.
 *
 * Lists and counts come from the local cache (cache.ts, `homeIn`) given a Split: `queries` in order, `homes` (indexes of
 * the wanted queries, -1 for the inbox's own list) and `own`, the account's addresses that `me` stands for.
 */

import { matches, type Matched } from '../query.ts'
import type { SavedSearch } from '../api/settings.js'

export type Split = { queries: string[]; homes: number[]; own: string[] }

/** The saved searches that split an account's inbox, in order; without an account, those of the all-accounts inbox. */
export const splitsOf: (searches: SavedSearch[] | undefined, accountId?: string) => SavedSearch[] = (searches = [], accountId): SavedSearch[] =>
  searches.filter((s) => s.split && s.query?.trim() && !s.folder && (!s.role || s.role === 'inbox') && (!accountId || !s.account || s.account === accountId))

/**
 * The part of an account's inbox that split `id` holds, or the inbox's own list when `id` is empty. Null when nothing
 * splits the inbox; no homes for a split that belongs to another account. `own` is what `me` means in a query.
 */
export function inboxOf(searches: SavedSearch[] | undefined, accountId: string, id: string | null | undefined, own: string[] = []): Split | null {
  const list = splitsOf(searches, accountId)
  if (!list.length) return id ? { queries: [], homes: [], own } : null
  const queries = list.map((s) => s.query)
  if (!id) return { queries, homes: [-1], own }
  const at = list.findIndex((s) => s.id === id)
  return { queries, homes: at < 0 ? [] : [at], own }
}

/** The part of the inbox that notifies and counts in the Dock (everything but quiet splits); null means all of it. */
export function noisyOf(searches: SavedSearch[] | undefined, accountId: string, own: string[] = []): Split | null {
  const list = splitsOf(searches, accountId)
  if (!list.some((s) => !s.notify)) return null
  return { queries: list.map((s) => s.query), homes: [-1, ...list.flatMap((s, i) => (s.notify ? [i] : []))], own }
}

/** Whether mail in `split` (undefined for the inbox's own list) notifies and counts in the Dock. */
export const notifies = (split: SavedSearch | undefined) => !split || Boolean(split.notify)

/** The split an arriving inbox message belongs to, or undefined for the inbox's own list. */
export const splitOf: (searches: SavedSearch[] | undefined, accountId: string, message: Matched, now?: Date, own?: string[]) => SavedSearch | undefined = (searches, accountId, message, now = new Date(), own = []): SavedSearch | undefined => splitsOf(searches, accountId).find((s) => matches(s.query, message, now, own))
