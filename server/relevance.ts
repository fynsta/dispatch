import { matchesWords, named, tokens } from './query.ts'
import { DAY_MS, msOf } from './text/dates.ts'
import type { Person } from './api/person.ts'

export type Ranked = { title?: string | null; people?: string; date: string | null; known?: number; starred?: boolean }

type Conversation = { subject?: string | null; date: string; messages: { from?: Person | null; to?: Person[]; known?: number; starred?: boolean }[] }

const FADES_OVER = 90 * DAY_MS
const STRENGTH_WEIGHS = 2
const KNOWN_NEWER_BY = 30 * DAY_MS

export const knownOf = ({ bulk, wrote }: { bulk?: boolean; wrote: boolean }) => (bulk ? -1 : wrote ? 1 : 0)

export const rankedMail = ({ subject, date, messages }: Conversation, isOwn: (p: Person) => boolean): Ranked => ({
  title: subject,
  people: named(messages.flatMap((m) => [m.from ?? [], m.to ?? []].flat()).filter((p) => !isOwn(p))),
  date,
  known: Math.max(...messages.map((m) => m.known ?? 0)),
  starred: messages.some((m) => m.starred),
})

export function relevance(query: string, { title, people, date, known = 0, starred = false }: Ranked, now: Date) {
  const age = date ? Math.max(0, now.getTime() - msOf(date)) : Infinity
  const headStart = known > 0 ? KNOWN_NEWER_BY : 0
  const freshness = Math.exp((headStart - age) / FADES_OVER)
  const bulk = known < 0
  return STRENGTH_WEIGHS * strengthIn(`${title ?? ''} ${people ?? ''}`, query) + Number(starred) - Number(bulk) + freshness
}

function strengthIn(text: string, query: string) {
  const words = tokens(query).filter((t) => !t.key)
  if (!words.length) return 0
  const plain = words.every((t) => !t.negated && t.raw !== 'OR')
  const inOrder = `"${words.map((t) => t.value).join(' ')}"`
  const eachWhole = words.map((t) => `"${t.value}"`).join(' ')
  if (plain && matchesWords(text, inOrder)) return 3
  if (plain && matchesWords(text, eachWhole)) return 2
  return matchesWords(text, query) ? 1 : 0
}
