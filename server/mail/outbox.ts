import { randomInt, randomUUID } from 'node:crypto'
import { getAccount, listAccounts, type Account } from '../accounts/accounts.ts'
import * as cache from './cache.ts'
import * as cached from './cacheReading.ts'
import { data, database, inTransaction } from './cacheDb.ts'
import { onForget } from '../forget.ts'
import { holdFolders, type AccountFolder, type Tree } from './folders.ts'
import { logOut } from './imap.ts'
import { providerOf } from './providers.ts'
import * as gmailCopy from './gmail-copy.ts'
import * as junkReport from './junkreport.ts'
import * as log from '../log.ts'
import * as mailbox from './mailbox.ts'
import * as reach from '../net/reach.ts'
import { queue, waitingTable } from '../queue.ts'
import * as scheduler from '../scheduler.ts'
import { t, tn } from '../text/words.ts'
import type { Roles, State, Taken } from './gmail-copy.ts'
import type { Folder, Moved as ApiMoved } from '../api/mail.js'
import type { ServerEvent } from '../events.js'
import type { ImapFlow } from 'imapflow'
import { phrase } from '../text/i18n.ts'
import * as cacheGmail from './cacheGmail.ts'
import * as changes from './changes.ts'
import * as mailFolders from './folders.ts'
import * as connections from './connections.ts'
import * as mailMessages from './messages.ts'
import * as drafts from './drafts.ts'
import * as imap from './imap.ts'

/*
 * User actions on mail (copy-first, see docs/COPY-FIRST.md): the cache changes immediately, every window is told, and
 * the action is kept as an Action (below) in the cache's `waiting` table, in the same transaction as the cache's
 * change, to run against the server in order, right away or, while the server is unreachable, once it is back.
 * `offline` marks an action stored (or found waiting) while the server couldn't be reached.
 * Actions that name messages by UID ('flag', 'move', 'restore', 'discard') store `uidvalidity`, the folder's
 * UIDVALIDITY in the cache at that time; if the server's value has changed by the time they run, the UIDs refer to
 * other messages and the action is refused.
 * On Gmail, where a message is in every folder of its labels at once, its other copies change with it (gmail-copy.ts),
 * and an action that names messages stores `gmail`, { roles, states }, the state before the action, to restore it if
 * cancelled.
 * Because the cache (cache.ts) changes immediately, lists, search and conversations show the action as done. sync.ts
 * runs everything waiting for an account before syncing it, and leaves alone what is stored while it syncs (watch), or
 * the server's older state would come back. Actions run in the order they were made. What the server refuses is
 * restored in the cache, the folders it named are synced again, and a notice says so.
 * Snoozing and muting are moves to Snoozed and Done here; the extra state they keep is already local. A move into or
 * out of a Microsoft account's Junk is reported to Microsoft once done (junkreport.ts).
 */

export type Flag = '\\Seen' | '\\Flagged' | '\\Answered' | '$Forwarded' | '$MDNSent'

export type To = { role?: string; path?: string }

export type Thread = { threadId?: string | null; ids?: string[] }

export type Moved = ApiMoved & { queued?: string }

export type Back = { was: number | null; uid: number | null }

/** Fields every action stores; `wake` marks a snoozed conversation waking, which can't be cancelled. */
export type Kept = { id: string; at: string; accountId: string; offline?: boolean; uidvalidity?: string | null; gmail?: Taken; subjects?: string[]; wake?: boolean }
/** Flags set or cleared; a UID is null once its placeholder never got a server UID (see settle). */
export type FlagAction = Kept & { kind: 'flag'; folder: string; uids: (number | null)[]; flag: Flag; value: boolean }
/**
 * Messages moving from `folder` to `destination`; `to` is as mail.move takes it. In the cache each message sits in
 * `destination` under `uid`: a placeholder (a negative UID) until the server assigns one, or the existing UID where the
 * cache already has it there (`kept`, e.g. Gmail's All Mail holding inbox mail). A move to the folder they are already
 * in deletes them permanently.
 */
export type MoveAction = Kept & { kind: 'move'; folder: string; to: To; destination: string; messages: { was: number | null; uid: number; messageId: string | null; kept?: boolean }[] }
/** Undo of a move the server already did: the record mail.move returned, each message sitting in `to` under placeholder UID `stand`. */
export type RestoreAction = Kept & { kind: 'restore'; move: { from: string; to: string; messages: { was: number; uid?: number | null; messageId: string | null; stand: number }[] }; keep: boolean }
/** A saved draft being deleted; with `read` it is first read from the server (for Undo) because the cache doesn't hold it (see onDiscarded). */
export type DiscardAction = Kept & { kind: 'discard'; folder: string; uid: number | null; read?: boolean }
/** Trash cleared: everything in it on the server is permanently deleted. */
export type EmptyAction = Kept & { kind: 'empty'; folder: string }
/** A Gmail label color set through Gmail's API; until then the folder list already shows it (see colors). */
export type ColorAction = Kept & { kind: 'color'; path: string; color: string | null }
/** Gmail labels added to and removed from conversations, as mail.label takes them. */
export type LabelAction = Kept & { kind: 'label'; conversations: Thread[]; add: string[]; remove: string[] }
/**
 * Folder actions: create; rename or move a folder with its subfolders (`moved` holds the path changes, as
 * mail.renameFolder returns them); or delete a folder with its subfolders (`paths` deepest first, `folders` as the
 * folder list had them, to restore on cancel). The account's stored folder list changes with the action, and the cached
 * mail moves or is removed.
 */
export type MakeAction = Kept & { kind: 'make'; path: string }

export type RenameAction = Kept & { kind: 'rename'; from: string; to: string; moved: { from: string; to: string }[] }

