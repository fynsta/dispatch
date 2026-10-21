import { randomInt, randomUUID } from 'node:crypto'
import { getAccount, listAccounts, outbox as kept, saveOutbox } from './accounts.js'
import * as cache from './cache.js'
import * as log from './log.js'
import * as mail from './mail.js'
import * as reach from './reach.js'

/*
 * What the user does to mail while its server cannot be reached, kept in outbox.json and done in order once it can:
 *   { id, at, kind: 'flag', accountId, folder, uids, flag: '\\Seen' | '\\Flagged', value, subjects }
 *   { id, at, kind: 'move', accountId, folder, to, destination, messages: [{ was, uid, messageId, kept }], subjects }
 *     messages leaving `folder` for `destination`, `to` as mail.move takes it. In the copy each waits in `destination`
 *     under `uid`: a stand-in, a negative UID of its own until the server gives it one, or, where the copy has it there
 *     already (`kept`), as Gmail's All Mail has the inbox, that one. A move to the folder they are in deletes them for good.
 *   { id, at, kind: 'restore', accountId, move: { from, to, messages: [{ was, uid, messageId, stand }] }, keep, subjects }
 *     undoing a move the server did: the record mail.move returned, each message waiting in `to` under `stand`.
 *   { id, at, kind: 'discard', accountId, folder, uid }
 *     a saved draft that goes.
 *   { id, at, kind: 'label', accountId, conversations: [{ threadId, ids }], add, remove, subjects }
 *     Gmail labels added to conversations and taken off, as mail.label takes them.
 * The copy (cache.js) changes at once, so lists, search and conversations show it done; sync.js does all that waits for
 * an account before it syncs it, or the server's state from before would come back. Once an account is offline, or has
 * something waiting, what the user does waits too, behind it; so things are done in the order they were done.
 */

const PROBE = 30_000 // how often an offline account, or one with something waiting, is tried again
const FLAG_NAMES = {
  '\\Seen': [(which) => `Mark ${which} read`, (which) => `Mark ${which} unread`],
  '\\Flagged': [(which) => `Star ${which}`, (which) => `Unstar ${which}`],
}
const ROLE_NAMES = { archive: 'Archive', trash: 'Delete', spam: 'Mark as spam', inbox: 'Move to Inbox' }

let emit = () => {}
let stop = () => {}
const flushing = new Map() // account id → { current: the action being done, promise } of the run doing what waits
// Stand-in UIDs the server has since given UIDs, by account, folder and stand-in, for undoing a move made offline after it went.
const replaced = new Map()

const update = (change) => saveOutbox(change(kept()))
const changed = () => emit({ type: 'outbox' })
const key = (accountId, folder, uid) => `${accountId}\n${folder}\n${uid}`
// Negative, so it never names a message the server has; random, so stand-ins from before a restart do not collide.
const standIn = () => -randomInt(1, 2 ** 31)

/** Whether anything waits for the account. */
export const waits = (accountId) => kept().some((a) => a.accountId === accountId)

/** Whether what is done to the account's mail now would wait: it is offline, or something waits before it. */
export const holding = (accountId) => reach.isDown(accountId) || waits(accountId)

/**
 * Starts trying offline accounts again, and doing what waits once they answer; `onEvent` hears { type: 'outbox' } when
 * what waits changes or an account goes offline or comes back, { type: 'mail', accountId } once its copy has changed, and
 * { type: 'notice', text } of what was done or could not be.
 */
export function start(onEvent) {
  stop()
  emit = onEvent
  const unlisten = reach.onChange((accountId, up) => {
    changed()
    if (up && waits(accountId)) flush(accountId).catch(() => {})
  })
  const timer = setInterval(probe, PROBE)
  timer.unref?.()
  stop = () => (unlisten(), clearInterval(timer))
  probe()
}

/** For the UI: which accounts are offline, and what waits, oldest first, each said in a few words. */
export function list() {
  return { offline: reach.downList(), waiting: kept().map((a) => ({ id: a.id, accountId: a.accountId, at: a.at, what: describe(a) })) }
}

/** Sets or clears a flag of messages, now or once the server answers. */
export async function flag(account, path, uids, flag, value) {
  if (!uids.length) return
  if (await now(account, () => mail.setFlag(account, path, uids, flag, value))) return
  const subjects = subjectsOf(account, path, uids)
  cache.setFlag(account.id, path, uids.map(Number), flag, value)
  keep({ kind: 'flag', accountId: account.id, folder: path, uids: uids.map(Number), flag, value, subjects })
}

