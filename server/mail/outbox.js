import { randomInt, randomUUID } from 'node:crypto'
import { getAccount, listAccounts, outbox as kept, saveOutbox } from '../accounts/accounts.js'
import * as cache from './cache.js'
import * as gmailCopy from './gmail-copy.js'
import * as log from '../log.js'
import * as mail from './mail.js'
import * as reach from './reach.js'
import { phrase, t, tn } from '../words.js'

/*
 * What the user does to mail while its server cannot be reached, kept in outbox.json and done in order once it can:
 *   { id, at, kind: 'flag', accountId, folder, uids, flag: '\\Seen' | '\\Flagged' | '\\Answered' | '$Forwarded', value, subjects }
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
 *   { id, at, kind: 'make', accountId, path }, { id, at, kind: 'rename', accountId, from, to, moved }, { id, at, kind: 'delete', accountId, paths, folders }
 *     a folder made, renamed or moved with those in it (`moved` their paths before and after, as mail.renameFolder says),
 *     or deleted with those in it (`paths` the deepest first, `folders` as the folder list had them, to call it off).
 *     The folder list kept for the account changes with it, and the copy of their mail moves or goes.
 * Actions that name messages by UID ('flag', 'move', 'restore', 'discard') keep `uidvalidity`, the UIDVALIDITY the copy had
 * for the folder they name them in then; should the server's have changed by the time they are done, the UIDs name other
 * messages, and the action is refused.
 * On Gmail, where a message is in every folder of its labels at once, its other copies change with it (gmail-copy.js), and
 * an action that names messages keeps `gmail`, { roles, states }, how they were before it, to put them back if called off.
 * The copy (cache.js) changes at once, so lists, search and conversations show it done; sync.js does all that waits for
 * an account before it syncs it, or the server's state from before would come back. Once an account is offline, or has
 * something waiting, what the user does waits too, behind it; so things are done in the order they were done.
 * Snoozing and muting are moves to Snoozed and Done here; what they keep besides is on this Mac already.
 */

const PROBE = 30_000 // how often an offline account, or one with something waiting, is tried again
const TRIES = 10 // how many times in all a server that could not do an action just now is asked before it counts as a refusal
const tried = new Map() // action id → how many times the server could not do it just now
const FLAG_NAMES = {
  '\\Seen': [phrase('Mark {which} read'), phrase('Mark {which} unread')],
  '\\Flagged': [phrase('Star {which}'), phrase('Unstar {which}')],
  '\\Answered': [phrase('Mark {which} answered'), phrase('Mark {which} not answered')],
  $Forwarded: [phrase('Mark {which} forwarded'), phrase('Mark {which} not forwarded')],
}
const ROLE_NAMES = { archive: phrase('Archive {which}'), trash: phrase('Delete {which}'), spam: phrase('Mark as spam {which}'), inbox: phrase('Move to Inbox {which}') }

let emit = () => {}
let stop = () => {}
const settling = new Set() // what hears that a stand-in got its UID, as the snoozes waiting in schedule.js do
const calledOff = new Set() // what hears that an action that waited was called off, as the snoozes and mutes made with it do
const flushing = new Map() // account id → { current: the action being done, promise } of the run doing what waits
// Stand-in UIDs the server has since given UIDs, by account, folder and stand-in, for undoing a move made offline after it went.
const replaced = new Map()

const update = (change) => saveOutbox(change(kept()))
const changed = () => emit({ type: 'outbox' })
const key = (accountId, folder, uid) => `${accountId}\n${folder}\n${uid}`
// Negative, so it never names a message the server has; random, so stand-ins from before a restart do not collide.
const standIn = () => -randomInt(1, 2 ** 31)
// What an action keeps of the Gmail messages it changes, as gmail-copy.js took them before it.
const gmailOf = (taken) => (taken?.states.length ? { gmail: taken } : {})

/** Calls `listener(accountId, folder, stand, uid)` once a stand-in UID gets the one the server gave, or null; returns how to stop. */
export function onSettled(listener) {
  settling.add(listener)
  return () => settling.delete(listener)
}

/** Calls `listener(action)` with what waited when it is called off, so that what was kept besides (a snooze, a mute) can go too; returns how to stop. */
export function onCancelled(listener) {
  calledOff.add(listener)
  return () => calledOff.delete(listener)
}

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

