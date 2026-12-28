import { randomUUID } from 'node:crypto'
import { wokenNow } from './woken.ts'
import { DAY_MS, isTime, MINUTE_MS, SECOND_MS } from '../text/dates.ts'
import { findAccount, getAccount, type Account } from '../accounts/accounts.ts'
import { readData, writeData } from '../files.ts'
import * as log from '../log.ts'
import { moveFrom, onMoved, onUndone, undoMove } from './moving.ts'
import * as outbox from './outbox.ts'
import * as reach from '../net/reach.ts'
import * as scheduler from '../scheduler.ts'
import * as smtp from './send.ts'
import { afterSent, failureOf, draftName, onSent, reason, sentNotice, type Failure } from './sending.ts'
import { t } from '../text/words.ts'
import type { Draft, Saved, Sent } from '../api/compose.ts'
import type { Action, Back } from './outboxActions.ts'
import type { Loop } from '../scheduler.ts'
import type { Broadcast } from '../events.ts'
import type { Conversation, Moved, Restored, Snoozing, Summary } from '../api/mail.ts'
import type { Went } from './send.ts'
import * as folders from './folders.ts'
import { deletesForGood } from './foldernames.ts'
import { refusal } from '../refusal.ts'
import * as changes from './changes.ts'
import { answeredBySomeone } from './finding.ts'
import { addressesOf } from './identities.ts'
import { ownBy } from '../text/addresses.ts'

export type Item = { uid?: number | null; messageId?: string | null }
type Fields = { id: string; at: string; retry?: string; error?: string; sending?: string; soon?: boolean; held?: boolean; orphaned?: boolean }
export type Snooze = Fields & { kind: 'snooze'; accountId: string; from: string } & Snoozing
type SnoozeHere = Fields & { kind: 'snooze-here'; accountId: string; folder: string; messages: { uid: number; messageId: string | null }[]; ids: string[]; threadId: string | null }
export type Send = Fields & { kind: 'send'; draft: Draft }
export type Remind = Fields & { kind: 'remind'; accountId: string; messageId: string; subject: string; to: string }
export type Job = Snooze | SnoozeHere | Send | Remind
type Waiting = { resolve: (answer: Sent) => void; reject: (error: unknown) => void }

export const jobs = (): Job[] => readData('schedule.json', [])
export const saveJobs = (list: Job[]) => writeData('schedule.json', list)

type Handover = { id: string; at: string; givenBack?: Job }
function handovers() {
  const since = new Date(Date.now() - 2 * DAY_MS).toISOString()
  const noted: Handover[] = readData('handovers.json', [])
  return noted.filter((entry) => entry.at > since)
}
function noteHandovers(noted: { id: string; givenBack?: Job }[]) {
  const at = new Date().toISOString()
  const ids = new Set(noted.map((entry) => entry.id))
  writeData('handovers.json', [...handovers().filter((entry) => !ids.has(entry.id)), ...noted.map((entry) => ({ ...entry, at }))])
}

const RETRY = MINUTE_MS
const retryAt = () => new Date(Date.now() + RETRY).toISOString()
let timer: Loop | null = null
let emit: Broadcast = () => {}
let deliver: (draft: Draft) => Promise<Sent>
let saveDraft: (draft: Draft) => Promise<Saved>
const waiting: Map<string, Waiting> = new Map()
let elsewhere: (job: Job) => boolean

const changed = () => emit({ type: 'scheduled' })
const update = (change: (list: Job[]) => Job[]) => saveJobs(change(jobs()))
const drop = (id: string) => update((list) => list.filter((j) => j.id !== id))
const setJob = (id: string, fields: Partial<Fields>) => update((list) => list.map((j) => (j.id === id ? { ...j, ...fields } : j)))
const matches = (items: (Item & { uid?: number | null })[]) => (m: Item) => items.some((i) => (i.uid != null && i.uid === m.uid) || (i.messageId && i.messageId === m.messageId))

