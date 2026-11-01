import { listAccounts } from '../accounts/accounts.js'
import { settings } from '../settings.js'
import * as identities from '../accounts/identities.js'
import { perAccount } from '../accounts/peraccount.js'
import * as feeds from '../feeds/feeds.js'
import { badgeOf } from '../notifications.js'
import * as cache from './cache.js'
import * as mail from './mail.js'
import { feedsOn } from './sources.js'
import { inboxOf, noisyOf, splitsOf } from './splits.js'

/**
 * What the sidebar, the Dock and Shortcuts count: unread mail per account and per split, Drafts and the conversations
 * they answer, and the feeds apart. `withSplitMail(searches)` gives the saved searches their task mail; the Dock's text
 * goes to `onBadge`, and `withdrawRead()` takes back the notifications of mail read since.
 * @param {{ withSplitMail: (searches?: any[]) => Promise<any[]>, onBadge?: (text: string) => void, withdrawRead: () => void }} counting
 * @returns {Promise<import('../api/desktop.js').Unread>}
 */
export async function unreadCounts({ withSplitMail, onBadge, withdrawRead }) {
  const { notifications } = settings()
  const searches = await withSplitMail(settings().searches)
  const counts = await perAccount('unread', listAccounts(), async (account) => {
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
  // A shared mailbox left out of notifications is left out of the Dock's count too: its mail is the team's.
  const quiet = new Set(listAccounts().filter((a) => a.via && notifications?.left?.includes(a.id)).map((a) => a.id))
  const total = counts.reduce((sum, c) => sum + (quiet.has(c.accountId) ? 0 : (c.loud ?? 0)), 0)
  onBadge?.(badgeOf(settings(), total))
  withdrawRead()
  // What each account has in Drafts, which the sidebar counts beside it (drafts are never unread).
  const drafts = Object.fromEntries(await Promise.all(listAccounts().map(async (a) => [a.id, await mail.draftCount(a).catch(() => 0)])))
  // The conversations a draft answers, which the list marks as Gmail does.
  const replies = Object.fromEntries(await Promise.all(listAccounts().map(async (a) => [a.id, await mail.draftReplies(a).catch(() => [])])))
  // The feeds count apart, in all of them and in each: the Dock's count is mail's.
  return {
    total,
    accounts: Object.fromEntries(counts.map((c) => [c.accountId, c.unread ?? 0])),
    splits: Object.fromEntries(counts.filter((c) => c.splits).map((c) => [c.accountId, c.splits])),
    drafts,
    replies,
    feeds: feedsOn() ? feeds.unread() : {},
  }
}
