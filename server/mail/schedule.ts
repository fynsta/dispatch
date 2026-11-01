import { randomUUID } from 'node:crypto'
import { addWoken } from './woken.ts'
import { getAccount, listAccounts } from '../accounts/accounts.ts'
import { readData, writeData } from '../files.ts'
import * as log from '../log.ts'
import * as mail from './mail.ts'
import * as outbox from './outbox.ts'
import * as reach from '../reach.ts'
import * as scheduler from '../scheduler.ts'
import * as smtp from './send.ts'
import { t } from '../words.ts'

/*
 * What Dispatch does later, kept in schedule.json and done on time while it runs, or as soon as it starts again:
 *   { id, kind: 'snooze', at, accountId, from, to, messages: [{ was, uid, messageId }], ids, threadId }
 *     a conversation waiting in the Snoozed folder `from`, which goes to the inbox `to` at `at`. It is like the record
 *     `mail.move` returns, so waking it is `mail.restore`; `ids` and `threadId` recognise replies to it. Snoozed or woken
 *     offline, the move waits in the outbox (outbox.js), and a message waiting in Snoozed has a stand-in UID until it is done.
 *   { id, kind: 'send', at, draft, soon, sending }
 *     a message to send at `at`; with `draft.remind`, a reminder follows once it is sent. With `soon`, one sent while its
 *     server could not be reached, which goes as soon as it can, and waits for that rather than going back to Drafts.
 *     `sending` says since when it is being sent: it leaves the schedule only once it went or is back in Drafts. One found
 *     still so when Dispatch starts again may have gone or not, so it is not sent again but put in Drafts, and told of.
 *   { id, kind: 'send', at, draft, held: true }
 *     a message sent with Undo's seconds to take it back in (`hold`), kept here rather than in the app so that it goes
 *     though Dispatch quits meanwhile: at once as it quits, or else as soon as it starts again. The app asked for it with
 *     the ID it knows it by, and hears what became of it; one nobody waits for any more is told of, and if it could not
 *     be sent, put in Drafts.
 *   { id, kind: 'remind', at, accountId, messageId, subject, to }
 *     a message sent with "remind me if no reply", which comes back to the inbox at `at` unless someone has answered it.
 *   { id, kind: 'snooze-here', at, accountId, folder, messages: [{ uid, messageId }], ids, threadId }
 *     a conversation snoozed for the user alone, in a mailbox others read too (a Microsoft shared mailbox, a folder another
 *     user shares): it stays where it is for them, this Mac's list leaves it out until `at`, and then it comes back at
 *     the top, as woken mail does.
 * A job that fails is tried again a minute later.
 */

export type Account = import('../accounts/accounts.ts').Account
export type Draft = import('../api/compose.js').Draft
/** A message by its place or its Message-ID, as either may be all that is known of it. */
export type Item = { uid?: number | null; messageId?: string | null }
type Moved = import('./outbox.ts').Moved
type Fields = { id: string; at: string; retry?: string; error?: string; sending?: string; soon?: boolean; held?: boolean; orphaned?: boolean }
export type Snooze = Fields & { kind: 'snooze'; accountId: string; from: string; to: string; messages: { was: number; uid?: number | null; messageId: string | null }[]; ids: string[]; threadId: string | null }
export type SnoozeHere = Fields & { kind: 'snooze-here'; accountId: string; folder: string; messages: { uid: number; messageId: string | null }[]; ids: string[]; threadId: string | null }
export type Send = Fields & { kind: 'send'; draft: Draft }
export type Remind = Fields & { kind: 'remind'; accountId: string; messageId: string; subject: string; to: string }
export type Job = Snooze | SnoozeHere | Send | Remind
/** What became of a message held for Undo, as the app that sent it hears. */
type Sent = import('../api/compose.js').Sent
type Waiting = { resolve: (answer: Sent) => void; reject: (error: unknown) => void }
export type Failure = { message?: string; errors?: Failure[]; code?: string; cause?: Failure; responseCode?: number; originalCode?: string; timeoutType?: string }

