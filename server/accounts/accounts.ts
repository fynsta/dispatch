import { randomUUID } from 'node:crypto'
import { readData, writeData } from '../files.ts'
import { forgetKept } from '../forget.ts'
import { getSecret, removeSecret, seal, setSealed } from '../secrets.ts'
import { handOverEach } from '../link.ts'
import { t } from '../text/words.ts'
import type { Account as ApiAccount, Server } from '../api/accounts.js'

// An account: { id, kind: 'google' | 'microsoft' | 'password', name, email, username, imap: { host, port }, smtp: { host, port } }.
// Once its calendars are shown, `calendar: { url }` holds where they come from (caldav.ts, gcal.ts); once a Google or
// Microsoft account's tasks are shown, `tasks: true` (an IMAP account's tasks come with its calendars, tasks.ts). Each is
// null (tasks: false) once stopped or, for an IMAP account, not found; an IMAP account's `contacts` is null once removed
// or not found. Set in Dispatch: `label` (what Dispatch calls it, else its address or domain) and `color` (a hue, else one
// derived from its ID). The password or OAuth refresh token is stored separately (secrets.ts).
/** An account as accounts.json holds it: what the window sees, plus a password account's servers and sign-in. */
// The window is sent it without the servers and with only the calendar address (`shown` in routes/shared.ts).
export type Account = Omit<ApiAccount, 'calendar'> & { calendar?: { url: string } | null; username?: string; imap?: Server; smtp?: Server; sieve?: Server; contacts?: unknown }

export const listAccounts = (): Account[] => readData('accounts.json', [])

// The linked Dispatch server gets every account with its password or sign-in. Accounts a shared mailbox opens through
// go first: the server finds them by `via`, and the shared mailbox has no secret of its own.
handOverEach(
  'accounts',
  () =>
    [...listAccounts().filter((account) => !account.via), ...listAccounts().filter((account) => account.via)].map((account) => ({
      id: account.id,
      body: () => (account.via ? { account } : { account, secret: getSecret(account.id) }),
    })),
  'accounts',
)

export const findAccount = (id: string | null | undefined): Account | undefined => listAccounts().find((candidate) => candidate.id === id)

/** `accounts` with the one whose ID is `first` moved to the front. */
export const firstOf = <A extends { id: string }>(accounts: A[], first: string | null | undefined) => accounts.toSorted((a, b) => Number(b.id === first) - Number(a.id === first))

export function getAccount(id: string): Account {
  const account = findAccount(id)
  if (!account) throw Object.assign(new Error(t('That account no longer exists.')), { code: 'NO_ACCOUNT' })
  return account
}

/**
 * Saves the account and returns it as listAccounts gives it. Adding an address that is already set up replaces that
 * account in place, keeping its label, color, calendar, tasks and contacts settings.
 */
export function saveAccount(account: { id?: string; email: string } & Record<string, unknown>): Account {
  const accounts = listAccounts()
  const existing = accounts.find((candidate) => candidate.id === account.id || candidate.email === account.email)
  const saved = { label: existing?.label, color: existing?.color, calendar: existing?.calendar, tasks: existing?.tasks, contacts: existing?.contacts, ...account, id: existing?.id ?? account.id ?? randomUUID() } as unknown as Account
  writeData('accounts.json', existing ? accounts.map((candidate) => (candidate === existing ? saved : candidate)) : [...accounts, saved])
  return saved
}

/**
 * Saves an account with its password or refresh token, sealing the secret first so that where sealing is impossible
 * (e.g. Linux without a keyring) no account is saved without one. An account that signs in through another (`via`) has none.
 */
export function saveAccountWithSecret(account: Parameters<typeof saveAccount>[0], secret?: string) {
  const sealed = secret === undefined ? undefined : seal(secret)
  const saved = saveAccount(account)
  if (sealed !== undefined) setSealed(saved.id, sealed)
  return saved
}

/** Changes what the user sets for an account in Dispatch: label, color, and the name recipients see. */
export function updateAccount(id: string, { label, color, name }: Partial<Pick<ApiAccount, 'label' | 'name' | 'color'>>) {
  const account = getAccount(id)
  const changes = {
    ...(typeof label === 'string' && { label: label.trim() }),
    ...(typeof name === 'string' && { name: name.trim() }),
    ...((color === null || (typeof color === 'number' && Number.isInteger(color) && color >= 0 && color < 360)) && { color }),
  }
  return saveAccount({ ...account, ...changes })
}

/**
 * Removes the account, its secret and everything modules keep by its ID; it can't be looked up or restored afterwards.
 * What modules keep on this Mac goes at once; the promise resolves once its connections and syncs have stopped too.
 */
export function removeAccount(id: string) {
  writeData('accounts.json', listAccounts().filter((candidate) => candidate.id !== id))
  removeSecret(id)
  return forgetKept(id)
}