export function start(onEvent: Broadcast, { leave, send: sender, save }: { leave: (job: Job) => boolean; send: (draft: Draft) => Promise<Sent>; save: (draft: Draft) => Promise<Saved> }) {
  emit = onEvent
  elsewhere = leave
  deliver = sender
  saveDraft = save
  outbox.onSettled(settled)
  outbox.onCancelled(cancelled)
  timer?.stop()
  timer = scheduler.every(20 * SECOND_MS, run)
  run()
}

export function list(all = jobs()) {
  return {
    snoozed: all
      .filter((j): j is Snooze | SnoozeHere => j.kind === 'snooze' || j.kind === 'snooze-here')
      .map((j) => ({ id: j.id, at: j.at, accountId: j.accountId, folder: j.kind === 'snooze' ? j.from : j.folder, messages: j.messages.map(({ uid, messageId }: { uid?: number | null; messageId: string | null }) => ({ uid, messageId })), ...(j.kind === 'snooze-here' && { here: true as const }) })),
    sends: all
      .filter((j): j is Send => j.kind === 'send' && !j.held)
      .map((j) => ({ id: j.id, at: j.at, accountId: j.draft.accountId, to: j.draft.to, subject: j.draft.subject, error: j.error ?? null, soon: Boolean(j.soon) })),
  }
}

export const reminders = (all = jobs()) =>
  all
    .filter((j): j is Remind => j.kind === 'remind')
    .map(({ id, at, accountId, to, subject }) => ({ id, at, accountId, to, subject }))

export function remind(account: Account, { messageId, subject = '', to = '' }: { messageId?: string; subject?: string; to?: string }, at: string) {
  if (!messageId) return
  update((list) => [...list, { id: randomUUID(), kind: 'remind', at, accountId: account.id, messageId, subject, to }])
  changed()
}
onSent(({ account, draft, messageId }) => draft.remind && remind(account, { messageId, subject: draft.subject, to: draft.to }, draft.remind))

export function unremind(id: string) {
  const had = jobs().some((j) => j.id === id && j.kind === 'remind')
  if (had) {
    drop(id)
    changed()
  }
  return had
}

async function refuseGoingForGood(threads: Conversation[]) {
  for (const { items } of threads) {
    const folder = (await folders.knownFolders(getAccount(items[0].accountId))).at(items[0].folder)
    if (deletesForGood(folder)) throw refusal(400, t('Mail in Spam or Trash isn’t snoozed.'))
  }
}

export async function snooze(threads: Conversation[], at: string) {
  await refuseGoingForGood(threads)
  const undo: Moved[] = []
  for (const { items, ids = [], threadId = null } of threads) {
    const account = getAccount(items[0].accountId)
    if (account.via || (await folders.isShared(account, items[0].folder))) {
      const id = randomUUID()
      const messages = items.map((m) => ({ uid: m.uid, messageId: m.messageId ?? null }))
      update((list) => [...list.filter((j) => !(j.kind === 'snooze-here' && j.accountId === account.id && j.folder === items[0].folder && j.messages.some(matches(items)))), { id, kind: 'snooze-here', at, accountId: account.id, folder: items[0].folder, messages, ids, threadId }])
      undo.push({ accountId: account.id, from: items[0].folder, to: items[0].folder, messages: messages.map((m) => ({ was: m.uid, ...m })), here: id })
      log.info('schedule: snoozed here', { job: id, account: account.id, messages: items.length, until: at })
      continue
    }
    const folder = await outbox.snoozeFolder(account)
    let record: Pick<Moved, 'accountId' | 'from' | 'messages' | 'queued'>
    if (items[0].folder === folder) {
      forget(account.id, folder, items)
      record = { accountId: account.id, from: folder, messages: items.map((m) => ({ was: m.uid, uid: m.uid, messageId: m.messageId ?? null })) }
    } else {
      const moved = (await moveFrom(account, items[0].folder, items, { path: folder })) as Moved
      undo.push(moved)
      record = moved
    }
    const { queued, ...snoozed } = record
    const id = randomUUID()
    update((list) => [...list, { id, kind: 'snooze', at, ...snoozed, to: 'INBOX', ids, threadId }])
    log.info('schedule: snoozed', { job: id, account: account.id, messages: items.length, until: at })
  }
  changed()
  return undo
}

