import { randomUUID } from 'node:crypto'
import { addWoken } from './woken.ts'
import { messageIdFor } from './addresses.ts'
import { getAccount, listAccounts, type Account } from '../accounts/accounts.ts'
import { readData, writeData } from '../files.ts'
import * as log from '../log.ts'
import * as mail from './mail.ts'
import { moveFrom, onMoved } from './moving.ts'
import * as outbox from './outbox.ts'
import * as reach from '../reach.ts'
import * as scheduler from '../scheduler.ts'
import * as smtp from './send.ts'
import { t } from '../words.ts'
import type { Draft, Sent } from '../api/compose.js'
import type { Action, Moved } from './outbox.ts'
import type { Loop } from '../scheduler.ts'
import type { Broadcast } from '../events.js'
import type { Conversation, Summary } from '../api/mail.js'
import type { Refused } from './send.ts'

/*
 * Deferred jobs, stored in schedule.json and run on time while Dispatch runs, or as soon as it starts again:
 *   { id, kind: 'snooze', at, accountId, from, to, messages: [{ was, uid, messageId }], ids, threadId }
 *     A conversation waiting in the Snoozed folder `from`, moved to the inbox `to` at `at`. Same shape as the record
 *     `mail.move` returns, so waking it is `mail.restore`; `ids` and `threadId` recognize replies to it. When snoozed or
 *     woken offline the move waits in the outbox (outbox.ts), and a message waiting in Snoozed has a placeholder UID
 *     until the move completes.
 *   { id, kind: 'send', at, draft, soon, sending }
 *     A message to send at `at`; with `draft.remind` a reminder follows after sending. `soon` marks a message sent
 *     while its server was unreachable: it goes as soon as the server is reachable and doesn't return to Drafts.
 *     `sending` is the time sending started: the job leaves the schedule only after it was sent or is back in Drafts.
 *     One still marked `sending` at startup may or may not have gone, so it is not resent but put in Drafts and the
 *     user is told.
 *   { id, kind: 'send', at, draft, held: true }
 *     A message held for the Undo window (`hold`). It is stored here rather than in the app so it still goes out if
 *     Dispatch quits meanwhile: immediately at quit, otherwise at the next start. The app requested it under the ID it
 *     knows it by and hears what became of it; if nobody waits for the result any more the user is told, and if it
 *     couldn't be sent it is put in Drafts.
 *   { id, kind: 'remind', at, accountId, messageId, subject, to }
 *     A message sent with "remind me if no reply": it returns to the inbox at `at` unless someone has answered it.
 *   { id, kind: 'snooze-here', at, accountId, folder, messages: [{ uid, messageId }], ids, threadId }
 *     A conversation snoozed for this user only, in a mailbox others also read (a Microsoft shared mailbox, a shared
 *     folder): it stays in place for the others, this app's list hides it until `at`, and it then returns at the top
 *     like woken mail.
 * A failed job is retried a minute later.
 */

/** A message identified by folder and UID or by Message-ID, since either may be all that is known. */
export type Item = { uid?: number | null; messageId?: string | null }
type Fields = { id: string; at: string; retry?: string; error?: string; sending?: string; soon?: boolean; held?: boolean; orphaned?: boolean }
export type Snooze = Fields & { kind: 'snooze'; accountId: string; from: string; to: string; messages: { was: number; uid?: number | null; messageId: string | null }[]; ids: string[]; threadId: string | null }
export type SnoozeHere = Fields & { kind: 'snooze-here'; accountId: string; folder: string; messages: { uid: number; messageId: string | null }[]; ids: string[]; threadId: string | null }
export type Send = Fields & { kind: 'send'; draft: Draft }
export type Remind = Fields & { kind: 'remind'; accountId: string; messageId: string; subject: string; to: string }
export type Job = Snooze | SnoozeHere | Send | Remind
/** The outcome of a message held for Undo, as reported to the app that sent it. */
type Waiting = { resolve: (answer: Sent) => void; reject: (error: unknown) => void }
export type Failure = { message?: string; errors?: Failure[]; code?: string; cause?: Failure; responseCode?: number; originalCode?: string; timeoutType?: string }

