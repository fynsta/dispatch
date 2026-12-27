import { peopleNamed } from '../../../server/query.ts'
import { rankedMail, relevance, type Ranked } from '../../../server/relevance.ts'
import { displayName } from '../../../server/text/addresses.ts'
import { msOf } from '../../../server/text/dates.ts'
import { bytesOf, titleOf, type Entry } from '../list/entries'
import type { Person } from '../../../server/api/person.ts'
import type { Correspondent } from '../../../server/api/people.ts'
import type { SearchOrder } from '../../../server/api/mail.ts'

type IsOwn = (p: Person) => boolean
const dateOf = (e: Entry) => (e.kind === 'mail' ? e.thread.date : e.kind === 'file' ? e.message.date : e.kind === 'event' ? e.event.start : e.kind === 'task' ? (e.task.due ?? e.task.created) : (e.person.last ?? '1970-01-01'))

const youKnow = (person: Correspondent) => Boolean(person.fromYou || person.saved)

function asRanked(e: Entry, isOwn: IsOwn): Ranked {
  if (e.kind === 'mail') return rankedMail(e.thread, isOwn)
  if (e.kind === 'person') return { title: displayName(e.person), people: e.person.address, date: e.person.last, known: youKnow(e.person) ? 1 : -1 }
  return { title: titleOf(e), date: dateOf(e) }
}

function inOrder(entries: Entry[], query: string, order: SearchOrder, now: Date, isOwn: IsOwn) {
  const at = (e: Entry) => Math.min(msOf(dateOf(e)), now.getTime())
  function scoreOf(e: Entry) {
    if (order === 'best') return relevance(query, asRanked(e, isOwn), now)
    return order === 'largest' ? bytesOf(e) : 0
  }
  const scores = new Map(entries.map((e) => [e, scoreOf(e)]))
  return entries.toSorted((a, b) => scores.get(b)! - scores.get(a)! || (order === 'oldest' ? at(a) - at(b) : at(b) - at(a)))
}

export function ranked(entries: Entry[], query: string, order: SearchOrder, now: Date, isOwn: IsOwn) {
  const named = peopleNamed(query)
  const sought = (e: Entry) => e.kind === 'person' && named.has(e.person.address.toLowerCase())
  return [...entries.filter(sought), ...inOrder(entries.filter((e) => !sought(e)), query, order, now, isOwn)]
}