/** Moves messages as mail.move does, now or once the server answers, and returns how to undo it, as mail.move does. */
export async function move(account, path, messages, to) {
  let record = null
  if (await now(account, async () => (record = await mail.move(account, path, messages, to)))) return record
  const destination = to.path ?? (await mail.folderFor(account, to.role)) ?? (to.role === 'archive' ? await mail.folderFor(account, 'all') : undefined)
  if (!destination) throw new Error(`${account.email} has no ${to.role} folder.`)
  const uids = messages.map((m) => m.uid)
  const subjects = subjectsOf(account, path, uids)
  const id = randomUUID()
  if (destination === path) {
    if (to.role !== 'trash') return null
    cache.remove(account.id, path, uids)
    const gone = messages.map((m) => ({ was: m.uid, uid: m.uid, messageId: m.messageId ?? null }))
    keep({ id, kind: 'move', accountId: account.id, folder: path, to, destination, messages: gone, subjects })
    return null
  }
  const moved = messages.map((m) => {
    const there = cache.uidWith(account.id, destination, m.messageId)
    return { was: m.uid, uid: there ?? standIn(), messageId: m.messageId ?? null, kept: there != null }
  })
  cache.copy(account.id, path, destination, moved.filter((m) => !m.kept).map((m) => ({ from: m.was, to: m.uid })))
  cache.remove(account.id, path, moved.filter((m) => m.kept).map((m) => m.was))
  keep({ id, kind: 'move', accountId: account.id, folder: path, to, destination, messages: moved, subjects })
  return { accountId: account.id, from: destination, to: path, messages: moved.map(({ was, uid, messageId }) => ({ was, uid, messageId })), queued: id }
}

/**
 * Undoes a move: one still waiting is called off, and its messages are back as they were; one the server did goes back now,
 * or once the server answers. Returns, as mail.restore does, each message's UID back where it was.
 */
export async function restore(account, move) {
  const waiting = move.queued && kept().find((a) => a.id === move.queued)
  if (waiting) return cancel(waiting.id)
  // A move made offline and done since: its stand-ins have UIDs now, or are found by their Message-IDs.
  const resolved = { ...move, messages: move.messages.map((m) => (m.uid < 0 ? { ...m, uid: replaced.get(key(account.id, move.from, m.uid)) ?? null } : m)) }
  let restored = null
  if (await now(account, async () => (restored = await mail.restore(account, resolved)))) return restored
  // On Gmail, mail archived to All Mail is still there once it has its label back.
  const keepThere = account.kind === 'google' && resolved.from === (await mail.folderFor(account, 'all'))
  const back = resolved.messages.map((m) => ({ ...m, stand: standIn() }))
  const subjects = subjectsOf(account, resolved.from, back.map((m) => m.uid).filter(Boolean))
  cache.copy(account.id, resolved.from, resolved.to, back.filter((m) => m.uid).map((m) => ({ from: m.uid, to: m.stand })), { keep: keepThere })
  keep({ kind: 'restore', accountId: account.id, move: { from: resolved.from, to: resolved.to, messages: back }, keep: keepThere, subjects })
  return back.map((m) => ({ was: m.was, uid: m.uid ? m.stand : null }))
}

/** Adds Gmail labels to conversations and takes others off, as mail.label does, now or once the server answers. */
export async function label(account, conversations, { add = [], remove = [] }, subjects = []) {
  if (!conversations.length || (!add.length && !remove.length)) return
  if (await now(account, () => mail.label(account, conversations, { add, remove }))) return
  cache.label(account.id, conversations, { add, remove })
  keep({ kind: 'label', accountId: account.id, conversations, add, remove, subjects })
}

/** Deletes a saved draft ({ folder, uid }), now or once the server answers. */
export async function discard(account, saved) {
  if (!saved?.uid) return
  if (await now(account, () => mail.discardDraft(account, saved))) return
  cache.remove(account.id, saved.folder, [Number(saved.uid)])
  keep({ kind: 'discard', accountId: account.id, folder: saved.folder, uid: Number(saved.uid) })
}

/**
 * Calls off what waits: the copy goes back to how it was before it. Returns, for a move, each message's UID back where it
 * was, as mail.restore does; null if it is no longer waiting, as once it is done or being done.
 */