export const jobs = (): Job[] => readData('schedule.json', [])
export const saveJobs = (list: Job[]) => writeData('schedule.json', list)

// IDs of jobs handed over by a linked client with the time, kept two days: if the acknowledgement was lost the client
// hands the job over again, by which time it may already have run and left the job list.
const taken = (): { id: string; at: string }[] => readData('taken.json', [])
function saveTaken(list: { id: string; at: string }[]) {
  const since = new Date(Date.now() - 2 * 24 * 3600_000).toISOString()
  writeData('taken.json', list.filter((entry) => entry.at > since))
}

const RETRY = 60_000
let timer: Loop | null = null
let emit: Broadcast = () => {}
// How a held message is sent (the same as /api/send); its result is relayed to the app.
let deliver: ((draft: Draft) => Promise<Sent>) | null = null
// Callers waiting for the outcome of each held message: { resolve, reject } by its ID.
const waiting: Map<string, Waiting> = new Map()
// Jobs left for another instance to run, e.g. the linked Dispatch server (link.ts), which takes them over.
let elsewhere: (job: Job) => boolean = (): boolean => false

const changed = () => emit({ type: 'scheduled' })
const update = (change: (list: Job[]) => Job[]) => saveJobs(change(jobs()))
// A connection refused on every address of a host surfaces as an AggregateError with an empty message.
const reason = (e: unknown) => {
  const { message, errors, code } = e as Failure
  return message || errors?.[0]?.message || code || 'unknown error'
}
const matches = (items: (Item & { uid?: number | null })[]) => (m: Item) => items.some((i) => (i.uid != null && i.uid === m.uid) || (i.messageId && i.messageId === m.messageId))

/**
 * Starts running due jobs. `onEvent` is called for every change, for mail woken in a folder, and for mail sent or not.
 * Jobs for which `leave(job)` is true are run by another instance and wait here until handed over. `send(draft)` sends
 * a held message.
 */
export function start(onEvent: Broadcast, { leave, send: sender }: { leave?: (job: Job) => boolean; send?: (draft: Draft) => Promise<Sent> } = {}) {
  emit = onEvent
  elsewhere = leave ?? (() => false)
  deliver = sender ?? null
  outbox.onSettled(settled)
  outbox.onCancelled(cancelled)
  timer?.stop()
  timer = scheduler.every(20_000, run)
  run()
}

/** For the UI: when each snoozed conversation wakes and what waits to be sent (without bodies); `all` includes jobs left for another instance. */
export function list(all = jobs()) {
  return {
    snoozed: all
      .filter((j): j is Snooze | SnoozeHere => j.kind === 'snooze' || j.kind === 'snooze-here')
      .map((j) => ({ id: j.id, at: j.at, accountId: j.accountId, folder: j.kind === 'snooze' ? j.from : j.folder, messages: j.messages.map(({ uid, messageId }: { uid?: number | null; messageId: string | null }) => ({ uid, messageId })), ...(j.kind === 'snooze-here' && { here: true as const }) })),
    // A message held for Undo shows as sending in the app that sent it.
    sends: all
      .filter((j): j is Send => j.kind === 'send' && !j.held)
      .map((j) => ({ id: j.id, at: j.at, accountId: j.draft.accountId, to: j.draft.to, subject: j.draft.subject, error: j.error ?? null, soon: Boolean(j.soon) })),
  }
}

/** For the UI: messages that return to the inbox if nobody answers them, and when. */
export const reminders = (all = jobs()) =>
  all
    .filter((j): j is Remind => j.kind === 'remind')
    .map(({ id, at, accountId, to, subject }) => ({ id, at, accountId, to, subject }))

