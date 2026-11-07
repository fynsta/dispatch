import { suggest } from '../compose/AddressInput'
import { has } from '../../../server/text/fold.ts'
import { CONTACTS, FEEDS } from '../api'
import type { View } from './Sidebar'
import type { Contact } from '../../../server/api/people.js'
import type { FilterWhen } from '../../../server/api/mail.js'
import type { SavedSearch } from '../../../server/api/settings.js'
import { phrase } from '../../../server/text/i18n.ts'

/** The view a saved search runs in: the one it was saved in. */
export const viewOf = (s: SavedSearch): View => ({ account: s.account, folder: s.folder, role: s.role })

/** Whether the view is an inbox that can be split: all accounts' or one account's, not feeds or contacts. */
export const splittable = (view: View) => !view.folder && (!view.role || view.role === 'inbox') && view.account !== FEEDS && view.account !== CONTACTS

/**
 * The splits of an inbox, in order (same rule as server/mail/splits.ts): saved searches marked as splits that were
 * saved in the all-accounts inbox or this account's. The all-accounts inbox shows every account's splits, each with
 * that account's mail.
 */
export const splitsIn = (searches: SavedSearch[], view: View): SavedSearch[] =>
  splittable(view) ? searches.filter((s) => s.split && s.query.trim() && splittable(viewOf(s)) && (!view.account || !s.account || s.account === view.account)) : []

/**
 * The unread count of a split ('' is the inbox's own list) from each account's counts: one account's, or the sum
 * over all accounts; undefined while no account has a count.
 */
export function unreadIn(counts: Record<string, Record<string, number>>, view: View, split = '', unread: Record<string, number> = {}): number | undefined {
  // An account that no split touches has its whole inbox in the inbox's own list, so its plain unread count applies.
  const ids = view.account ? [view.account] : [...new Set([...Object.keys(counts), ...Object.keys(unread)])]
  const perAccount = ids.map((id) => counts[id]?.[split] ?? (split === '' && !counts[id] && !view.account ? unread[id] : undefined)).filter((n) => n !== undefined)
  return perAccount.length ? perAccount.reduce((sum, n) => sum + n, 0) : undefined
}

const sameView = (a: View, b: View) => (a.account ?? '') === (b.account ?? '') && (a.folder ?? '') === (b.folder ?? '') && (a.role ?? '') === (b.role ?? '')

/** The saved search matching the current query and view, if any. */
export const savedShown = (searches: SavedSearch[], view: View, search: string): SavedSearch | undefined =>
  search ? searches.find((s) => s.query === search && sameView(viewOf(s), view)) : undefined

/** A new saved search named `name` for `query` in `view`, with an unused ID and only the view parts that are set. */
export function savedOf(searches: SavedSearch[], name: string, query: string, view: View): SavedSearch {
  let n = searches.length + 1
  while (searches.some((s) => s.id === `s${n}`)) n++
  const { account, folder, role } = view
  return { id: `s${n}`, name, query, ...(account && { account }), ...(folder && { folder }), ...(role && { role }) }
}

/** Saved searches to suggest under the search field: those whose name or query contains the typed text, or all when nothing is typed. */
export function suggested(searches: SavedSearch[], typed: string, shown?: string, most = 8): SavedSearch[] {
  const text = typed.trim()
  return searches.filter((s) => s.id !== shown && (!text || has(s.name, text) || has(s.query, text))).slice(0, most)
}

