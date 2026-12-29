import { listAccounts, type Account } from './accounts/accounts.ts'
import { withSplitMail } from './expandedQueries.ts'
import { isOn, settings } from './settings.ts'
import * as identities from './mail/identities.ts'
import { perAccount } from './accounts/peraccount.ts'
import { isQuiet } from './system/notifications.ts'
import { badgeOf } from './system/badge.ts'
import * as cached from './mail/cacheReading.ts'
import { inboxOf, noisyOf, notifies, splitOf, splitsOf } from './mail/splits.ts'
import type { Unread } from './api/desktop.ts'
import type { SavedSearch } from './api/settings.ts'
import type { Matched } from './query.ts'
import * as reading from './feeds/reading.ts'
import * as cachePages from './mail/cachePages.ts'
import * as finding from './mail/finding.ts'
import * as mailDrafts from './mail/drafts.ts'
import { answerableSplits } from './mail/splitQueries.ts'


const sharedUnseen = (account: Account) =>
  Object.fromEntries(
    (cached.folderList(account.id)?.all ?? [])
      .filter((f) => f.shared)
      .map((f) => [f.path, cachePages.unseen(account.id, f.path)] as const)
      .filter(([, n]) => n > 0),
  )

export async function loudIn(account: Account, searches: SavedSearch[]) {
  if (isQuiet(settings().notifications, account)) return () => false
  const answerable = await answerableSplits(account, searches)
  const own = identities.addressesOf(account)
  return (m: Matched) => notifies(splitOf(answerable, account.id, m, undefined, own))
}

export async function unreadCounts({ onBadge, withdrawRead }: { onBadge?: (text: string) => void; withdrawRead: () => void }): Promise<Unread> {
  const searches = await withSplitMail(settings().searches)
  const counts: { accountId: string; unread?: number; loud?: number; splits?: Record<string, number> }[] = await perAccount('unread', listAccounts(), async (account: Account) => {
    const unread = await finding.unread(account)
    const loudOf = (n: number) => (isQuiet(settings().notifications, account) ? 0 : n)
    if (!cached.isCopied(account.id) ||!splitsOf(searches, account.id).length) return { accountId: account.id, unread, loud: loudOf(unread) }
    const own = identities.addressesOf(account)
    const answerable = await answerableSplits(account, searches)
    const splits = Object.fromEntries(
      [{ id: '' }, ...splitsOf(answerable, account.id)].map((s) => [s.id, cachePages.unseen(account.id, 'INBOX', inboxOf(answerable, account.id, s.id, own))]),
    )
    const noisy = noisyOf(answerable, account.id, own)
    return { accountId: account.id, unread, splits, loud: loudOf(noisy ? cachePages.unseen(account.id, 'INBOX', noisy) : unread) }
  })
  const total = counts.reduce((sum, c) => sum + (c.loud ?? 0), 0)
  onBadge?.(badgeOf(settings().badge, total))
  withdrawRead()
  const drafts = Object.fromEntries(await Promise.all(listAccounts().map(async (a: Account) => [a.id, await mailDrafts.draftCount(a).catch(() => 0)])))
  const replies = Object.fromEntries(await Promise.all(listAccounts().map(async (a: Account) => [a.id, await mailDrafts.draftReplies(a).catch(() => [])])))
  return {
    total,
    accounts: Object.fromEntries(counts.map((c) => [c.accountId, c.unread ?? 0])),
    loud: Object.fromEntries(counts.map((c) => [c.accountId, c.loud ?? 0])),
    splits: (Object.fromEntries(counts.filter((c) => c.splits).map((c) => [c.accountId, c.splits])) as Record<string, Record<string, number>>),
    shared: Object.fromEntries(listAccounts().map((a: Account) => [a.id, sharedUnseen(a)])),
    drafts,
    replies,
    feeds: isOn('feeds') ? reading.unreadByPlace() : {},
  }
}