function settled(accountId: string, folder: string, stand: number, uid: number | null) {
  if (!jobs().some((j) => j.kind === 'snooze' && j.accountId === accountId && j.from === folder && j.messages.some((m) => m.uid === stand))) return
  update((list) =>
    list.map((j) =>
      j.kind === 'snooze' && j.accountId === accountId && j.from === folder ? { ...j, messages: j.messages.map((m) => (m.uid === stand ? { ...m, uid } : m)) } : j,
    ),
  )
  changed()
}

function cancelled(action: Action) {
  if (action.kind === 'move') forget(action.accountId, action.destination, action.messages)
}

export function snoozedHere() {
  const here = jobs().filter((j): j is SnoozeHere => j.kind === 'snooze-here')
  return (m: Item & { accountId: string; folder: string }) => here.some((j) => j.accountId === m.accountId && j.folder === m.folder && j.messages.some(matches([m])))
}

function unsnoozeHere(id: string) {
  drop(id)
  changed()
}

export async function undoMoves(moves: Moved[]) {
  const restored: Restored[] = []
  for (const move of moves) {
    if (move.here) {
      unsnoozeHere(move.here)
      restored.push(...move.messages.map((message) => ({ accountId: move.accountId, folder: move.to, was: message.was, uid: message.uid })))
      continue
    }
    const messages = await undoMove(move)
    restored.push(...(messages ?? []).map((message) => ({ accountId: move.accountId, folder: move.to, ...message })))
  }
  return restored
}

export function unsnoozed(list: Job[], accountId: string, folder: string, items: Item[]) {
  const gone = matches(Array.isArray(items) ? items : [])
  const ended: Snoozing[] = []
  const after = list.flatMap((j): Job[] => {
    if (j.kind !== 'snooze' || j.accountId !== accountId || j.from !== folder) return [j]
    const left = j.messages.filter(gone)
    if (!left.length) return [j]
    ended.push({ at: j.at, to: j.to, messages: left, ids: j.ids, threadId: j.threadId })
    const messages = j.messages.filter((m) => !gone(m))
    return messages.length ? [{ ...j, messages }] : []
  })
  return { after, ended }
}

export function forget(accountId: string, folder: string, items: Item[]): Snoozing[] {
  const { after, ended } = unsnoozed(jobs(), accountId, folder, items)
  if (ended.length) {
    saveJobs(after)
    changed()
  }
  return ended
}
onMoved(({ accountId, folder, items }) => forget(accountId, folder, items))

export function resnooze({ accountId, to: from, snoozes = [] }: Moved, back: Back[]) {
  const again = snoozes.flatMap(({ at, to, messages: were, ids, threadId }): Snooze[] => {
    if (!isTime(at) || typeof to !== 'string' || !Array.isArray(were) || !Array.isArray(ids)) return []
    const messages = were.flatMap(({ was, uid, messageId }) => {
      const there = back.find((b) => b.was === uid)
      return there ? [{ was, uid: there.uid, messageId }] : []
    })
    const snoozed = { at, to, messages, ids: ids.filter((id) => typeof id === 'string'), threadId: typeof threadId === 'string' ? threadId : null }
    return messages.length ? [{ id: randomUUID(), kind: 'snooze', accountId, from, ...snoozed }] : []
  })
  if (!again.length) return
  update((list) => [...list, ...again])
  changed()
}
onUndone(resnooze)

export function answered(account: Account, messages: Summary[]) {
  const isOwn = ownBy(addressesOf(account))
  const theirs = messages.filter((m) => !isOwn(m.from ?? {}))
  const before = jobs()
  const after = before.filter((j) => j.kind !== 'remind' || j.accountId !== account.id || !theirs.some((m) => m.parents.includes(j.messageId)))
  if (after.length !== before.length) {
    saveJobs(after)
    changed()
  }
  let woken = false
  update((list) =>
    list.map((j) => {
      if (j.kind !== 'snooze' || j.accountId !== account.id) return j
      const ids = new Set([...j.ids, ...j.messages.map((m) => m.messageId)].filter(Boolean))
      if (!messages.some((m) => (j.threadId && m.threadId === j.threadId) || m.parents.some((p) => ids.has(p)))) return j
      woken = true
      log.info('schedule: a reply wakes a snoozed conversation', { job: j.id, account: account.id })
      return { ...j, at: new Date().toISOString(), retry: undefined }
    }),
  )
  if (woken) run()
}

