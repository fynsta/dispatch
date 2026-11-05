import { getAccount, type Account } from '../accounts/accounts.ts'
import * as feeds from '../feeds/feeds.ts'
import * as outbox from './outbox.ts'
import type { Item, Moved, MoveTo } from '../api/mail.js'
import type { To } from './outbox.ts'

/*
 * Every move of mail goes through here, whoever asks for it (the window, a notification's button, muting, snoozing), so
 * what follows a move follows every one: a snooze of mail that left Snoozed ends, a notification of mail that left the
 * inbox is taken back. Each module registers its own step with `onMoved`, as with forget.ts's onForget.
 */

/** Messages of one account's folder, moved to `to`. */
export type Left = { accountId: string; folder: string; items: Item[]; to: To }

const steps: ((left: Left) => void)[] = []

export const onMoved = (step: (left: Left) => void) => void steps.push(step)

/** Whether a move takes mail to the inbox. */
export const intoInbox = (to: To) => to.role === 'inbox' || to.path?.toUpperCase() === 'INBOX'

/** Moves messages of one folder like outbox.move, then does what follows a move; returns how to undo it. */
export async function moveFrom(account: Account, folder: string, items: Item[], to: To) {
  const moved = await outbox.move(account, folder, items, to)
  for (const step of steps) step({ accountId: account.id, folder, items, to })
  return moved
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