/** For the UI: which accounts are offline, and what waits, oldest first, each said in a few words; `wakes` can't be called off. */
export function list() {
  return { offline: reach.downList(), waiting: kept().map((a) => ({ id: a.id, accountId: a.accountId, at: a.at, what: describe(a), ...(a.wake && { wakes: true }) })) }
}

/** Sets or clears a flag of messages, now or once the server answers. */
export async function flag(account, path, uids, flag, value) {
  if (!uids.length) return
  if (await now(account, () => mail.setFlag(account, path, uids, flag, value))) return
  const subjects = subjectsOf(account, path, uids)
  const before = await gmailCopy.taken(account, cache.emailIdsOf(account.id, { folder: path, uids: uids.map(Number) }))
  cache.setFlag(account.id, path, uids.map(Number), flag, value)
  gmailCopy.changed(account, before, (state) => gmailCopy.flagged(state, flag, value))
  keep({ kind: 'flag', accountId: account.id, folder: path, uids: uids.map(Number), flag, value, subjects, uidvalidity: validity(account.id, path), ...gmailOf(before) })
}

/**
 * Marks the message with `messageId` answered, or with `mark` $Forwarded forwarded, as other mail apps do once the user replies
 * to it or forwards it, in every folder the copy has it in, now or once the server answers. Being sent, the reply is not
 * undone by a failure here.
 */
export async function markOriginal(account, messageId, mark = '\\Answered') {
  const byFolder = Map.groupBy(cache.copiesOf(account.id, messageId), (c) => c.folder)
  for (const [path, copies] of byFolder) {
    await flag(account, path, copies.map((c) => c.uid), mark, true).catch((error) => log.warn('outbox: not marked', { account: account.id, mark, error }))
  }
}

/** Moves messages as mail.move does, now or once the server answers, and returns how to undo it, as mail.move does. */
export async function move(account, path, messages, to) {
  let record = null
  if (await now(account, async () => (record = await mail.move(account, path, messages, to)))) return record
  // Done on Gmail from a label, Starred or Important takes the inbox's copies out, as mail.move does, found in the copy here.
  if (mail.isGmailDone(account, path, to) && path !== (await mail.folderFor(account, 'snoozed'))) {
    const inInbox = messages.flatMap((m) => {
      const uid = m.messageId ? cache.uidWith(account.id, 'INBOX', m.messageId) : null
      return uid != null ? [{ uid, messageId: m.messageId }] : []
    })
    return inInbox.length ? move(account, 'INBOX', inInbox, to) : null
  }
  const destination = to.path ?? (await mail.destinationFor(account, path, to.role))
  if (!destination) throw mail.noFolder(account, to.role)
  const uids = messages.map((m) => m.uid)
  const subjects = subjectsOf(account, path, uids)
  const id = randomUUID()
  const uidvalidity = validity(account.id, path)
  const before = await gmailCopy.taken(account, cache.emailIdsOf(account.id, { folder: path, uids }))
  const onGmail = () => gmailCopy.changed(account, before, (state, roles) => gmailCopy.moved(state, roles, path, destination))
  if (destination === path) {
    if (to.role !== 'trash') return null
    cache.remove(account.id, path, uids)
    onGmail()
    const gone = messages.map((m) => ({ was: m.uid, uid: m.uid, messageId: m.messageId ?? null }))
    keep({ id, kind: 'move', accountId: account.id, folder: path, to, destination, messages: gone, subjects, uidvalidity, ...gmailOf(before) })
    return null
  }
  const moved = messages.map((m) => {
    const there = cache.uidWith(account.id, destination, m.messageId)
    return { was: m.uid, uid: there ?? standIn(), messageId: m.messageId ?? null, kept: there != null }
  })
  cache.copy(account.id, path, destination, moved.filter((m) => !m.kept).map((m) => ({ from: m.was, to: m.uid })))
  cache.remove(account.id, path, moved.filter((m) => m.kept).map((m) => m.was))
  onGmail()
  keep({ id, kind: 'move', accountId: account.id, folder: path, to, destination, messages: moved, subjects, uidvalidity, ...gmailOf(before) })
  return { accountId: account.id, from: destination, to: path, messages: moved.map(({ was, uid, messageId }) => ({ was, uid, messageId })), queued: id }
}