export function sendLater(draft: Draft, at: string, { soon = false } = {}) {
  const id = randomUUID()
  update((list) => [...list, { id, kind: 'send', at, draft, ...(soon && { soon }) }])
  log.info(soon ? 'schedule: to send once the server can be reached' : 'schedule: to send later', { job: id, account: draft.accountId, at })
  changed()
  return id
}

export function hold(id: string, draft: Draft, at: string) {
  const answer = new Promise<Sent>((resolve, reject) => waiting.set(id, { resolve, reject }))
  update((list) => [...list.filter((j) => j.id !== id), { id, kind: 'send', at, draft, held: true }])
  log.info('schedule: held for Undo', { job: id, account: draft.accountId, at })
  scheduler.after(Math.max(0, Date.parse(at) - Date.now()), run)
  return answer
}

export const release = (id: string) => waiting.delete(id)

export const holding = () => jobs().some((j) => j.held)

export const holds = (kept: string) => jobs().some((j) => j.kind === 'send' && j.held && j.draft.kept === kept)

export async function leaving() {
  const held = (j: Job) => j.held && !j.sending && !j.retry
  if (!jobs().some(held)) return
  const now = new Date().toISOString()
  update((list) => list.map((j) => (held(j) ? { ...j, at: now } : j)))
  log.info('schedule: sending what was held for Undo, as Dispatch quits')
  for (let i = 0; i < 3 && jobs().some(held); i++) await run()
}

export function unschedule(id: string) {
  const job = jobs().find((j): j is Send => j.id === id && j.kind === 'send')
  if (!job || job.id === sendingNow || job.sending) return null
  drop(id)
  log.info(job.held ? 'schedule: undone' : 'schedule: taken off to write on', { job: id })
  waiting.get(id)?.resolve({ undone: true })
  waiting.delete(id)
  changed()
  return job.draft
}

export function take(handed: unknown) {
  const known = new Set([...jobs(), ...handovers().filter((entry) => !entry.givenBack)].map((j) => j.id))
  const runnable = (j: any) =>
    typeof j?.id === 'string' &&
    Number.isFinite(Date.parse(j.at)) &&
    ((j.kind === 'send' && typeof j.draft?.accountId === 'string') ||
      (j.kind === 'snooze' && typeof j.accountId === 'string' && Array.isArray(j.messages)) ||
      (j.kind === 'remind' && typeof j.accountId === 'string' && typeof j.messageId === 'string'))
  const fresh = (Array.isArray(handed) ? handed : []).filter((j) => runnable(j) && !known.has(j.id))
  if (!fresh.length) return 0
  noteHandovers(fresh.map(({ id }) => ({ id })))
  update((list) => [...list, ...fresh])
  log.info('schedule: took jobs handed over', { jobs: fresh.length })
  changed()
  run()
  return fresh.length
}

export function give(id: string) {
  const job = jobs().find((j) => j.id === id)
  if (!job) return handovers().find((entry) => entry.id === id)?.givenBack ?? null
  if (job.sending || job.id === sendingNow) return null
  noteHandovers([{ id, givenBack: job }])
  drop(id)
  changed()
  return job
}

let running: Promise<void> | null = null
let sendingNow: string | null = null

export function resume(accountId: string) {
  const waiting = (j: Job) => j.kind === 'send' && (j.soon || j.sending) && j.draft.accountId === accountId
  if (!jobs().some(waiting)) return
  update((list) => list.map((j) => (waiting(j) ? { ...j, retry: undefined } : j)))
  run()
}

