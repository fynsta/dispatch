import { fold, foldedWords, variants } from '../../../server/text/fold.ts'
import { call } from '../api'
import { cached } from '../cached'
import type { Contact, ContactGroup } from '../../../server/api/people.js'

const contacts = cached(() => call('GET /api/contacts'), [] as Contact[])
const groups = cached(() => call('GET /api/groups'), [] as ContactGroup[])

export const loadContacts = contacts.load
export const loadGroups = groups.load
/** Clears the cached contact groups (after a change) so the next suggestions refetch. */
export const forgetGroups = groups.forget

/** Whether the whole address is already a recipient. */
export const isTaken = (taken: Set<string>, address: string) => taken.has(address.toLowerCase())

/** How well a folded name fits a typed term: 0 when it starts with it, 1 when one of its words does, -1 not at all. */
const nameRank = (name: string, term: string) => (name.startsWith(term) ? 0 : foldedWords(name).some((word) => word.startsWith(term)) ? 1 : -1)

/** The best rank `by` gives the typed text or its ae/oe/ue variant for ä/ö/ü; -1 for none. */
function bestRank(text: string, by: (term: string) => number) {
  const found = variants(text.trim()).map(by).filter((r) => r >= 0)
  return found.length ? Math.min(...found) : -1
}

/** Up to 6 contacts with a name word or address starting with `text`; names and addresses that start with it rank first. */
export function suggest(list: Contact[], text: string, taken: Set<string>) {
  if (!text.trim()) return []
  const rank = (c: Contact) => {
    const [name, address] = [fold(c.name), fold(c.address)]
    return bestRank(text, (term) => (address.startsWith(term) ? 0 : nameRank(name, term) >= 0 ? nameRank(name, term) : term.length > 2 && address.includes(term) ? 2 : -1))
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
  if (!text.trim()) return []
  const rank = (g: ContactGroup) => bestRank(text, (term) => nameRank(fold(g.name), term))
  return list
    .map((g) => ({ g, rank: rank(g) }))
    .filter(({ g, rank }) => rank >= 0 && g.members.some((m) => !isTaken(taken, m.address)))
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 3)
    .map(({ g }) => g)
}