export function cancel(id) {
  const action = kept().find((a) => a.id === id)
  if (!action || flushing.get(action.accountId)?.current === id) return null
  update((list) => list.filter((a) => a.id !== id))
  const { accountId } = action
  let back = []
  if (action.kind === 'flag') cache.setFlag(accountId, action.folder, action.uids, action.flag, !action.value)
  // Messages a label taken off took out of its folder come back with the folder's next sync.
  if (action.kind === 'label') cache.label(accountId, action.conversations, { add: action.remove, remove: action.add })
  if (action.kind === 'move' && action.destination !== action.folder) {
    const pairs = (kept) => action.messages.filter((m) => Boolean(m.kept) === kept && m.uid != null).map((m) => ({ from: m.uid, to: m.was }))
    cache.copy(accountId, action.destination, action.folder, pairs(false))
    cache.copy(accountId, action.destination, action.folder, pairs(true), { keep: true })
    back = action.messages.map((m) => ({ was: m.was, uid: m.was }))
  }
  if (action.kind === 'restore') {
    const { from, to, messages } = action.move
    cache.copy(accountId, to, from, messages.filter((m) => m.uid).map((m) => ({ from: m.stand, to: m.uid })))
    if (action.keep) cache.remove(accountId, to, messages.map((m) => m.stand))
  }
  log.info('outbox: called off', { account: accountId, kind: action.kind })
  changed()
  emit({ type: 'mail', accountId })
  return back
}

/** Drops what waits for an account that was removed. */
export function forget(accountId) {
  if (!waits(accountId)) return
  update((list) => list.filter((a) => a.accountId !== accountId))
  changed()
}

/** Does what waits for an account, if anything does, before its copy is synced; throws while it is still offline. */
export async function ready(accountId) {
  if (waits(accountId)) await flush(accountId)
}

/**
 * Does what waits for an account, in order, once its server answers. What the server refuses is dropped and told of;
 * a connection that fails again stops it, to go on next time. Resolves to how many were done.
 */
export function flush(accountId) {
  const running = flushing.get(accountId)
  if (running) return running.promise
  const run = { current: null, promise: null, finished: false }
  run.promise = (async () => {
    let account
    try {
      account = getAccount(accountId)
    } catch {
      return (forget(accountId), 0)
    }
    await mail.reconnect(account)
    reach.cameBack(accountId)
    let done = 0
    const refused = []
    for (let action; (action = kept().find((a) => a.accountId === accountId)); ) {
      run.current = action.id
      try {
        await replay(account, action)
        done++
      } catch (error) {
        if (reach.unreachable(error)) {
          reach.wentDown(accountId)
          throw error
        }
        log.warn('outbox: the server refused', { account: accountId, kind: action.kind, error })
        refused.push(`${describe(action)} (${error.message})`)
      }
      update((list) => list.filter((a) => a.id !== action.id))
      changed()
    }
    if (done || refused.length) {
      log.info('outbox: done', { account: accountId, done, refused: refused.length })
      emit({ type: 'mail', accountId })
      if (refused.length) emit({ type: 'notice', text: `${account.email} is back, but would not do all you did offline: ${refused.join('; ')}.`, alert: true })
      else emit({ type: 'notice', text: `${account.email} is back. What you did offline is done.` })
    }
    run.finished = true
    return done
  })().finally(() => {
    flushing.delete(accountId)
    // Something done while the last of it went waits for the next run; after a failure, the next probe tries again.
    if (run.finished && waits(accountId)) flush(accountId).catch(() => {})
  })
  flushing.set(accountId, run)
  return run.promise
}

/** Tries the accounts that are offline, or have something waiting, again. */
function probe() {
  for (const account of listAccounts()) {
    if (waits(account.id)) flush(account.id).catch(() => {})
    else if (reach.isDown(account.id)) mail.reconnect(account).catch(() => {})
  }
}

/**
 * Does `work` against the server, unless the account is offline or has something waiting, and says whether it was
 * done. A server that cannot be reached marks the account offline, and nothing is done; any other failure throws.
 */
async function now(account, work) {
  if (holding(account.id)) return false
  try {
    await work()
    return true
  } catch (error) {
    if (!reach.unreachable(error)) throw error
    reach.wentDown(account.id)
    return false
  }
}

function keep(action) {
  const first = !waits(action.accountId)
  update((list) => [...list, { id: randomUUID(), at: new Date().toISOString(), ...action }])
  log.info('outbox: kept until the server answers', { account: action.accountId, kind: action.kind })
  if (first) emit({ type: 'notice', text: `${getAccount(action.accountId).email} can’t be reached. Dispatch does what you do once it can.` })
  changed()
  // An account that is up but has something waiting goes on with it.
  if (!reach.isDown(action.accountId)) flush(action.accountId).catch(() => {})
}