/** Returns the sent message with `messageId` to the inbox at `at`, unless someone answers it first. */
export function remind(account: Account, { messageId, subject = '', to = '' }: { messageId?: string; subject?: string; to?: string }, at: string) {
  if (!messageId) return
  update((list) => [...list, { id: randomUUID(), kind: 'remind', at, accountId: account.id, messageId, subject, to }])
  changed()
}

/** Removes a reminder; returns whether there was one. */
export function unremind(id: string) {
  const had = jobs().some((j) => j.id === id && j.kind === 'remind')
  if (had) {
    update((list) => list.filter((j) => j.id !== id))
    changed()
  }
  return had
}

/**
 * Moves each conversation ({ items, ids, threadId }, messages oldest first) to its account's Snoozed folder until `at`
 * and returns undo moves. A conversation already in Snoozed only gets the new time.
 *
 * Gmail lets no other app snooze: neither IMAP nor its API can set its snooze or read when one ends, and its SNOOZED
 * label can't be added. Mail snoozed in Gmail's own apps can't even be found (`in:snoozed` finds nothing through
 * either): it looks archived. So on Gmail the Snoozed folder is a label of Dispatch's own, which Gmail's apps show as
 * a plain label, and Dispatch, not Gmail, brings the mail back.
 */
export async function snooze(threads: Conversation[], at: string) {
  const undo: Moved[] = []
  for (const { items, ids = [], threadId = null } of threads) {
    const account = getAccount(items[0].accountId)
    // In a mailbox others also read, moving the mail would snooze it for them too.
    if (account.via || (await mail.isShared(account, items[0].folder))) {
      const id = randomUUID()
      const messages = items.map((m) => ({ uid: m.uid, messageId: m.messageId ?? null }))
      update((list) => [...list.filter((j) => !(j.kind === 'snooze-here' && j.accountId === account.id && j.folder === items[0].folder && j.messages.some(matches(items)))), { id, kind: 'snooze-here', at, accountId: account.id, folder: items[0].folder, messages, ids, threadId }])
      undo.push({ accountId: account.id, from: items[0].folder, to: items[0].folder, messages: messages.map((m) => ({ was: m.uid, ...m })), here: id })
      log.info('schedule: snoozed here', { job: id, account: account.id, messages: items.length, until: at })
      continue
    }
    const folder = await outbox.snoozeFolder(account)
    let record: Pick<Moved, 'accountId' | 'from' | 'messages'> & { queued?: string }
    if (items[0].folder === folder) {
      forget(account.id, folder, items)
      record = { accountId: account.id, from: folder, messages: items.map((m) => ({ was: m.uid, uid: m.uid, messageId: m.messageId ?? null })) }
    } else {
      const moved = (await moveFrom(account, items[0].folder, items, { path: folder })) as Moved
      undo.push(moved)
      record = moved
    }
    // Whatever folder it was snoozed from, it returns to the inbox: it is a reminder. A move queued offline is cancelled
    // only by undoing it immediately; waking still goes to the inbox.
    const { queued, ...snoozed } = record
    const id = randomUUID()
    update((list) => [...list, { id, kind: 'snooze', at, ...snoozed, to: 'INBOX', ids, threadId }])
    log.info('schedule: snoozed', { job: id, account: account.id, messages: items.length, until: at })
  }
  changed()
  return undo
}

/** Replaces the placeholder UID of a message moved to Snoozed offline with the UID the server assigned once the move completes. */
function settled(accountId: string, folder: string, stand: number, uid: number | null) {
  if (!jobs().some((j) => j.kind === 'snooze' && j.accountId === accountId && j.from === folder && j.messages.some((m) => m.uid === stand))) return
  update((list) =>
    list.map((j) =>
      j.kind === 'snooze' && j.accountId === accountId && j.from === folder ? { ...j, messages: j.messages.map((m) => (m.uid === stand ? { ...m, uid } : m)) } : j,
    ),
  )
  changed()
}

/** A cancelled offline move to Snoozed is not a snooze: the messages are back where they were. */
function cancelled(action: Action) {
  if (action.kind === 'move') forget(action.accountId, action.destination, action.messages)
}

