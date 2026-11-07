import { readData, writeData } from '../files.ts'
import { has as hasText } from '../text/fold.ts'
import * as log from '../log.ts'
import { handOver } from '../link.ts'
import type { Account } from '../accounts/accounts.ts'
import type { Rule } from './mailbox.ts'
import type { Person, Summary } from '../api/mail.js'
import * as changes from './changes.ts'
import * as finding from './finding.ts'

/*
 * Client-side filters, for hosts without server-side rules (see mailbox.ts). They run on mail as it arrives in the
 * inbox and once at startup on mail that arrived while Dispatch was closed. A per-account high-water mark records how
 * far they have run, so mail the user later moves back into the inbox isn't filtered again.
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

const has = (text: string, part: string) => hasText(text, part)
const person = (p: Person | undefined) => `${p?.name ?? ''} <${p?.address ?? ''}>`

/** Whether the filter's conditions all match a list summary. */
export function matches({ when }: Pick<Rule, 'when'>, m: Message) {
  return (
    (!when.from || has(person(m.from), when.from)) &&
    (!when.sender || (m.from?.address ?? '').toLowerCase() === when.sender.toLowerCase()) &&
    (!when.senders || when.senders.includes((m.from?.address ?? '').toLowerCase())) &&
    (!when.to || [...(m.to ?? []), ...(m.cc ?? [])].some((p) => has(person(p), (when.to as string)))) &&
    (!when.subject || has(m.subject, when.subject)) &&
    // Only the snippet is available, not the full text.
    (!when.words || has(`${m.subject} ${m.snippet}`, when.words)) &&
    (!when.attachment || Boolean(m.attachment))
  )
}

/** Whether one of the account's filters would move the message out of the inbox (what `apply` would do). */
export const movesOut = (account: Account, m: Message) => (localRules()[account.id] ?? []).some((r) => matches(r, m) && mover(r))

/** Whether a filter's action moves mail out of the inbox. */
const mover = ({ then }: Rule) => Boolean(then.folder || then.archive || then.trash || then.spam)

/**
 * Runs the account's filters on `messages` (new in its inbox) and returns those still in the inbox. Every matching filter
 * applies its flags; the first matching filter that moves the message decides where it goes.
 */
export async function apply<M extends Message>(account: Account, messages: M[]) {
  const rules = localRules()[account.id] ?? []
  if (!rules.length || !messages.length) return messages
  const flags: { [flag: string]: M[] } = { '\\Seen': [], '\\Flagged': [] }
  const moves: Map<string, M[]> = new Map() // destination → messages
  for (const m of messages) {
    const hits = rules.filter((r) => matches(r, m))
    if (hits.some((r) => r.then.read)) flags['\\Seen'].push(m)
    if (hits.some((r) => r.then.star)) flags['\\Flagged'].push(m)
    const moving = hits.find(mover)
    if (!moving) continue
    const { then } = moving
    const to = then.spam ? 'role:spam' : then.trash ? 'role:trash' : then.archive ? 'role:archive' : `path:${then.folder}`
    moves.set(to, [...(moves.get(to) ?? []), m])
  }
  if (!moves.size && !flags['\\Seen'].length && !flags['\\Flagged'].length) return messages
  await changes.refresh(account, 'INBOX')
  for (const [flag, list] of Object.entries(flags)) {
    if (list.length) await changes.setFlag(account, 'INBOX', list.map((m) => m.uid), flag, true)
  }
  const moved: Set<M> = new Set()
  for (const [to, list] of moves) {
    const [kind, value] = [to.slice(0, to.indexOf(':')), to.slice(to.indexOf(':') + 1)]
    try {
      await changes.move(account, 'INBOX', list.map((m) => ({ uid: m.uid, messageId: m.messageId })), kind === 'role' ? { role: value } : { path: value })
      list.forEach((m) => moved.add(m))
    } catch (error) {
      log.warn('rules: could not move mail as a filter says', { account: account.id, error })
    }
  }
  log.info('rules: ran filters on new mail', { account: account.id, messages: messages.length, moved: moved.size })
  return messages.filter((m) => !moved.has(m))
}

/** Records the highest UID the filters have run on, from the messages that arrived. */
export function ran(account: Account, uidvalidity: string, messages: { uid: number }[]) {
  const uid = Math.max(0, ...messages.map((m) => m.uid))
  const marks = rulesRun()
  const mark = marks[account.id]
  if (mark && mark.uidvalidity === uidvalidity && mark.uid >= uid) return
  saveRulesRun({ ...marks, [account.id]: { uidvalidity, uid } })
}

/**
 * Runs the account's filters on mail that reached the inbox since they last ran (e.g. while Dispatch was closed); returns
 * how many messages left the inbox. On the first run, or after UIDVALIDITY changes, it only records the position and
 * filters from the next arrival on.
 */
export async function sweep(account: Account) {
  if (!(localRules()[account.id] ?? []).length) return 0
  const mark = rulesRun()[account.id]
  const { uidvalidity, uidNext, messages } = await finding.arrivedSince(account, mark?.uidvalidity, mark?.uid)
  if (!mark || mark.uidvalidity !== uidvalidity) {
    saveRulesRun({ ...rulesRun(), [account.id]: { uidvalidity, uid: uidNext - 1 } })
    return 0
  }
  if (!messages.length) return 0
  const left = await apply(account, messages)
  ran(account, uidvalidity, messages)
  return messages.length - left.length
}
