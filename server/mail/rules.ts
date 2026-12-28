import { readData, writeData } from '../files.ts'
import { matches as matchesQuery, matchesWords, tokens } from '../query.ts'
import { handOver } from '../link.ts'
import type { Account } from '../accounts/accounts.ts'
import type { Person } from '../api/person.ts'
import type { Filter, Summary } from '../api/mail.ts'
import type { To } from './outboxActions.ts'

export type Rule = Filter & { when: { senders?: string[] }; then: { spam?: boolean }; name?: string }
export type NewRule = Omit<Rule, 'id'>
export type Listed = { rules: Rule[]; foreign: { id: string; description: string }[] }

export const ruleOf = (id: string, when: Rule['when'], then: Rule['then']) => ({ id, when, then })

export const readRule = (id: string, when: Rule['when'], then: Rule['then']) => (Object.keys(when).length && Object.keys(then).length ? ruleOf(id, when, then) : null)

export function listed<F extends { id: string }>(list: F[], ruleIn: (filter: F) => Rule | null, described: (filter: F) => string): Listed {
  const rules: Listed['rules'] = []
  const foreign: Listed['foreign'] = []
  for (const filter of list) {
    const rule = ruleIn(filter)
    if (rule) rules.push(rule)
    else foreign.push({ id: filter.id, description: described(filter) })
  }
  return { rules, foreign }
}

export type Message = Summary & { cc?: Person[]; attachment?: boolean }
export type Unfiled = { uid: number; forwarded: string[] }
type Mark = { uidvalidity: string; uid: number; unfiled?: Unfiled[] }
export type Marks = { [accountId: string]: Mark }

export const localRules = (): { [accountId: string]: Rule[] } => readData('rules.json', {})
export const saveLocalRules = (rules: { [accountId: string]: Rule[] }) => writeData('rules.json', rules)

handOver('rules', () => ({ rules: localRules() }), { rules: {} })
export const rulesRun = (): Marks => readData('rules-run.json', {})
export const saveRulesRun = (marks: Marks) => writeData('rules-run.json', marks)

const term = (key: string, value: string | undefined) => (value ? `${key}:"${value.replace(/"/g, '')}"` : '')

export function matches({ when }: Pick<Rule, 'when'>, m: Message) {
  const sender = (m.from?.address ?? '').toLowerCase()
  const text = `${m.subject} ${m.snippet}`
  return (
    matchesQuery([term('from', when.from), term('to', when.to), term('subject', when.subject), when.attachment ? 'has:attachment' : '', when.search ?? ''].join(' '), m) &&
    (!when.sender || sender === when.sender.toLowerCase()) &&
    (!when.senders || when.senders.includes(sender)) &&
    (!when.unless || !tokens(when.unless).some((token) => matchesWords(text, token.raw)))
  )
}

export const movesOut = (account: Account, m: Message) => (localRules()[account.id] ?? []).some((r) => matches(r, m) && destinationOf(r))

const destinationOf = ({ then }: Rule): To | null =>
  then.spam ? { role: 'spam' } : then.trash ? { role: 'trash' } : then.archive ? { role: 'archive' } : then.folder ? { path: then.folder } : null

export const hasFilters = (account: Account) => Boolean(localRules()[account.id]?.length)

export function filings<M extends Message>(account: Account, messages: M[]) {
  const rules = localRules()[account.id] ?? []
  return rules.length
    ? messages.map((message) => {
        const hits = rules.filter((r) => matches(r, message))
        const flags = [hits.some((r) => r.then.read) && '\\Seen', hits.some((r) => r.then.star) && '\\Flagged'].filter((f) => typeof f === 'string')
        const forwards = [...new Set(hits.flatMap((r) => (r.then.forward ? [r.then.forward] : [])))]
        return { message, flags, forwards, to: hits.map(destinationOf).find(Boolean) ?? null }
      })
    : []
}

function markIn(account: Account, uidvalidity: string): Mark | undefined {
  const mark = rulesRun()[account.id]
  return mark?.uidvalidity === uidvalidity ? mark : undefined
}

export function notYetForwarded(account: Account, uidvalidity: string, uid: number, forwards: string[]) {
  const mark = markIn(account, uidvalidity)
  const unfiled = mark?.unfiled?.find((u) => u.uid === uid)
  if (unfiled) return forwards.filter((to) => !unfiled.forwarded.includes(to))
  return mark && uid <= mark.uid ? [] : forwards
}

export function ran(account: Account, uidvalidity: string, messages: { uid: number }[], left: Unfiled[] = []) {
  const mark = markIn(account, uidvalidity)
  const before = mark?.unfiled ?? []
  const uids = messages.map((m) => m.uid)
  const unfiled = [
    ...before.filter((u) => !uids.includes(u.uid)),
    ...left.map(({ uid, forwarded }) => ({ uid, forwarded: [...(before.find((u) => u.uid === uid)?.forwarded ?? []), ...forwarded] })),
  ]
  saveRulesRun({ ...rulesRun(), [account.id]: { uidvalidity, uid: Math.max(mark?.uid ?? 0, ...uids), ...(unfiled.length && { unfiled }) } })
}
