import { listAccounts, type Account } from './accounts/accounts.ts'
import { settings } from './settings.ts'
import * as identities from './mail/identities.ts'
import { perAccount } from './accounts/peraccount.ts'
import { badgeOf, isQuiet } from './system/notifications.ts'
import * as cached from './mail/cacheReading.ts'
import { feedsOn } from './feeds/source.ts'
import { inboxOf, noisyOf, notifies, splitOf, splitsOf } from './mail/splits.ts'
import type { Unread } from './api/desktop.js'
import type { SavedSearch } from './api/settings.js'
import type { Matched } from './query.ts'
import * as reading from './feeds/reading.ts'
import * as cachePages from './mail/cachePages.ts'
import * as finding from './mail/finding.ts'
import * as mailDrafts from './mail/drafts.ts'
import { answerableSplits } from './mail/sources.ts'


/** Unread counts per shared folder from the cache; folders with none are omitted. */
const sharedUnseen = (account: Account) =>
  Object.fromEntries(
    (cached.folderList(account.id) ?? [])
      .filter((f) => f.shared)
      .map((f) => [f.path, cachePages.unseen(account.id, f.path)] as const)
      .filter(([, n]) => n > 0),
  )

/** Which of `account`'s inbox mail counts as loud, as `unreadCounts` counts it: none if the account is left out, else what no quiet split takes. */
export async function loudIn(account: Account, searches: SavedSearch[]) {
  if (isQuiet(settings(), account)) return () => false
  const answerable = await answerableSplits(account, searches)
  const own = identities.addressesOf(account)
  return (m: Matched) => notifies(splitOf(answerable, account.id, m, undefined, own))
}

/**
 * The counts behind the sidebar, the Dock and Shortcuts: unread per account and split, drafts and the conversations they
 * answer, and feeds separately. `withSplitMail(searches)` adds task mail to the saved searches, `onBadge` receives the
 * Dock badge text, and `withdrawRead()` removes notifications of mail read since.
 */
export async function unreadCounts({ withSplitMail, onBadge, withdrawRead }: { withSplitMail: (searches?: any[]) => Promise<any[]>; onBadge?: (text: string) => void; withdrawRead: () => void }): Promise<Unread> {
  const searches = await withSplitMail(settings().searches)
  // An account that fails counts as zero.
  const counts: { accountId: string; unread?: number; loud?: number; splits?: Record<string, number> }[] = await perAccount('unread', listAccounts(), async (account: Account) => {
    const unread = await finding.unread(account)
    const loudOf = (n: number) => (isQuiet(settings(), account) ? 0 : n)
    // Splits are counted only once the whole inbox is cached ('' is the inbox's own list); the loud count skips quiet splits.
    if (!cached.folder(account.id, 'INBOX')?.complete || !splitsOf(searches, account.id).length) return { accountId: account.id, unread, loud: loudOf(unread) }
    const own = identities.addressesOf(account)
    const answerable = await answerableSplits(account, searches)
    const splits = Object.fromEntries(
      [{ id: '' }, ...splitsOf(answerable, account.id)].map((s) => [s.id, cachePages.unseen(account.id, 'INBOX', inboxOf(answerable, account.id, s.id, own))]),
    )
    const noisy = noisyOf(answerable, account.id, own)
    return { accountId: account.id, unread, splits, loud: loudOf(noisy ? cachePages.unseen(account.id, 'INBOX', noisy) : unread) }
  })
  const total = counts.reduce((sum, c) => sum + (c.loud ?? 0), 0)
  onBadge?.(badgeOf(settings(), total))
  withdrawRead()
  // Drafts per account, shown beside Drafts in the sidebar (drafts are never unread).
  const drafts = Object.fromEntries(await Promise.all(listAccounts().map(async (a: Account) => [a.id, await mailDrafts.draftCount(a).catch(() => 0)])))
  // Conversations that have a reply draft, which the list marks.
  const replies = Object.fromEntries(await Promise.all(listAccounts().map(async (a: Account) => [a.id, await mailDrafts.draftReplies(a).catch(() => [])])))
  // Feeds are counted separately (total and per feed); the Dock count is mail only.
  return {
    total,
    accounts: Object.fromEntries(counts.map((c) => [c.accountId, c.unread ?? 0])),
    loud: Object.fromEntries(counts.map((c) => [c.accountId, c.loud ?? 0])),
    splits: (Object.fromEntries(counts.filter((c) => c.splits).map((c) => [c.accountId, c.splits])) as Record<string, Record<string, number>>),
    shared: Object.fromEntries(listAccounts().map((a: Account) => [a.id, sharedUnseen(a)])),
    drafts,
    replies,
    feeds: feedsOn() ? reading.unread() : {},
  }
}