/**
 * Undoes a move: one still waiting is called off, and its messages are back as they were; one the server did goes back now,
 * or once the server answers. Returns, as mail.restore does, each message's UID back where it was. A snoozed conversation
 * waking (`wake`) waits for good: called off, it would stay in Snoozed with nothing left to wake it.
 */
export async function restore(account, move, { wake = false } = {}) {
  const waiting = move.queued && kept().find((a) => a.id === move.queued)
  if (waiting) return cancel(waiting.id)
  // A move made offline and done since: its stand-ins have UIDs now, or are found by their Message-IDs. One that waits
  // still, as a snooze's may when it wakes, keeps its stand-in, which gets the UID when that move is done.
  const resolved = { ...move, messages: move.messages.map((m) => (m.uid < 0 && replaced.has(key(account.id, move.from, m.uid)) ? { ...m, uid: replaced.get(key(account.id, move.from, m.uid)) } : m)) }
  const known = { ...resolved, messages: resolved.messages.map((m) => (m.uid < 0 ? { ...m, uid: null } : m)) }
  let restored = null
  if (await now(account, async () => (restored = await mail.restore(account, known)))) return restored
  // On Gmail, mail archived to All Mail is still there once it has its label back.
  const keepThere = account.kind === 'google' && resolved.from === (await mail.folderFor(account, 'all'))
  const back = resolved.messages.map((m) => ({ ...m, stand: standIn() }))
  const subjects = subjectsOf(account, resolved.from, back.map((m) => m.uid).filter(Boolean))
  const before = await gmailCopy.taken(account, cache.emailIdsOf(account.id, { folder: resolved.from, uids: back.map((m) => m.uid).filter(Boolean) }))
  cache.copy(account.id, resolved.from, resolved.to, back.filter((m) => m.uid).map((m) => ({ from: m.uid, to: m.stand })), { keep: keepThere })
  gmailCopy.changed(account, before, (state, roles) => gmailCopy.moved(state, roles, resolved.from, resolved.to))
  keep({ kind: 'restore', accountId: account.id, move: { from: resolved.from, to: resolved.to, messages: back }, keep: keepThere, subjects, uidvalidity: validity(account.id, resolved.from), ...(wake && { wake }), ...gmailOf(before) })
  return back.map((m) => ({ was: m.was, uid: m.uid ? m.stand : null }))
}

/** Adds Gmail labels to conversations and takes others off, as mail.label does, now or once the server answers. */
export async function label(account, conversations, { add = [], remove = [] }, subjects = []) {
  if (!conversations.length || (!add.length && !remove.length)) return
  if (await now(account, () => mail.label(account, conversations, { add, remove }))) return
  const before = await gmailCopy.taken(account, cache.emailIdsOf(account.id, { conversations }))
  cache.label(account.id, conversations, { add, remove })
  gmailCopy.changed(account, before, (state, roles) => gmailCopy.labelled(state, roles, { add, remove }))
  keep({ kind: 'label', accountId: account.id, conversations, add, remove, subjects, ...gmailOf(before) })
}

/** Deletes a saved draft ({ folder, uid }), now or once the server answers. */
export async function discard(account, saved) {
  if (!saved?.uid) return
  if (await now(account, () => mail.discardDraft(account, saved))) return
  const before = await gmailCopy.taken(account, cache.emailIdsOf(account.id, { folder: saved.folder, uids: [Number(saved.uid)] }))
  cache.remove(account.id, saved.folder, [Number(saved.uid)])
  gmailCopy.changed(account, before, gmailCopy.gone)
  keep({ kind: 'discard', accountId: account.id, folder: saved.folder, uid: Number(saved.uid), uidvalidity: saved.uidvalidity ?? validity(account.id, saved.folder), ...gmailOf(before) })
}

/** The account's Snoozed folder, as mail.snoozeFolder finds or makes it; the first time offline, made once the server answers. */
export async function snoozeFolder(account) {
  let path = null
  if (await now(account, async () => (path = await mail.snoozeFolder(account)))) return path
  const known = await mail.folderFor(account, 'snoozed')
  if (known) return known
  const tree = await mail.folderTree(account)
  const made = { ...mail.newFolder(account, tree, 'Snoozed'), role: 'snoozed' }
  mail.keepFolders(account, [...tree.list, made])
  keep({ kind: 'make', accountId: account.id, path: made.path })
  return made.path
}

