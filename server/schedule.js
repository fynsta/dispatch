import { randomUUID } from 'node:crypto'
import { addWoken, getAccount, jobs, listAccounts, saveJobs } from './accounts.js'
import * as log from './log.js'
import * as mail from './mail.js'
import * as outbox from './outbox.js'
import * as reach from './reach.js'
import * as smtp from './send.js'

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
 *   { id, kind: 'remind', at, accountId, messageId, subject, to }
 *     a message sent with "remind me if no reply", which comes back to the inbox at `at` unless someone has answered it.
 * A job that fails is tried again a minute later.
 */

const RETRY = 60_000
let emit = () => {}
// Jobs left for another to run, as for the Dispatch server this Mac is linked to (link.js), which hands them over.
let elsewhere = () => false

const changed = () => emit({ type: 'scheduled' })
const update = (change) => saveJobs(change(jobs()))
// A connection refused on every address the host has comes as an AggregateError, whose own message is empty.
const reason = (e) => e.message || e.errors?.[0]?.message || e.code || 'unknown error'
const matches = (items) => (m) => items.some((i) => (i.uid != null && i.uid === m.uid) || (i.messageId && i.messageId === m.messageId))

/**
 * Starts doing what is due; `onEvent` hears of every change, of mail woken in a folder, and of mail sent or not. Jobs
 * `leave(job)` says another runs wait here until they are handed over.
 */
export function start(onEvent, { leave } = {}) {
  emit = onEvent
  elsewhere = leave ?? (() => false)
  outbox.onSettled(settled)
  setInterval(run, 20_000)
  run()
}

/** For the UI: when each snoozed conversation wakes, and what waits to be sent, without its body; of `all`, or this Mac's. */
export function list(all = jobs()) {
  return {
    snoozed: all
      .filter((j) => j.kind === 'snooze')
      .map((j) => ({ id: j.id, at: j.at, accountId: j.accountId, folder: j.from, messages: j.messages.map(({ uid, messageId }) => ({ uid, messageId })) })),
    sends: all
      .filter((j) => j.kind === 'send')
      .map((j) => ({ id: j.id, at: j.at, accountId: j.draft.accountId, to: j.draft.to, subject: j.draft.subject, error: j.error ?? null, soon: Boolean(j.soon) })),
  }
}

/** For the UI: the messages that come back if nobody answers them, and when. */
export const reminders = (all = jobs()) =>
  all
    .filter((j) => j.kind === 'remind')
    .map(({ id, at, accountId, to, subject }) => ({ id, at, accountId, to, subject }))

/** A new Message-ID for a message from `account`, chosen before sending it so that a reminder can know its replies. */
export const messageIdFor = (account) => `<${randomUUID()}@${account.email.split('@')[1]}>`

/** Brings a message sent from `account` with `messageId` back to the inbox at `at`, unless someone answers it first. */
export function remind(account, { messageId, subject = '', to = '' }, at) {
  if (!messageId) return
  update((list) => [...list, { id: randomUUID(), kind: 'remind', at, accountId: account.id, messageId, subject, to }])
  changed()
}