/** Whether a message ({ accountId, folder, uid, messageId }) is snoozed for this user only, hiding it from the list until it wakes. */
export function snoozedHere() {
  const here = jobs().filter((j): j is SnoozeHere => j.kind === 'snooze-here')
  return (m: Item & { accountId: string; folder: string }) => here.some((j) => j.accountId === m.accountId && j.folder === m.folder && j.messages.some(matches([m])))
}

/** Cancels a user-only snooze (what undoing it does). */
export function unsnoozeHere(id: string) {
  update((list) => list.filter((j) => j.id !== id))
  changed()
}

/** Messages that left `folder` (moved by hand or by undoing the snooze) are no longer snoozed. */
export function forget(accountId: string, folder: string, items: Item[]) {
  if (!Array.isArray(items) || !items.length) return
  const gone = matches(items)
  const before = jobs()
  const after = before.flatMap((j): Job[] => {
    if (j.kind !== 'snooze' || j.accountId !== accountId || j.from !== folder) return [j]
    const messages = j.messages.filter((m) => !gone(m))
    return messages.length === j.messages.length ? [j] : messages.length ? [{ ...j, messages }] : []
  })
  if (after.some((j, i) => j !== before[i]) || after.length !== before.length) {
    saveJobs(after)
    changed()
  }
}
onMoved(({ accountId, folder, items }) => forget(accountId, folder, items))

