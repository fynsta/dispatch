import { getAccount, type Account } from '../accounts/accounts.ts'
import { sourceOf, type Source } from './sources.ts'
import * as cached from './cacheReading.ts'
import { byFolder } from './listed.ts'
import * as outbox from './outbox.ts'
import { labelsAreFolders } from './providers.ts'
import * as sync from './sync.ts'
import { Folders, MoveRole, type Item, type Moved, type MoveTo, type Snoozing } from '../api/mail.ts'
import type { Back, To } from './outboxActions.ts'
import { mayIn, takesMail } from './foldernames.ts'
import { refusal } from '../refusal.ts'
import { t } from '../text/words.ts'

export type Left = { accountId: string; folder: string; items: (Omit<Item, 'uid'> & { uid?: number | null })[]; to: To }

const steps: ((left: Left) => Snoozing[] | void)[] = []
const undoneSteps: ((move: Moved, back: Back[]) => void)[] = []

export const onMoved = (step: (left: Left) => Snoozing[] | void) => void steps.push(step)
export const onUndone = (step: (move: Moved, back: Back[]) => void) => void undoneSteps.push(step)

const followed = (left: Left) => steps.flatMap((step) => step(left) ?? [])

export const intoInbox = (to: To) => to.role === 'inbox' || to.path?.toUpperCase() === 'INBOX'

async function moveIn(source: Source, folder: string, items: Item[], to: To) {
  const moved = await source.move(folder, items, to)
  const snoozes = followed({ accountId: source.id, folder, items, to })
  return moved && (snoozes.length ? { ...moved, snoozes } : moved)
}

export const moveFrom = (account: Account, folder: string, items: Item[], to: To) => moveIn(sourceOf(account.id), folder, items, to)

export async function undoMove(move: Moved) {
  const { accountId, from, to, messages } = move
  const back = await sourceOf(accountId).restore(move)
  followed({ accountId, folder: from, items: messages.map(({ uid, messageId }) => ({ accountId, folder: from, uid, messageId })), to: { path: to } })
  if (back) undoneSteps.forEach((step) => step(move, back))
  return back
}

export async function moveMail(items: Item[], given: MoveTo, forGood = false): Promise<Moved[]> {
  const to = { ...(typeof given === 'string' ? { role: given } : given), ...(forGood && { forGood }) }
  const groups = byFolder(items)
  for (const { accountId, folder } of groups) await refuseUnallowed(sourceOf(accountId), folder, to)
  const moves: (Moved | null)[] = []
  for (const { accountId, folder, items } of groups) moves.push(await moveIn(sourceOf(accountId), folder, items, to))
  return moves.filter((moved) => moved !== null)
}

export async function moveToNamed(items: Item[], name: string) {
  const role = MoveRole.options.find((r) => r === name)
  if (!role) for (const accountId of new Set(items.map((item) => item.accountId))) await makeMissingFolder(accountId, name)
  await moveMail(items, role ?? { path: name })
}

async function makeMissingFolder(accountId: string, path: string) {
  const folders = new Folders(await sourceOf(accountId).folders())
  if (!folders.at(path)) await outbox.makeFolder(getAccount(accountId), path)
}

export async function labelMail(account: Account, conversations: { threadId?: string | null; ids?: string[]; subject?: string }[], { add = [], remove = [] }: { add?: string[]; remove?: string[] }) {
  const threads = conversations.map(({ threadId = null, ids = [] }) => ({ threadId, ids }))
  await outbox.label(account, threads, { add, remove }, conversations.map((conversation) => conversation.subject ?? ''))
  if (labelsAreFolders(account)) for (const path of add) if (cached.folder(account.id, path)) sync.soon(account, path)
}

async function refuseUnallowed(source: Source, folder: string, to: To) {
  const folders = new Folders(await source.folders())
  const from = folders.at(folder)
  if (from && !mayIn(from, 'move')) throw refusal(403, t('You may read mail in {folder}, but not move or delete it.', { folder: from.name }))
  const into = to.path ? folders.at(to.path) : undefined
  if (into && !takesMail(into)) throw refusal(403, t('Mail can’t be moved into {folder}.', { folder: into.name }))
}
