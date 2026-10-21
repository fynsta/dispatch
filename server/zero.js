import { settings, woken } from './accounts.js'
import * as mail from './mail.js'

/*
 * "Get me to zero": marks done all that is in the inbox from before a time, or all of it, at once. In a split of the inbox,
 * only the mail that goes under that split. Mail that came back from snoozing after the time is new again, so it stays.
 */

function pick(account, index, before, split) {
  const { senders = {} } = settings()
  const back = new Set(before ? woken().filter((w) => w.accountId === account.id && w.folder === 'INBOX' && w.at >= before).map((w) => w.messageId) : [])
  return index.filter(
    (m) => (!before || m.date < before) && !back.has(m.messageId) && (!split || (senders[m.from] ?? (m.bulk ? 'other' : 'important')) === split),
  )
}

/** How many messages in the inboxes of `accounts` each of `cutoffs` (ISO times, or null for all of it) would mark done. */
export async function count(accounts, split, cutoffs) {
  const counts = cutoffs.map(() => 0)
  for (const account of accounts) {
    const index = await mail.inboxIndex(account)
    cutoffs.forEach((before, i) => (counts[i] += pick(account, index, before, split).length))
  }
  return counts
}

/** Marks done what came before `before` (or all of it); returns how many, and how to move them back as `mail.move` does. */
export async function markDone(accounts, split, before) {
  const undo = []
  let done = 0
  for (const account of accounts) {
    const items = pick(account, await mail.inboxIndex(account), before, split)
    if (!items.length) continue
    const moved = await mail.move(account, 'INBOX', items, { role: 'archive' })
    if (moved) undo.push(moved)
    done += items.length
  }
  return { done, undo }
}