/** Makes a folder as mail.makeFolder does, now or once the server answers; returns its path. */
export async function makeFolder(account, name, parent = null) {
  let path = null
  if (await now(account, async () => (path = await mail.makeFolder(account, name, parent)))) return path
  const tree = await mail.folderTree(account)
  const made = mail.newFolder(account, tree, name, parent)
  mail.keepFolders(account, [...tree.list, made])
  keep({ kind: 'make', accountId: account.id, path: made.path })
  return made.path
}

/** Renames or moves a folder as mail.renameFolder does, now or once the server answers, and answers as it does. */
export async function renameFolder(account, path, change = {}) {
  let result = null
  if (await now(account, async () => (result = await mail.renameFolder(account, path, change)))) return result
  const tree = await mail.folderTree(account)
  const renamed = mail.renamedFolder(account, tree, path, change)
  if (renamed.path === path) return { path, moved: [] }
  cache.renameFolder(account.id, path, renamed.path, tree.delimiter)
  mail.keepFolders(account, renameIn(tree.list, renamed.moved, path, renamed))
  keep({ kind: 'rename', accountId: account.id, from: path, to: renamed.path, moved: renamed.moved })
  return { path: renamed.path, moved: renamed.moved }
}

/** Deletes a folder and those in it as mail.deleteFolder does, now or once the server answers; returns the paths deleted. */
export async function deleteFolder(account, path) {
  let deleted = null
  if (await now(account, async () => (deleted = await mail.deleteFolder(account, path)))) return deleted
  const tree = await mail.folderTree(account)
  const paths = mail.doomedFolders(account, tree, path)
  for (const p of paths) cache.dropFolder(account.id, p)
  mail.keepFolders(account, tree.list.filter((f) => !paths.includes(f.path)))
  keep({ kind: 'delete', accountId: account.id, paths, folders: tree.list.filter((f) => paths.includes(f.path)) })
  return paths
}

/**
 * A folder list with the folders `moved` ([{ from, to }]) at their new paths; the one renamed, `path`, gets the name and
 * the folder it is in that `renamed` says, and those in it the new path of the folder they are in.
 */
function renameIn(list, moved, path, renamed) {
  const after = new Map(moved.map((m) => [m.from, m.to]))
  return list.map((f) => {
    if (f.path === path) return { ...f, path: renamed.path, name: renamed.name, parent: renamed.parent }
    return after.has(f.path) ? { ...f, path: after.get(f.path), parent: after.get(f.parent) ?? f.parent } : f
  })
}

/**
 * Calls off what waits: the copy goes back to how it was before it. Returns, for a move, each message's UID back where it
 * was, as mail.restore does; null if it is no longer waiting, as once it is done or being done.
 */
