import { knownOf, rankedMail, relevance } from '../query.ts'
import { addressKey, ownBy } from '../text/addresses.ts'
import { ownAddresses } from './identities.ts'
import { writtenTo } from './written.ts'
import type { Summary } from '../api/mail.js'

const ownSender = () => ownBy(ownAddresses())

export function knowingSenders(isOwn = ownSender()) {
  const wrote = writtenTo()
  return (m: Summary): Summary => ({ ...m, known: knownOf({ bulk: m.bulk, wrote: isOwn(m.from) || wrote.has(addressKey(m.from.address)) }) })
}

function relevanceTo(q: string, now = new Date()) {
  const isOwn = ownSender()
  const withKnownSender = knowingSenders(isOwn)
  return (m: Summary) => relevance(q, rankedMail({ subject: m.subject, date: m.date, messages: [withKnownSender(m)] }, isOwn), now)
}

export function byRelevanceTo(q: string, messages: Summary[]) {
  const score = relevanceTo(q)
  const scores = new Map(messages.map((m) => [m, score(m)]))
  return messages.toSorted((a, b) => scores.get(b)! - scores.get(a)! || b.date.localeCompare(a.date))
}
