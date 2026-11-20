import type { Account } from '../accounts/accounts.ts'
import type { Summary } from '../api/mail.js'
import { displayName } from '../text/addresses.ts'
import { messageLink } from './dispatchLinks.ts'

/*
 * Data for Dispatch's Shortcuts actions (native/shortcuts/): the accounts, the unread count, and search results. The
 * actions authenticate with their own read-only key, accepted only under /api/shortcuts/ (index.ts); while the app runs
 * it writes the key and the server address to shortcuts.json in its data folder, the one file the sandboxed actions may
 * read.
 */

/** The accounts as Shortcuts lists them; the address is the id the actions pass back. */
export const accountsOf = (accounts: Account[]) => accounts.map((account) => ({ id: account.email, name: account.label || account.name || account.email }))

/** A message in the shape the actions get, built from the list summary (cache.js); null without a Message-ID, since no link could reopen it. */
function messageOf(summary: Summary, account: Account) {
  if (!summary.messageId) return null
  const from: Partial<Summary['from']> = summary.from ?? {}
  return {
    id: summary.id,
    link: messageLink(summary.messageId, account.email),
    subject: summary.subject ?? '',
    from: displayName(from),
    address: from.address ?? '',
    to: (summary.to ?? []).map((p) => p.address).filter((address): address is string => Boolean(address)),
    date: new Date(summary.date).toISOString(),
    preview: summary.snippet ?? '',
    unread: !summary.seen,
    starred: Boolean(summary.starred),
    account: account.email,
    messageId: summary.messageId,
  }
}

/** The newest `limit` messages across the accounts' results ([{ account, messages }]), in the shape the actions get. */
export function found(results: { account: Account; messages: Summary[] }[], limit: number) {
  return results
    .flatMap(({ account, messages }) => messages.map((message) => messageOf(message, account)).filter((message) => message !== null))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, limit)
}
