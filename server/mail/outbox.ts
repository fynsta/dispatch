import { randomUUID } from 'node:crypto'
import { findAccount, getAccount, listAccounts, type Account } from '../accounts/accounts.ts'
import * as cache from './cache.ts'
import * as cachedLabels from './cacheLabels.ts'
import * as cached from './cacheReading.ts'
import { data, database, inTransaction } from './cacheDb.ts'
import { onForget } from '../forget.ts'
import { holdFolders } from './folders.ts'
import * as folderEdits from './folderedits.ts'
import type { Tree } from './folderedits.ts'
import { placeOf, within } from './foldernames.ts'
import { logOut } from './imap.ts'
import { keepsLabelWhenDone, labelsAreFolders, providerOf } from './providers.ts'
import * as gmailCopy from './gmail-copy.ts'
import * as junkReport from './junkreport.ts'
import * as log from '../log.ts'
import * as folderPaths from './folderpaths.ts'
import * as reach from '../net/reach.ts'
import { callOffAnywhere, OFFLINE, onWaiting, queue, resumeEvery, waitingEverywhere, waitingTable } from '../queue.ts'
import type { Outbox } from '../api/compose.ts'
import * as scheduler from '../scheduler.ts'
import { t } from '../text/words.ts'
import { accountName } from '../accounts/names.ts'
import { refusal } from '../refusal.ts'
import type { Roles, State, Taken } from './gmail-copy.ts'
import type { Folder, Moved } from '../api/mail.ts'
import type { ServerEvent } from '../events.ts'
import type { ImapFlow } from 'imapflow'
import { affectsWholeFolder, changesFolderList, changesFolders, describe, pathsOf, standIn, takenOut, uidFolder, uidsIn, type Action, type Back, type DiscardAction, type Flag, type FlagAction, type MoveAction, type RestoreAction, type Thread, type To, type Unkept } from './outboxActions.ts'
import * as cacheGmail from './cacheGmail.ts'
import * as changes from './changes.ts'
import * as categories from './categories.ts'
import * as mailFolders from './folders.ts'
import * as connections from './connections.ts'
import * as mailMessages from './messages.ts'
import * as drafts from './drafts.ts'
import * as imap from './imap.ts'
import { SECOND_MS } from '../text/dates.ts'

const RETRY_WAITING_EVERY = 30 * SECOND_MS

export type FoldersMoved = { type: 'folders'; accountId: string; moved: { from: string; to: string | null }[] }
export type Refused = { type: 'refused'; accountId: string; folders: string[]; relist?: boolean }
type OutboxEvent = ServerEvent | FoldersMoved | Refused
let emit: (event: OutboxEvent) => void = (): void => {}
let stop = () => {}
export type Settled = (accountId: string, folder: string, stand: number, uid: number | null) => void
const settling: Set<Settled> = new Set()
const calledOff: Set<(action: Action) => void> = new Set()
const discarding: Set<(id: string, raw: Buffer) => void> = new Set()
const replaced: Map<string, number | null> = new Map()
const watchers: Set<{ accountId: string; path: string; kept: Action[]; settled: Set<number> }> = new Set()

const waiting = waitingTable<Action, { seq: number; account: string; action: string }>(data, 'account')
const keptFor = (accountId: string): Action[] => waiting.of(accountId).map((row) => row.action)
export const labelsWaiting = (accountId: string) => keptFor(accountId).some((a) => a.kind === 'label')
const keptAs = (id: string) => waiting.all().find((row) => row.action.id === id)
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

async function onGmail(account: Account, emailIds: string[], change: (state: State, roles: Roles) => State) {
  const before = await gmailCopy.taken(account, emailIds)
  return (): { gmail?: Taken } => {
    gmailCopy.changed(account, before, change)
    return before?.states.length ? { gmail: before } : {}
  }
}

export function onSettled(listener: Settled) {
  settling.add(listener)
  return () => settling.delete(listener)
}

export function onCancelled(listener: (action: Action) => void) {
  calledOff.add(listener)
  return () => calledOff.delete(listener)
}

export function onDiscarded(listener: (id: string, raw: Buffer) => void) {
  discarding.add(listener)
  return () => discarding.delete(listener)
}

export const waits = waiting.has

export const holding = (accountId: string) => reach.isDown(accountId) || waits(accountId)

