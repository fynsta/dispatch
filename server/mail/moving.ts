import { getAccount, type Account } from '../accounts/accounts.ts'
import { sourceOf, type Source } from './sources.ts'
import * as cached from './cacheReading.ts'
import { byFolder } from './listed.ts'
import * as outbox from './outbox.ts'
import { labelsAreFolders } from './providers.ts'
import * as sync from './sync.ts'
import { Folders, MoveRole, type Folder, type FolderPlace, type Item, type Moved, type MoveTo, type Snoozing } from '../api/mail.ts'
import type { Back, To } from './outboxActions.ts'
import { mayIn, takesMail, takesMailFromElsewhere } from './foldernames.ts'
import { destinationFor, roleOf } from './folders.ts'
import { refusal } from '../refusal.ts'
import { t } from '../text/words.ts'

export type Left = { accountId: string; folder: string; items: (Omit<Item, 'uid'> & { uid?: number | null })[]; to: To }

const steps: ((left: Left) => Snoozing[] | void)[] = []
const undoneSteps: ((move: Moved, back: Back[]) => void)[] = []

export const onMoved = (step: (left: Left) => Snoozing[] | void) => void steps.push(step)
export const onUndone = (step: (move: Moved, back: Back[]) => void) => void undoneSteps.push(step)

const followed = (left: Left) => steps.flatMap((step) => step(left) ?? [])

export const intoInbox = (to: To) => to.role === 'inbox' || to.path?.toUpperCase() === 'INBOX'

function withSnoozes<M extends Moved | null>(moved: M, left: Left): M {
  const snoozes = followed(left)
  return moved && snoozes.length ? { ...moved, snoozes } : moved
}

async function moveIn(source: Source, folder: string, items: Item[], to: To) {
  return withSnoozes(await source.move(folder, items, to), { accountId: source.id, folder, items, to })
}

export const moveFrom = (account: Account, folder: string, items: Item[], to: To) => moveIn(sourceOf(account.id), folder, items, to)

export async function undoMove(move: Moved) {
  const { accountId, from, to, messages } = move
  const back = await sourceOf(accountId).restore(move)
  followed({ accountId, folder: from, items: messages.map(({ uid, messageId }) => ({ accountId, folder: from, uid, messageId })), to: { path: to } })
  if (back) undoneSteps.forEach((step) => step(move, back))
  return back
}

export async function moveMail(items: Item[], to: MoveTo, forGood = false): Promise<Moved[]> {
  if (typeof to === 'string') return moveWithin(items, { role: to, ...(forGood && { forGood }) })
  const { own = [], others = [] } = Object.groupBy(items, (item) => (item.accountId === to.accountId ? 'own' : 'others'))
  await refuseLeaving(others)
  if (others.length) await refuseArriving(to)
  const within = await moveWithin(own, { path: to.path })
  return [...(await bringEach(others, to, moveAcross)), ...within]
}

async function moveWithin(items: Item[], to: To) {
  const groups = byFolder(items)
  for (const { accountId, folder } of groups) await refuseUnallowed(sourceOf(accountId), folder, to)
  const moves: (Moved | null)[] = []
  for (const { accountId, folder, items } of groups) moves.push(await moveIn(sourceOf(accountId), folder, items, to))
  return moves.filter((moved) => moved !== null)
}

export async function moveToNamed(items: Item[], name: string) {
  const role = MoveRole.options.find((r) => r === name)
  if (role) return moveMail(items, role)
  for (const [accountId, own] of Map.groupBy(items, (item) => item.accountId)) {
    await makeMissingFolder(accountId, name)
    await moveMail(own, { accountId, path: name })
  }
}

async function makeMissingFolder(accountId: string, path: string) {
  const folders = new Folders(await sourceOf(accountId).folders())
  if (!folders.at(path)) await outbox.makeFolder(getAccount(accountId), path)
}

export async function copyMail(items: Item[], to: FolderPlace) {
  await refuseArriving(to)
  return bringEach(items, to, outbox.copyInto)
}

async function bringEach(items: Item[], { accountId, path }: FolderPlace, bring: typeof outbox.copyInto) {
  const into = { account: getAccount(accountId), path }
  const brought: Moved[] = []
  for (const item of items) brought.push(await bring({ account: getAccount(item.accountId), path: item.folder }, item, into))
  return brought
}

const moveAcross: typeof outbox.copyInto = async (from, original, into) => {
  const bin = await binFor(from)
  if (bin === from.path) return outbox.copyInto(from, original, into)
  const place = { accountId: from.account.id, folder: from.path }
  return withSnoozes(await outbox.moveInto(from, original, into, bin), { ...place, items: [{ ...place, ...original }], to: { path: bin } })
}

async function binFor({ account, path }: outbox.Place) {
  return (await roleOf(account, path)) === 'spam' ? destinationFor(account, 'INBOX', 'trash') : destinationFor(account, path, 'trash')
}

async function refuseArriving({ accountId, path }: FolderPlace) {
  const folder = new Folders(await sourceOf(accountId).folders()).at(path)
  if (folder && !takesMailFromElsewhere(folder)) throw refusal(403, t('Mail can’t be moved into {folder}.', { folder: folder.name }))
}

async function refuseLeaving(items: Item[]) {
  for (const { accountId, folder } of byFolder(items)) refuseReadOnly(new Folders(await sourceOf(accountId).folders()).at(folder))
}

export async function labelMail(account: Account, conversations: { threadId?: string | null; ids?: string[]; subject?: string }[], { add = [], remove = [] }: { add?: string[]; remove?: string[] }) {
  const threads = conversations.map(({ threadId = null, ids = [] }) => ({ threadId, ids }))
  await outbox.label(account, threads, { add, remove }, conversations.map((conversation) => conversation.subject ?? ''))
  if (labelsAreFolders(account)) for (const path of add) if (cached.folder(account.id, path)) sync.soon(account, path)
}

function refuseReadOnly(folder: Folder | undefined) {
  if (folder && !mayIn(folder, 'move')) throw refusal(403, t('You may read mail in {folder}, but not move or delete it.', { folder: folder.name }))
}

async function refuseUnallowed(source: Source, folder: string, to: To) {
  const folders = new Folders(await source.folders())
  refuseReadOnly(folders.at(folder))
  const into = to.path ? folders.at(to.path) : undefined
  if (into && !takesMail(into)) throw refusal(403, t('Mail can’t be moved into {folder}.', { folder: into.name }))
}