export const jobs = (): Job[] => readData('schedule.json', [])
export const saveJobs = (list: Job[]) => writeData('schedule.json', list)

// The IDs of jobs a Mac handed over, with when, kept two days: one whose answer was lost is handed over again, and by then
// may have been done and gone from the jobs.
const taken = (): { id: string; at: string }[] => readData('taken.json', [])
function saveTaken(list: { id: string; at: string }[]) {
  const since = new Date(Date.now() - 2 * 24 * 3600_000).toISOString()
  writeData('taken.json', list.filter((entry) => entry.at > since))
}

const RETRY = 60_000
let timer: import('../scheduler.ts').Loop | null = null
let emit: import('../events.js').Broadcast = () => {}
// How a held message is sent, as /api/send sends one at once: what it answers, the app hears.
let deliver: ((draft: Draft) => Promise<Sent>) | null = null
// Who waits to hear what became of each held message: { resolve, reject } by its ID.
const waiting: Map<string, Waiting> = new Map()
// Jobs left for another to run, as for the Dispatch server this Mac is linked to (link.ts), which hands them over.
let elsewhere: (job: Job) => boolean = (): boolean => false

const changed = () => emit({ type: 'scheduled' })
const update = (change: (list: Job[]) => Job[]) => saveJobs(change(jobs()))
// A connection refused on every address the host has comes as an AggregateError, whose own message is empty.
const reason = (e: unknown) => {
  const { message, errors, code } = e as Failure
  return message || errors?.[0]?.message || code || 'unknown error'
}
const matches = (items: (Item & { uid?: number | null })[]) => (m: Item) => items.some((i) => (i.uid != null && i.uid === m.uid) || (i.messageId && i.messageId === m.messageId))

/**
 * Starts doing what is due; `onEvent` hears of every change, of mail woken in a folder, and of mail sent or not. Jobs
 * `leave(job)` says another runs wait here until they are handed over. `send(draft)` sends a held message.
 */
export function start(onEvent: import('../events.js').Broadcast, { leave, send: sender }: { leave?: (job: Job) => boolean; send?: (draft: Draft) => Promise<Sent> } = {}) {
  emit = onEvent
  elsewhere = leave ?? (() => false)
  deliver = sender ?? null
  outbox.onSettled(settled)
  outbox.onCancelled(cancelled)
  timer?.stop()
  timer = scheduler.every(20_000, run)
  run()
}

/** For the UI: when each snoozed conversation wakes, and what waits to be sent, without its body; of `all`, or this Mac's. */
export function list(all = jobs()) {
  return {
    snoozed: all
      .filter((j): j is Snooze | SnoozeHere => j.kind === 'snooze' || j.kind === 'snooze-here')
      .map((j) => ({ id: j.id, at: j.at, accountId: j.accountId, folder: j.kind === 'snooze' ? j.from : j.folder, messages: j.messages.map(({ uid, messageId }: { uid?: number | null; messageId: string | null }) => ({ uid, messageId })), ...(j.kind === 'snooze-here' && { here: true as const }) })),
    // A message held for Undo shows as sending, in the app that sent it.
    sends: all
      .filter((j): j is Send => j.kind === 'send' && !j.held)
      .map((j) => ({ id: j.id, at: j.at, accountId: j.draft.accountId, to: j.draft.to, subject: j.draft.subject, error: j.error ?? null, soon: Boolean(j.soon) })),
  }
}

/** For the UI: the messages that come back if nobody answers them, and when. */
export const reminders = (all = jobs()) =>
  all
    .filter((j): j is Remind => j.kind === 'remind')
    .map(({ id, at, accountId, to, subject }) => ({ id, at, accountId, to, subject }))

/** A new Message-ID for a message from `account`, chosen before sending it so that a reminder can know its replies. */
export const messageIdFor = (account: Account) => `<${randomUUID()}@${account.email.split('@')[1]}>`

