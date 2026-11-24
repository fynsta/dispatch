import { listAccounts, type Account } from '../accounts/accounts.ts'
import type { Summary } from '../api/mail.js'
import type { SavedSearch } from '../api/settings.js'
import { accountName } from '../accounts/names.ts'
import { perAccount } from '../accounts/peraccount.ts'
import { displayName } from '../text/addresses.ts'
import { loudIn } from '../unread.ts'
import { newestAcross } from './listed.ts'
import { sourceOf } from './sources.ts'
import { conversationsOf } from './threading.ts'

/** What the menu bar popover lists: the `limit` newest unread conversations in the inboxes that `searches` leave loud. */
export async function menuBarMail(limit: number, searches: SavedSearch[]) {
  const accounts = listAccounts()
  const results = await perAccount('search', accounts, async (account) => {
    const loud = await loudIn(account, searches)
    return { account, messages: (await sourceOf(account.id).search('INBOX', 'is:unread in:inbox', false)).messages.filter(loud) }
  })
  return latestUnread(results.filter((result) => result.messages), limit, accounts.length > 1)
}

/**
 * The newest unread conversations across the given inboxes, one entry per conversation (its newest message), for the menu
 * bar popover. Carries the ids Done needs to move the whole conversation. `account` is set only with several accounts.
 */
export function latestUnread(results: { account: Account; messages: Summary[] }[], limit: number, several: boolean) {
  return conversationsOf(newestAcross(results).filter((m) => !m.seen && !m.draft))
    .map((group) => group[0])
    .slice(0, limit)
    .map(({ account, ...m }) => ({
      id: m.id,
      accountId: m.accountId,
      folder: m.folder,
      uid: m.uid,
      messageId: m.messageId,
      parents: m.parents,
      threadId: m.threadId,
      from: displayName(m.from),
      subject: m.subject,
      preview: m.snippet ?? '',
      date: m.date,
      ...(several && { account: accountName(account) }),
    }))
}