export type DeleteAction = Kept & { kind: 'delete'; paths: string[]; folders: Folder[] }
export type Action = FlagAction | MoveAction | RestoreAction | DiscardAction | EmptyAction | ColorAction | LabelAction | MakeAction | RenameAction | DeleteAction
/** An action as passed in for storing: without its ID and timestamp, which keeping gives it. */
export type Unkept<A extends Action = Action> = A extends Action ? Omit<A, 'id' | 'at'> : never

const PROBE = 30_000 // how often an offline account, or one with queued actions, is retried
const FLAG_NAMES: Record<Flag, [ string, string ]> = {
  '\\Seen': [phrase('Mark {which} read'), phrase('Mark {which} unread')],
  '\\Flagged': [phrase('Star {which}'), phrase('Unstar {which}')],
  '\\Answered': [phrase('Mark {which} answered'), phrase('Mark {which} not answered')],
  $Forwarded: [phrase('Mark {which} forwarded'), phrase('Mark {which} not forwarded')],
  $MDNSent: [phrase('Answer the read receipt of {which}'), phrase('Answer the read receipt of {which}')],
}
const ROLE_NAMES: Record<string, string> = { archive: phrase('Archive {which}'), trash: phrase('Delete {which}'), spam: phrase('Mark as spam {which}'), inbox: phrase('Move to Inbox {which}') }

export type OutboxEvent = ServerEvent | { type: 'folders'; accountId: string; moved: { from: string; to: string | null }[] } | { type: 'refused'; accountId: string; folders: string[]; relist?: boolean }
let emit: (event: OutboxEvent) => void = (): void => {}
let stop = () => {}
export type Settled = (accountId: string, folder: string, stand: number, uid: number | null) => void
const settling: Set<Settled> = new Set() // listeners told when a placeholder UID gets its real UID (e.g. snoozes in schedule.ts)
const calledOff: Set<(action: Action) => void> = new Set() // listeners told when a queued action is cancelled (e.g. the snoozes and mutes made with it)
const discarding: Set<(id: string, raw: Buffer) => void> = new Set() // listeners given a draft read from the server just before deletion, for Undo
// Placeholder UIDs that have since received real UIDs, by account, folder and placeholder, for undoing an offline move after it ran.
const replaced: Map<string, number | null> = new Map()
const watchers: Set<{ accountId: string; path: string; kept: Action[]; settled: Set<number> }> = new Set() // syncs in progress, told of actions stored and settled meanwhile (see watch)

const waiting = waitingTable<Action, { seq: number; account: string; action: string }>(data, 'account')
const keptFor = (accountId: string): Action[] => waiting.of(accountId).map((row) => row.action)
const keptAs = (id: string) => waiting.all().find((row) => row.action.id === id)
/** Changes what waits for an account by `change`, which gives an action unchanged or anew. */
function rewrite(accountId: string, change: (action: Action) => Action) {
  inTransaction(() => {
    for (const { seq, action } of waiting.of(accountId)) {
      const after = change(action)
      if (after !== action) waiting.set(seq, after)
    }
  })
}
const changed = () => emit({ type: 'outbox' })
const key = (accountId: string, folder: string, uid: number) => `${accountId}\n${folder}\n${uid}`
// Placeholder UID: negative so it never matches a server UID; random so placeholders from before a restart don't collide.
const standIn = () => -randomInt(1, 2 ** 31)

/**
 * Snapshots the Gmail messages `emailIds` names (gmail-copy.ts) before an action changes the copy. Returns what to call
 * after the change: it applies `change` to their other copies and gives the snapshot the action stores for restoring.
 */
async function onGmail(account: Account, emailIds: string[], change: (state: State, roles: Roles) => State) {
  const before = await gmailCopy.taken(account, emailIds)
  return (): { gmail?: Taken } => {
    gmailCopy.changed(account, before, change)
    return before?.states.length ? { gmail: before } : {}
  }
}

/** Calls `listener(accountId, folder, stand, uid)` once a placeholder UID gets its real server UID (or null); returns an unsubscribe function. */
export function onSettled(listener: Settled) {
  settling.add(listener)
  return () => settling.delete(listener)
}

/** Calls `listener(action)` when a queued action is cancelled, so state stored alongside it (a snooze, a mute) can be removed too; returns an unsubscribe function. */
export function onCancelled(listener: (action: Action) => void) {
  calledOff.add(listener)
  return () => calledOff.delete(listener)
}

/** Calls `listener(id, raw)` with a draft read from the server just before action `id` deleted it; returns an unsubscribe function. */
export function onDiscarded(listener: (id: string, raw: Buffer) => void) {
  discarding.add(listener)
  return () => discarding.delete(listener)
}

/** Whether any action is queued for the account. */
export const waits = waiting.has

/** Whether a new action on the account's mail would be queued rather than run: the account is offline or has earlier queued actions. */
export const holding = (accountId: string) => reach.isDown(accountId) || waits(accountId)

/**
 * Starts retrying offline accounts and running queued actions once they are reachable. `onEvent` receives:
 * { type: 'outbox' } when the queue changes or an account goes offline or comes back;
 * { type: 'mail', accountId } once its cache changed;
 * { type: 'folders', accountId, moved } once its folder list changed (`moved` is [{ from, to }] after the server renamed or deleted folders);
 * { type: 'refused', accountId, folders } with the folders to sync again after a refusal or cancellation;
 * { type: 'notice', text } describing what was done or failed.
 */
export function start(onEvent: (event: OutboxEvent) => void) {
  stop()
  emit = onEvent
  const unlisten = reach.onChange((accountId: string, up: boolean) => {
    changed()
    if (up && waits(accountId)) flush(accountId).catch(() => {})
  })
  const timer = scheduler.every(PROBE, probe)
  stop = () => (unlisten(), timer.stop())
  probe()
}

/** For the UI: which accounts are offline and the queued actions, oldest first, each described briefly; `wakes` ones can't be cancelled. */
export function list() {
  return { offline: reach.downList(), waiting: waiting.all().map(({ action: a }) => ({ id: a.id, accountId: a.accountId, at: a.at, what: describe(a), ...(a.wake && { wakes: true }) })) }
}