/** Brings a message sent from `account` with `messageId` back to the inbox at `at`, unless someone answers it first. */
export function remind(account: Account, { messageId, subject = '', to = '' }: { messageId?: string; subject?: string; to?: string }, at: string) {
  if (!messageId) return
  update((list) => [...list, { id: randomUUID(), kind: 'remind', at, accountId: account.id, messageId, subject, to }])
  changed()
}

/** Drops a reminder; true if there was one. */
export function unremind(id: string) {
  const had = jobs().some((j) => j.id === id && j.kind === 'remind')
  if (had) {
    update((list) => list.filter((j) => j.id !== id))
    changed()
  }
  return had
}

/**
 * Moves each conversation ({ items, ids, threadId }, its messages oldest first) to its account's Snoozed folder until `at`,
 * and returns how to move them back where they were. A conversation already in Snoozed only gets the new time.
 */
export async function snooze(threads: import('../api/mail.js').Conversation[], at: string) {
  const undo: Moved[] = []
  for (const { items, ids = [], threadId = null } of threads) {
    const account = getAccount(items[0].accountId)
    // Where others read the same mail, moving it would snooze it for them too.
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
      const moved = (await outbox.move(account, items[0].folder, items, { path: folder })) as Moved
      undo.push(moved)
      record = moved
    }
    // Wherever it was snoozed from, it comes back to the inbox: it is a reminder. A move that waits offline is called off
    // only by undoing it at once; waking goes to the inbox even then.
    const { queued, ...snoozed } = record
    const id = randomUUID()
    update((list) => [...list, { id, kind: 'snooze', at, ...snoozed, to: 'INBOX', ids, threadId }])
    log.info('schedule: snoozed', { job: id, account: account.id, messages: items.length, until: at })
  }
  changed()
  return undo
}

/** A message waiting in Snoozed under a stand-in UID, moved there offline, has the UID the server gave it once that is done. */
function settled(accountId: string, folder: string, stand: number, uid: number | null) {
  if (!jobs().some((j) => j.kind === 'snooze' && j.accountId === accountId && j.from === folder && j.messages.some((m) => m.uid === stand))) return
  update((list) =>
    list.map((j) =>
      j.kind === 'snooze' && j.accountId === accountId && j.from === folder ? { ...j, messages: j.messages.map((m) => (m.uid === stand ? { ...m, uid } : m)) } : j,
    ),
  )
  changed()
}

/** A move to Snoozed called off while it waited offline is no snooze: the messages are back where they were. */
function cancelled(action: import('./outbox.ts').Action) {
  if (action.kind === 'move') forget(action.accountId, action.destination, action.messages)
}

/** Whether a message ({ accountId, folder, uid, messageId }) is snoozed for the user alone, which leaves it out of this Mac's list until it wakes. */
export function snoozedHere() {
  const here = jobs().filter((j): j is SnoozeHere => j.kind === 'snooze-here')
  return (m: Item & { accountId: string; folder: string }) => here.some((j) => j.accountId === m.accountId && j.folder === m.folder && j.messages.some(matches([m])))
}

/** Calls off a snooze for the user alone, as undoing it does. */
export function unsnoozeHere(id: string) {
  update((list) => list.filter((j) => j.id !== id))
  changed()
}

/** Messages that left `folder`, moved by hand or by undoing their snooze, are no longer snoozed. */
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

