/*
 * What Dispatch's actions in Shortcuts read (native/shortcuts/): the accounts, how many are unread, and the messages a
 * search finds. They ask with a key of their own, which the server takes under /api/shortcuts/ alone and only to read
 * (index.js); the app writes it, with the server's address, to shortcuts.json in its data folder while it runs (main.ts),
 * where the actions, sandboxed, may read that file and nothing else. The `dispatch` command (cli.ts) names accounts as
 * they do, through `accountNamed`; it runs this module outside the app's asar, so it imports nothing but types.
 */

type Account = import('./accounts/accounts.ts').Account
type Summary = import('./api/mail.js').Summary

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** An account by its address, the name it is shown by, or its label, as dispatch: links name them (ui/src/links.ts). */
export function accountNamed<A extends Pick<Account, 'email' | 'label' | 'name'>>(accounts: A[], name: string) {
  return accounts.find((a) => same(a.email, name)) ?? accounts.find((a) => same(a.label ?? '', name) || same(a.name ?? '', name))
}

/** The accounts as Shortcuts lists them, by address, which the actions pass back. */
export const accountsOf = (accounts: Account[]) => accounts.map((a) => ({ id: a.email, name: a.label || a.name || a.email }))

/** The dispatch: link that opens the conversation of the message with `messageId` in the account with `address`. */
export const linkOf = (messageId: string, address: string) => `dispatch://message?id=${encodeURIComponent(messageId)}&account=${encodeURIComponent(address)}`

/**
 * A message as the actions give it, from what the list shows of it (cache.js summary); null for one without a
 * Message-ID, which no link could open again.
 */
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

/** The newest `limit` of what each account found ([{ account, messages }]), as the actions give them. */
export function found(results: { account: Account; messages: Summary[] }[], limit: number) {
  return results
    .flatMap(({ account, messages }) => messages.map((m) => messageOf(m, account)).filter((m) => m !== null))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, limit)
}