/** Queued Gmail label colors by path; null means the color is being removed. */
export function colors(accountId: string) {
  return Object.fromEntries(keptFor(accountId).flatMap((a) => (a.kind === 'color' ? [[a.path, a.color]] : [])))
}

export async function flag(account: Account, path: string, uids: (number | string)[], flag: Flag, value: boolean) {
  if (!uids.length) return
  const numbers = uids.map(Number)
  const subjects = subjectsOf(account, path, numbers)
  const gmail = await onGmail(account, cacheGmail.emailIdsOf(account.id, { folder: path, uids: numbers }), (state) => gmailCopy.flagged(state, flag, value))
  keep(() => {
    cache.setFlag(account.id, path, numbers, flag, value)
    return { kind: 'flag', accountId: account.id, folder: path, uids: numbers, flag, value, subjects, uidvalidity: validity(account.id, path), ...gmail() }
  })
}

/**
 * Marks the message with `messageId` answered, or with `mark` $Forwarded forwarded, in every folder the cache has it in,
 * now or once the server is reachable (the standard flags other mail apps set after replying or forwarding). A failure
 * here doesn't undo the already-sent reply.
 */
export async function markOriginal(account: Account, messageId: string, mark: Flag = '\\Answered') {
  const byFolder = Map.groupBy(cached.copiesOf(account.id, messageId), (c) => c.folder)
  for (const [path, copies] of byFolder) {
    await flag(account, path, copies.map((c) => c.uid), mark, true).catch((error) => log.warn('outbox: not marked', { account: account.id, mark, error }))
  }
}

/**
 * Moves messages like mail.move and returns an undo record in the same shape, with the placeholder UIDs the messages
 * hold meanwhile and the queued action (`queued`) that can be cancelled while it waits.
 */
export async function move(account: Account, path: string, messages: { uid: number; messageId?: string | null }[], to: To): Promise<Moved | null> {
  // On Gmail, Done from a label, Starred or Important also removes the inbox copies (as mail.move does), found here in the cache.
  if (changes.isGmailDone(account, path, to) && path !== (await mailFolders.folderFor(account, 'snoozed'))) {
    const inInbox = messages.flatMap((m) => {
      const uid = m.messageId ? cached.uidWith(account.id, 'INBOX', m.messageId) : null
      return uid != null ? [{ uid, messageId: m.messageId }] : []
    })
    return inInbox.length ? move(account, 'INBOX', inInbox, to) : null
  }
  const destination = to.path ?? (await mailFolders.destinationFor(account, path, (to.role as string)))
  if (!destination) throw mailFolders.noFolder(account, to.role as string)
  const uids = messages.map((m) => m.uid)
  const subjects = subjectsOf(account, path, uids)
  const uidvalidity = validity(account.id, path)
  const gmail = await onGmail(account, cacheGmail.emailIdsOf(account.id, { folder: path, uids }), (state, roles) => gmailCopy.moved(state, roles, path, destination))
  if (destination === path) {
    if (to.role !== 'trash') return null
    const gone = messages.map((m) => ({ was: m.uid, uid: m.uid, messageId: m.messageId ?? null }))
    keep(() => {
      cache.remove(account.id, path, uids)
      return { kind: 'move', accountId: account.id, folder: path, to, destination, messages: gone, subjects, uidvalidity, ...gmail() }
    })
    return null
  }
  const moved = messages.map((m) => {
    const there = cached.uidWith(account.id, destination, m.messageId)
    return { was: m.uid, uid: there ?? standIn(), messageId: m.messageId ?? null, kept: there != null }
  })
  const id = keep(() => {
    cache.copy(account.id, path, destination, moved.filter((m) => !m.kept).map((m) => ({ from: m.was, to: m.uid })))
    cache.remove(account.id, path, moved.filter((m) => m.kept).map((m) => m.was))
    return { kind: 'move', accountId: account.id, folder: path, to, destination, messages: moved, subjects, uidvalidity, ...gmail() }
  })
  return { accountId: account.id, from: destination, to: path, messages: moved.map(({ was, uid, messageId }) => ({ was, uid, messageId })), queued: id }
}

/**
 * Undoes a move: a queued one is cancelled and its messages return as they were; one the server did (or is doing)
 * is reversed by a move of its own. Returns each message's restored UID, as mail.restore does. A snoozed conversation
 * waking (`wake`) can't be cancelled: it would stay in Snoozed with nothing left to wake it.
 */
export async function restore(account: Account, move: Moved, { wake = false } = {}): Promise<Back[] | null> {
  const queued = move.queued && keptAs(move.queued)
  // A move the server is running right now is allowed to finish so its placeholders get their real UIDs.
  if (queued && accounts.doing(account.id) === queued.seq) await doneWith(account.id, queued.action.id)
  if (queued && keptAs(queued.action.id)) return cancel(queued.action.id)
  // A move completed since: its placeholders now have UIDs, or are found by Message-ID. One still queued (a snooze's
  // wake may be) keeps its placeholder, which gets the real UID when that move completes.
  const resolved: { from: string; to: string; messages: { was: number; uid?: number | null; messageId: string | null }[] } = { ...move, messages: move.messages.map((m) => (m.uid != null && m.uid < 0 && replaced.has(key(account.id, move.from, m.uid)) ? { ...m, uid: replaced.get(key(account.id, move.from, m.uid)) } : m)) }
  // Waking belongs to the schedule, not the user: while the server is reachable it waits for it, and the schedule
  // retries anything it refuses, rather than leave the conversation in Snoozed with nothing to wake it.
  if (wake && !holding(account.id)) {
    try {
      return await changes.restore(account, { ...resolved, messages: resolved.messages.map((m) => (m.uid != null && m.uid < 0 ? { ...m, uid: null } : m)) })
    } catch (error) {
      if (!reach.unreachable(error)) throw error
      // Nothing is queued for it (otherwise it wouldn't have been tried); falling through queues the move back and marks the account offline.
      reach.wentDown(account.id)
    }
  }
  // On Gmail, mail archived to All Mail is still there once it has its label back.
  const keepThere = providerOf(account).labels && resolved.from === (await mailFolders.folderFor(account, 'all'))
  const back = resolved.messages.map((m) => ({ ...m, stand: standIn() }))
  const uids = (back.map((m) => m.uid).filter(Boolean) as number[])
  const subjects = subjectsOf(account, resolved.from, uids)
  const gmail = await onGmail(account, cacheGmail.emailIdsOf(account.id, { folder: resolved.from, uids }), (state, roles) => gmailCopy.moved(state, roles, resolved.from, resolved.to))
  keep(() => {
    cache.copy(account.id, resolved.from, resolved.to, back.flatMap((m) => (m.uid ? [{ from: m.uid, to: m.stand }] : [])), { keep: keepThere })
    return { kind: 'restore', accountId: account.id, move: { from: resolved.from, to: resolved.to, messages: back }, keep: keepThere, subjects, uidvalidity: validity(account.id, resolved.from), ...(wake && { wake }), ...gmail() }
  })
  return back.map((m) => ({ was: m.was, uid: m.uid ? m.stand : null }))
}

