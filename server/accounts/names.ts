import { domainOf } from '../text/addresses.ts'
import type { Account } from '../api/accounts.js'

type Named = Pick<Account, 'email' | 'label'>

export const loginOf = (account: { username?: string | null; email: string }): string => account.username || account.email

export const accountName = (account: Named): string => account.label || account.email

export function shortName(account: Named, accounts: Named[]): string {
  if (account.label) return account.label
  const domain = domainOf(account.email)
  return accounts.filter((other) => other.email.endsWith(`@${domain}`)).length > 1 ? account.email : domain
}

export const ACCOUNT_KINDS: Record<Account['kind'], string> = { google: 'Google', microsoft: 'Microsoft', password: 'IMAP' }

export const accountDetail = (account: Named, what: string): string => (account.label ? `${account.email} · ${what}` : what)

export const accountBeside =(account: Named & Pick<Account, 'kind'>): string => (account.label ? account.email : ACCOUNT_KINDS[account.kind])
