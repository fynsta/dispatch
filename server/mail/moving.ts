import { getAccount, type Account } from '../accounts/accounts.ts'
import * as feeds from '../feeds/feeds.ts'
import * as outbox from './outbox.ts'
import type { Item, Moved, MoveTo } from '../api/mail.js'
import type { To } from './outbox.ts'

/*
 * Every move of mail goes through here, whoever asks for it (the window, a notification's button, muting, snoozing,
 * undoing a move), so
 * what follows a move follows every one: a snooze of mail that left Snoozed ends, a notification of mail that left the
 * inbox is taken back. Each module registers its own step with `onMoved`, as with forget.ts's onForget.
 */

/** Messages of one account's folder, moved to `to`; a message moved offline and back may be known by its Message-ID alone. */
export type Left = { accountId: string; folder: string; items: (Omit<Item, 'uid'> & { uid?: number | null })[]; to: To }

const steps: ((left: Left) => void)[] = []

export const onMoved = (step: (left: Left) => void) => void steps.push(step)

const followed = (left: Left) => steps.forEach((step) => step(left))

export const intoInbox = (to: To) => to.role === 'inbox' || to.path?.toUpperCase() === 'INBOX'

/** Moves messages of one folder like outbox.move, then does what follows a move; returns how to undo it. */
export async function moveFrom(account: Account, folder: string, items: Item[], to: To) {
  const moved = await outbox.move(account, folder, items, to)
  followed({ accountId: account.id, folder, items, to })
  return moved
}

/** Undoes a move, putting its messages back where they were, then does what follows a move; returns where each is now. */
export async function undoMove(move: Moved) {
  const { accountId, from, to, messages } = move
  const back = accountId === feeds.ID ? feeds.restore(move) : await outbox.restore(getAccount(accountId), move)
  followed({ accountId, folder: from, items: messages.map(({ uid, messageId }) => ({ accountId, folder: from, uid, messageId })), to: { path: to } })
  return back
}

/** Moves messages, folder by folder, to the folder with a role or to { path }; returns how to undo each move. */
export async function moveMail(items: Item[], given: MoveTo): Promise<Moved[]> {
  const to = typeof given === 'string' ? { role: given } : given
  const moves: (Moved | null)[] = []
  for (const group of Map.groupBy(items, (item) => `${item.accountId}\n${item.folder}`).values()) {
    const { accountId, folder } = group[0]
    moves.push(accountId === feeds.ID ? feeds.move(folder, group, to) : await moveFrom(getAccount(accountId), folder, group, to))
  }
  return moves.filter((moved) => moved !== null)
}