/** Adds and removes Gmail labels on conversations, like mail.label. */
export async function label(account: Account, conversations: Thread[], { add = [], remove = [] }: { add?: string[]; remove?: string[] }, subjects: string[] = []) {
  if (!conversations.length || (!add.length && !remove.length)) return
  const gmail = await onGmail(account, cacheGmail.emailIdsOf(account.id, { conversations }), (state, roles) => gmailCopy.labelled(state, roles, { add, remove }))
  keep(() => {
    cache.label(account.id, conversations, { add, remove })
    return { kind: 'label', accountId: account.id, conversations, add, remove, subjects, ...gmail() }
  })
}

/** Deletes a saved draft ({ folder, uid }) and returns the queued action, which can be cancelled. With `read` the draft is read from the server just before deletion, for onDiscarded listeners. */
export async function discard(account: Account, saved: { folder: string; uid: number | string | null; uidvalidity?: string } | null | undefined, { read = false } = {}) {
  if (!saved?.uid) return null
  const uid = Number(saved.uid)
  const gmail = await onGmail(account, cacheGmail.emailIdsOf(account.id, { folder: saved.folder, uids: [uid] }), gmailCopy.gone)
  const uidvalidity = saved.uidvalidity ?? validity(account.id, saved.folder)
  return keep(() => {
    cache.remove(account.id, saved.folder, [uid])
    return { kind: 'discard', accountId: account.id, folder: saved.folder, uid, uidvalidity, ...(read && { read }), ...gmail() }
  })
}

/** Permanently clears an account's Trash folder `path`; returns how many messages the cache had in it. */
export function empty(account: Account, path: string) {
  const uids = cache.uids(account.id, path)
  keep(() => {
    cache.remove(account.id, path, uids)
    return { kind: 'empty', accountId: account.id, folder: path }
  })
  return uids.length
}

/** Sets a Gmail label's color (one of mailbox.ts's FOLDER_COLORS, or null for none). */
export function color(account: Account, path: string, color: string | null) {
  keep(() => ({ kind: 'color', accountId: account.id, path, color }))
}

/** The account's Snoozed folder as mail.snoozeFolder finds or creates it; a missing folder is created on the server afterwards. */
export async function snoozeFolder(account: Account): Promise<string> {
  return (await mailFolders.folderFor(account, 'snoozed')) || make(account, (tree) => ({ ...mailFolders.newFolder(account, tree, 'Snoozed'), role: 'snoozed' }))
}

/** Creates a folder like mail.makeFolder; returns its path. */
export const makeFolder = (account: Account, name: string, parent: string | null = null) => make(account, (tree) => mailFolders.newFolder(account, tree, name, parent))

/** Adds the folder `folderIn` gives to the copy's folder list and queues creating it on the server; returns its path. */
async function make(account: Account, folderIn: (tree: Tree) => AccountFolder) {
  const tree = await mailFolders.folderTree(account)
  const made = folderIn(tree)
  keep(() => {
    mailFolders.keepFolders(account, [...tree.list, made])
    return { kind: 'make', accountId: account.id, path: made.path }
  })
  return made.path
}

/** Renames or moves a folder like mail.renameFolder, with the same return value. */
export async function renameFolder(account: Account, path: string, change: { name?: string; parent?: string | null } = {}) {
  const tree = await mailFolders.folderTree(account)
  const renamed = mailFolders.renamedFolder(account, tree, path, change)
  if (renamed.path === path) return { path, moved: [] }
  keep(() => {
    cache.renameFolder(account.id, path, renamed.path, tree.delimiter)
    mailFolders.keepFolders(account, renameIn(tree.list, renamed.moved, path, renamed))
    return { kind: 'rename', accountId: account.id, from: path, to: renamed.path, moved: renamed.moved }
  })
  return { path: renamed.path, moved: renamed.moved }
}

/** Deletes a folder and its subfolders like mail.deleteFolder; returns the paths deleted. */
export async function deleteFolder(account: Account, path: string) {
  const tree = await mailFolders.folderTree(account)
  const paths: string[] = mailFolders.doomedFolders(account, tree, path)
  keep(() => {
    for (const p of paths) cache.dropFolder(account.id, p)
    mailFolders.keepFolders(account, tree.list.filter((f: Folder) => !paths.includes(f.path)))
    return { kind: 'delete', accountId: account.id, paths, folders: tree.list.filter((f: Folder) => paths.includes(f.path)) }
  })
  return paths
}

/**
 * The folder list with the folders in `moved` ([{ from, to }]) at their new paths; the renamed folder, `path`, gets the
 * name and parent given by `renamed`, and its subfolders get their parent's new path.
 */