function run(): Promise<void> {
  if (running) return running
  running = (async () => {
    for (;;) {
      const now = Date.now()
      const job = jobs().find((j) => Date.parse(j.retry ?? j.at) <= now && !(j.kind === 'send' && (j.soon || j.sending) && reach.isDown(j.draft.accountId)) && (j.held || !elsewhere(j)))
      if (!job) break
      if (job.kind === 'send') await (job.sending ? unsure(job) : job.held ? sendHeld(job) : send(job))
      else await (job.kind === 'snooze' ? wake(job) : job.kind === 'snooze-here' ? wakeHere(job) : followUp(job))
    }
  })()
    .catch((error) => log.error('schedule: run failed', { error }))
    .finally(() => (running = null))
  return running
}

async function wake(job: Snooze) {
  const account = findAccount(job.accountId)
  if (!account) {
    drop(job.id)
    log.info('schedule: dropped a snooze whose account was removed', { job: job.id, account: job.accountId })
    return changed()
  }
  try {
    const newest = job.messages.at(-1)
    const restored = (await outbox.restore(account, job, { wake: true }))!
    const back = restored.find((m) => m.was === newest?.was && m.uid) ?? restored.findLast((m) => m.uid)
    if (back) await outbox.flag(account, job.to, [back.uid as number], '\\Seen', false)
    if (newest?.messageId) wokenNow(account.id, job.to, newest.messageId)
    drop(job.id)
    log.info('schedule: woke a snoozed conversation', { job: job.id, account: account.id, back: restored.filter((m) => m.uid).length, of: job.messages.length })
    emit({ type: 'mail', accountId: account.id })
  } catch (e) {
    setJob(job.id, { retry: retryAt(), error: reason(e) })
    log.warn('schedule: could not wake a snoozed conversation', { job: job.id, account: account.id, retry: `${RETRY / SECOND_MS}s`, error: e })
  }
  changed()
}

function wakeHere(job: SnoozeHere) {
  drop(job.id)
  const newest = job.messages.at(-1)
  if (newest?.messageId && findAccount(job.accountId)) wokenNow(job.accountId, job.folder, newest.messageId)
  log.info('schedule: woke a conversation snoozed here', { job: job.id, account: job.accountId })
  emit({ type: 'mail', accountId: job.accountId })
  changed()
}

async function followUp(job: Remind) {
  const account = findAccount(job.accountId)
  if (!account) {
    drop(job.id)
    return changed()
  }
  const name = job.subject ? t('“{subject}”', { subject: job.subject }) : t('your message')
  try {
    if (!(await answeredBySomeone(account, job.messageId))) {
      const back = await changes.sentToInbox(account, job.messageId)
      if (back) wokenNow(account.id, 'INBOX', job.messageId)
      emit({ type: 'notice', text: back ? t('No reply yet to {name}; it is back in your inbox.', { name }) : t('No reply yet to {name}.', { name }), alert: true })
      if (back) emit({ type: 'mail', accountId: account.id })
    }
    drop(job.id)
  } catch (e) {
    setJob(job.id, { retry: retryAt(), error: reason(e) })
  }
  changed()
}

async function backInDrafts(draft: Draft) {
  if (!draft.saved || draft.newer) await saveDraft(draft)
}

const notSent = (draft: Draft, gone: boolean, error: string) =>
  gone
    ? t('{name} may not have been sent: the connection broke ({error}). It is in Drafts; check Sent before sending it again.', { name: draftName(draft), error })
    : t('{name} was not sent ({error}). It is in Drafts.', { name: draftName(draft), error })

