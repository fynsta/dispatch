import { readData, writeData } from '../files.js'
import { has as hasText } from '../fold.js'
import * as log from '../log.js'
import * as mail from './mail.js'

/*
 * Filters Dispatch runs itself, for hosts that keep none (see mailbox.js): on mail as it arrives in the inbox, and once
 * per start on what came while Dispatch was closed. How far into the inbox they have run is kept per account, so mail
 * the user puts back in the inbox later is left there.
 */

// The filters: { [account id]: [filter] }, as mailbox.js describes them; and how far into each account's inbox they have
// run: { [account id]: { uidvalidity, uid } }.
export const localRules = () => readData('rules.json', {})
export const saveLocalRules = (rules) => writeData('rules.json', rules)
export const rulesRun = () => readData('rules-run.json', {})
export const saveRulesRun = (marks) => writeData('rules-run.json', marks)

const has = (text, part) => hasText(text, part)
const person = (p) => `${p?.name ?? ''} <${p?.address ?? ''}>`

/** Whether a message, as the list shows it, is one the filter is for. */
export function matches({ when }, m) {
  return (
    (!when.from || has(person(m.from), when.from)) &&
    (!when.sender || (m.from?.address ?? '').toLowerCase() === when.sender.toLowerCase()) &&
    (!when.senders || when.senders.includes((m.from?.address ?? '').toLowerCase())) &&
    (!when.to || [...(m.to ?? []), ...(m.cc ?? [])].some((p) => has(person(p), when.to))) &&
    (!when.subject || has(m.subject, when.subject)) &&
    // Of a message's text only its start is there, as the list shows it.
    (!when.words || has(`${m.subject} ${m.snippet}`, when.words)) &&
    (!when.attachment || Boolean(m.attachment))
  )
}

/** Whether one of the account's filters takes a message out of the inbox, as `apply` would. */
export const movesOut = (account, m) => (localRules()[account.id] ?? []).some((r) => matches(r, m) && mover(r))

/** Whether a filter moves the mail it is for out of the inbox. */
const mover = ({ then }) => Boolean(then.folder || then.archive || then.trash || then.spam)

/**
 * Runs the account's filters on `messages`, new in its inbox, and returns those left there. Each message is marked as every
 * filter for it says, and moves where the first that moves it says.
 */
export async function apply(account, messages) {
  const rules = localRules()[account.id] ?? []
  if (!rules.length || !messages.length) return messages
  const flags = { '\\Seen': [], '\\Flagged': [] }
  const moves = new Map() // destination → messages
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
  await mail.refresh(account, 'INBOX')
  for (const [flag, list] of Object.entries(flags)) {
    if (list.length) await mail.setFlag(account, 'INBOX', list.map((m) => m.uid), flag, true)
  }
  const moved = new Set()
  for (const [to, list] of moves) {
    const [kind, value] = [to.slice(0, to.indexOf(':')), to.slice(to.indexOf(':') + 1)]
    try {
      await mail.move(account, 'INBOX', list.map((m) => ({ uid: m.uid, messageId: m.messageId })), kind === 'role' ? { role: value } : { path: value })
      list.forEach((m) => moved.add(m))
    } catch (error) {
      log.warn('rules: could not move mail as a filter says', { account: account.id, error })
    }
  }
  log.info('rules: ran filters on new mail', { account: account.id, messages: messages.length, moved: moved.size })
  return messages.filter((m) => !moved.has(m))
}

/** Marks how far into the inbox filters have run, from messages that arrived there. */
export function ran(account, uidvalidity, messages) {
  const uid = Math.max(0, ...messages.map((m) => m.uid))
  const marks = rulesRun()
  const mark = marks[account.id]
  if (mark && mark.uidvalidity === uidvalidity && mark.uid >= uid) return
  saveRulesRun({ ...marks, [account.id]: { uidvalidity, uid } })
}

/**
 * Runs the account's filters on what reached its inbox since they last ran, as after Dispatch was closed; returns how many
 * messages left the inbox. The first time, and after the inbox's UIDs change, they start from what arrives next.
 */
export async function sweep(account) {
  if (!(localRules()[account.id] ?? []).length) return 0
  const mark = rulesRun()[account.id]
  const { uidvalidity, uidNext, messages } = await mail.arrivedSince(account, mark?.uidvalidity, mark?.uid)
  if (!mark || mark.uidvalidity !== uidvalidity) {
    saveRulesRun({ ...rulesRun(), [account.id]: { uidvalidity, uid: uidNext - 1 } })
    return 0
  }
  if (!messages.length) return 0
  const left = await apply(account, messages)
  ran(account, uidvalidity, messages)
  return messages.length - left.length
}
