import { knownOf, rankedMail, relevance } from '../query.ts'
import { writtenTo } from './written.ts'
import type { Summary } from '../api/mail.js'

export const withKnownSender = (m: Summary, wrote = writtenTo()): Summary => ({ ...m, known: knownOf({ bulk: m.bulk, wrote: wrote.has(m.from?.address?.toLowerCase() ?? '') }) })

function relevanceTo(q: string, now = new Date()) {
  const wrote = writtenTo()
  return (m: Summary) => relevance(q, rankedMail(withKnownSender(m, wrote)), now)
}

export function byRelevanceTo(q: string, messages: Summary[]) {
  const score = relevanceTo(q)
  const scores = new Map(messages.map((m) => [m, score(m)]))
  return messages.toSorted((a, b) => scores.get(b)! - scores.get(a)! || b.date.localeCompare(a.date))
}