export function start(onEvent: (event: OutboxEvent) => void) {
  stop()
  emit = onEvent
  const unlisten = reach.onChange((accountId: string, up: boolean) => {
    changed()
    if (up && waits(accountId)) accounts.start(accountId)
  })
  const timer = scheduler.every(RETRY_WAITING_EVERY, probe)
  stop = () => (unlisten(), timer.stop())
  probe()
}

onWaiting(() => changed())

export function list(): Outbox {
  const mail = waiting.all().map(({ action: a }) => ({ id: a.id, accountId: a.accountId, place: findAccount(a.accountId)?.email ?? a.accountId, what: describe(a), ...(a.wake && { wakes: true }) }))
  return { offline: reach.downList(), cutOff: reach.mailCutOff(), waiting: [...mail, ...waitingEverywhere().map(({ line, ...listed }) => listed)] }
}

export const callOff = async (id: string) => Boolean(cancel(id)) || (await callOffAnywhere(id))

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

export async function markOriginal(account: Account, messageId: string, mark: Flag = '\\Answered') {
  const byFolder = Map.groupBy(cached.copiesOf(account.id, messageId), (c) => c.folder)
  for (const [path, copies] of byFolder) {
    await flag(account, path, copies.map((c) => c.uid), mark, true).catch((error) => log.warn('outbox: not marked', { account: account.id, mark, error }))
  }
}

