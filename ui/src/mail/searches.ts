import { suggest } from '../compose/AddressInput'
import { has } from '../../../server/fold.ts'
import { CONTACTS, FEEDS, type Contact, type FilterWhen, type SavedSearch } from '../api'
import { phrase } from '../i18n'
import type { View } from './Sidebar'

/** The list a saved search searches in: the view it was saved in. */
export const viewOf = (s: SavedSearch): View => ({ account: s.account, folder: s.folder, role: s.role })

/** Whether a view is an inbox searches can split: all accounts' or one account's, not the feeds'. */
export const splittable = (view: View) => !view.folder && (!view.role || view.role === 'inbox') && view.account !== FEEDS && view.account !== CONTACTS

/**
 * The splits of an inbox, in order, as server/mail/splits.ts has them: the saved searches marked to split it, saved in all
 * accounts' inbox or in this account's. All accounts' inbox shows every account's splits, each with that account's mail.
 */
export const splitsIn = (searches: SavedSearch[], view: View): SavedSearch[] =>
  splittable(view) ? searches.filter((s) => s.split && s.query.trim() && splittable(viewOf(s)) && (!view.account || !s.account || s.account === view.account)) : []

/**
 * How many unread messages a split has, '' the inbox's own list, from each account's counts: one
 * account's, or all of them added up; undefined while no account has counted it.
 */
export function unreadIn(counts: Record<string, Record<string, number>>, view: View, split = '', unread: Record<string, number> = {}): number | undefined {
  // An account no split touches has its whole inbox in the inbox's own list, which its unread count says.
  const ids = view.account ? [view.account] : [...new Set([...Object.keys(counts), ...Object.keys(unread)])]
  const each = ids.map((id) => counts[id]?.[split] ?? (split === '' && !counts[id] && !view.account ? unread[id] : undefined)).filter((n) => n !== undefined)
  return each.length ? each.reduce((sum, n) => sum + n, 0) : undefined
}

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
  const text = typed.trim()
  return searches.filter((s) => s.id !== shown && (!text || has(s.name, text) || has(s.query, text))).slice(0, most)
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

/** The terms search knows, as they complete, with what each finds; `t` gives the hint in the language shown. */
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
/** The terms that take a person. */
const PEOPLE = /^(from|to|cc|bcc|with):(.*)$/i

/**
 * What the last term typed, at the end of `text`, completes to: the whole text with it completed, and what shows, with
 * what an operator finds (`hint`, in English for `t`) or the person's name.
 */
export type Completion = { text: string; label: string; hint?: string; name?: string }

/**
 * Completions of the term being typed at the end of `text`: the operators it starts, or after from:, to:, cc: or with:
 * the people it names, of those mail was exchanged with, the most written to first while nothing is typed after it.
 * A person's term takes their address; a term with a value ends in a space, to type the next one.
 */
export function completions(text: string, people: Contact[] | null, most = 6): Completion[] {
  const [, before, minus, term] = text.match(/^(.*?)(-?)([^\s"]*)$/s) ?? []
  // Inside a "phrase" still open, a word is no term.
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

/** Whether the term being typed takes a person, so the people to complete it with are wanted. */
export const wantsPeople = (text: string) => PEOPLE.test(text.match(/-?([^\s"]*)$/)?.[1] ?? '')

/** The searches typed lately, newest first, without the one shown or those saved, and those with what is typed. */
export function recentOf(recent: string[], typed: string, searches: SavedSearch[], most = 5): string[] {
  const text = typed.trim()
  return recent.filter((q) => q.toLowerCase() !== text.toLowerCase() && (!text || has(q, text)) && !searches.some((s) => s.query === q)).slice(0, most)
}

/** `recent` with `query` the newest, once. */
export const withRecent = (recent: string[], query: string, most = 8) => [query, ...recent.filter((q) => q !== query)].slice(0, most)
