import * as cache from './cache.ts'
import { phrase } from '../text/i18n.ts'
import { t, tn } from '../text/words.ts'
import type { Taken } from './gmail-copy.ts'
import type { Folder, Moved as ApiMoved } from '../api/mail.js'

/*
 * What the outbox (outbox.ts) keeps to do at the servers, and what each kind of action names: its folders, its UIDs and
 * what it is called in the list of what waits.
 * Actions that name messages by UID ('flag', 'move', 'restore', 'discard') store `uidvalidity`, the folder's
 * UIDVALIDITY in the cache at that time; if the server's value has changed by the time they run, the UIDs refer to
 * other messages and the action is refused.
 * On Gmail, where a message is in every folder of its labels at once, its other copies change with it (gmail-copy.ts),
 * and an action that names messages stores `gmail`, { roles, states }, the state before the action, to restore it if
 * cancelled.
 */

export type Flag = '\\Seen' | '\\Flagged' | '\\Answered' | '$Forwarded' | '$MDNSent'

export type To = { role?: string; path?: string }

export type Thread = { threadId?: string | null; ids?: string[] }

export type Moved = ApiMoved & { queued?: string }

export type Back = { was: number | null; uid: number | null }

/** Fields every action stores; `offline` marks one stored while the server couldn't be reached, `wake` a snoozed conversation waking, which can't be cancelled. */
type Kept = { id: string; at: string; accountId: string; offline?: boolean; uidvalidity?: string | null; gmail?: Taken; subjects?: string[]; wake?: boolean }
/** Flags set or cleared; a UID is null once its placeholder never got a server UID. */
export type FlagAction = Kept & { kind: 'flag'; folder: string; uids: (number | null)[]; flag: Flag; value: boolean }
/**
 * Messages moving from `folder` to `destination`; `to` is as mail.move takes it. In the cache each message sits in
 * `destination` under `uid`: a placeholder (a negative UID) until the server assigns one, or the existing UID where the
 * cache already has it there (`kept`, e.g. Gmail's All Mail holding inbox mail). A move to the folder they are already
 * in deletes them permanently.
 */
export type MoveAction = Kept & { kind: 'move'; folder: string; to: To; destination: string; messages: { was: number | null; uid: number; messageId: string | null; kept?: boolean }[] }
/** Undo of a move the server already did: the record mail.move returned, each message sitting in `to` under placeholder UID `stand`. */
type RestoreAction = Kept & { kind: 'restore'; move: { from: string; to: string; messages: { was: number; uid?: number | null; messageId: string | null; stand: number }[] }; keep: boolean }
/** A saved draft being deleted; with `read` it is first read from the server, for Undo, because the cache doesn't hold it. */
type DiscardAction = Kept & { kind: 'discard'; folder: string; uid: number | null; read?: boolean }
/** Trash cleared: everything in it on the server is permanently deleted. */
type EmptyAction = Kept & { kind: 'empty'; folder: string }
/** A Gmail label color set through Gmail's API; until then the folder list already shows it. */
type ColorAction = Kept & { kind: 'color'; path: string; color: string | null }
/** Gmail labels added to and removed from conversations, as mail.label takes them. */
type LabelAction = Kept & { kind: 'label'; conversations: Thread[]; add: string[]; remove: string[] }
/**
 * Folder actions: create; rename or move a folder with its subfolders (`moved` holds the path changes, as
 * mail.renameFolder returns them); or delete a folder with its subfolders (`paths` deepest first, `folders` as the
 * folder list had them, to restore on cancel). The account's stored folder list changes with the action, and the cached
 * mail moves or is removed.
 */
type MakeAction = Kept & { kind: 'make'; path: string }
type RenameAction = Kept & { kind: 'rename'; from: string; to: string; moved: { from: string; to: string }[] }
type DeleteAction = Kept & { kind: 'delete'; paths: string[]; folders: Folder[] }
export type Action = FlagAction | MoveAction | RestoreAction | DiscardAction | EmptyAction | ColorAction | LabelAction | MakeAction | RenameAction | DeleteAction
/** An action as passed in for storing: without its ID and timestamp, which keeping gives it. */
export type Unkept<A extends Action = Action> = A extends Action ? Omit<A, 'id' | 'at'> : never

/** Whether an action changes the folders the server has. */
export const changesFolders = (action: Action) => ['make', 'rename', 'delete'].includes(action.kind)

