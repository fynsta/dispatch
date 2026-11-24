import type { Account } from '../accounts/accounts.ts'
import type { Summary } from '../api/mail.js'
import { accountName } from '../accounts/names.ts'
import { newestAcross } from '../mail/listed.ts'
import { displayName } from '../text/addresses.ts'
import { messageLink } from './dispatchLinks.ts'

export const accountsOf = (accounts: Account[]) => accounts.map((account) => ({ id: account.email, name: accountName(account) }))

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

export function found(results: { account: Account; messages: Summary[] }[], limit: number) {
  return newestAcross(results)
    .map((message) => messageOf(message, message.account))
    .filter((message) => message !== null)
    .slice(0, limit)
}
