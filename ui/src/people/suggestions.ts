import { fold, variants } from '../../../server/text/fold.ts'
import { call } from '../api'
import type { Contact, ContactGroup } from '../../../server/api/people.js'

const KEPT = 10 * 60_000

/** A list fetched once and kept ten minutes, `failed` while it can't be; `forget` has the next `load` fetch it again. */
export function cached<T>(fetch: () => Promise<T>, failed: T) {
  let kept: { at: number; list: Promise<T> } | null = null
  return {
    load() {
      if (!kept || kept.at < Date.now() - KEPT) kept = { at: Date.now(), list: fetch().catch(() => ((kept = null), failed)) }
      return kept.list
    },
    forget: () => void (kept = null),
  }
}

const contacts = cached(() => call('GET /api/contacts'), [] as Contact[])
const groups = cached(() => call('GET /api/groups'), [] as ContactGroup[])

export const loadContacts = contacts.load
export const loadGroups = groups.load
/** Clears the cached contact groups (after a change) so the next suggestions refetch. */
export const forgetGroups = groups.forget

/** Whether the whole address is already a recipient. */
export const isTaken = (taken: Set<string>, address: string) => taken.has(address.toLowerCase())

/** Up to 6 contacts with a name word or address starting with `text`; names and addresses that start with it rank first. */
export function suggest(list: Contact[], text: string, taken: Set<string>) {
  const terms = variants(text.trim())
  if (!terms[0]) return []
  // Ranks by the better of the typed text and its ae/oe/ue variant for ä/ö/ü.
  const rank = (c: Contact) => {
    const name = fold(c.name)
    const address = fold(c.address)
    const by = (term: string) => {
      if (name.startsWith(term) || address.startsWith(term)) return 0
      if (name.split(/[\s.,'-]+/).some((word) => word.startsWith(term))) return 1
      return term.length > 2 && address.includes(term) ? 2 : -1
    }
    const found = terms.map(by).filter((r) => r >= 0)
    return found.length ? Math.min(...found) : -1
  }
  return list
    .map((c) => ({ c, rank: rank(c) }))
    .filter(({ c, rank }) => rank >= 0 && !isTaken(taken, c.address))
    .sort((a, b) => a.rank - b.rank || b.c.weight - a.c.weight)
    .slice(0, 6)
    .map(({ c }) => c)
}

/** Up to 3 contact groups with a name word starting with `text` (whole-name matches first), skipping groups whose members are all taken. */
export function suggestGroups(list: ContactGroup[], text: string, taken: Set<string>) {
  const terms = variants(text.trim())
  if (!terms[0]) return []
  const rank = (g: ContactGroup) => {
    const name = fold(g.name)
    const by = (term: string) => (name.startsWith(term) ? 0 : name.split(/[\s.,'-]+/).some((word) => word.startsWith(term)) ? 1 : -1)
    const found = terms.map(by).filter((r) => r >= 0)
    return found.length ? Math.min(...found) : -1
  }
  return list
    .map((g) => ({ g, rank: rank(g) }))
    .filter(({ g, rank }) => rank >= 0 && g.members.some((m) => !isTaken(taken, m.address)))
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 3)
    .map(({ g }) => g)
}