async function send(job: Send) {
  const { draft } = job
  const account = findAccount(draft.accountId)
  if (!account) return orphaned(job)
  const sending = new Date().toISOString()
  const setAside = (fields: Partial<Fields>) => setJob(job.id, fields)
  setAside({ sending })
  sendingNow = job.id
  changed()
  try {
    let went: Went
    try {
      went = await smtp.send(account, draft)
    } catch (e) {
      const failure = failureOf(e)
      const gone = failure === 'mayHaveGone'
      if (job.soon && failure === 'later') {
        setAside({ sending: undefined, retry: retryAt(), error: reason(e) })
        log.warn('schedule: not sent yet, the server cannot take it now', { job: job.id, account: account.id, retry: `${RETRY / SECOND_MS}s`, error: e })
        return changed()
      }
      try {
        await backInDrafts(draft)
        drop(job.id)
        log.warn(gone ? 'schedule: may have been sent, put back in Drafts' : 'schedule: not sent, put back in Drafts', { job: job.id, account: account.id, error: e })
        emit({ type: 'notice', text: notSent(draft, gone, reason(e)), alert: true })
      } catch (drafts) {
        setAside({ sending: gone ? sending : undefined, retry: retryAt(), error: reason(e) })
        log.error('schedule: not sent, nor put back in Drafts', { job: job.id, account: account.id, retry: `${RETRY / SECOND_MS}s`, error: e, drafts })
      }
      return changed()
    }
    drop(job.id)
    log.info('schedule: sent', { job: job.id, account: account.id })
    await afterSent(account, draft, went.messageId)
    emit({ type: 'notice', text: sentNotice(draft, went.unsaved), ...(went.unsaved && { alert: true }) })
    changed()
  } finally {
    sendingNow = null
  }
}

async function sendHeld(job: Send) {
  const { draft } = job
  const asking = waiting.get(job.id)
  if (!asking && !findAccount(draft.accountId)) return orphaned(job)
  waiting.delete(job.id)
  const sending = new Date().toISOString()
  setJob(job.id, { sending })
  sendingNow = job.id
  try {
    const result = await deliver(draft)
    drop(job.id)
    log.info('schedule: sent what was held for Undo', { job: job.id, account: draft.accountId, queued: Boolean(result?.queued) })
    if (asking) asking.resolve(result)
    else if (!result?.queued) emit({ type: 'notice', text: result?.warning ?? sentNotice(draft) })
  } catch (e) {
    if (asking) {
      drop(job.id)
      return asking.reject(e)
    }
    const gone = failureOf(e) === 'mayHaveGone'
    try {
      await backInDrafts(draft)
      drop(job.id)
      log.warn('schedule: what was held for Undo was not sent, it is in Drafts', { job: job.id, account: draft.accountId, error: e })
      emit({ type: 'notice', text: notSent(draft, gone, reason(gone ? ((e as Failure).cause ?? e) : e)), alert: true })
    } catch (drafts) {
      setJob(job.id, { sending: gone ? sending : undefined, retry: retryAt(), error: reason(e) })
      log.error('schedule: what was held for Undo was not sent, nor put in Drafts', { job: job.id, account: draft.accountId, error: e, drafts })
    }
  } finally {
    sendingNow = null
    changed()
  }
}

async function unsure(job: Send) {
  const { draft } = job
  const account = findAccount(draft.accountId)
  if (!account) return orphaned(job)
  try {
    await backInDrafts(draft)
    drop(job.id)
    log.warn('schedule: was being sent when Dispatch stopped, put back in Drafts', { job: job.id, account: account.id, since: job.sending })
    emit({ type: 'notice', text: t('{name} may not have been sent: Dispatch quit while sending it. It is in Drafts; check Sent before sending it again.', { name: draftName(draft) }), alert: true })
  } catch (e) {
    setJob(job.id, { retry: retryAt(), error: reason(e) })
    log.warn('schedule: could not put a message that was being sent back in Drafts', { job: job.id, account: account.id, retry: `${RETRY / SECOND_MS}s`, error: e })
  }
  changed()
}

function orphaned(job: Send) {
  setJob(job.id, { retry: retryAt(), error: t('its account was removed from Dispatch'), orphaned: true, held: undefined })
  if (!job.orphaned) {
    log.warn('schedule: not sent, its account was removed', { job: job.id, account: job.draft.accountId })
    emit({ type: 'notice', text: t('{name} was not sent: its account was removed. Edit it to send it from another account.', { name: draftName(job.draft) }), alert: true })
  }
  changed()
}