/** A new reply to a snoozed conversation wakes it immediately; a reply to a message with a reminder cancels the reminder. */
export function answered(account: Account, messages: Summary[]) {
  const theirs = messages.filter((m) => m.from?.address?.toLowerCase() !== account.email)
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

/** Schedules `draft` to be sent at `at` (or, with `soon`, as soon as its server is reachable); returns the job's ID. */
export function sendLater(draft: Draft, at: string, { soon = false } = {}) {
  const id = randomUUID()
  update((list) => [...list, { id, kind: 'send', at, draft, ...(soon && { soon }) }])
  log.info(soon ? 'schedule: to send once the server can be reached' : 'schedule: to send later', { job: id, account: draft.accountId, at })
  changed()
  return id
}

/**
 * Holds `draft` for the Undo window and sends it at `at`, under the ID the app knows it by. Resolves with the send
 * result, or { undone: true } if it was taken back.
 */
export function hold(id: string, draft: Draft, at: string) {
  const answer = new Promise<Sent>((resolve, reject) => waiting.set(id, { resolve, reject }))
  update((list) => [...list.filter((j) => j.id !== id), { id, kind: 'send', at, draft, held: true }])
  log.info('schedule: held for Undo', { job: id, account: draft.accountId, at })
  scheduler.after(Math.max(0, Date.parse(at) - Date.now()), run)
  return answer
}

/** Marks that nobody awaits the outcome of a held message any more (e.g. its window closed); it is still sent. */
export const release = (id: string) => waiting.delete(id)

/** Whether a message is currently held for the Undo window. */
export const holding = () => jobs().some((j) => j.held)

/** Sends everything held for Undo immediately as Dispatch quits; resolves when each has gone or failed. */
export async function leaving() {
  const held = (j: Job) => j.held && !j.sending && !j.retry
  if (!jobs().some(held)) return
  const now = new Date().toISOString()
  update((list) => list.map((j) => (held(j) ? { ...j, at: now } : j)))
  log.info('schedule: sending what was held for Undo, as Dispatch quits')
  // A run already in progress may have collected the due jobs just before.
  for (let i = 0; i < 3 && jobs().some(held); i++) await run()
}

/** Removes a message from the schedule and returns it for editing; null if it has gone or is being sent. */
export function unschedule(id: string) {
  const job = jobs().find((j): j is Send => j.id === id && j.kind === 'send')
  if (!job || job.id === sendingNow || job.sending) return null
  update((list) => list.filter((j) => j.id !== id))
  log.info(job.held ? 'schedule: undone' : 'schedule: taken off to write on', { job: id })
  waiting.get(id)?.resolve({ undone: true })
  waiting.delete(id)
  changed()
  return job.draft
}

/**
 * Adopts jobs handed over complete by a linked client and runs them as its own. A job already known stays as it is, as
 * does one adopted before and done since (the client hands it over again if the acknowledgement was lost).
 */
export function take(handed: unknown) {
  const known = new Set([...jobs(), ...taken()].map((j) => j.id))
  // A job missing fields that running it needs would fail every time and block the jobs due after it.
  const runnable = (j: any) =>
    typeof j?.id === 'string' &&
    Number.isFinite(Date.parse(j.at)) &&
    ((j.kind === 'send' && typeof j.draft?.accountId === 'string') ||
      (j.kind === 'snooze' && typeof j.accountId === 'string' && Array.isArray(j.messages)) ||
      (j.kind === 'remind' && typeof j.accountId === 'string' && typeof j.messageId === 'string'))
  const fresh = (Array.isArray(handed) ? handed : []).filter((j) => runnable(j) && !known.has(j.id))
  if (!fresh.length) return 0
  const at = new Date().toISOString()
  saveTaken([...taken(), ...fresh.map((j) => ({ id: j.id, at }))])
  update((list) => [...list, ...fresh])
  log.info('schedule: took jobs handed over', { jobs: fresh.length })
  changed()
  run()
  return fresh.length
}

/** Returns a job complete and removes it here, for a client that takes it back; null if there is none or it is being sent. */
export function give(id: string) {
  const job = jobs().find((j) => j.id === id)
  if (!job || job.sending || job.id === sendingNow) return null
  update((list) => list.filter((j) => j.id !== id))
  // The client has it again and may hand it over once more.
  saveTaken(taken().filter((entry) => entry.id !== id))
  changed()
  return job
}

let running: Promise<void> | null = null // the run in progress
let sendingNow: string | null = null // ID of the message being sent right now

/** Sends what was waiting for an account that is reachable again, and puts messages that may already have gone into Drafts. */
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
      // Jobs for an offline account run once it is reachable again, which triggers this again. A message held for Undo is local to this instance.
      const job = jobs().find((j) => Date.parse(j.retry ?? j.at) <= now && !(j.kind === 'send' && (j.soon || j.sending) && reach.isDown(j.draft.accountId)) && (j.held || !elsewhere(j)))
      if (!job) break
      if (job.kind === 'send') await (job.sending ? unsure(job) : job.held && deliver ? sendHeld(job) : send(job))
      else await (job.kind === 'snooze' ? wake(job) : job.kind === 'snooze-here' ? wakeHere(job) : followUp(job))
    }
  })()
    // Nothing else would report this failure; the next run, 20 seconds later, tries again.
    .catch((error) => log.error('schedule: run failed', { error }))
    .finally(() => (running = null))
  return running
}

/** Moves a snoozed conversation back with its newest message unread, like new mail; queued if offline. */
async function wake(job: Snooze) {
  const remove = () => update((list) => list.filter((j) => j.id !== job.id))
  // A removed account has nothing left to wake.
  if (!listAccounts().some((a: Account) => a.id === job.accountId)) {
    remove()
    log.info('schedule: dropped a snooze whose account was removed', { job: job.id, account: job.accountId })
    return changed()
  }
  const account = getAccount(job.accountId)
  try {
    const newest = job.messages.at(-1)
    const restored = (await outbox.restore(account, job, { wake: true }))!
    const back = restored.find((m) => m.was === newest?.was && m.uid) ?? restored.findLast((m) => m.uid)
    if (back) await outbox.flag(account, job.to, [back.uid as number], '\\Seen', false)
    // It returns at the top of the list, not at the position its date would give it.
    if (newest?.messageId) addWoken({ accountId: account.id, folder: job.to, messageId: newest.messageId, at: new Date().toISOString() })
    remove()
    log.info('schedule: woke a snoozed conversation', { job: job.id, account: account.id, back: restored.filter((m) => m.uid).length, of: job.messages.length })
    emit({ type: 'mail', accountId: account.id })
  } catch (e) {
    update((list) => list.map((j) => (j.id === job.id ? { ...j, retry: new Date(Date.now() + RETRY).toISOString(), error: reason(e) } : j)))
    log.warn('schedule: could not wake a snoozed conversation', { job: job.id, account: account.id, retry: `${RETRY / 1000}s`, error: e })
  }
  changed()
}