/** Whether an action changes the folder list as it shows: the folders, or a label's color. */
export const changesFolderList = (action: Action) => changesFolders(action) || action.kind === 'color'

/** The folder paths an action acts on. */
export function pathsOf(action: Action): string[] {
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
export function takenOut(action: Action): string[] {
  if (action.kind === 'discard' || action.kind === 'empty') return [action.folder]
  if (action.kind === 'label') return action.remove
  if (action.kind === 'delete') return action.paths
  return []
}

/** The UIDs in `path` of the messages an action changes there, including Gmail copies. */
export function uidsIn(action: Action, path: string) {
  const uids: (number | null | undefined)[] = (action.gmail?.states ?? []).flatMap((s) => (s.at && path in s.at ? [s.at[path]] : []))
  if ((action.kind === 'flag' || action.kind === 'discard') && action.folder === path) uids.push(...(action.kind === 'flag' ? action.uids : [action.uid]))
  if (action.kind === 'move' && action.folder === path) uids.push(...action.messages.map((m) => m.was))
  if (action.kind === 'move' && action.destination === path) uids.push(...action.messages.map((m) => m.uid))
  if (action.kind === 'restore' && action.move.from === path) uids.push(...action.move.messages.map((m) => m.uid))
  if (action.kind === 'restore' && action.move.to === path) uids.push(...action.move.messages.map((m) => m.stand))
  return uids
}

/** The folder whose UIDVALIDITY (`uidvalidity`) applies to an action's UIDs; undefined for actions that don't name UIDs. */
export const uidFolder = (action: Action) =>
  action.kind === 'flag' || action.kind === 'discard' || action.kind === 'move' ? action.folder : action.kind === 'restore' ? action.move.from : undefined

/** What separates a folder from the one it is in, on the account's server. */
export const delimiterOf = (accountId: string) => cache.folderDelimiter(accountId) ?? '/'

/** A folder's name: the last path segment, split on the account's delimiter (a dot in a name is part of it). */
export const nameIn = (path: string, accountId: string) => path.split(delimiterOf(accountId)).at(-1) as string

/** Whether `path` is `folder` or inside it. */
export const within = (accountId: string, path: string, folder: string) => path === folder || path.startsWith(folder + delimiterOf(accountId))

const FLAG_NAMES: Record<Flag, [string, string]> = {
  '\\Seen': [phrase('Mark {which} read'), phrase('Mark {which} unread')],
  '\\Flagged': [phrase('Star {which}'), phrase('Unstar {which}')],
  '\\Answered': [phrase('Mark {which} answered'), phrase('Mark {which} not answered')],
  $Forwarded: [phrase('Mark {which} forwarded'), phrase('Mark {which} not forwarded')],
  $MDNSent: [phrase('Answer the read receipt of {which}'), phrase('Answer the read receipt of {which}')],
}
const ROLE_NAMES: Record<string, string> = { archive: phrase('Archive {which}'), trash: phrase('Delete {which}'), spam: phrase('Mark as spam {which}'), inbox: phrase('Move to Inbox {which}') }

/** A short description of an action for the UI list and notices, in Dispatch's language. */
export function describe(action: Action): string {
  const many = action.kind === 'restore' ? action.move.messages : action.kind === 'flag' ? action.uids : action.kind === 'move' ? action.messages : action.kind === 'label' ? action.conversations : null
  const n = many?.length ?? 1
  const subject = () => t('“{subject}”', { subject: action.subjects?.[0] || t('(no subject)') })
  const which = action.subjects?.length === 1 && n === 1 ? subject() : tn(n, 'a message', '{n} messages')
  if (action.kind === 'flag') return t(FLAG_NAMES[action.flag][action.value ? 0 : 1], { which })
  if (action.kind === 'label') {
    const names = (list: string[]) => list.map((l) => l.split('/').at(-1)).join(', ')
    const what = action.conversations.length === 1 && action.subjects?.length === 1 ? subject() : tn(action.conversations.length, 'a conversation', '{n} conversations')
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
  if (action.kind === 'delete') return t('Delete the folder “{name}”', { name: nameIn(action.paths.at(-1) as string, action.accountId) })
  if (action.kind === 'restore') return t('Move {which} back', { which })
  if (action.destination === action.folder) return t('Delete {which} for good', { which })
  const name = action.to.role ? ROLE_NAMES[action.to.role] : null
  return name ? t(name, { which }) : t('Move {which} to {folder}', { which, folder: nameIn(action.destination, action.accountId) })
}
