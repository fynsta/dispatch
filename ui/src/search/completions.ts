import { suggest } from '../people/suggestions'
import { PEOPLE_KEYS, SEARCH_TERMS } from '../../../server/query.ts'
import type { Contact } from '../../../server/api/people.js'

const PEOPLE = new RegExp(`^(${PEOPLE_KEYS.join('|')}):(.*)$`, 'i')

export type Completion = { text: string; label: string; hint?: string; name?: string }

function lastTerm(text: string) {
  const [, before = '', minus = '', term = ''] = text.match(/^(.*?)(-?)([^\s"]*)$/s) ?? []
  return { before, minus, term }
}

export const wantsPeople = (text: string) => PEOPLE.test(lastTerm(text).term)

export function completions(text: string, people: Contact[] | null, most = 6): Completion[] {
  const { before, minus, term } = lastTerm(text)
  if (!term || (text.match(/"/g)?.length ?? 0) % 2) return []
  const done = (value: string) => `${before}${minus}${value}${value.endsWith(':') ? '' : ' '}`
  const person = term.match(PEOPLE)
  if (person) {
    if (!people) return []
    const [, key, typed] = person
    const found = typed ? suggest(people, typed, new Set()) : [...people].sort((a, b) => b.weight - a.weight)
    return found.filter((p) => p.address.toLowerCase() !== typed.toLowerCase()).slice(0, most).map((p) => ({ text: done(`${key.toLowerCase()}:${p.address}`), label: `${key.toLowerCase()}:${p.address}`, name: p.name || undefined }))
  }
  const lower = term.toLowerCase()
  return SEARCH_TERMS.filter((o) => o.term.startsWith(lower) && o.term !== lower).slice(0, most).map((o) => ({ text: done(o.term), label: `${minus}${o.term}`, hint: o.hint }))
}
