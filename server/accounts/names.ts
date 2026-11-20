// What an account is called, by the server's notices and exports and by the window alike.

import { domainOf } from '../text/addresses.ts'
import type { Account } from '../api/accounts.js'

type Named = Pick<Account, 'email' | 'label'>

/** The account's full name: its label, else its address. */
export const accountName = (account: Named): string => account.label || account.email

/** The account's short name: its label, else its domain, or its address when another account shares the domain. */
export function shortName(account: Named, accounts: Named[]): string {
  if (account.label) return account.label
  const domain = domainOf(account.email)
  return accounts.filter((other) => other.email.endsWith(`@${domain}`)).length > 1 ? account.email : domain
}

/** What each kind of account is called. */
export const ACCOUNT_KINDS: Record<Account['kind'], string> = { google: 'Google', microsoft: 'Microsoft', password: 'IMAP' }
