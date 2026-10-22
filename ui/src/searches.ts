import type { FilterWhen, SavedSearch } from './api'
import type { View } from './Sidebar'

/** The list a saved search searches in: the view it was saved in. */
export const viewOf = (s: SavedSearch): View => ({ account: s.account, folder: s.folder, role: s.role })

const sameView = (a: View, b: View) => (a.account ?? '') === (b.account ?? '') && (a.folder ?? '') === (b.folder ?? '') && (a.role ?? '') === (b.role ?? '')

/** The saved search the list shows, if what it searches for, and where, is one. */
export const savedShown = (searches: SavedSearch[], view: View, search: string): SavedSearch | undefined =>
  search ? searches.find((s) => s.query === search && sameView(viewOf(s), view)) : undefined

/** A search to keep by `name`, made in `view`: an ID none of the others has, and only the parts of the view it has. */
export function savedOf(searches: SavedSearch[], name: string, query: string, view: View): SavedSearch {
  let n = searches.length + 1
  while (searches.some((s) => s.id === `s${n}`)) n++
  const { account, folder, role } = view
  return { id: `s${n}`, name, query, ...(account && { account }), ...(folder && { folder }), ...(role && { role }) }
}

/** The saved searches under the search field: those whose name or words have what is typed, all of them while nothing is. */
export function suggested(searches: SavedSearch[], typed: string, shown?: string, most = 8): SavedSearch[] {
  const text = typed.trim().toLowerCase()
  return searches.filter((s) => s.id !== shown && (!text || s.name.toLowerCase().includes(text) || s.query.toLowerCase().includes(text))).slice(0, most)
}

/** A search's terms, as the server reads them: words, "phrases" and key:value, a term with spaces in quotes. */
const terms = (query: string) => query.match(/-?(?:[a-z_]+:)?(?:"[^"]*"|\S+)/gi) ?? []
const unquoted = (value: string) => value.replace(/^"(.*)"$/, '$1')

/**
 * What a filter made from a search is for, of what filters have: from:, to:, subject:, has:attachment and plain words.
 * What a filter can't be for (is:unread, before:, -, OR, in:, …) is `left` out, to be said so.
 */
export function whenOf(query: string): { when: FilterWhen; left: string[] } {
  const when: FilterWhen = {}
  const words: string[] = []
  const left: string[] = []
  const add = (key: 'from' | 'to' | 'subject', value: string, term: string) => (when[key] ? left.push(term) : (when[key] = unquoted(value)))
  for (const term of terms(query)) {
    const [, key, value] = term.match(/^([a-z_]+):(.+)$/i) ?? []
    if (term.startsWith('-') || term === 'OR') left.push(term)
    else if (!key) words.push(unquoted(term))
    else if (key === 'from' || key === 'to' || key === 'subject') add(key, value, term)
    else if (key === 'has' && value === 'attachment') when.attachment = true
    else left.push(term)
  }
  if (words.length) when.words = words.join(' ')
  return { when, left }
}