function renameIn(list: Folder[], moved: { from: string; to: string }[], path: string, renamed: { path: string; name: string; parent: string | null }) {
  const after: Map<string | null | undefined, string> = new Map(moved.map((m) => [m.from, m.to]))
  return list.map((f) => {
    if (f.path === path) return { ...f, path: renamed.path, name: renamed.name, parent: renamed.parent }
    const to = after.get(f.path)
    return to !== undefined ? { ...f, path: to, parent: after.get(f.parent) ?? f.parent } : f
  })
}

/**
 * Cancels a queued action and restores the cache to how it was before. For a move, returns each message's restored UID
 * as mail.restore does; null if the action is no longer queued (done or in progress).
 */
export function cancel(id: string) {
  const queued = keptAs(id)
  if (!queued || queued.action.wake || accounts.doing(queued.action.accountId) === queued.seq) return null
  const { action } = queued
  const back = inTransaction(() => (waiting.drop(queued.seq), putBackInCopy(action)))
  const folders = takenOut(action)
  if (folders.length) emit({ type: 'refused', accountId: action.accountId, folders })
  log.info('outbox: called off', { account: action.accountId, kind: action.kind })
  told(action)
  return back
}

/** Notifies the listeners holding state stored alongside an action, and the windows, that the action was undone. */
function told(action: Action) {
  for (const listener of calledOff) listener(action)
  changed()
  emit({ type: 'mail', accountId: action.accountId })
  if (FOLDER_KINDS.includes(action.kind)) emit({ type: 'folders', accountId: action.accountId })
}

/** The actions that change the folder list. */
const FOLDER_KINDS = ['make', 'rename', 'delete', 'color']

/** Whether queued folder changes are waiting for an account's server, which lists the old folders until it has them. */
export const foldersWait = (accountId: string) => keptFor(accountId).some((a) => ['make', 'rename', 'delete'].includes(a.kind))
holdFolders(foldersWait)

/** Restores the cache to its state before an action that will not run (cancelled or refused). For a move, returns each message's restored UID. */
function putBackInCopy(action: Action) {
  const { accountId } = action
  let back: Back[] = []
  if (action.kind === 'flag') {
    // The cache shows the value from the last queued flag action for the message; with none left it reverts to the original.
    const flags = (keptFor(accountId).filter((a) => a.kind === 'flag' && a.folder === action.folder && a.flag === action.flag) as FlagAction[])
    for (const uid of action.uids.filter((u): u is number => u != null)) cache.setFlag(accountId, action.folder, [uid], action.flag, flags.findLast((a) => a.uids.includes(uid))?.value ?? !action.value)
  }
  if (action.kind === 'label') cache.label(accountId, action.conversations, { add: action.remove, remove: action.add })
  if (action.kind === 'move' && action.destination !== action.folder) {
    const pairs = (kept: boolean) => action.messages.filter((m) => Boolean(m.kept) === kept && m.uid != null).map((m) => ({ from: m.uid, to: m.was }))
    cache.copy(accountId, action.destination, action.folder, pairs(false))
    cache.copy(accountId, action.destination, action.folder, pairs(true), { keep: true })
    back = action.messages.map((m) => ({ was: m.was, uid: m.was }))
  }
  if (action.kind === 'restore') {
    const { from, to, messages } = action.move
    cache.copy(accountId, to, from, messages.filter((m) => m.uid).map((m) => ({ from: m.stand, to: m.uid })))
    if (action.keep) cache.remove(accountId, to, messages.map((m) => m.stand))
  }
  // On Gmail, restore every copy of the changed messages to the earlier state.
  if (action.gmail) gmailCopy.putBack(getAccount(accountId), action.gmail)
  // Restore the folder list.
  if (['make', 'rename', 'delete'].includes(action.kind)) {
    const account = getAccount(accountId)
    const list = mailFolders.keptFolders(account)
    if (action.kind === 'make') mailFolders.keepFolders(account, list.filter((f: Folder) => f.path !== action.path))
    if (action.kind === 'delete') mailFolders.keepFolders(account, [...list, ...action.folders])
    if (action.kind === 'rename') {
      const delimiter = cache.folderDelimiter(accountId) ?? '/'
      const back = { path: action.from, name: (action.from.split(delimiter).at(-1) as string), parent: action.from.includes(delimiter) ? action.from.slice(0, action.from.lastIndexOf(delimiter)) : null }
      cache.renameFolder(accountId, action.to, action.from, delimiter)
      mailFolders.keepFolders(account, renameIn(list, action.moved.map((m) => ({ from: m.to, to: m.from })), action.to, back))
    }
  }
  return back
}

/** Drops the queued actions of a removed account; with the copy closed there are none to drop, as for the copy itself. */
export function forget(accountId: string) {
  if (!database() || !waits(accountId)) return
  waiting.forget(accountId)
  changed()
}
onForget(forget)

/** Runs the account's queued actions, if any, before its cache is synced; throws while the account is still offline. */
export async function ready(accountId: string) {
  if (waits(accountId)) await flush(accountId)
}

/**
 * Called by a folder sync before it asks the server: changes the user makes to the folder meanwhile are in the cache
 * before the server has them, so the sync leaves them alone. `untouched(uids)` drops the UIDs named by queued actions
 * (or by actions stored or completed since the watch began), and placeholder UIDs while any action is queued;
 * `whole()` says whether such an action affects the whole folder (clear, rename or delete). `stop` ends the watch.
 */
export function watch(accountId: string, path: string) {
  const watcher = { accountId, path, kept: keptFor(accountId), settled: (new Set() as Set<number>) }
  watchers.add(watcher)
  const actions = () => [...watcher.kept, ...keptFor(accountId)]
  return {
    untouched(uids: number[]) {
      const all = actions()
      const named = new Set([...watcher.settled, ...all.flatMap((a) => uidsIn(a, path))])
      return uids.filter((uid) => (uid < 0 ? !all.length : !named.has(uid)))
    },
    whole: () => actions().some((a) => ['empty', 'make', 'rename', 'delete'].includes(a.kind) && [...pathsOf(a), ...(a.kind === 'rename' ? a.moved : []).flatMap((m) => [m.from, m.to])].includes(path)),
    stop: () => void watchers.delete(watcher),
  }
}

