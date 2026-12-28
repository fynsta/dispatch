import { fold, foldedWords, variants } from '../../../server/text/fold.ts'
import { call } from '../api'
import { cached } from '../cached'
import type { Contact, ContactGroup } from '../../../server/api/people.ts'

const contacts = cached(() => call('GET /api/contacts'), [] as Contact[])
const groups = cached(() => call('GET /api/groups'), [] as ContactGroup[])

export const loadContacts = contacts.load
export const loadGroups = groups.load
export const forgetGroups = groups.forget

export const isTaken = (taken: Set<string>, address: string) => taken.has(address.toLowerCase())

const nameRank = (name: string, term: string) => (name.startsWith(term) ? 0 : foldedWords(name).some((word) => word.startsWith(term)) ? 1 : -1)

function bestRank(text: string, by: (term: string) => number) {
  const found = variants(text.trim()).map(by).filter((r) => r >= 0)
  return found.length ? Math.min(...found) : -1
}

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

const groupRank = ({ name }: ContactGroup, text: string) => bestRank(text, (term) => nameRank(fold(name), term))

export const groupStartsWith = (group: ContactGroup, text: string) => groupRank(group, text) === 0

export function suggestGroups(list: ContactGroup[], text: string, taken: Set<string>) {
  if (!text.trim()) return []
  return list
    .map((g) => ({ g, rank: groupRank(g, text) }))
    .filter(({ g, rank }) => rank >= 0 && g.members.some((m) => !isTaken(taken, m.address)))
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 3)
    .map(({ g }) => g)
}