/** Wakes a conversation snoozed for this user only: it reappears at the top of the list (it never left for others). */
function wakeHere(job: SnoozeHere) {
  update((list) => list.filter((j) => j.id !== job.id))
  const newest = job.messages.at(-1)
  if (newest?.messageId && listAccounts().some((a: Account) => a.id === job.accountId)) addWoken({ accountId: job.accountId, folder: job.folder, messageId: newest.messageId, at: new Date().toISOString() })
  log.info('schedule: woke a conversation snoozed here', { job: job.id, account: job.accountId })
  emit({ type: 'mail', accountId: job.accountId })
  changed()
}

/** An unanswered message returns to the top of the inbox, unread, at its reminder time; an answered one is just dropped. */
async function followUp(job: Remind) {
  const remove = () => update((list) => list.filter((j) => j.id !== job.id))
  if (!listAccounts().some((a: Account) => a.id === job.accountId)) {
    remove()
    return changed()
  }
  const account = getAccount(job.accountId)
  const name = job.subject ? t('“{subject}”', { subject: job.subject }) : t('your message')
  try {
    if (!(await mail.answeredBySomeone(account, job.messageId))) {
      const back = await mail.sentToInbox(account, job.messageId)
      if (back) addWoken({ accountId: account.id, folder: 'INBOX', messageId: job.messageId, at: new Date().toISOString() })
      emit({ type: 'notice', text: back ? t('No reply yet to {name}; it is back in your inbox.', { name }) : t('No reply yet to {name}.', { name }), alert: true })
      if (back) emit({ type: 'mail', accountId: account.id })
    }
    remove()
  } catch (e) {
    update((list) => list.map((j) => (j.id === job.id ? { ...j, retry: new Date(Date.now() + RETRY).toISOString(), error: reason(e) } : j)))
  }
  changed()
}

/**
 * Whether a failed send may nevertheless have reached the server: the connection broke or timed out after being
 * established, possibly after the server had the whole message but before it acknowledged. Nodemailer reports any such
 * break as 'CONN'; failures before connecting and explicit server rejections are distinguished from it. fetch (used
 * for the Gmail and Microsoft APIs) only reports 'fetch failed', with the cause (socket closed, or no answer in time
 * once the request was sent) telling which.
 */