/** The UIDs in `path` of the messages an action changes there, including Gmail copies. */
function uidsIn(action: Action, path: string) {
  const uids: (number | null | undefined)[] = (action.gmail?.states ?? []).flatMap((s) => (s.at && path in s.at ? [s.at[path]] : []))
  if ((action.kind === 'flag' || action.kind === 'discard') && action.folder === path) uids.push(...(action.kind === 'flag' ? action.uids : [action.uid]))
  if (action.kind === 'move' && action.folder === path) uids.push(...action.messages.map((m) => m.was))
  if (action.kind === 'move' && action.destination === path) uids.push(...action.messages.map((m) => m.uid))
  if (action.kind === 'restore' && action.move.from === path) uids.push(...action.move.messages.map((m) => m.uid))
  if (action.kind === 'restore' && action.move.to === path) uids.push(...action.move.messages.map((m) => m.stand))
  return uids
}

/** Resolves once action `id` is no longer queued (done or refused), while the running flush continues. */
async function doneWith(accountId: string, id: string) {
  while (keptAs(id) && accounts.running(accountId)) await accounts.running(accountId)!.catch(() => {})
}

/** Whether the account is offline, or has queued actions that were stored while it was. */
const wasOffline = (accountId: string) => reach.isDown(accountId) || keptFor(accountId).some((a) => a.offline)

/**
 * The queued actions per account, run in order by queue.ts once the server is reachable. An action the server refuses
 * is dropped, restored in the cache and reported; a connection failure stops the run until next time. If the server
 * refuses to create or rename a folder, queued actions on the folder's new path are refused with it, since that folder
 * doesn't exist.
 */
export type Entry = { id: number; action: Action }
export type Run = { account: Account; check: ReturnType<typeof validities>; missing: string[] }
const accounts = queue({
  name: 'outbox',
  next(accountId: string) {
    const first = waiting.first(accountId)
    return first && { id: first.seq, action: first.action }
  },
  lines: waiting.lines,
  drop: waiting.drop,
  async begin(accountId: string): Promise<Run | null> {
    let account
    try {
      account = getAccount(accountId)
    } catch (error) {
      // Only an account missing from a successful read is gone; its queue stays while the accounts can't be read.
      if ((error as { code?: string }).code !== 'NO_ACCOUNT') throw error
      return (forget(accountId), null)
    }
    await connections.reconnect(account)
    reach.cameBack(accountId)
    // `missing`: paths of folders that were to be created or renamed but weren't.
    return { account, check: validities(account), missing: [] }
  },
  async apply({ action }: Entry, { account, check, missing }: Run) {
    const without = missing.find((path) => pathsOf(action).some((p) => within(account.id, p, path)))
    if (without) throw new Error(t('the server did not make the folder “{name}”', { name: nameIn(without, account.id) }))
    await unchanged(check, action)
    await replay(account, action)
  },
  did({ action }: Entry) {
    changed()
    if (FOLDER_KINDS.includes(action.kind)) emit({ type: 'folders', accountId: action.accountId })
  },
  refuse({ id, action }: Entry, error: Error, { account, missing }: Run) {
    if (action.kind === 'make') missing.push(action.path)
    if (action.kind === 'rename') missing.push(action.to, ...action.moved.map((m) => m.to))
    refuse(account, id, action)
  },
  async end(accountId: string, { done, refused, run }: { done: Entry[]; refused: Entry[]; run?: Run | null }) {
    await run?.check?.close()
    if (done.length || refused.length) emit({ type: 'mail', accountId })
  },
  owner(accountId: string) {
    try {
      return getAccount(accountId).email
    } catch {
      return null
    }
  },
  describe: (action: Action) => describe(action),
  notice: (text: string, alert: boolean) => emit({ type: 'notice', text, ...(alert && { alert }) }),
  words: {
    down: phrase('{account} can’t be reached. Dispatch does what you do once it can.'),
    back: phrase('{account} is back. What you did offline is done.'),
    refused: phrase('{account} would not do this: {refused}.'),
    backRefused: phrase('{account} is back, but would not do all you did offline: {refused}.'),
  },
  // Offline status is reach.ts's, shared with sync.ts and the windows; actions stored while offline are marked, so they
  // are reported together once the account is back.
  reach: {
    isDown: wasOffline,
    wentDown(accountId: string) {
      rewrite(accountId, (a) => (a.offline ? a : { ...a, offline: true }))
      reach.wentDown(accountId)
    },
    cameBack: (accountId: string) => reach.cameBack(accountId),
  },
})

/**
 * Does what waits for an account, in order, once its server answers; resolves to how many were done, and throws once it
 * can't be reached, or can't do it just now.
 */
export function flush(accountId: string): Promise<number> {
  return accounts.start(accountId).then(({ done, stopped }: { done: Entry[]; stopped: { error: Error } | null }) => {
    if (stopped) throw stopped.error
    return done.length
  })
}

/** Tries the accounts that are offline, or have something waiting, again. */
function probe() {
  for (const account of (listAccounts() as Account[])) {
    if (waits(account.id)) flush(account.id).catch(() => {})
    else if (reach.isDown(account.id)) connections.reconnect(account).catch(() => {})
  }
}

/**
 * Handles an action the server refused: drops it and restores the cache in one transaction, removes state stored
 * alongside the action, re-syncs the folders it named so the cache matches the server, and notifies the windows.
 */
