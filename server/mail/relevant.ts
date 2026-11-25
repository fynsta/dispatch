import { knownOf, rankedMail, relevance } from '../query.ts'
import { writtenTo } from './written.ts'
import type { Summary } from '../api/mail.js'

export const withKnown = (m: Summary, wrote = writtenTo()): Summary => ({ ...m, known: knownOf({ bulk: m.bulk, wrote: wrote.has(m.from?.address?.toLowerCase() ?? '') }) })

export function rankOf(q: string, now = new Date()) {
  const wrote = writtenTo()
  return (m: Summary) => relevance(q, rankedMail(withKnown(m, wrote)), now)
}
