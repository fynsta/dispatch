import { randomInt } from 'node:crypto'
import { nameIn } from './folders.ts'
import { phrase } from '../text/i18n.ts'
import { t, tn } from '../text/words.ts'
import type { Taken } from './gmail-copy.ts'
import type { Folder } from '../api/mail.ts'

export type Flag = '\\Seen' | '\\Flagged' | '\\Answered' | '$Forwarded' | '$MDNSent'

export type To = { role?: string; path?: string; forGood?: boolean }

export type Thread = { threadId?: string | null; ids?: string[] }

export type Back = { was: number | null; uid: number | null }

type Kept = { id: string; at: string; accountId: string; offline?: boolean; uidvalidity?: string | null; gmail?: Taken; subjects?: string[]; wake?: boolean }
export type FlagAction = Kept & { kind: 'flag'; folder: string; uids: (number | null)[]; flag: Flag; value: boolean }
export type MoveAction = Kept & { kind: 'move'; folder: string; to: To; destination: string; messages: { was: number | null; uid: number; messageId: string | null; kept?: boolean }[]; after?: string }
export type BringAction = Kept & { kind: 'bring'; from: { accountId: string; folder: string; uid: number | null; uidvalidity: string | null }; folder: string; uid: number; messageId: string | null; flags: string[]; date: string; leaves: boolean; begun?: boolean }
export type RestoreAction = Kept & { kind: 'restore'; move: { from: string; to: string; messages: { was: number; uid?: number | null; messageId: string | null; stand: number }[] }; keep: boolean }
export type DiscardAction = Kept & { kind: 'discard'; folder: string; uid: number | null; read?: boolean }
type EmptyAction = Kept & { kind: 'empty'; folder: string }
type ColorAction = Kept & { kind: 'color'; path: string; color: string | null }
type LabelAction = Kept & { kind: 'label'; conversations: Thread[]; add: string[]; remove: string[] }
type MakeAction = Kept & { kind: 'make'; path: string; role: string | null }
type RenameAction = Kept & { kind: 'rename'; from: string; to: string; moved: { from: string; to: string }[] }
type DeleteAction = Kept & { kind: 'delete'; paths: string[]; folders: Folder[] }
export type Action = FlagAction | MoveAction | BringAction | RestoreAction | DiscardAction | EmptyAction | ColorAction | LabelAction | MakeAction | RenameAction | DeleteAction
export type Unkept<A extends Action = Action> = A extends Action ? Omit<A, 'id' | 'at'> & { id?: string } : never

export const changesFolders = (action: Action) => ['make', 'rename', 'delete'].includes(action.kind)

export const affectsWholeFolder = (action: Action) => changesFolders(action) || action.kind === 'empty'

export const changesFolderList = (action: Action) => changesFolders(action) || action.kind === 'color'

export function pathsOf(action: Action): string[] {
  if (action.kind === 'flag' || action.kind === 'bring' || action.kind === 'discard' || action.kind === 'empty') return [action.folder]
  if (action.kind === 'move') return [action.folder, action.destination]
  if (action.kind === 'restore') return [action.move.from, action.move.to]
  if (action.kind === 'make') return [action.path]
  if (action.kind === 'rename') return [action.from, action.to, ...action.moved.flatMap((m) => [m.from, m.to])]
  if (action.kind === 'delete') return action.paths
  return []
}

export function takenOut(action: Action): string[] {
  if (action.kind === 'discard' || action.kind === 'empty') return [action.folder]
  if (action.kind === 'label') return action.remove
  if (action.kind === 'delete') return action.paths
  return []
}

export function uidsIn(action: Action, path: string) {
  const uids: (number | null | undefined)[] = (action.gmail?.states ?? []).flatMap((s) => (s.at && path in s.at ? [s.at[path]] : []))
  if ((action.kind === 'flag' || action.kind === 'bring' || action.kind === 'discard') && action.folder === path) uids.push(...(action.kind === 'flag' ? action.uids : [action.uid]))
  if (action.kind === 'move' && action.folder === path) uids.push(...action.messages.map((m) => m.was))
  if (action.kind === 'move' && action.destination === path) uids.push(...action.messages.map((m) => m.uid))
  if (action.kind === 'restore' && action.move.from === path) uids.push(...action.move.messages.map((m) => m.uid))
  if (action.kind === 'restore' && action.move.to === path) uids.push(...action.move.messages.map((m) => m.stand))
  return uids
}

export function mustFollow(later: Action, earlier: Action) {
  const shared = pathsOf(later).filter((path) => pathsOf(earlier).includes(path))
  if (shared.length && (affectsWholeFolder(later) || affectsWholeFolder(earlier))) return true
  return shared.some((path) => uidsIn(later, path).some((uid) => uid != null && uidsIn(earlier, path).includes(uid)))
}

export const uidFolder = (action: Action) =>
  action.kind === 'flag' || action.kind === 'discard' || action.kind === 'move' ? action.folder : action.kind === 'restore' ? action.move.from : undefined

export const standIn = () => -randomInt(1, 2 ** 31)

export const given = (uid: number | null | undefined): uid is number => uid != null && uid > 0

const FLAG_NAMES: Record<Flag, [string, string]> = {
  '\\Seen': [phrase('Mark {which} read'), phrase('Mark {which} unread')],
  '\\Flagged': [phrase('Star {which}'), phrase('Unstar {which}')],
  '\\Answered': [phrase('Mark {which} answered'), phrase('Mark {which} not answered')],
  $Forwarded: [phrase('Mark {which} forwarded'), phrase('Mark {which} not forwarded')],
  $MDNSent: [phrase('Answer the read receipt of {which}'), phrase('Answer the read receipt of {which}')],
}
const ROLE_NAMES: Record<string, string> = { archive: phrase('Archive {which}'), trash: phrase('Delete {which}'), spam: phrase('Mark as spam {which}'), inbox: phrase('Move to Inbox {which}') }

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
  if (action.kind === 'bring') {
    const folder = nameIn(action.folder, action.accountId)
    return action.leaves ? t('Move {which} to {folder}', { which, folder }) : t('Copy {which} to {folder}', { which, folder })
  }
  if (action.destination === action.folder) return t('Delete {which} for good', { which })
  const name = action.to.role ? ROLE_NAMES[action.to.role] : null
  return name ? t(name, { which }) : t('Move {which} to {folder}', { which, folder: nameIn(action.destination, action.accountId) })
}
