import { peopleNamed } from '../../../server/query.ts'
import { knownOf, rankedMail, relevance, type Ranked } from '../../../server/relevance.ts'
import { displayName } from '../../../server/text/addresses.ts'
import { msOf } from '../../../server/text/dates.ts'
import { titleOf, type Entry } from '../list/entries'
import type { Person } from '../../../server/api/mail.js'
import type { Correspondent } from '../../../server/api/people.js'
import type { SearchOrder } from '../../../server/api/settings.js'

type IsOwn = (p: Person) => boolean
type PersonEntry = Extract<Entry, { kind: 'person' }>

const dateOf = (e: Entry) => (e.kind === 'mail' ? e.thread.date : e.kind === 'event' ? e.event.start : e.kind === 'task' ? (e.task.due ?? e.task.created) : (e.person.last ?? '1970-01-01'))

const youKnow = (person: Correspondent) => Boolean(person.fromYou || person.saved)

function asRanked(e: Entry, isOwn: IsOwn): Ranked {
  if (e.kind === 'mail') return rankedMail(e.thread, isOwn)
  if (e.kind === 'person') return { title: displayName(e.person), people: e.person.address, date: e.person.last, known: knownOf({ wrote: youKnow(e.person) }) }
  return { title: titleOf(e), date: dateOf(e) }
}

function inOrder(entries: Entry[], query: string, order: SearchOrder, now: Date, isOwn: IsOwn) {
  const at = (e: Entry) => Math.min(msOf(dateOf(e)), now.getTime())
  const scores = new Map(order === 'best' ? entries.map((e) => [e, relevance(query, asRanked(e, isOwn), now)]) : [])
  return entries.toSorted((a, b) => (scores.get(b) ?? 0) - (scores.get(a) ?? 0) || (order === 'oldest' ? at(a) - at(b) : at(b) - at(a)))
}

function sendersAfterPeople(entries: Entry[]) {
  const people = entries.filter((e): e is PersonEntry => e.kind === 'person').toSorted((a, b) => Number(youKnow(b.person)) - Number(youKnow(a.person)))
  return entries.map((e) => (e.kind === 'person' ? people.shift()! : e))
}

export function ranked(entries: Entry[], query: string, order: SearchOrder, now: Date, isOwn: IsOwn) {
  const named = peopleNamed(query)
  const sought = (e: Entry) => e.kind === 'person' && named.has(e.person.address.toLowerCase())
  return [...entries.filter(sought), ...sendersAfterPeople(inOrder(entries.filter((e) => !sought(e)), query, order, now, isOwn))]
}
