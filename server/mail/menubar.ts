import type { Account } from '../accounts/accounts.ts'
import type { Summary } from '../api/mail.js'
import { accountName } from '../accounts/names.ts'
import { displayName } from '../text/addresses.ts'
import { conversationsOf } from './threading.ts'

/**
 * The newest unread conversations across the given inboxes, one entry per conversation (its newest message), for the menu
 * bar popover. Carries the ids Done needs to move the whole conversation. `account` is set only with several accounts.
 */
export function latestUnread(results: { account: Account; messages: Summary[] }[], limit: number, several: boolean) {
  const unread = results
    .flatMap(({ account, messages }) => messages.filter((m) => !m.seen && !m.draft).map((m) => ({ ...m, account })))
    .sort((a, b) => b.date.localeCompare(a.date))
  return conversationsOf(unread)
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