export function cancel(id) {
  const action = kept().find((a) => a.id === id)
  if (!action || action.wake || flushing.get(action.accountId)?.current === id) return null
  update((list) => list.filter((a) => a.id !== id))
  const { accountId } = action
  let back = []
  if (action.kind === 'flag') {
    // The copy shows what the last flag still waiting for a message says; with none, it goes back to how it was.
    const waiting = kept().filter((a) => a.kind === 'flag' && a.accountId === accountId && a.folder === action.folder && a.flag === action.flag)
    for (const uid of action.uids) cache.setFlag(accountId, action.folder, [uid], action.flag, waiting.findLast((a) => a.uids.includes(uid))?.value ?? !action.value)
  }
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
  // On Gmail, every copy of what it changed, as it was before.
  if (action.gmail) gmailCopy.putBack(getAccount(accountId), action.gmail)
  // A folder's list comes back as it was; a deleted folder's mail comes back with its next sync.
  if (['make', 'rename', 'delete'].includes(action.kind)) {
    const account = getAccount(accountId)
    const list = mail.keptFolders(account)
    if (action.kind === 'make') mail.keepFolders(account, list.filter((f) => f.path !== action.path))
    if (action.kind === 'delete') mail.keepFolders(account, [...list, ...action.folders])
    if (action.kind === 'rename') {
      const delimiter = cache.folderDelimiter(accountId) ?? '/'
      const back = { path: action.from, name: action.from.split(delimiter).at(-1), parent: action.from.includes(delimiter) ? action.from.slice(0, action.from.lastIndexOf(delimiter)) : null }
      cache.renameFolder(accountId, action.to, action.from, delimiter)
      mail.keepFolders(account, renameIn(list, action.moved.map((m) => ({ from: m.to, to: m.from })), action.to, back))
    }
  }
  log.info('outbox: called off', { account: accountId, kind: action.kind })
  for (const listener of calledOff) listener(action)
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
 * a connection that fails again stops it, to go on next time. A folder made or renamed that the server refuses takes
 * with it what waits on the folder at its new path, as that is not the folder it was done to. Resolves to how many were done.
 */
export function flush(accountId) {
  const running = flushing.get(accountId)
  if (running) return running.promise
  const run = { current: null, promise: null, finished: false }
  run.promise = (async () => {
    let account
    try {
      account = getAccount(accountId)
    } catch (error) {
      // Only an account that is not among those read is gone; what waits stays while the accounts cannot be read.
      if (error.code !== 'NO_ACCOUNT') throw error
      return (forget(accountId), 0)
    }
    await mail.reconnect(account)
    reach.cameBack(accountId)
    let done = 0
    const refused = []
    const missing = [] // the paths of folders that were to be made or renamed, and were not
    const check = validities(account)
    try {
      for (let action; (action = kept().find((a) => a.accountId === accountId)); ) {
        run.current = action.id
        try {
          const without = missing.find((path) => pathsOf(action).some((p) => within(accountId, p, path)))
          if (without) throw new Error(t('the server did not make the folder “{name}”', { name: nameIn(without, accountId) }))
          await unchanged(check, action)
          await replay(account, action)
          done++
        } catch (error) {
          if (reach.unreachable(error)) {
            reach.wentDown(accountId)
            throw error
          }
          // A server that could not do it just now is asked again with the next probe, a few times before it counts as a refusal.
          if (reach.passing(error) && (tried.set(action.id, (tried.get(action.id) ?? 0) + 1), tried.get(action.id) < TRIES)) {
            log.warn('outbox: the server could not do it just now', { account: accountId, kind: action.kind, tried: tried.get(action.id), error })
            throw error
          }
          tried.delete(action.id)
          log.warn('outbox: the server refused', { account: accountId, kind: action.kind, error })
          refused.push(`${describe(action)} (${error.message})`)
          if (action.kind === 'make') missing.push(action.path)
          if (action.kind === 'rename') missing.push(action.to, ...action.moved.map((m) => m.to))
        }
        update((list) => list.filter((a) => a.id !== action.id))
        changed()
      }
    } finally {
      await check.close()
    }
    if (done || refused.length) {
      log.info('outbox: done', { account: accountId, done, refused: refused.length })
      emit({ type: 'mail', accountId })
      if (refused.length) emit({ type: 'notice', text: t('{account} is back, but would not do all you did offline: {refused}.', { account: account.email, refused: refused.join('; ') }), alert: true })
      else emit({ type: 'notice', text: t('{account} is back. What you did offline is done.', { account: account.email }) })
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
  if (first) emit({ type: 'notice', text: t('{account} can’t be reached. Dispatch does what you do once it can.', { account: getAccount(action.accountId).email }) })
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
  } else if (action.kind === 'make') {
    await mail.makeFolderOnServer(account, action.path)
  } else if (action.kind === 'rename') {
    await mail.renameFolderOnServer(account, action.from, action.to)
    await mail.folders(account)
    emit({ type: 'folders', accountId: account.id, moved: action.moved })
  } else if (action.kind === 'delete') {
    await mail.deleteFoldersOnServer(account, action.paths)
    emit({ type: 'folders', accountId: account.id, moved: action.paths.map((from) => ({ from, to: null })) })
  }
}

/** The UIDVALIDITY the copy has for a folder, which UIDs taken from it now are good for; null for one never synced. */
const validity = (accountId, path) => cache.folder(accountId, path)?.uidvalidity ?? null

/** The folder an action names messages in by UID, which `uidvalidity` is of; none for other actions. */
const uidFolder = (action) => ({ flag: action.folder, discard: action.folder, move: action.folder, restore: action.move?.from })[action.kind]

/**
 * Asks the server for its folders' UIDVALIDITY, over a connection of its own opened when first asked, as mail.js's opens
 * the folder for the action just after; `close` logs it out. A folder the server cannot say it of answers null.
 */
function validities(account) {
  let client = null
  return {
    async of(path) {
      try {
        client ??= mail.connection(account)
        const status = await (await client).status(path, { uidValidity: true })
        return status ? String(status.uidValidity) : null
      } catch (error) {
        if (reach.unreachable(error)) throw error
        return null
      }
    },
    async close() {
      if (client) await (await client.catch(() => null))?.logout().catch(() => {})
    },
  }
}

/** Throws when the folder an action names messages in by UID has another UIDVALIDITY now, as its UIDs name other messages. */
async function unchanged(check, action) {
  const folder = uidFolder(action)
  if (!folder || !action.uidvalidity) return
  const now = await check.of(folder)
  if (now && now !== String(action.uidvalidity)) throw new Error(t('“{folder}” was made anew on the server since, so its messages are no longer the ones you chose', { folder: nameIn(folder, action.accountId) }))
}

/** The folder paths an action acts on or in. */
function pathsOf(action) {
  if (action.kind === 'flag' || action.kind === 'discard') return [action.folder]
  if (action.kind === 'move') return [action.folder, action.destination]
  if (action.kind === 'restore') return [action.move.from, action.move.to]
  if (action.kind === 'make') return [action.path]
  if (action.kind === 'rename') return [action.from, action.to]
  if (action.kind === 'delete') return action.paths
  return []
}

/** Whether `path` is the folder `folder` or one in it. */
function within(accountId, path, folder) {
  const delimiter = cache.folderDelimiter(accountId) ?? '/'
  return path === folder || path.startsWith(folder + delimiter)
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
  for (const listener of settling) listener(accountId, folder, stand, uid)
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

const counted = (n) => tn(n, 'a conversation', '{n} conversations')
const subjectsOf = (account, path, uids) => cache.described(account.id, path, uids).map((m) => m.subject)

/** What an action does, in a few words, as the UI lists it and notices tell of it, in the language Dispatch shows. */
function describe(action) {
  const n = action.kind === 'restore' ? action.move.messages.length : action.uids || action.messages || action.conversations ? (action.uids ?? action.messages ?? action.conversations).length : 1
  const subject = () => t('“{subject}”', { subject: action.subjects[0] || t('(no subject)') })
  const which = action.subjects?.length === 1 && n === 1 ? subject() : tn(n, 'a message', '{n} messages')
  if (action.kind === 'flag') return t(FLAG_NAMES[action.flag][action.value ? 0 : 1], { which })
  if (action.kind === 'label') {
    const names = (list) => list.map((l) => l.split('/').at(-1)).join(', ')
    const what = action.conversations.length === 1 && action.subjects?.length === 1 ? subject() : counted(action.conversations.length)
    return [
      action.add.length && t('Label {what} {labels}', { what, labels: names(action.add) }),
      action.remove.length && t('Take {labels} off {what}', { what, labels: names(action.remove) }),
    ]
      .filter(Boolean)
      .join('; ')
  }
  if (action.kind === 'discard') return t('Delete a draft')
  if (action.kind === 'make') return t('Make the folder “{name}”', { name: nameIn(action.path, action.accountId) })
  if (action.kind === 'rename') return t('Rename “{from}” to “{to}”', { from: nameIn(action.from, action.accountId), to: nameIn(action.to, action.accountId) })
  if (action.kind === 'delete') return t('Delete the folder “{name}”', { name: nameIn(action.paths.at(-1), action.accountId) })
  if (action.kind === 'restore') return t('Move {which} back', { which })
  if (action.destination === action.folder) return t('Delete {which} for good', { which })
  const name = action.to.role ? ROLE_NAMES[action.to.role] : null
  return name ? t(name, { which }) : t('Move {which} to {folder}', { which, folder: nameIn(action.destination, action.accountId) })
}

/** A folder's name, the last part of its path, which the account's server separates by its delimiter: a dot in a name is part of it. */
const nameIn = (path, accountId) => path.split(cache.folderDelimiter(accountId) ?? '/').at(-1)