export function mayHaveGone(error: Failure | null | undefined): boolean {
  if (!error || error.responseCode) return false
  if (error.errors?.length) return error.errors.some(mayHaveGone)
  if (error.cause && error.cause !== error) return mayHaveGone(error.cause)
  const code = error.originalCode ?? error.code
  if (code && ['ECONNRESET', 'EPIPE', 'ECONNABORTED', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(code)) return true
  if (code === 'ETIMEDOUT' || error.code === 'ETIMEDOUT') return error.timeoutType === 'SOCKET_TIMEOUT'
  return error.code === 'ECONNECTION' && !/^Cannot connect/.test(error.message ?? '')
}

/** How a notice refers to a message: its subject in quotes, or generic wording when it has none. */
const nameOf = (draft: Draft) => (draft.subject ? t('“{subject}”', { subject: draft.subject }) : t('A message without a subject'))

/**
 * Sends a scheduled message. It is marked as sending first so nothing sends it twice, and leaves the schedule once sent.
 * If sending fails it goes back to Drafts; only if that fails too does it stay scheduled and get retried. A message that
 * went out but couldn't be saved to Sent counts as sent. One that may have gone (e.g. the connection broke mid-send) is
 * not sent again but put in Drafts, as is one found still sending at startup.
 */
async function send(job: Send) {
  const { draft } = job
  const name = nameOf(draft)
  // Without its account it can be neither sent nor put in Drafts; it stays so it can be taken off the schedule and sent from another account.
  if (!listAccounts().some((a: Account) => a.id === draft.accountId)) return orphaned(job, name)
  const account = getAccount(draft.accountId)
  const sending = new Date().toISOString()
  const setAside = (fields: Partial<Fields>) => update((list) => list.map((j) => (j.id === job.id ? { ...j, ...fields } : j)))
  const remove = () => update((list) => list.filter((j) => j.id !== job.id))
  setAside({ sending })
  sendingNow = job.id
  changed()
  try {
    const messageId = draft.remind ? messageIdFor(account.email) : undefined
    let unsaved: Refused | undefined
    try {
      unsaved = (await smtp.send(account, { ...draft, messageId })) as Refused | undefined
    } catch (e) {
      const gone = mayHaveGone(e as Failure)
      // Sent while offline, it waits for the server rather than going back to Drafts, which also live on the server.
      if (job.soon && reach.unreachable(e) && !gone) {
        setAside({ sending: undefined, retry: new Date(Date.now() + RETRY).toISOString(), error: reason(e) })
        log.warn('schedule: not sent yet, the server cannot be reached', { job: job.id, account: account.id, retry: `${RETRY / 1000}s`, error: e })
        return changed()
      }
      try {
        await mail.saveDraft(account, await smtp.compose(account, draft, { forDrafts: true }))
        remove()
        log.warn(gone ? 'schedule: may have been sent, put back in Drafts' : 'schedule: not sent, put back in Drafts', { job: job.id, account: account.id, error: e })
        const text = gone
          ? t('{name} may or may not have been sent: the connection broke while it was ({error}). It is in Drafts; look in Sent before sending it again.', { name, error: reason(e) })
          : t('{name} was not sent ({error}). It is in Drafts.', { name, error: reason(e) })
        emit({ type: 'notice', text, alert: true })
      } catch (drafts) {
        // A message that may have gone stays marked as sending, so the next run puts it in Drafts instead of resending.
        setAside({ sending: gone ? sending : undefined, retry: new Date(Date.now() + RETRY).toISOString(), error: reason(e) })
        log.error('schedule: not sent, nor put back in Drafts', { job: job.id, account: account.id, retry: `${RETRY / 1000}s`, error: e, drafts })
      }
      return changed()
    }
    remove()
    log.info('schedule: sent', { job: job.id, account: account.id })
    if (draft.remind) remind(account, { messageId, subject: draft.subject, to: draft.to }, draft.remind)
    if (draft.inReplyTo) await outbox.markOriginal(account, draft.inReplyTo)
    if (draft.forwarding) await outbox.markOriginal(account, draft.forwarding, '$Forwarded')
    if (unsaved?.refused) emit({ type: 'notice', text: t('Sent {name}, but not to {addresses}: the server refused them ({error}).', { name, addresses: unsaved.refused.join(', '), error: reason(unsaved) }), alert: true })
    else if (unsaved) emit({ type: 'notice', text: t('Sent {name}, but its copy could not be saved to Sent ({error}).', { name, error: reason(unsaved) }), alert: true })
    else emit({ type: 'notice', text: t('Sent {name}', { name }) })
    changed()
  } finally {
    sendingNow = null
  }
}

/**
 * Sends a message held for Undo as the app would have and reports the outcome to the waiting app. With nobody waiting
 * (e.g. after a quit) the user is notified; one that couldn't go is put in Drafts unless its Drafts copy still exists.
 */
async function sendHeld(job: Send) {
  const { draft } = job
  const name = nameOf(draft)
  const asking = waiting.get(job.id)
  waiting.delete(job.id)
  const sending = new Date().toISOString()
  const remove = () => update((list) => list.filter((j) => j.id !== job.id))
  update((list) => list.map((j) => (j.id === job.id ? { ...j, sending } : j)))
  sendingNow = job.id
  try {
    const result = await deliver!(draft)
    remove()
    log.info('schedule: sent what was held for Undo', { job: job.id, account: draft.accountId, queued: Boolean(result?.queued) })
    if (asking) asking.resolve(result)
    else if (!result?.queued) emit({ type: 'notice', text: result?.warning ? t('Sent {name}. {warning}', { name, warning: result.warning }) : t('Sent {name}', { name }) })
  } catch (e) {
    if (asking) {
      remove()
      return asking.reject(e)
    }
    const gone = mayHaveGone(e as Failure)
    try {
      if (listAccounts().some((a: Account) => a.id === draft.accountId) && !draft.saved) {
        const account = getAccount(draft.accountId)
        await mail.saveDraft(account, await smtp.compose(account, draft, { forDrafts: true }))
      }
      remove()
      log.warn('schedule: what was held for Undo was not sent, it is in Drafts', { job: job.id, account: draft.accountId, error: e })
      // An immediate send reports itself that it may have gone, with the reason as its cause.
      const text = gone
        ? t('{name} may or may not have been sent: the connection broke while it was ({error}). It is in Drafts; look in Sent before sending it again.', { name, error: reason((e as Failure).cause ?? e) })
        : t('{name} was not sent ({error}). It is in Drafts.', { name, error: reason(e) })
      emit({ type: 'notice', text, alert: true })
    } catch (drafts) {
      update((list) => list.map((j) => (j.id === job.id ? { ...j, sending: gone ? sending : undefined, retry: new Date(Date.now() + RETRY).toISOString(), error: reason(e) } : j)))
      log.error('schedule: what was held for Undo was not sent, nor put in Drafts', { job: job.id, account: draft.accountId, error: e, drafts })
    }
  } finally {
    sendingNow = null
    changed()
  }
}

/**
 * A message found mid-send (Dispatch quit or crashed while sending): it may or may not have gone, so instead of
 * resending it goes back to Drafts and the user is told to check Sent; until that works it stays as it is.
 */
async function unsure(job: Send) {
  const { draft } = job
  const name = nameOf(draft)
  if (!listAccounts().some((a: Account) => a.id === draft.accountId)) return orphaned(job, name)
  const account = getAccount(draft.accountId)
  try {
    // A message held for Undo still has its copy in Drafts.
    if (!(job.held && draft.saved)) await mail.saveDraft(account, await smtp.compose(account, draft, { forDrafts: true }))
    update((list) => list.filter((j) => j.id !== job.id))
    log.warn('schedule: was being sent when Dispatch stopped, put back in Drafts', { job: job.id, account: account.id, since: job.sending })
    emit({ type: 'notice', text: t('{name} may or may not have been sent: Dispatch stopped while sending it. It is in Drafts; look in Sent before sending it again.', { name }), alert: true })
  } catch (e) {
    update((list) => list.map((j) => (j.id === job.id ? { ...j, retry: new Date(Date.now() + RETRY).toISOString(), error: reason(e) } : j)))
    log.warn('schedule: could not put a message that was being sent back in Drafts', { job: job.id, account: account.id, retry: `${RETRY / 1000}s`, error: e })
  }
  changed()
}

/**
 * A message whose account was removed stays on the schedule; the user is told once, to take it off and send it from
 * another account. `orphaned` marks one already reported (earlier versions identified it by its English error text).
 */
function orphaned(job: Send, name: string) {
  const told = job.orphaned || job.error === 'its account was removed from Dispatch'
  const error = t('its account was removed from Dispatch')
  update((list) => list.map((j) => (j.id === job.id ? { ...j, retry: new Date(Date.now() + RETRY).toISOString(), error, orphaned: true } : j)))
  if (!told) {
    log.warn('schedule: not sent, its account was removed', { job: job.id, account: job.draft.accountId })
    emit({ type: 'notice', text: t('{name} was not sent: its account was removed from Dispatch. It is kept: edit it to send it from another account.', { name }), alert: true })
  }
  changed()
}
