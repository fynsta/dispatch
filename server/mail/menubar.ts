import type { Account } from '../accounts/accounts.ts'
import type { Summary } from '../api/mail.js'
import { accountName } from '../accounts/names.ts'
import { displayName } from '../text/addresses.ts'

const keyOf = (m: Summary) => `${m.accountId}/${m.threadId ?? m.messageId ?? m.uid}`

/**
 * The newest unread conversations across the given inboxes, one entry per conversation (its newest message), for the menu
 * bar popover. Carries the ids Done needs to move the whole conversation. `account` is set only with several accounts.
 */
export function latestUnread(results: { account: Account; messages: Summary[] }[], limit: number, several: boolean) {
  const seen = new Set<string>()
  return results
    .flatMap(({ account, messages }) => messages.filter((m) => !m.seen && !m.draft).map((m) => ({ account, message: m })))
    .sort((a, b) => b.message.date.localeCompare(a.message.date))
    .filter(({ message }) => !seen.has(keyOf(message)) && Boolean(seen.add(keyOf(message))))
    .slice(0, limit)
    .map(({ account, message: m }) => ({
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
