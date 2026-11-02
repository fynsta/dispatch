type Account = import('../accounts/accounts.ts').Account
type Summary = import('../api/mail.js').Summary

const keyOf = (m: Summary) => `${m.accountId}/${m.threadId ?? m.messageId ?? m.uid}`

/**
 * The newest unread conversations of the inboxes `results` came from ([{ account, messages }]), each by its newest message,
 * as the menu bar's popover lists them, with what Done needs to move the whole conversation, as the window's Done does.
 * Drafts are never unread, and `account` names where it came to only with several accounts.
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
      from: m.from.name || m.from.address || '',
      subject: m.subject,
      preview: m.snippet ?? '',
      date: m.date,
      ...(several && { account: account.label || account.email }),
    }))
}