/** New mail that answers a snoozed conversation brings it back at once; an answer to a message with a reminder ends the reminder. */
export function answered(account: Account, messages: import('../api/mail.js').Summary[]) {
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

/** Keeps `draft` to be sent at `at`, or with `soon` as soon as its server can be reached, and returns the job's ID. */
export function sendLater(draft: Draft, at: string, { soon = false } = {}) {
  const id = randomUUID()
  update((list) => [...list, { id, kind: 'send', at, draft, ...(soon && { soon }) }])
  log.info(soon ? 'schedule: to send once the server can be reached' : 'schedule: to send later', { job: id, account: draft.accountId, at })
  changed()
  return id
}

/**
 * Holds `draft` to send at `at`, once Undo's seconds are up, by the ID the app knows it by, and answers what became of it:
 * what sending it answered, or { undone: true } once it is taken off again.
 */
export function hold(id: string, draft: Draft, at: string) {
  const answer = new Promise<Sent>((resolve, reject) => waiting.set(id, { resolve, reject }))
  update((list) => [...list.filter((j) => j.id !== id), { id, kind: 'send', at, draft, held: true }])
  log.info('schedule: held for Undo', { job: id, account: draft.accountId, at })
  setTimeout(run, Math.max(0, Date.parse(at) - Date.now()))
  return answer
}

/** Nobody waits any more to hear what became of a held message, as when its window closed: it goes all the same. */
export const release = (id: string) => waiting.delete(id)

/** Whether a message is held for Undo. */
export const holding = () => jobs().some((j) => j.held)

/** Sends at once what is held for Undo, as Dispatch quits; answers once it has gone, or could not. */
export async function leaving() {
  const held = (j: Job) => j.held && !j.sending && !j.retry
  if (!jobs().some(held)) return
  const now = new Date().toISOString()
  update((list) => list.map((j) => (held(j) ? { ...j, at: now } : j)))
  log.info('schedule: sending what was held for Undo, as Dispatch quits')
  // A run under way may have looked for what is due just before.
  for (let i = 0; i < 3 && jobs().some(held); i++) await run()
}

/** Takes a message off the schedule and returns it, to be written on; null once it has gone, or while it is being sent. */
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
 * Takes jobs handed over whole, as by a Mac linked to this server, and runs them as its own; one known already stays as it
 * is, and so does one taken before and done since, as when the answer that it was taken was lost and the Mac hands it over again.
 */
export function take(handed: unknown) {
  const known = new Set([...jobs(), ...taken()].map((j) => j.id))
  // What lacks what running it reads would fail every time it is tried, and keep what is due after it from running.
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

/** Gives a job back whole and drops it here, as to a Mac that takes it back; null if there is none, or it is being sent. */
export function give(id: string) {
  const job = jobs().find((j) => j.id === id)
  if (!job || job.sending || job.id === sendingNow) return null
  update((list) => list.filter((j) => j.id !== id))
  // Back with the Mac, which may hand it over again.
  saveTaken(taken().filter((entry) => entry.id !== id))
  changed()
  return job
}

let running: Promise<void> | null = null // the run under way
let sendingNow: string | null = null // the ID of the message being sent now

/** Sends at once what waited for an account that was offline and answers again, and puts what may have gone in Drafts. */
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
      // What waits for an offline account goes once it answers, which runs this again. A message held for Undo is this Mac's.
      const job = jobs().find((j) => Date.parse(j.retry ?? j.at) <= now && !(j.kind === 'send' && (j.soon || j.sending) && reach.isDown(j.draft.accountId)) && (j.held || !elsewhere(j)))
      if (!job) break
      if (job.kind === 'send') await (job.sending ? unsure(job) : job.held && deliver ? sendHeld(job) : send(job))
      else await (job.kind === 'snooze' ? wake(job) : job.kind === 'snooze-here' ? wakeHere(job) : followUp(job))
    }
  })()
    // Nothing is left to hear of it otherwise; the next run, 20 seconds on, tries again.
    .catch((error) => log.error('schedule: run failed', { error }))
    .finally(() => (running = null))
  return running
}