export async function move(account: Account, path: string, messages: { uid: number; messageId?: string | null }[], to: To): Promise<Moved | null> {
  if (to.role === 'archive' && !to.path && labelsAreFolders(account) && keepsLabelWhenDone(await mailFolders.roleOf(account, path))) {
    const inInbox = messages.flatMap((m) => {
      const uid = m.messageId ? cached.uidWith(account.id, 'INBOX', m.messageId) : null
      return uid != null ? [{ uid, messageId: m.messageId }] : []
    })
    return inInbox.length ? move(account, 'INBOX', inInbox, to) : null
  }
  const destination = to.path ?? (await mailFolders.destinationFor(account, path, to.role as string))
  const uids = messages.map((m) => m.uid)
  const subjects = subjectsOf(account, path, uids)
  const uidvalidity = validity(account.id, path)
  const gmail = await onGmail(account, cacheGmail.emailIdsOf(account.id, { folder: path, uids }), (state, roles) => gmailCopy.moved(state, roles, path, destination))
  if (destination === path) {
    if (to.role !== 'trash') return null
    if (!to.forGood) throw refusal(409, t('Mail in Trash or Spam would be deleted for good. Delete it in Dispatch.'))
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

export async function restore(account: Account, move: Moved, { wake = false } = {}): Promise<Back[] | null> {
  const queued = move.queued && keptAs(move.queued)
  if (queued && accounts.doing(account.id) === queued.seq) await doneWith(account.id, queued.action.id)
  if (queued && keptAs(queued.action.id)) return cancel(queued.action.id)
  const resolved: { from: string; to: string; messages: { was: number; uid?: number | null; messageId: string | null }[] } = { ...move, messages: move.messages.map((m) => (m.uid != null && m.uid < 0 && replaced.has(key(account.id, move.from, m.uid)) ? { ...m, uid: replaced.get(key(account.id, move.from, m.uid)) } : m)) }
  if (wake && !holding(account.id)) {
    try {
      return await changes.restore(account, { ...resolved, messages: resolved.messages.map((m) => (m.uid != null && m.uid < 0 ? { ...m, uid: null } : m)) })
    } catch (error) {
      if (!reach.unreachable(error)) throw error
      reach.wentDown(account.id)
    }
  }
  const keepThere = labelsAreFolders(account) && resolved.from === (await mailFolders.folderFor(account, 'all'))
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

export async function label(account: Account, conversations: Thread[], { add = [], remove = [] }: { add?: string[]; remove?: string[] }, subjects: string[] = []) {
  if (!conversations.length || (!add.length && !remove.length)) return
  const gmail = await onGmail(account, cacheGmail.emailIdsOf(account.id, { conversations }), (state, roles) => gmailCopy.labelled(state, roles, { add, remove }))
  keep(() => {
    cachedLabels.label(account.id, conversations, { add, remove })
    if (labelsAreFolders(account)) cachedLabels.leaveLabelFolders(account.id, conversations, remove)
    return { kind: 'label', accountId: account.id, conversations, add, remove, subjects, ...gmail() }
  })
}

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

export function empty(account: Account, path: string) {
  const uids = cached.uids(account.id, path)
  keep(() => {
    cache.remove(account.id, path, uids)
    return { kind: 'empty', accountId: account.id, folder: path }
  })
  return uids.length
}

export async function emptyTrash(account: Account, path: string) {
  if (path !== (await mailFolders.folderFor(account, 'trash'))) throw refusal(400, t('Only Trash can be cleared.'))
  return empty(account, path)
}

export function color(account: Account, path: string, color: string | null) {
  keep(() => ({ kind: 'color', accountId: account.id, path, color }))
}

export async function colorFolder(account: Account, path: string, given: unknown) {
  const chosen = folderPaths.folderColor(given)
  if (labelsAreFolders(account)) return color(account, path, chosen)
  await folderPaths.setFolderColor(account, path, chosen)
  emit({ type: 'folders', accountId: account.id })
}

export const folderColors = async (account: Account): Promise<Record<string, string | null>> => ({ ...(await folderPaths.folderColors(account)), ...colors(account.id) })

export const snoozeFolder = (account: Account) => folderWithRole(account, 'snoozed', 'Snoozed')

export const doneFolder = (account: Account) => folderWithRole(account, 'archive', 'Archive')

async function folderWithRole(account: Account, role: string, name: string) {
  return (await mailFolders.folderFor(account, role)) || make(account, (tree) => ({ ...folderEdits.newFolder(account, tree, name), role }))
}

export const makeFolder = (account: Account, name: string, parent: string | null = null) => make(account, (tree) => folderEdits.newFolder(account, tree, name, parent))

async function make(account: Account, folderIn: (tree: Tree) => Folder) {
  const tree = await folderEdits.folderTree(account)
  const made = folderIn(tree)
  keep(() => {
    mailFolders.keepFolders(account, [...tree.list, made])
    return { kind: 'make', accountId: account.id, path: made.path, role: made.role }
  })
  return made.path
}

export async function renameFolder(account: Account, path: string, change: { name?: string; parent?: string | null }) {
  const tree = await folderEdits.folderTree(account)
  const renamed = folderEdits.renamedFolder(account, tree, path, change)
  if (renamed.path === path) return { path, moved: [] }
  keep(() => {
    cache.renameFolder(account.id, path, renamed.path, tree.delimiter)
    mailFolders.keepFolders(account, renameIn(tree.list, renamed.moved, path, renamed))
    return { kind: 'rename', accountId: account.id, from: path, to: renamed.path, moved: renamed.moved }
  })
  folderPaths.pathsChanged(account, renamed.moved)
  return { path: renamed.path, moved: renamed.moved }
}

export async function deleteFolder(account: Account, path: string) {
  const tree = await folderEdits.folderTree(account)
  const paths: string[] = folderEdits.foldersToDelete(account, tree, path)
  keep(() => {
    for (const p of paths) cache.dropFolder(account.id, p)
    mailFolders.keepFolders(account, tree.list.filter((f: Folder) => !paths.includes(f.path)))
    return { kind: 'delete', accountId: account.id, paths, folders: tree.list.filter((f: Folder) => paths.includes(f.path)) }
  })
  folderPaths.pathsChanged(account, paths.map((from) => ({ from, to: null })))
  return paths
}

function renameIn(list: Folder[], moved: { from: string; to: string }[], path: string, renamed: { path: string; name: string; parent: string | null }) {
  const after = folderPaths.pathAfter(moved)
  return list.map((f) => (f.path === path ? { ...f, ...renamed } : { ...f, path: after(f.path) as string, parent: after(f.parent) }))
}

export function cancel(id: string) {
  const queued = keptAs(id)
  if (!queued || queued.action.wake || accounts.doing(queued.action.accountId) === queued.seq) return null
  const { action } = queued
  const back = inTransaction(() => (waiting.drop(queued.seq), putBackInCopy(action)))
  const folders = takenOut(action)
  if (folders.length) emit({ type: 'refused', accountId: action.accountId, folders })
  log.info('outbox: called off', { account: action.accountId, kind: action.kind })
  calledOffWith(action)
  return back
}

function calledOffWith(action: Action) {
  for (const listener of calledOff) listener(action)
  copyChanged(action)
}

function copyChanged(action: Action) {
  changed()
  emit({ type: 'mail', accountId: action.accountId })
  if (changesFolderList(action)) emit({ type: 'folders', accountId: action.accountId })
}

holdFolders((accountId: string) => keptFor(accountId).some(changesFolders))

function putBackInCopy(action: Action) {
  const { accountId } = action
  let back: Back[] = []
  if (action.kind === 'flag') {
    const flags = (keptFor(accountId).filter((a) => a.kind === 'flag' && a.folder === action.folder && a.flag === action.flag) as FlagAction[])
    for (const uid of action.uids.filter((u): u is number => u != null)) cache.setFlag(accountId, action.folder, [uid], action.flag, flags.findLast((a) => a.uids.includes(uid))?.value ?? !action.value)
  }
  if (action.kind === 'label') cachedLabels.label(accountId, action.conversations, { add: action.remove, remove: action.add })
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
  if (action.gmail) gmailCopy.putBack(getAccount(accountId), action.gmail)
  if (changesFolders(action)) putFoldersBack(action)
  return back
}

function putFoldersBack(action: Action) {
  const account = getAccount(action.accountId)
  const list = mailFolders.keptFolders(account)
  if (action.kind === 'make') mailFolders.keepFolders(account, list.filter((f) => f.path !== action.path))
  if (action.kind === 'delete') mailFolders.keepFolders(account, [...list, ...action.folders])
  if (action.kind === 'rename') {
    const delimiter = mailFolders.delimiterOf(account.id)
    cache.renameFolder(account.id, action.to, action.from, delimiter)
    mailFolders.keepFolders(account, renameIn(list, action.moved.map((m) => ({ from: m.to, to: m.from })), action.to, { path: action.from, ...placeOf(action.from, delimiter) }))
  }
}

export function forget(accountId: string) {
  if (!database() || !waits(accountId)) return
  waiting.forget(accountId)
  changed()
}
onForget(forget)

export async function ready(accountId: string) {
  if (waits(accountId)) await flush(accountId)
}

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
    whole: () => actions().some((a) => affectsWholeFolder(a) &&[...pathsOf(a), ...(a.kind === 'rename' ? a.moved : []).flatMap((m) => [m.from, m.to])].includes(path)),
    stop: () => void watchers.delete(watcher),
  }
}

async function doneWith(accountId: string, id: string) {
  while (keptAs(id) && accounts.running(accountId)) await accounts.running(accountId)!.catch(() => {})
}

const wasOffline = (accountId: string) => reach.isDown(accountId) || keptFor(accountId).some((a) => a.offline)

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
      if ((error as { code?: string }).code !== 'NO_ACCOUNT') throw error
      return (forget(accountId), null)
    }
    await connections.reconnect(account)
    reach.cameBack(accountId)
    return { account, check: validities(account), missing: [] }
  },
  async apply({ action }: Entry, { account, check, missing }: Run) {
    const without = missing.find((path) => pathsOf(action).some((p) => within(p, path,mailFolders.delimiterOf(account.id))))
    if (without) throw new Error(t('the server did not make the folder “{name}”', { name: mailFolders.nameIn(without, account.id) }))
    await unchanged(check, action)
    await replay(account, action)
  },
  did({ action }: Entry) {
    changed()
    if (changesFolderList(action)) emit({ type: 'folders', accountId: action.accountId })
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
  reach: {
    isDown: wasOffline,
    wentDown(accountId: string) {
      rewrite(accountId, (a) => (a.offline ? a : { ...a, offline: true }))
      reach.wentDown(accountId)
    },
    cameBack: (accountId: string) => reach.cameBack(accountId),
  },
})

