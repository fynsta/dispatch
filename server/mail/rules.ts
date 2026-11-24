import { readData, writeData } from '../files.ts'
import { matches as matchesQuery, matchesWords } from '../query.ts'
import { handOver } from '../link.ts'
import type { Account } from '../accounts/accounts.ts'
import type { Rule } from './mailbox.ts'
import type { Person, Summary } from '../api/mail.js'
import type { To } from './outboxActions.ts'

/*
 * Client-side filters, for hosts without server-side rules (see mailbox.ts), which filing.ts runs on new inbox mail. A
 * per-account high-water mark records how far they have run, so mail the user later moves back into the inbox isn't
 * filtered again.
 */

export type Message = Summary & { cc?: Person[]; attachment?: boolean }
export type Marks = { [accountId: string]: { uidvalidity: string; uid: number } }

// Filters per account id (Rule is defined in mailbox.ts), and per account the inbox position they have run up to
// ({ uidvalidity, uid }).
export const localRules = (): { [accountId: string]: Rule[] } => readData('rules.json', {})
export const saveLocalRules = (rules: { [accountId: string]: Rule[] }) => writeData('rules.json', rules)

// The linked Dispatch server files new mail by them as this Mac would.
handOver('rules', () => ({ rules: localRules() }), { rules: {} })
export const rulesRun = (): Marks => readData('rules-run.json', {})
export const saveRulesRun = (marks: Marks) => writeData('rules-run.json', marks)

const term = (key: string, value: string | undefined) => (value ? `${key}:"${value.replace(/"/g, '')}"` : '')

/** Whether the filter's conditions all match a list summary: its from, to, subject and attachment as a search would. */
export function matches({ when }: Pick<Rule, 'when'>, m: Message) {
  const sender = (m.from?.address ?? '').toLowerCase()
  return (
    matchesQuery([term('from', when.from), term('to', when.to), term('subject', when.subject), when.attachment ? 'has:attachment' : ''].join(' '), m) &&
    (!when.sender || sender === when.sender.toLowerCase()) &&
    (!when.senders || when.senders.includes(sender)) &&
    // Words as servers' filters read them: in the subject and text (here only its snippet), not in the people as a search does.
    (!when.words || matchesWords(`${m.subject} ${m.snippet}`, when.words))
  )
}

/** Whether one of the account's filters would move the message out of the inbox. */
export const movesOut = (account: Account, m: Message) => (localRules()[account.id] ?? []).some((r) => matches(r, m) && destinationOf(r))

/** Where a filter's action moves mail, or null where it leaves it in the inbox. */
const destinationOf = ({ then }: Rule): To | null =>
  then.spam ? { role: 'spam' } : then.trash ? { role: 'trash' } : then.archive ? { role: 'archive' } : then.folder ? { path: then.folder } : null

/** Whether the account has filters Dispatch runs. */
export const hasFilters = (account: Account) => Boolean(localRules()[account.id]?.length)

/** What the account's filters make of each of `messages`: every matching one's flags, and the first that moves it decides where. */
export function filings<M extends Message>(account: Account, messages: M[]) {
  const rules = localRules()[account.id] ?? []
  return rules.length
    ? messages.map((message) => {
        const hits = rules.filter((r) => matches(r, message))
        const flags = [hits.some((r) => r.then.read) && '\\Seen', hits.some((r) => r.then.star) && '\\Flagged'].filter((f) => typeof f === 'string')
        return { message, flags, to: hits.map(destinationOf).find(Boolean) ?? null }
      })
    : []
}

/** Records the highest UID the filters have run on, from the messages that arrived. */
export function ran(account: Account, uidvalidity: string, messages: { uid: number }[]) {
  const uid = Math.max(0, ...messages.map((m) => m.uid))
  const marks = rulesRun()
  const mark = marks[account.id]
  if (mark && mark.uidvalidity === uidvalidity && mark.uid >= uid) return
  saveRulesRun({ ...marks, [account.id]: { uidvalidity, uid } })
}