/** Does an action that waited, against the server, and brings the copy in step with what the server answers. */
async function replay(account, action) {
  if (action.kind === 'flag') {
    const uids = action.uids.filter((uid) => uid > 0)
    if (uids.length) await mail.setFlag(account, action.folder, uids, action.flag, action.value)
  } else if (action.kind === 'label') {
    await mail.label(account, action.conversations, action)
  } else if (action.kind === 'discard') {
    if (action.uid > 0) await mail.discardDraft(account, { folder: action.folder, uid: action.uid })
  } else if (action.kind === 'move') {
    // Messages whose stand-ins never got UIDs, as when the move that took them there was refused, are gone from here.
    const present = action.messages.filter((m) => m.was > 0)
    if (!present.length) return
    const items = present.map((m) => ({ uid: m.was, messageId: m.messageId }))
    if (action.destination === action.folder) return void (await mail.move(account, action.folder, items, action.to))
    const record = await mail.move(account, action.folder, items, { path: action.destination })
    for (const m of present) {
      const uid = record?.messages.find((r) => r.was === m.was)?.uid ?? (m.messageId ? await mail.uidFor(account, action.destination, m.messageId) : null)
      if (!m.kept) settle(account.id, action.destination, m.uid, uid)
    }
  } else if (action.kind === 'restore') {
    const { from, to, messages } = action.move
    const restored = await mail.restore(account, { from, to, messages: messages.map(({ was, uid, messageId }) => ({ was, uid: uid > 0 ? uid : null, messageId })) })
    for (const m of messages) settle(account.id, to, m.stand, restored.find((r) => r.was === m.was)?.uid ?? null)
  }
}

/**
 * A stand-in UID in a folder's copy gets the UID the server gave the message, there and in what waits after it; without
 * one, the folder's next sync brings the message.
 */
function settle(accountId, folder, stand, uid) {
  if (!(stand < 0)) return
  if (uid) cache.copy(accountId, folder, folder, [{ from: stand, to: uid }])
  else cache.remove(accountId, folder, [stand])
  replaced.set(key(accountId, folder, stand), uid)
  const swap = (u) => (u === stand ? uid : u)
  update((list) =>
    list.map((a) => {
      if (a.accountId !== accountId) return a
      if (a.kind === 'flag' && a.folder === folder) return { ...a, uids: a.uids.map(swap) }
      if (a.kind === 'discard' && a.folder === folder) return { ...a, uid: swap(a.uid) }
      if (a.kind === 'move' && a.folder === folder) return { ...a, messages: a.messages.map((m) => ({ ...m, was: swap(m.was) })) }
      if (a.kind === 'restore' && a.move.from === folder) return { ...a, move: { ...a.move, messages: a.move.messages.map((m) => ({ ...m, uid: swap(m.uid) })) } }
      return a
    }),
  )
}

const counted = (n) => (n === 1 ? 'a conversation' : `${n} conversations`)
const subjectsOf = (account, path, uids) => cache.described(account.id, path, uids).map((m) => m.subject)

/** What an action does, in a few words, as the UI lists it and notices tell of it. */
function describe(action) {
  const n = action.kind === 'restore' ? action.move.messages.length : action.kind === 'discard' ? 1 : (action.uids ?? action.messages ?? action.conversations).length
  const which = action.subjects?.length === 1 && n === 1 ? `“${action.subjects[0] || '(no subject)'}”` : n === 1 ? 'a message' : `${n} messages`
  if (action.kind === 'flag') return FLAG_NAMES[action.flag][action.value ? 0 : 1](which)
  if (action.kind === 'label') {
    const names = (list) => list.map((l) => l.split('/').at(-1)).join(', ')
    const what = action.conversations.length === 1 && action.subjects?.length === 1 ? `“${action.subjects[0] || '(no subject)'}”` : counted(action.conversations.length)
    return [action.add.length && `Label ${what} ${names(action.add)}`, action.remove.length && `Take ${names(action.remove)} off ${what}`].filter(Boolean).join('; ')
  }
  if (action.kind === 'discard') return 'Delete a draft'
  if (action.kind === 'restore') return `Move ${which} back`
  if (action.destination === action.folder) return `Delete ${which} for good`
  const name = action.to.role ? ROLE_NAMES[action.to.role] : null
  return name ? `${name} ${which}` : `Move ${which} to ${action.destination.split(/[/.]/).at(-1)}`
}
