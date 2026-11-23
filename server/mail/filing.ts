import type { Account } from '../accounts/accounts.ts'
import * as log from '../log.ts'
import * as changes from './changes.ts'
import * as finding from './finding.ts'
import * as mute from './mute.ts'
import * as rules from './rules.ts'
import type { To } from './outboxActions.ts'

/*
 * How mail coming into the inbox is filed before anything announces it: muted conversations go to Done, read (mute.ts),
 * and the rest as Dispatch's own filters say, for hosts without filters of their own (rules.ts). It runs on mail as it
 * arrives, and once at startup on what came while Dispatch was closed.
 */

/** What becomes of a message come into the inbox: the flags it gets, and where it goes, or null to stay. */
type Filing<M> = { message: M; flags: string[]; to: To | null }

/** Files mail as `filings` say, every flag and destination at once; returns the messages that left the inbox. */
async function fileAs<M extends { uid: number; messageId?: string | null }>(account: Account, filings: Filing<M>[]): Promise<M[]> {
  const acting = filings.filter((f) => f.flags.length || f.to)
  if (!acting.length) return []
  await changes.refresh(account, 'INBOX')
  const flagged = Map.groupBy(acting.flatMap((f) => f.flags.map((flag) => ({ flag, uid: f.message.uid }))), (f) => f.flag)
  for (const [flag, list] of flagged) await changes.setFlag(account, 'INBOX', list.map((f) => f.uid), flag, true)
  const left: M[] = []
  for (const list of Map.groupBy(acting.filter((f) => f.to), (f) => JSON.stringify(f.to)).values()) {
    try {
      await changes.move(account, 'INBOX', list.map(({ message: m }) => ({ uid: m.uid, messageId: m.messageId })), list[0].to as To)
      left.push(...list.map((f) => f.message))
    } catch (error) {
      log.warn('filing: could not move new mail', { account: account.id, error })
    }
  }
  return left
}

/** Files `messages`, new in the account's inbox; returns those still in it. Muted mail isn't filtered. */
export async function file<M extends rules.Message>(account: Account, messages: M[]) {
  const muting = mute.filings(account, messages)
  const filtered = rules.filings(account, messages.filter((m) => !muting.some((f) => f.message === m)))
  const left = await fileAs(account, [...muting, ...filtered])
  if (!left.length) return messages
  log.info('filing: filed new mail', { account: account.id, messages: messages.length, moved: left.length })
  return messages.filter((m) => !left.includes(m))
}

/**
 * Files what came while Dispatch was closed: the mail of muted conversations still in the inbox, and what reached the
 * inbox since the filters last ran. Returns how many messages left the inbox.
 */
export async function sweep(account: Account) {
  let count = 0
  for (const entry of mute.muted().filter((e) => e.accountId === account.id)) {
    const found: mute.Arrived[] = await (entry.list ? finding.inList(account, 'INBOX', entry.list) : finding.inConversation(account, 'INBOX', entry))
    count += (await fileAs(account, mute.filings(account, found))).length
  }
  if (!rules.hasFilters(account)) return count
  const mark = rules.rulesRun()[account.id]
  const { uidvalidity, uidNext, messages } = await finding.arrivedSince(account, mark?.uidvalidity, mark?.uid)
  // On the first run, or once the inbox's UIDs changed, the filters start from the next arrival.
  if (!mark || mark.uidvalidity !== uidvalidity) return (rules.saveRulesRun({ ...rules.rulesRun(), [account.id]: { uidvalidity, uid: uidNext - 1 } }), count)
  if (!messages.length) return count
  const left = await file(account, messages)
  rules.ran(account, uidvalidity, messages)
  return count + messages.length - left.length
}
