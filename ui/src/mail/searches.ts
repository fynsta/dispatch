import { has } from '../../../server/text/fold.ts'
import { isInbox, splitsOf } from '../../../server/mail/splits.ts'
import { sectionOf } from '../app/sections'
import type { View } from '../app/view'
import type { SavedSearch, SearchScope } from '../../../server/api/settings.js'

export const viewOf = (s: SavedSearch): View => ({ account: s.account, folder: s.folder, role: s.role })

export const splittable = (view: View) => isInbox(view) && sectionOf(view) === 'mail'

export const splitsIn = (searches: SavedSearch[], view: View): SavedSearch[] => (splittable(view) ? splitsOf(searches, view.account) : [])

export const totalOf = (counts: Record<string, number> | number[]) => Object.values(counts).reduce((sum, n) => sum + n, 0)

export function unreadIn(counts: Record<string, Record<string, number>>, view: View, split = '', unread: Record<string, number> = {}): number | undefined {
  const ids = view.account ? [view.account] : [...new Set([...Object.keys(counts), ...Object.keys(unread)])]
  const perAccount = ids.map((id) => counts[id]?.[split] ?? (split === '' && !counts[id] && !view.account ? unread[id] : undefined)).filter((n) => n !== undefined)
  return perAccount.length ? totalOf(perAccount) : undefined
}

const sameView = (a: View, b: View) => (a.account ?? '') === (b.account ?? '') && (a.folder ?? '') === (b.folder ?? '') && (a.role ?? '') === (b.role ?? '')

export const savedShown = (searches: SavedSearch[], view: View, search: string, scope: SearchScope): SavedSearch | undefined =>
  search ? searches.find((s) => s.query === search && sameView(viewOf(s), view) && (s.scope ?? 'all') === scope) : undefined

export function savedOf(searches: SavedSearch[], name: string, query: string, view: View): SavedSearch {
  let n = searches.length + 1
  while (searches.some((s) => s.id === `s${n}`)) n++
  const { account, folder, role } = view
  return { id: `s${n}`, name, query, ...(account && { account }), ...(folder && { folder }), ...(role && { role }) }
}

export function suggested(searches: SavedSearch[], typed: string, shown?: string): SavedSearch[] {
  const text = typed.trim()
  return searches.filter((s) => s.id !== shown && (!text || has(s.name, text) || has(s.query, text))).slice(0, 8)
}

export function recentOf(recent: string[], typed: string, searches: SavedSearch[]): string[] {
  const text = typed.trim()
  return recent.filter((q) => q.toLowerCase() !== text.toLowerCase() && (!text || has(q, text)) && !searches.some((s) => s.query === q)).slice(0, 5)
}

export const recentKey = (inFeeds: boolean) => (inFeeds ? 'recentFeedSearches' : 'recentSearches')

export const withRecent = (recent: string[], query: string) => [query, ...recent.filter((q) => q !== query)].slice(0, 8)