export async function flush(accountId: string): Promise<number> {
  const joined = accounts.running(accountId)
  let { done, stopped } = await accounts.start(accountId)
  if (joined && stopped?.why === 'down') ({ done, stopped } = await accounts.start(accountId))
  if (stopped) throw stopped.error
  return done.length
}

let cutOff = false

function probe() {
  if (!database()) return
  for (const account of offline()) retry(account).catch(() => {})
  if (reach.mailCutOff() === cutOff) return
  cutOff = !cutOff
  changed()
}

export async function retryNow() {
  resumeEvery()
  const accounts = offline()
  const results = await Promise.allSettled(accounts.map(retry))
  return accounts.filter((account, index) => results[index].status === 'rejected').map((account) => account.id)
}

const offline = () => (listAccounts() as Account[]).filter((account) => holding(account.id))
const retry = (account: Account) => (waits(account.id) ? flush(account.id) : connections.reconnect(account))

function refuse(account: Account, seq: number, action: Action) {
  inTransaction(() => (waiting.drop(seq), putBackInCopy(action)))
  const gmail = (action.gmail?.states ?? []).flatMap((s) => Object.keys(s.at ?? {}))
  const relist = changesFolderList(action)
  const folders = [...new Set([...pathsOf(action), ...gmail, ...takenOut(action)])].filter((p) => !relist || cached.folder(account.id, p))
  emit({ type: 'refused', accountId: account.id, folders, relist })
  calledOffWith(action)
}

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
  if (first) emit({ type: 'notice', text: t(OFFLINE.down, { name: accountName(getAccount(action.accountId)) }) })
  copyChanged(action)
  if (!down) accounts.start(action.accountId)
  return action.id
}