/** Splits a query into terms like the server does: words, "phrases" and key:value (a value with spaces is quoted). */
const terms = (query: string) => query.match(/-?(?:[a-z_]+:)?(?:"[^"]*"|\S+)/gi) ?? []
const unquoted = (value: string) => value.replace(/^"(.*)"$/, '$1')

/**
 * Converts a search into filter conditions: from:, to:, subject:, has:attachment and plain words. Terms a filter
 * can't express (is:unread, before:, -, OR, in:, …) are returned in `left` so the user can be told.
 */
export function whenOf(query: string): { when: FilterWhen; left: string[] } {
  const when: FilterWhen = {}
  const words: string[] = []
  const left: string[] = []
  const add = (key: 'from' | 'to' | 'subject', value: string, term: string) => (when[key] ? left.push(term) : (when[key] = unquoted(value)))
  for (const term of terms(query)) {
    const [, typedKey, value] = term.match(/^([a-z_]+):(.+)$/i) ?? []
    const key = typedKey?.toLowerCase()
    if (term.startsWith('-') || term === 'OR') left.push(term)
    else if (!key) words.push(unquoted(term))
    else if (key === 'from' || key === 'to' || key === 'subject') add(key, value, term)
    else if (key === 'has' && /^attachments?$/i.test(value)) when.attachment = true
    else left.push(term)
  }
  if (words.length) when.words = words.join(' ')
  return { when, left }
}

/** The search operators offered as completions, with a hint of what each finds (English; translated when shown). */
export const OPERATORS: { term: string; hint: string }[] = [
  { term: 'from:', hint: phrase('Mail from someone') },
  { term: 'to:', hint: phrase('Mail to someone, or copied to them') },
  { term: 'with:', hint: phrase('Mail from, to or copied to someone') },
  { term: 'cc:', hint: phrase('Mail copied to someone') },
  { term: 'subject:', hint: phrase('Words in the subject') },
  { term: 'has:attachment', hint: phrase('Mail with files') },
  { term: 'has:task', hint: phrase('Mail with a task not yet done') },
  { term: 'filename:', hint: phrase('Mail with a file of that name or kind') },
  { term: 'label:', hint: phrase('Mail with a Gmail label') },
  { term: 'larger:', hint: phrase('Mail bigger than 5M or 500K') },
  { term: 'smaller:', hint: phrase('Mail smaller than 5M or 500K') },
  { term: 'is:unread', hint: phrase('Unread mail') },
  { term: 'is:read', hint: phrase('Read mail') },
  { term: 'is:starred', hint: phrase('Starred mail') },
  { term: 'is:important', hint: phrase('Important mail') },
  { term: 'is:bulk', hint: phrase('Newsletters, lists and mail machines send') },
  { term: 'in:inbox', hint: phrase('Only the inbox') },
  { term: 'in:sent', hint: phrase('Only Sent') },
  { term: 'in:drafts', hint: phrase('Only Drafts') },
  { term: 'in:done', hint: phrase('Only Done') },
  { term: 'in:snoozed', hint: phrase('Only Snoozed') },
  { term: 'in:anywhere', hint: phrase('Spam and Trash too') },
  { term: 'before:', hint: phrase('Mail from before a date') },
  { term: 'after:', hint: phrase('Mail from after a date') },
  { term: 'older_than:', hint: phrase('Older than 3d, 2w, 6m or 1y') },
  { term: 'newer_than:', hint: phrase('Newer than 3d, 2w, 6m or 1y') },
]
/** Operators whose value is a person. */
const PEOPLE = /^(from|to|cc|bcc|with):(.*)$/i

/** One completion: the full text with the term completed, its label, and a hint (English) for an operator or the person's name. */
export type Completion = { text: string; label: string; hint?: string; name?: string }

/**
 * Completions for the term being typed at the end of `text`: operators it starts, or, after from:, to:, cc: or with:,
 * correspondents (most written to first while nothing follows the colon). A person's term uses their address; a
 * completed term with a value ends in a space so the next one can be typed.
 */
export function completions(text: string, people: Contact[] | null, most = 6): Completion[] {
  const [, before, minus, term] = text.match(/^(.*?)(-?)([^\s"]*)$/s) ?? []
  // Inside an unclosed "phrase", a word isn't a term.
  if (!term || (text.match(/"/g)?.length ?? 0) % 2) return []
  const done = (value: string) => `${before}${minus}${value}${value.endsWith(':') ? '' : ' '}`
  const person = term.match(PEOPLE)
  if (person) {
    if (!people) return []
    const [, key, typed] = person
    const found = typed ? suggest(people, typed, new Set()) : [...people].sort((a, b) => b.weight - a.weight)
    return found.slice(0, most).map((p) => ({ text: done(`${key.toLowerCase()}:${p.address}`), label: `${key.toLowerCase()}:${p.address}`, name: p.name || undefined }))
  }
  const lower = term.toLowerCase()
  return OPERATORS.filter((o) => o.term.startsWith(lower) && o.term !== lower).slice(0, most).map((o) => ({ text: done(o.term), label: `${minus}${o.term}`, hint: o.hint }))
}

/** Whether the term being typed takes a person, i.e. whether contacts are needed for completions. */
export const wantsPeople = (text: string) => PEOPLE.test(text.match(/-?([^\s"]*)$/)?.[1] ?? '')

/** Recent searches, newest first, excluding the shown or saved ones, and only those containing the typed text. */
export function recentOf(recent: string[], typed: string, searches: SavedSearch[], most = 5): string[] {
  const text = typed.trim()
  return recent.filter((q) => q.toLowerCase() !== text.toLowerCase() && (!text || has(q, text)) && !searches.some((s) => s.query === q)).slice(0, most)
}

/** `recent` with `query` moved to the front, without duplicates. */
export const withRecent = (recent: string[], query: string, most = 8) => [query, ...recent.filter((q) => q !== query)].slice(0, most)
