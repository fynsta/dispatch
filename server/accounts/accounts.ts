import { randomUUID } from 'node:crypto'
import { readData, writeData } from '../files.ts'
import { forgetKept } from '../forget.ts'
import { removeSecret, seal, setSealed } from '../secrets.ts'
import { t } from '../words.ts'

// An account: { id, kind: 'google' | 'microsoft' | 'password', name, email, username, imap: { host, port }, smtp: { host, port } },
// once its calendars show, calendar: { url } where they come from (see caldav.js and gcal.js), and once a Google or
// Microsoft account's tasks show, tasks: true (an IMAP account's come with its calendars; see tasks.js); each null (tasks
// false) once stopped or, for an IMAP account, not found, and an IMAP account's contacts: null once removed or not found,
// and as set in Dispatch, its label (what Dispatch calls it, else its address or domain) and color (a hue, else one from its ID).
// Its password or OAuth refresh token is stored apart (secrets.js).
/** An account as accounts.json holds it: what the window sees of it, and the servers and sign-in a password account has. */
// As kept, which the window is sent without its servers and with only its calendars' address (routes/shared.ts's `shown`).
export type Account = Omit<import('../api/accounts.js').Account, 'calendar'> & { calendar?: { url: string } | null; username?: string; imap?: Server; smtp?: Server; sieve?: Server; contacts?: unknown }
type Server = import('../api/accounts.js').Server

export const listAccounts = (): Account[] => readData('accounts.json', [])

export function getAccount(id: string): Account {
  const account = listAccounts().find((a) => a.id === id)
  if (!account) throw Object.assign(new Error(t('That account no longer exists.')), { code: 'NO_ACCOUNT' })
  return account
}

// Adding an address that is already set up replaces that account in its place, keeping its label and color, and its
// calendars, tasks and contacts, once they are shown or stopped.
/**
 * Returns the account as accounts.json holds it, as listAccounts gives them.
 */
export function saveAccount(account: { id?: string; email: string } & Record<string, unknown>): Account {
  const accounts = listAccounts()
  const existing = accounts.find((a) => a.id === account.id || a.email === account.email)
  const saved = { label: existing?.label, color: existing?.color, calendar: existing?.calendar, tasks: existing?.tasks, contacts: existing?.contacts, ...account, id: existing?.id ?? account.id ?? randomUUID() } as unknown as Account
  writeData('accounts.json', existing ? accounts.map((a) => (a === existing ? saved : a)) : [...accounts, saved])
  return saved
}

/**
 * Saves an account with its password or refresh token, sealed first: where nothing can seal it, as on Linux without a
 * keyring, no account is left without one. An account that signs in through another (`via`) has none.
 */
export function saveAccountWithSecret(account: Parameters<typeof saveAccount>[0], secret?: string) {
  const sealed = secret === undefined ? undefined : seal(secret)
  const saved = saveAccount(account)
  if (sealed !== undefined) setSealed(saved.id, sealed)
  return saved
}

/**
 * Changes what the user sets for an account in Dispatch: its label, color, and the name recipients see.
 */
export function updateAccount(id: string, { label, color, name }: Partial<Pick<import('../api/accounts.js').Account, 'label' | 'name' | 'color'>>) {
  const account = getAccount(id)
  const changes = {
    ...(typeof label === 'string' && { label: label.trim() }),
    ...(typeof name === 'string' && { name: name.trim() }),
    ...((color === null || (typeof color === 'number' && Number.isInteger(color) && color >= 0 && color < 360)) && { color }),
  }
  return saveAccount({ ...account, ...changes })
}

/**
 * Removes the account and its secret, and what every module keeps by its ID: nothing can look it up or undo it later.
 */
export function removeAccount(id: string) {
  writeData('accounts.json', listAccounts().filter((a) => a.id !== id))
  removeSecret(id)
  forgetKept(id)
}

