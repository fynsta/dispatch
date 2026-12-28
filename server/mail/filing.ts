import type { Account } from '../accounts/accounts.ts'
import * as log from '../log.ts'
import * as changes from './changes.ts'
import * as finding from './finding.ts'
import { original } from './messages.ts'
import * as mute from './mute.ts'
import * as rules from './rules.ts'
import { compose, deliver } from './send.ts'
import { prefixed } from './subjects.ts'
import { t } from '../text/words.ts'
import type { To } from './outboxActions.ts'

type Filing<M> = { message: M; flags: string[]; forwards?: string[]; to: To | null }

async function forwardCopy(account: Account, message: { uid: number; subject?: string | null }, to: string) {
  const source = await original(account, 'INBOX', message.uid)
  if (!source) return
  const attached = { filename: 'message.eml', contentType: 'message/rfc822', content: source.toString('base64'), size: source.length }
  const raw = await compose(account, { to, subject: prefixed('Fwd:', message.subject ?? ''), text: t('Forwarded by a filter.'), attachments: [attached] })
  await deliver(account, raw, { from: account.email, recipients: [to], toSent: false })
}

async function forward<M extends { uid: number; subject?: string | null }>(account: Account, filings: Filing<M>[]) {
  for (const { message, forwards = [] } of filings) {
    for (const to of forwards) await forwardCopy(account, message, to).catch((error) => log.warn('filing: could not forward new mail', { account: account.id, error }))
  }
}

async function fileAs<M extends { uid: number; messageId?: string | null; subject?: string | null }>(account: Account, filings: Filing<M>[]): Promise<M[]> {
  const acting = filings.filter((f) => f.flags.length || f.to || f.forwards?.length)
  if (!acting.length) return []
  await changes.refresh(account, 'INBOX')
  await forward(account, acting)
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

export async function file<M extends rules.Message>(account: Account, messages: M[]) {
  const muting = mute.filings(account, messages)
  const filtered = rules.filings(account, messages.filter((m) => !muting.some((f) => f.message === m)))
  const left = await fileAs(account, [...muting, ...filtered])
  if (!left.length) return messages
  log.info('filing: filed new mail', { account: account.id, messages: messages.length, moved: left.length })
  return messages.filter((m) => !left.includes(m))
}

export async function sweep(account: Account) {
  let count = 0
  for (const entry of mute.muted().filter((e) => e.accountId === account.id)) {
    const found: mute.Arrived[] = await (entry.list ? finding.inList(account, 'INBOX', entry.list) : finding.inConversation(account, 'INBOX', entry))
    count += (await fileAs(account, mute.filings(account, found))).length
  }
  if (!rules.hasFilters(account)) return count
  const mark = rules.rulesRun()[account.id]
  const { uidvalidity, uidNext, messages } = await finding.arrivedSince(account, mark?.uidvalidity, mark?.uid)
  if (!mark || mark.uidvalidity !== uidvalidity) return (rules.saveRulesRun({ ...rules.rulesRun(), [account.id]: { uidvalidity, uid: uidNext - 1 } }), count)
  if (!messages.length) return count
  const left = await file(account, messages)
  rules.ran(account, uidvalidity, messages)
  return count + messages.length - left.length
}
