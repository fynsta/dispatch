import type { Account } from '../accounts/accounts.ts'
import { sourceOf, type Source } from './sources.ts'
import type { Item, Moved, MoveTo, Snoozing } from '../api/mail.js'
import type { Back, To } from './outboxActions.ts'
import { mayIn, takesMail } from './foldernames.ts'
import { refusal } from '../refusal.ts'
import { t } from '../text/words.ts'

/*
 * Every move of mail goes through here, whoever asks for it (the window, a notification's button, muting, snoozing,
 * undoing a move), so what follows a move follows every one: a snooze of mail that left Snoozed ends, a notification of
 * mail that left the inbox is taken back. Each module registers its own step with `onMoved`, as with forget.ts's
 * onForget. What a step ends goes with the move's undo, and its `onUndone` step brings it back.
 */

/** Messages of one account's folder, moved to `to`; a message moved offline and back may be known by its Message-ID alone. */
export type Left = { accountId: string; folder: string; items: (Omit<Item, 'uid'> & { uid?: number | null })[]; to: To }

const steps: ((left: Left) => Snoozing[] | void)[] = []
const undoneSteps: ((move: Moved, back: Back[]) => void)[] = []

/** A step for every move; it returns the snoozes the move ended, which go with the move's undo. */
export const onMoved = (step: (left: Left) => Snoozing[] | void) => void steps.push(step)
/** A step for an undone move, given the move and where each message is back (`back`). */
export const onUndone = (step: (move: Moved, back: Back[]) => void) => void undoneSteps.push(step)

const followed = (left: Left) => steps.flatMap((step) => step(left) ?? [])

export const intoInbox = (to: To) => to.role === 'inbox' || to.path?.toUpperCase() === 'INBOX'

/** Moves messages of one folder of a source, then does what follows a move; returns how to undo it. */
async function moveIn(source: Source, folder: string, items: Item[], to: To) {
  const moved = await source.move(folder, items, to)
  const snoozes = followed({ accountId: source.id, folder, items, to })
  return moved && (snoozes.length ? { ...moved, snoozes } : moved)
}

/** Moves messages of one folder of an account like outbox.move, then does what follows a move; returns how to undo it. */
export const moveFrom = (account: Account, folder: string, items: Item[], to: To) => moveIn(sourceOf(account.id), folder, items, to)

/** Undoes a move, putting its messages back where they were, then does what follows a move; returns where each is now. */
export async function undoMove(move: Moved) {
  const { accountId, from, to, messages } = move
  const back = await sourceOf(accountId).restore(move)
  followed({ accountId, folder: from, items: messages.map(({ uid, messageId }) => ({ accountId, folder: from, uid, messageId })), to: { path: to } })
  if (back) undoneSteps.forEach((step) => step(move, back))
  return back
}

/**
 * Moves messages, folder by folder, to the folder with a role or to { path }; returns how to undo each move. Mail moved
 * to Trash from Trash or Spam is deleted, which only `forGood` allows.
 */
export async function moveMail(items: Item[], given: MoveTo, forGood = false): Promise<Moved[]> {
  const to = { ...(typeof given === 'string' ? { role: given } : given), ...(forGood && { forGood }) }
  const groups = [...Map.groupBy(items, (item) => `${item.accountId}\n${item.folder}`).values()]
  for (const group of groups) await refuseUnallowed(sourceOf(group[0].accountId), group[0].folder, to)
  const moves: (Moved | null)[] = []
  for (const group of groups) moves.push(await moveIn(sourceOf(group[0].accountId), group[0].folder, group, to))
  return moves.filter((moved) => moved !== null)
}

/** Refuses a move out of a folder shared read only, or into one that takes no mail moved in (Drafts, Starred, Snoozed). */
async function refuseUnallowed(source: Source, folder: string, to: To) {
  const list = await source.folders()
  const from = list.find((f) => f.path === folder)
  if (from && !mayIn(from, 'move')) throw refusal(403, t('You may read mail in {folder}, but not move or delete it.', { folder: from.name }))
  const into = to.path ? list.find((f) => f.path === to.path) : undefined
  if (into && !takesMail(into)) throw refusal(403, t('Mail can’t be moved into {folder}.', { folder: into.name }))
}