const given = (uid: number | null | undefined): uid is number => uid != null && uid > 0

async function replay(account: Account, action: Action) {
  if (action.kind === 'flag') {
    const uids = action.uids.filter(given)
    if (uids.length) await changes.setFlag(account, action.folder, uids, action.flag, action.value)
  } else if (action.kind === 'label') {
    await (providerOf(account).labels === 'categories' ? categories.label : changes.label)(account, action.conversations, action)
  } else if (action.kind === 'discard') {
    await discardOnServer(account, action)
  } else if (action.kind === 'empty') {
    await changes.emptyFolder(account, action.folder)
  } else if (action.kind === 'color') {
    await folderPaths.setFolderColor(account, action.path, action.color)
  } else if (action.kind === 'move') {
    await moveOnServer(account, action)
  } else if (action.kind === 'restore') {
    await restoreOnServer(account, action)
  } else if (action.kind === 'make') {
    await folderEdits.makeFolderOnServer(account, action.path, action.role)
  } else if (action.kind === 'rename') {
    await folderEdits.renameFolderOnServer(account, action.from, action.to)
    await mailFolders.listFolders(account)
    emit({ type: 'folders', accountId: account.id, moved: action.moved })
  } else if (action.kind === 'delete') {
    await folderEdits.deleteFoldersOnServer(account, action.paths)
    emit({ type: 'folders', accountId: account.id, moved: action.paths.map((from) => ({ from, to: null })) })
  }
}

async function discardOnServer(account: Account, { id, folder, uid, read }: DiscardAction) {
  if (!given(uid)) return
  if (read) {
    const raw = await mailMessages.original(account, folder, uid).catch((error) => (reach.unreachable(error) ? Promise.reject(error) : null))
    if (raw) for (const listener of discarding) listener(id, raw)
  }
  await drafts.discardDraft(account, { folder, uid })
}

async function moveOnServer(account: Account, { folder, to, destination, messages }: MoveAction) {
  const present = messages.filter((m): m is MoveAction['messages'][number] & { was: number } => given(m.was))
  if (!present.length) return
  const items = present.map((m) => ({ uid: m.was, messageId: m.messageId }))
  if (destination === folder) return void (await changes.move(account, folder, items, to))
  const record = await changes.move(account, folder, items, { path: destination })
  const find = (messageId: string) => changes.uidFor(account, destination, messageId).catch((error) => (log.warn('outbox: could not find a message moved', { account: account.id, error }), null))
  for (const m of present) {
    const uid = record?.messages.find((r) => r.was === m.was)?.uid ?? (m.messageId ? await find(m.messageId) : null)
    if (!m.kept) settle(account.id, destination, m.uid, uid ?? null)
  }
  void junkReport.reportMoved(account, folder, destination, present.map((m) => m.messageId))
}

async function restoreOnServer(account: Account, { move: { from, to, messages } }: RestoreAction) {
  const restored = await changes.restore(account, { from, to, messages: messages.map(({ was, uid, messageId }) => ({ was, uid: given(uid) ? uid : null, messageId })) })
  for (const m of messages) settle(account.id, to, m.stand, restored.find((r) => r.was === m.was)?.uid ?? null)
  void junkReport.reportMoved(account, from, to, messages.map((m) => m.messageId))
}

const validity = (accountId: string, path: string) => cached.folder(accountId, path)?.uidvalidity ?? null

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

async function unchanged(check: Run['check'], action: Action) {
  const folder = uidFolder(action)
  if (!folder || !action.uidvalidity) return
  const now = await check.of(folder)
  if (now && now !== String(action.uidvalidity)) throw new Error(t('“{folder}” was made anew on the server since, so its messages are no longer the ones you chose', { folder: mailFolders.nameIn(folder, action.accountId) }))
}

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

const subjectsOf = (account: Account, path: string, uids: number[]): string[] =>
  cached.described(account.id, path, uids).map((m: { subject: string }) => m.subject)
