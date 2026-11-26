import { matches, type Matched } from '../query.ts'
import { FEEDS } from './listed.ts'
import type { SavedSearch } from '../api/settings.js'
import type { View } from '../api/mail.js'

export type Split = { queries: string[]; homes: number[]; own: string[] }

export const isInbox = ({ account, folder, role, label }: Pick<View, 'account' | 'folder' | 'role' | 'label'>) => !folder && !label && (!role || role === 'inbox') && account !== FEEDS

export const showsArrival = (view: View, accountId: string, split?: string) =>
  isInbox(view) && !view.q && (!view.account || view.account === accountId) && (view.split || undefined) === split

export const splitsOf: (searches: SavedSearch[] | undefined, accountId?: string) => SavedSearch[] = (searches = [], accountId): SavedSearch[] =>
  searches.filter((s) => s.split && s.query?.trim() && isInbox(s) && (!accountId || !s.account || s.account === accountId))

export function inboxOf(searches: SavedSearch[] | undefined, accountId: string, id: string | null | undefined, own: string[] = []): Split | null {
  const list = splitsOf(searches, accountId)
  if (!list.length) return id ? { queries: [], homes: [], own } : null
  const queries = list.map((s) => s.query)
  if (!id) return { queries, homes: [-1], own }
  const at = list.findIndex((s) => s.id === id)
  return { queries, homes: at < 0 ? [] : [at], own }
}

export function noisyOf(searches: SavedSearch[] | undefined, accountId: string, own: string[] = []): Split | null {
  const list = splitsOf(searches, accountId)
  if (!list.some((s) => !s.notify)) return null
  return { queries: list.map((s) => s.query), homes: [-1, ...list.flatMap((s, i) => (s.notify ? [i] : []))], own }
}

export const notifies = (split: SavedSearch | undefined) => !split || Boolean(split.notify)

export const splitOf: (searches: SavedSearch[] | undefined, accountId: string, message: Matched, now?: Date, own?: string[]) => SavedSearch | undefined = (searches, accountId, message, now = new Date(), own = []): SavedSearch | undefined => splitsOf(searches, accountId).find((s) => matches(s.query, message, now, own))
