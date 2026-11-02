/*
 * Data for Dispatch's Shortcuts actions (native/shortcuts/): the accounts, the unread count, and search results. The
 * actions authenticate with their own read-only key, accepted only under /api/shortcuts/ (index.ts); while the app runs
 * it writes the key and the server address to shortcuts.json in its data folder, the one file the sandboxed actions may
 * read. The `dispatch` command (cli.ts) resolves account names with `accountNamed`; it runs this module outside the
 * app's asar, so only types may be imported.
 */

type Account = import('./accounts/accounts.ts').Account
type Summary = import('./api/mail.js').Summary

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** Finds an account by address, then by label or name; the same names dispatch: links use (ui/src/links.ts). */
export function accountNamed<A extends Pick<Account, 'email' | 'label' | 'name'>>(accounts: A[], name: string) {
  return accounts.find((account) => same(account.email, name)) ?? accounts.find((account) => same(account.label ?? '', name) || same(account.name ?? '', name))
}

/** The accounts as Shortcuts lists them; the address is the id the actions pass back. */
export const accountsOf = (accounts: Account[]) => accounts.map((account) => ({ id: account.email, name: account.label || account.name || account.email }))

/** The dispatch: link that opens the conversation of the message with `messageId` in the account with `address`. */
export const linkOf = (messageId: string, address: string) => `dispatch://message?id=${encodeURIComponent(messageId)}&account=${encodeURIComponent(address)}`

/** A message in the shape the actions get, built from the list summary (cache.js); null without a Message-ID, since no link could reopen it. */
export function messageOf(summary: Summary, account: Account) {
  if (!summary.messageId) return null
  const from: Partial<Summary['from']> = summary.from ?? {}
  return {
    id: summary.id,
    link: linkOf(summary.messageId, account.email),
    subject: summary.subject ?? '',
    from: from.name || from.address || '',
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
