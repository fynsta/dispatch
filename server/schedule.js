import { randomUUID } from 'node:crypto'
import { addWoken, getAccount, jobs, listAccounts, saveJobs } from './accounts.js'
import * as log from './log.js'
import * as mail from './mail.js'
import * as smtp from './send.js'

/*
 * What Dispatch does later, kept in schedule.json and done on time while it runs, or as soon as it starts again:
 *   { id, kind: 'snooze', at, accountId, from, to, messages: [{ was, uid, messageId }], ids, threadId }
 *     a conversation waiting in the Snoozed folder `from`, which goes to the inbox `to` at `at`. It is like the record
 *     `mail.move` returns, so waking it is `mail.restore`; `ids` and `threadId` recognise replies to it.
 *   { id, kind: 'send', at, draft }
 *     a message to send at `at`.
 * A job that fails is tried again a minute later.
 */

const RETRY = 60_000
let emit = () => {}

const changed = () => emit({ type: 'scheduled' })
const update = (change) => saveJobs(change(jobs()))
// A connection refused on every address the host has comes as an AggregateError, whose own message is empty.
const reason = (e) => e.message || e.errors?.[0]?.message || e.code || 'unknown error'
const matches = (items) => (m) => items.some((i) => (i.uid != null && i.uid === m.uid) || (i.messageId && i.messageId === m.messageId))

/** Starts doing what is due; `onEvent` hears of every change, of mail woken in a folder, and of mail sent or not. */
export function start(onEvent) {
  emit = onEvent
  setInterval(run, 20_000)
  run()
}

/** For the UI: when each snoozed conversation wakes, and what waits to be sent, without its body. */
export function list() {
  const all = jobs()
  return {
    snoozed: all
      .filter((j) => j.kind === 'snooze')
      .map((j) => ({ id: j.id, at: j.at, accountId: j.accountId, folder: j.from, messages: j.messages.map(({ uid, messageId }) => ({ uid, messageId })) })),
    sends: all
      .filter((j) => j.kind === 'send')
      .map((j) => ({ id: j.id, at: j.at, accountId: j.draft.accountId, to: j.draft.to, subject: j.draft.subject, error: j.error ?? null })),
  }
}

/**
 * Moves each conversation ({ items, ids, threadId }, its messages oldest first) to its account's Snoozed folder until `at`,
 * and returns how to move them back where they were. A conversation already in Snoozed only gets the new time.
 */
export async function snooze(threads, at) {
  const undo = []
  for (const { items, ids = [], threadId = null } of threads) {
    const account = getAccount(items[0].accountId)
    const folder = await mail.snoozeFolder(account)
    let record
    if (items[0].folder === folder) {
      forget(account.id, folder, items)
      record = { accountId: account.id, from: folder, messages: items.map((m) => ({ was: m.uid, uid: m.uid, messageId: m.messageId })) }
    } else {
      record = await mail.move(account, items[0].folder, items, { path: folder })
      undo.push(record)
    }
    // Wherever it was snoozed from, it comes back to the inbox: it is a reminder.
    const id = randomUUID()
    update((list) => [...list, { id, kind: 'snooze', at, ...record, to: 'INBOX', ids, threadId }])
    log.info('schedule: snoozed', { job: id, account: account.id, messages: items.length, until: at })
  }
  changed()
  return undo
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

/** New mail that answers a snoozed conversation brings it back at once. */
export function answered(account, messages) {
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

/** Keeps `draft` to be sent at `at`, and returns the job's ID. */
export function sendLater(draft, at) {
  const id = randomUUID()
  update((list) => [...list, { id, kind: 'send', at, draft }])
  log.info('schedule: to send later', { job: id, account: draft.accountId, at })
  changed()
  return id
}

/** Takes a message off the schedule and returns it, to be written on; null once it has gone. */
export function unschedule(id) {
  const job = jobs().find((j) => j.id === id && j.kind === 'send')
  if (!job) return null
  update((list) => list.filter((j) => j.id !== id))
  log.info('schedule: taken off to write on', { job: id })
  changed()
  return job.draft
}

let running = false

async function run() {
  if (running) return
  running = true
  try {
    for (;;) {
      const now = Date.now()
      const job = jobs().find((j) => Date.parse(j.retry ?? j.at) <= now)
      if (!job) break
      await (job.kind === 'send' ? send(job) : wake(job))
    }
  } catch (error) {
    // Nothing is left to hear of it otherwise; the next run, 20 seconds on, tries again.
    log.error('schedule: run failed', { error })
  } finally {
    running = false
  }
}

/** Moves a snoozed conversation back, its newest message unread, as new mail would be. */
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
    if (newest?.uid) await mail.setFlag(account, job.from, [newest.uid], '\\Seen', false)
    const restored = await mail.restore(account, job)
    const back = restored.findLast((m) => m.uid)
    if (!newest?.uid && back) await mail.setFlag(account, job.to, [back.uid], '\\Seen', false)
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

/**
 * Sends a scheduled message. It leaves the schedule first, so that nothing can send it twice; if sending fails it goes
 * back to Drafts, and only if that fails too does it stay scheduled, to be tried again. A message that went out but could
 * not be saved to Sent was sent, and is told as such.
 */
async function send(job) {
  update((list) => list.filter((j) => j.id !== job.id))
  changed()
  const { draft } = job
  const name = draft.subject ? `“${draft.subject}”` : 'A message without a subject'
  if (!listAccounts().some((a) => a.id === draft.accountId)) {
    log.warn('schedule: not sent, its account was removed', { job: job.id, account: draft.accountId })
    return emit({ type: 'notice', text: `${name} was not sent: its account was removed from Dispatch.`, alert: true })
  }
  const account = getAccount(draft.accountId)
  try {
    const unsaved = await smtp.send(account, draft)
    log.info('schedule: sent', { job: job.id, account: account.id })
    if (unsaved) emit({ type: 'notice', text: `Sent ${name}, but its copy could not be saved to Sent (${reason(unsaved)}).`, alert: true })
    else emit({ type: 'notice', text: `Sent ${name}` })
  } catch (e) {
    try {
      await mail.saveDraft(account, await smtp.compose(account, draft, { keepBcc: true }))
      log.warn('schedule: not sent, put back in Drafts', { job: job.id, account: account.id, error: e })
      emit({ type: 'notice', text: `${name} was not sent (${reason(e)}). It is in Drafts.`, alert: true })
    } catch (drafts) {
      update((list) => [...list, { ...job, retry: new Date(Date.now() + RETRY).toISOString(), error: reason(e) }])
      log.error('schedule: not sent, nor put back in Drafts', { job: job.id, account: account.id, retry: `${RETRY / 1000}s`, error: e, drafts })
      changed()
    }
  }
}
