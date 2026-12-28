import type { Account } from '../accounts/accounts.ts'
import * as log from '../log.ts'
import * as changes from './changes.ts'
import * as finding from './finding.ts'
import { original } from './messages.ts'
import * as mute from './mute.ts'
import * as rules from './rules.ts'
import { compose, deliver } from './send.ts'
import { failureOf } from './sending.ts'
import { prefixed } from './subjects.ts'
import * as reach from '../net/reach.ts'
import { inTurns } from '../scheduler.ts'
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

const canPass = (error: unknown) => reach.unreachable(error) || reach.refusedForNow(error)
const surelyNotSent = (error: unknown) => failureOf(error) === 'later'

async function fileAs<M extends { uid: number; messageId?: string | null; subject?: string | null }>(account: Account, filings: Filing<M>[]): Promise<{ moved: M[]; unfiled: rules.Unfiled[] }> {
  const acting = filings.filter((f) => f.flags.length || f.to || f.forwards?.length)
  if (!acting.length) return { moved: [], unfiled: [] }
  const moved: M[] = []
  const forwarded = new Map<M, string[]>()
  const waiting = new Set<M>()
  const ready = () => acting.filter((f) => !waiting.has(f.message))
  async function attempt(what: string, messages: M[], step: () => Promise<unknown>, mayRetry: (error: unknown) => boolean = canPass) {
    try {
      await step()
    } catch (error) {
      log.warn(`filing: could not ${what} new mail`, { account: account.id, error })
      if (!mayRetry(error)) return
      for (const message of messages) waiting.add(message)
    }
  }

  await attempt('look for', acting.map((f) => f.message), () => changes.refresh(account, 'INBOX'), () => true)
  for (const { message, forwards = [] } of ready()) {
    for (const to of forwards) {
      if (waiting.has(message)) break
      await attempt('forward', [message], () => forwardCopy(account, message, to), surelyNotSent)
      if (!waiting.has(message)) forwarded.set(message, [...(forwarded.get(message) ?? []), to])
    }
  }
  for (const [flag, list] of Map.groupBy(ready().flatMap((f) => f.flags.map((flag) => ({ flag, message: f.message }))), (f) => f.flag)) {
    const messages = list.map((f) => f.message)
    await attempt('mark', messages, () => changes.setFlag(account, 'INBOX', messages.map((m) => m.uid), flag, true))
  }
  for (const list of Map.groupBy(ready().filter((f) => f.to), (f) => JSON.stringify(f.to)).values()) {
    const messages = list.map((f) => f.message)
    await attempt('move', messages, async () => {
      await changes.move(account, 'INBOX', messages.map(({ uid, messageId }) => ({ uid, messageId })), list[0].to as To)
      moved.push(...messages)
    })
  }
  return { moved, unfiled: [...waiting].map((m) => ({ uid: m.uid, forwarded: forwarded.get(m) ?? [] })) }
}

async function fileArrived<M extends rules.Message>(account: Account, messages: M[], uidvalidity: string) {
  const muting = mute.filings(account, messages)
  const filtered = rules
    .filings(account, messages.filter((m) => !muting.some((f) => f.message === m)))
    .map((f) => ({ ...f, forwards: rules.notYetForwarded(account, uidvalidity, f.message.uid, f.forwards) }))
  const { moved, unfiled } = await fileAs(account, [...muting, ...filtered])
  rules.ran(account, uidvalidity, messages, unfiled)
  if (moved.length) log.info('filing: filed new mail', { account: account.id, messages: messages.length, moved: moved.length })
  return { staying: messages.filter((m) => !moved.includes(m)), finished: !unfiled.length }
}

async function sweepInbox(account: Account) {
  let moved = 0
  let finished = true
  for (const entry of mute.muted().filter((e) => e.accountId === account.id)) {
    const found: mute.Arrived[] = await (entry.list ? finding.inList(account, 'INBOX', entry.list) : finding.inConversation(account, 'INBOX', entry))
    const filed = await fileAs(account, mute.filings(account, found))
    moved += filed.moved.length
    finished &&= !filed.unfiled.length
  }
  const mark = rules.rulesRun()[account.id]
  const unfiled = mark?.unfiled ?? []
  if (!rules.hasFilters(account) && !unfiled.length) return { moved, finished }
  const { uidvalidity, uidNext, messages } = await finding.arrivedSince(account, mark?.uidvalidity, Math.min(mark?.uid ?? 0, ...unfiled.map((u) => u.uid - 1)))
  if (!mark || mark.uidvalidity !== uidvalidity) {
    rules.saveRulesRun({ ...rules.rulesRun(), [account.id]: { uidvalidity, uid: uidNext - 1 } })
    return { moved, finished }
  }
  rules.ran(account, uidvalidity, unfiled.filter((u) => !messages.some((m) => m.uid === u.uid)))
  const due = messages.filter((m) => m.uid > mark.uid || unfiled.some((u) => u.uid === m.uid))
  const filed = await fileArrived(account, due, uidvalidity)
  return { moved: moved + due.length - filed.staying.length, finished: finished && filed.finished }
}

const inTurn = inTurns()

export const file = <M extends rules.Message>(account: Account, messages: M[], uidvalidity: string) => inTurn(account.id, () => fileArrived(account, messages, uidvalidity))

export const sweep = (account: Account) => inTurn(account.id, () => sweepInbox(account))