/** Moves a snoozed conversation back, its newest message unread, as new mail would be; offline, once the server answers. */
async function wake(job: Snooze) {
  const remove = () => update((list) => list.filter((j) => j.id !== job.id))
  // An account removed since has nothing left to wake.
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
    // It comes back at the top, not at the place its date would put it.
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

/** Brings back a conversation snoozed for the user alone: at the top of this Mac's list, where it never left for others. */
function wakeHere(job: SnoozeHere) {
  update((list) => list.filter((j) => j.id !== job.id))
  const newest = job.messages.at(-1)
  if (newest?.messageId && listAccounts().some((a: Account) => a.id === job.accountId)) addWoken({ accountId: job.accountId, folder: job.folder, messageId: newest.messageId, at: new Date().toISOString() })
  log.info('schedule: woke a conversation snoozed here', { job: job.id, account: job.accountId })
  emit({ type: 'mail', accountId: job.accountId })
  changed()
}

/** A message nobody has answered by its time comes back to the top of the inbox, unread; one that was answered just goes. */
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
 * Whether a message whose sending failed may have reached the server all the same: the connection broke, or timed out, once
 * it was up, perhaps after the server had the whole message but before it said so. Nodemailer calls such a break 'CONN'
 * whatever was being said; what never connected, or what the server answered, is told apart from it. fetch, which sends
 * through Gmail's and Microsoft's APIs, says only 'fetch failed', with what happened as its cause: a socket that closed,
 * or no answer in time, once the request was on its way.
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

/** A message as a notice names it: by its subject, in quotes, or as one without. */
const nameOf = (draft: Draft) => (draft.subject ? t('“{subject}”', { subject: draft.subject }) : t('A message without a subject'))

/**
 * Sends a scheduled message. It is marked as being sent first, so that nothing sends it twice, and leaves the schedule once
 * it went; if sending fails it goes back to Drafts, and only if that fails too does it stay scheduled, to be tried again. A
 * message that went out but could not be saved to Sent was sent, and is told as such. One that may have gone, as when
 * the connection broke while it was being sent, is not sent again but put in Drafts, as one found being sent at start is.
 */
async function send(job: Send) {
  const { draft } = job
  const name = nameOf(draft)
  // Without its account it can be neither sent nor put in Drafts; it stays, to be taken off and sent from another.
  if (!listAccounts().some((a: Account) => a.id === draft.accountId)) return orphaned(job, name)
  const account = getAccount(draft.accountId)
  const sending = new Date().toISOString()
  const setAside = (fields: Partial<Fields>) => update((list) => list.map((j) => (j.id === job.id ? { ...j, ...fields } : j)))
  const remove = () => update((list) => list.filter((j) => j.id !== job.id))
  setAside({ sending })
  sendingNow = job.id
  changed()
  try {
    const messageId = draft.remind ? messageIdFor(account) : undefined
    let unsaved: import('./send.ts').Refused | undefined
    try {
      unsaved = (await smtp.send(account, { ...draft, messageId })) as import('./send.ts').Refused | undefined
    } catch (e) {
      const gone = mayHaveGone(e as Failure)
      // Sent offline, it waits for the server rather than going back to Drafts, which are on the server too.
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
        // One that may have gone stays marked, so that the next try puts it in Drafts rather than send it again.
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
 * Sends a message held for Undo as the app would have, and tells the app that waits what became of it. With nobody
 * waiting, as after a quit, it is told of; one that could not go is put in Drafts, unless its copy there is still there.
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
      // Sending at once says itself that it may have gone, with why as its cause.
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
 * A message found being sent, as when Dispatch quit or crashed while it was: it may have gone or not, so rather than send
 * it again it goes back to Drafts, and the user is told to look in Sent; until it can, it stays as it is.
 */
async function unsure(job: Send) {
  const { draft } = job
  const name = nameOf(draft)
  if (!listAccounts().some((a: Account) => a.id === draft.accountId)) return orphaned(job, name)
  const account = getAccount(draft.accountId)
  try {
    // Held for Undo, its copy in Drafts is there still.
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
 * A message whose account was removed stays on the schedule, told of once, for the user to take off and send from another.
 * `orphaned` marks one told of; an earlier Dispatch knew it by its error, in English.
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
