import { knownOf, rankedMail, relevance } from '../relevance.ts'
import { addressKey, ownBy } from '../text/addresses.ts'
import { ownAddresses } from './identities.ts'
import { writtenTo } from './written.ts'
import type { Summary } from '../api/mail.ts'

const ownSender = () => ownBy(ownAddresses())

export function withKnownSenders(messages: Summary[], isOwn = ownSender()): Summary[] {
  const wrote = writtenTo()
  return messages.map((m) => ({ ...m, known: knownOf({ bulk: m.bulk, wrote: isOwn(m.from) || wrote.has(addressKey(m.from.address)) }) }))
}

export function byRelevanceTo(q: string, messages: Summary[]) {
  const isOwn = ownSender()
  const now = new Date()
  const known = withKnownSenders(messages, isOwn)
  const scores = new Map(messages.map((m, i) => [m, relevance(q, rankedMail({ subject: m.subject, date: m.date, messages: [known[i]] }, isOwn), now)]))
  return messages.toSorted((a, b) => scores.get(b)! - scores.get(a)! || b.date.localeCompare(a.date))
}
