import { listAccounts } from '../accounts/accounts.ts'
import { settings } from '../settings.ts'
import * as identities from '../accounts/identities.ts'
import { perAccount } from '../accounts/peraccount.ts'
import * as feeds from '../feeds/feeds.ts'
import { badgeOf } from '../notifications.ts'
import * as cache from './cache.ts'
import * as mail from './mail.ts'
import { feedsOn } from './sources.ts'
import { inboxOf, noisyOf, splitsOf } from './splits.ts'

type Account = import('../accounts/accounts.ts').Account

/** A shared mailbox left out of notifications is left out of the Dock's count too, and the menu bar's: its mail is the team's. */
export const quietAccounts = (): Account[] => listAccounts().filter((a: Account) => a.via && settings().notifications?.left?.includes(a.id))

/** What is unread in each folder others share with the account, as the copy has it, the folders with none left out. */
const sharedUnseen = (account: Account) =>
  Object.fromEntries(
    (cache.folderList(account.id) ?? [])
      .filter((f) => f.shared)
      .map((f) => [f.path, cache.unseen(account.id, f.path)] as const)
      .filter(([, n]) => n > 0),
  )

/**
 * What the sidebar, the Dock and Shortcuts count: unread mail per account and per split, Drafts and the conversations
 * they answer, and the feeds apart. `withSplitMail(searches)` gives the saved searches their task mail; the Dock's text
 * goes to `onBadge`, and `withdrawRead()` takes back the notifications of mail read since.
 */
export async function unreadCounts({ withSplitMail, onBadge, withdrawRead }: { withSplitMail: (searches?: any[]) => Promise<any[]>; onBadge?: (text: string) => void; withdrawRead: () => void }): Promise<import('../api/desktop.js').Unread> {
  const searches = await withSplitMail(settings().searches)
  // An account that failed counts none.
  const counts: { accountId: string; unread?: number; loud?: number; splits?: Record<string, number> }[] = await perAccount('unread', listAccounts(), async (account: Account) => {
    const unread = await mail.unread(account)
    // Once the inbox is all in the copy, each split of it counts its own (splits.js), '' the inbox's own list, and
    // the Dock leaves out the quiet splits'.
    if (!cache.folder(account.id, 'INBOX')?.complete || !splitsOf(searches, account.id).length) return { accountId: account.id, unread, loud: unread }
    const splits = Object.fromEntries(
      [{ id: '' }, ...splitsOf(searches, account.id)].map((s) => [s.id, cache.unseen(account.id, 'INBOX', inboxOf(searches, account.id, s.id, identities.addressesOf(account)))]),
    )
    const noisy = noisyOf(searches, account.id, identities.addressesOf(account))
    return { accountId: account.id, unread, splits, loud: noisy ? cache.unseen(account.id, 'INBOX', noisy) : unread }
  })
  const quiet = new Set(quietAccounts().map((a) => a.id))
  const total = counts.reduce((sum, c) => sum + (quiet.has(c.accountId) ? 0 : (c.loud ?? 0)), 0)
  onBadge?.(badgeOf(settings(), total))
  withdrawRead()
  // What each account has in Drafts, which the sidebar counts beside it (drafts are never unread).
  const drafts = Object.fromEntries(await Promise.all(listAccounts().map(async (a: Account) => [a.id, await mail.draftCount(a).catch(() => 0)])))
  // The conversations a draft answers, which the list marks as Gmail does.
  const replies = Object.fromEntries(await Promise.all(listAccounts().map(async (a: Account) => [a.id, await mail.draftReplies(a).catch(() => [])])))
  // The feeds count apart, in all of them and in each: the Dock's count is mail's.
  return {
    total,
    accounts: Object.fromEntries(counts.map((c) => [c.accountId, c.unread ?? 0])),
    splits: (Object.fromEntries(counts.filter((c) => c.splits).map((c) => [c.accountId, c.splits])) as Record<string, Record<string, number>>),
    shared: Object.fromEntries(listAccounts().map((a: Account) => [a.id, sharedUnseen(a)])),
    drafts,
    replies,
    feeds: feedsOn() ? feeds.unread() : {},
  }
}