/** Drops a reminder; true if there was one. */
export function unremind(id) {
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
export async function snooze(threads, at) {
  const undo = []
  for (const { items, ids = [], threadId = null } of threads) {
    const account = getAccount(items[0].accountId)
    const folder = await outbox.snoozeFolder(account)
    let record
    if (items[0].folder === folder) {
      forget(account.id, folder, items)
      record = { accountId: account.id, from: folder, messages: items.map((m) => ({ was: m.uid, uid: m.uid, messageId: m.messageId })) }
    } else {
      record = await outbox.move(account, items[0].folder, items, { path: folder })
      undo.push(record)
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
function settled(accountId, folder, stand, uid) {
  if (!jobs().some((j) => j.kind === 'snooze' && j.accountId === accountId && j.from === folder && j.messages.some((m) => m.uid === stand))) return
  update((list) =>
    list.map((j) =>
      j.kind === 'snooze' && j.accountId === accountId && j.from === folder ? { ...j, messages: j.messages.map((m) => (m.uid === stand ? { ...m, uid } : m)) } : j,
    ),
  )
  changed()
}

/** Messages that left `folder`, moved by hand or by undoing their snooze, are no longer snoozed. */
export function forget(accountId, folder, items) {
  const gone = matches(items)
  const before = jobs()
  const after = before.flatMap((j) => {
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
export function answered(account, messages) {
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
export function sendLater(draft, at, { soon = false } = {}) {
  const id = randomUUID()
  update((list) => [...list, { id, kind: 'send', at, draft, ...(soon && { soon }) }])
  log.info(soon ? 'schedule: to send once the server can be reached' : 'schedule: to send later', { job: id, account: draft.accountId, at })
  changed()
  return id
}

/** Takes a message off the schedule and returns it, to be written on; null once it has gone, or while it is being sent. */
export function unschedule(id) {
  const job = jobs().find((j) => j.id === id && j.kind === 'send')
  if (!job || job.id === sendingNow) return null
  update((list) => list.filter((j) => j.id !== id))
  log.info('schedule: taken off to write on', { job: id })
  changed()
  return job.draft
}

/** Takes jobs handed over whole, as by a Mac linked to this server, and runs them as its own; one known already stays as it is. */
export function take(handed) {
  const known = new Set(jobs().map((j) => j.id))
  const fresh = handed.filter((j) => j?.id && ['snooze', 'send', 'remind'].includes(j.kind) && !known.has(j.id))
  if (!fresh.length) return 0
  update((list) => [...list, ...fresh])
  log.info('schedule: took jobs handed over', { jobs: fresh.length })
  changed()
  run()
  return fresh.length
}

/** Gives a job back whole and drops it here, as to a Mac that takes it back; null if there is none, or it is being sent. */
export function give(id) {
  const job = jobs().find((j) => j.id === id)
  if (!job || job.sending || job.id === sendingNow) return null
  update((list) => list.filter((j) => j.id !== id))
  changed()
  return job
}

let running = false
let sendingNow = null // the ID of the message being sent now

/** Sends at once what waited for an account that was offline and answers again, and puts what may have gone in Drafts. */
export function resume(accountId) {
  const waiting = (j) => (j.soon || j.sending) && j.draft.accountId === accountId
  if (!jobs().some(waiting)) return
  update((list) => list.map((j) => (waiting(j) ? { ...j, retry: undefined } : j)))
  run()
}

async function run() {
  if (running) return
  running = true
  try {
    for (;;) {
      const now = Date.now()
      // What waits for an offline account goes once it answers, which runs this again.
      const job = jobs().find((j) => Date.parse(j.retry ?? j.at) <= now && !((j.soon || j.sending) && reach.isDown(j.draft.accountId)) && !elsewhere(j))
      if (!job) break
      await (job.sending ? unsure(job) : { send, snooze: wake, remind: followUp }[job.kind](job))
    }
  } catch (error) {
    // Nothing is left to hear of it otherwise; the next run, 20 seconds on, tries again.
    log.error('schedule: run failed', { error })
  } finally {
    running = false
  }
}

/** Moves a snoozed conversation back, its newest message unread, as new mail would be; offline, once the server answers. */
async function wake(job) {
  const remove = () => update((list) => list.filter((j) => j.id !== job.id))
  // An account removed since has nothing left to wake.
  if (!listAccounts().some((a) => a.id === job.accountId)) {
    remove()
    log.info('schedule: dropped a snooze whose account was removed', { job: job.id, account: job.accountId })
    return changed()
  }
  const account = getAccount(job.accountId)
  try {
    const newest = job.messages.at(-1)
    const restored = await outbox.restore(account, job)
    const back = restored.find((m) => m.was === newest?.was && m.uid) ?? restored.findLast((m) => m.uid)
    if (back) await outbox.flag(account, job.to, [back.uid], '\\Seen', false)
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

/** A message nobody has answered by its time comes back to the top of the inbox, unread; one that was answered just goes. */
async function followUp(job) {
  const remove = () => update((list) => list.filter((j) => j.id !== job.id))
  if (!listAccounts().some((a) => a.id === job.accountId)) {
    remove()
    return changed()
  }
  const account = getAccount(job.accountId)
  const name = job.subject ? `“${job.subject}”` : 'your message'
  try {
    if (!(await mail.answeredBySomeone(account, job.messageId))) {
      const back = await mail.sentToInbox(account, job.messageId)
      if (back) addWoken({ accountId: account.id, folder: 'INBOX', messageId: job.messageId, at: new Date().toISOString() })
      emit({ type: 'notice', text: `No reply yet to ${name}${back ? '; it is back in your inbox' : ''}.`, alert: true })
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
 * whatever was being said; what never connected, or what the server answered, is told apart from it.
 */
export function mayHaveGone(error) {
  if (!error || error.responseCode) return false
  if (error.errors?.length) return error.errors.some(mayHaveGone)
  const code = error.originalCode ?? error.code
  if (['ECONNRESET', 'EPIPE', 'ECONNABORTED'].includes(code)) return true
  if (code === 'ETIMEDOUT' || error.code === 'ETIMEDOUT') return error.timeoutType === 'SOCKET_TIMEOUT'
  return error.code === 'ECONNECTION' && !/^Cannot connect/.test(error.message ?? '')
}

/**
 * Sends a scheduled message. It is marked as being sent first, so that nothing sends it twice, and leaves the schedule once
 * it went; if sending fails it goes back to Drafts, and only if that fails too does it stay scheduled, to be tried again. A
 * message that went out but could not be saved to Sent was sent, and is told as such. One that may have gone, as when
 * the connection broke while it was being sent, is not sent again but put in Drafts, as one found being sent at start is.
 */
async function send(job) {
  const { draft } = job
  const name = draft.subject ? `“${draft.subject}”` : 'A message without a subject'
  // Without its account it can be neither sent nor put in Drafts; it stays, to be taken off and sent from another.
  if (!listAccounts().some((a) => a.id === draft.accountId)) return orphaned(job, name)
  const account = getAccount(draft.accountId)
  const sending = new Date().toISOString()
  const setAside = (fields) => update((list) => list.map((j) => (j.id === job.id ? { ...j, ...fields } : j)))
  const remove = () => update((list) => list.filter((j) => j.id !== job.id))
  setAside({ sending })
  sendingNow = job.id
  changed()
  try {
    const messageId = draft.remind ? messageIdFor(account) : undefined
    let unsaved
    try {
      unsaved = await smtp.send(account, { ...draft, messageId })
    } catch (e) {
      const gone = mayHaveGone(e)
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
          ? `${name} may or may not have been sent: the connection broke while it was (${reason(e)}). It is in Drafts; look in Sent before sending it again.`
          : `${name} was not sent (${reason(e)}). It is in Drafts.`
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
    if (unsaved) emit({ type: 'notice', text: `Sent ${name}, but its copy could not be saved to Sent (${reason(unsaved)}).`, alert: true })
    else emit({ type: 'notice', text: `Sent ${name}` })
    changed()
  } finally {
    sendingNow = null
  }
}

/**
 * A message found being sent, as when Dispatch quit or crashed while it was: it may have gone or not, so rather than send
 * it again it goes back to Drafts, and the user is told to look in Sent; until it can, it stays as it is.
 */
async function unsure(job) {
  const { draft } = job
  const name = draft.subject ? `“${draft.subject}”` : 'A message without a subject'
  if (!listAccounts().some((a) => a.id === draft.accountId)) return orphaned(job, name)
  const account = getAccount(draft.accountId)
  try {
    await mail.saveDraft(account, await smtp.compose(account, draft, { forDrafts: true }))
    update((list) => list.filter((j) => j.id !== job.id))
    log.warn('schedule: was being sent when Dispatch stopped, put back in Drafts', { job: job.id, account: account.id, since: job.sending })
    emit({ type: 'notice', text: `${name} may or may not have been sent: Dispatch stopped while sending it. It is in Drafts; look in Sent before sending it again.`, alert: true })
  } catch (e) {
    update((list) => list.map((j) => (j.id === job.id ? { ...j, retry: new Date(Date.now() + RETRY).toISOString(), error: reason(e) } : j)))
    log.warn('schedule: could not put a message that was being sent back in Drafts', { job: job.id, account: account.id, retry: `${RETRY / 1000}s`, error: e })
  }
  changed()
}

/** A message whose account was removed stays on the schedule, told of once, for the user to take off and send from another. */
function orphaned(job, name) {
  const error = 'its account was removed from Dispatch'
  update((list) => list.map((j) => (j.id === job.id ? { ...j, retry: new Date(Date.now() + RETRY).toISOString(), error } : j)))
  if (job.error !== error) {
    log.warn('schedule: not sent, its account was removed', { job: job.id, account: job.draft.accountId })
    emit({ type: 'notice', text: `${name} was not sent: its account was removed from Dispatch. It is kept: edit it to send it from another account.`, alert: true })
  }
  changed()
}