function refuse(account: Account, seq: number, action: Action) {
  inTransaction(() => (waiting.drop(seq), putBackInCopy(action)))
  const gmail = (action.gmail?.states ?? []).flatMap((s) => Object.keys(s.at ?? {}))
  const folders = [...new Set([...pathsOf(action), ...gmail, ...takenOut(action)])].filter((p) => !FOLDER_KINDS.includes(action.kind) || cached.folder(account.id, p))
  emit({ type: 'refused', accountId: account.id, folders, relist: FOLDER_KINDS.includes(action.kind) })
  told(action)
}

/**
 * Changes the cache by `change` and queues the action it gives to run against the server, in one transaction, so that
 * neither is kept without the other; returns the action's ID.
 */
function keep(change: () => Unkept<Action>) {
  const { action, down, first } = inTransaction(() => {
    const unkept = change()
    const down = reach.isDown(unkept.accountId)
    const first = down && !keptFor(unkept.accountId).some((a) => a.offline)
    const action = ({ ...unkept, id: randomUUID(), at: new Date().toISOString(), ...(down && { offline: true }) } as Action)
    waiting.add(action.accountId, action)
    return { action, down, first }
  })
  for (const watcher of watchers) if (watcher.accountId === action.accountId) watcher.kept.push(action)
  log.info('outbox: kept', { account: action.accountId, kind: action.kind, offline: down })
  if (first) emit({ type: 'notice', text: t('{account} can’t be reached. Dispatch does what you do once it can.', { account: getAccount(action.accountId).email }) })
  changed()
  emit({ type: 'mail', accountId: action.accountId })
  if (FOLDER_KINDS.includes(action.kind)) emit({ type: 'folders', accountId: action.accountId })
  if (!down) flush(action.accountId).catch(() => {})
  return action.id
}

/** Whether a UID is a real server UID: not a placeholder and not the null of one that never got a UID. */
const given = (uid: number | null | undefined): uid is number => uid != null && uid > 0

/** Runs a queued action against the server and updates the cache with the server's answer. */
async function replay(account: Account, action: Action) {
  if (action.kind === 'flag') {
    const uids = action.uids.filter(given)
    if (uids.length) await changes.setFlag(account, action.folder, uids, action.flag, action.value)
  } else if (action.kind === 'label') {
    await changes.label(account, action.conversations, action)
  } else if (action.kind === 'discard') {
    if (!given(action.uid)) return
    if (action.read) {
      const raw = await mailMessages.original(account, action.folder, action.uid).catch((error) => (reach.unreachable(error) ? Promise.reject(error) : null))
      if (raw) for (const listener of discarding) listener(action.id, raw)
    }
    await drafts.discardDraft(account, { folder: action.folder, uid: action.uid })
  } else if (action.kind === 'empty') {
    await changes.emptyFolder(account, action.folder)
  } else if (action.kind === 'color') {
    await mailbox.setFolderColor(account, action.path, action.color)
  } else if (action.kind === 'move') {
    // Messages whose placeholders never got UIDs (e.g. the move that put them there was refused) are gone from here.
    const present = action.messages.filter((m): m is MoveAction['messages'][number] & { was: number } => given(m.was))
    if (!present.length) return
    const items = present.map((m) => ({ uid: m.was, messageId: m.messageId }))
    if (action.destination === action.folder) return void (await changes.move(account, action.folder, items, action.to))
    const record = await changes.move(account, action.folder, items, { path: action.destination })
    // The server has moved them: one not found afterwards (e.g. the connection fails now) is left for the next sync to
    // bring in, since retrying the move would find nothing to move.
    const find = (messageId: string) => changes.uidFor(account, action.destination, messageId).catch((error) => (log.warn('outbox: could not find a message moved', { account: account.id, error }), null))
    for (const m of present) {
      const uid = record?.messages.find((r) => r.was === m.was)?.uid ?? (m.messageId ? await find(m.messageId) : null)
      if (!m.kept) settle(account.id, action.destination, m.uid, uid ?? null)
    }
    void junkReport.reportMoved(account, action.folder, action.destination, present.map((m) => m.messageId))
  } else if (action.kind === 'restore') {
    const { from, to, messages } = action.move
    const restored = await changes.restore(account, { from, to, messages: messages.map(({ was, uid, messageId }) => ({ was, uid: given(uid) ? uid : null, messageId })) })
    for (const m of messages) settle(account.id, to, m.stand, restored.find((r: { was: number; uid?: number | null }) => r.was === m.was)?.uid ?? null)
    void junkReport.reportMoved(account, from, to, messages.map((m) => m.messageId))
  } else if (action.kind === 'make') {
    await mailFolders.makeFolderOnServer(account, action.path)
  } else if (action.kind === 'rename') {
    await mailFolders.renameFolderOnServer(account, action.from, action.to)
    await mailFolders.folders(account)
    emit({ type: 'folders', accountId: account.id, moved: action.moved })
  } else if (action.kind === 'delete') {
    await mailFolders.deleteFoldersOnServer(account, action.paths)
    emit({ type: 'folders', accountId: account.id, moved: action.paths.map((from) => ({ from, to: null })) })
  }
}

/** The cached UIDVALIDITY of a folder, which UIDs read from it now are valid for; null for a never-synced folder. */
const validity = (accountId: string, path: string) => cached.folder(accountId, path)?.uidvalidity ?? null

/** The folder whose UIDVALIDITY (`uidvalidity`) applies to an action's UIDs; undefined for actions that don't name UIDs. */
const uidFolder = (action: Action) =>
  action.kind === 'flag' || action.kind === 'discard' || action.kind === 'move' ? action.folder : action.kind === 'restore' ? action.move.from : undefined

/**
 * Asks the server for folders' UIDVALIDITY over a dedicated connection, opened on first use; `close` logs it out. Null
 * for a folder the server can't give a value for.
 */
function validities(account: Account) {
  let client: Promise<ImapFlow> | null = null
  return {
    async of(path: string) {
      try {
        client ??= imap.connection(account)
        const status = await (await client).status(path, { uidValidity: true })
        return status ? String(status.uidValidity) : null
      } catch (error) {
        if (reach.unreachable(error)) throw error
        return null
      }
    },
    async close() {
      if (client) await logOut(await client.catch(() => null))
    },
  }
}

/** Throws if the folder an action names UIDs in has a different UIDVALIDITY now, since its UIDs then refer to other messages. */
async function unchanged(check: Run['check'], action: Action) {
  const folder = uidFolder(action)
  if (!folder || !action.uidvalidity) return
  const now = await check.of(folder)
  if (now && now !== String(action.uidvalidity)) throw new Error(t('“{folder}” was made anew on the server since, so its messages are no longer the ones you chose', { folder: nameIn(folder, action.accountId) }))
}

/** The folder paths an action acts on. */
function pathsOf(action: Action): string[] {
  if (action.kind === 'flag' || action.kind === 'discard' || action.kind === 'empty') return [action.folder]
  if (action.kind === 'move') return [action.folder, action.destination]
  if (action.kind === 'restore') return [action.move.from, action.move.to]
  if (action.kind === 'make') return [action.path]
  if (action.kind === 'rename') return [action.from, action.to]
  if (action.kind === 'delete') return action.paths
  return []
}

/**
 * Folders an action removed messages from in the cache; only the server can restore them once the action won't run.
 * The server's state never changed, so these folders are force-synced, which a STATUS check alone would skip as unchanged.
 */
function takenOut(action: Action): string[] {
  if (action.kind === 'discard' || action.kind === 'empty') return [action.folder]
  if (action.kind === 'label') return action.remove
  if (action.kind === 'delete') return action.paths
  return []
}

/** Whether `path` is `folder` or inside it. */
function within(accountId: string, path: string, folder: string) {
  const delimiter = cache.folderDelimiter(accountId) ?? '/'
  return path === folder || path.startsWith(folder + delimiter)
}

/**
 * Replaces a placeholder UID in a cached folder with the UID the server gave the message, both in the cache and in the
 * queued actions after it; without a UID, the message is removed and the folder's next sync brings it in.
 */
function settle(accountId: string, folder: string, stand: number, uid: number | null) {
  if (!(stand < 0)) return
  const swap = <U>(u: U) => (u === stand ? uid : u)
  inTransaction(() => {
    if (uid) cache.copy(accountId, folder, folder, [{ from: stand, to: uid }])
    else cache.remove(accountId, folder, [stand])
    rewrite(accountId, (a) => {
      if (a.kind === 'flag' && a.folder === folder) return { ...a, uids: a.uids.map(swap) }
      if (a.kind === 'discard' && a.folder === folder) return { ...a, uid: swap(a.uid) }
      if (a.kind === 'move' && a.folder === folder) return { ...a, messages: a.messages.map((m) => ({ ...m, was: swap(m.was) })) }
      if (a.kind === 'restore' && a.move.from === folder) return { ...a, move: { ...a.move, messages: a.move.messages.map((m) => ({ ...m, uid: swap(m.uid) })) } }
      return a
    })
  })
  replaced.set(key(accountId, folder, stand), uid)
  for (const watcher of watchers) if (uid && watcher.accountId === accountId && watcher.path === folder) watcher.settled.add(uid)
  for (const listener of settling) listener(accountId, folder, stand, uid)
}

const counted = (n: number) => tn(n, 'a conversation', '{n} conversations')
const subjectsOf = (account: Account, path: string, uids: number[]): string[] =>
  cached.described(account.id, path, uids).map((m: { subject: string }) => m.subject)

/** A short description of an action for the UI list and notices, in Dispatch's language. */
function describe(action: Action): string {
  const many = action.kind === 'restore' ? action.move.messages : action.kind === 'flag' ? action.uids : action.kind === 'move' ? action.messages : action.kind === 'label' ? action.conversations : null
  const n = many?.length ?? 1
  const subject = () => t('“{subject}”', { subject: action.subjects?.[0] || t('(no subject)') })
  const which = action.subjects?.length === 1 && n === 1 ? subject() : tn(n, 'a message', '{n} messages')
  if (action.kind === 'flag') return t(FLAG_NAMES[action.flag][action.value ? 0 : 1], { which })
  if (action.kind === 'label') {
    const names = (list: string[]) => list.map((l) => l.split('/').at(-1)).join(', ')
    const what = action.conversations.length === 1 && action.subjects?.length === 1 ? subject() : counted(action.conversations.length)
    return [
      action.add.length && t('Label {what} {labels}', { what, labels: names(action.add) }),
      action.remove.length && t('Take {labels} off {what}', { what, labels: names(action.remove) }),
    ]
      .filter(Boolean)
      .join('; ')
  }
  if (action.kind === 'discard') return t('Delete a draft')
  if (action.kind === 'empty') return t('Clear Trash')
  if (action.kind === 'color') return t('Color the label “{name}”', { name: action.path })
  if (action.kind === 'make') return t('Make the folder “{name}”', { name: nameIn(action.path, action.accountId) })
  if (action.kind === 'rename') return t('Rename “{from}” to “{to}”', { from: nameIn(action.from, action.accountId), to: nameIn(action.to, action.accountId) })
  if (action.kind === 'delete') return t('Delete the folder “{name}”', { name: nameIn((action.paths.at(-1) as string), action.accountId) })
  if (action.kind === 'restore') return t('Move {which} back', { which })
  if (action.destination === action.folder) return t('Delete {which} for good', { which })
  const name = action.to.role ? ROLE_NAMES[action.to.role] : null
  return name ? t(name, { which }) : t('Move {which} to {folder}', { which, folder: nameIn(action.destination, action.accountId) })
}

/** A folder's name: the last path segment, split on the account's delimiter (a dot in a name is part of it). */
const nameIn = (path: string, accountId: string) => (path.split(cache.folderDelimiter(accountId) ?? '/').at(-1) as string)
