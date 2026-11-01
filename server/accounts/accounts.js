import { randomUUID } from 'node:crypto'
import { readData, writeData } from '../files.js'
import { forgetKept } from '../forget.js'
import { removeSecret, seal, setSealed } from '../secrets.js'
import { t } from '../words.js'

// An account: { id, kind: 'google' | 'microsoft' | 'password', name, email, username, imap: { host, port }, smtp: { host, port } },
// once its calendars show, calendar: { url } where they come from (see caldav.js and gcal.js), and once a Google or
// Microsoft account's tasks show, tasks: true (an IMAP account's come with its calendars; see tasks.js); each null (tasks
// false) once stopped or, for an IMAP account, not found, and an IMAP account's contacts: null once removed or not found,
// and as set in Dispatch, its label (what Dispatch calls it, else its address or domain) and color (a hue, else one from its ID).
// Its password or OAuth refresh token is stored apart (secrets.js).
export const listAccounts = () => readData('accounts.json', [])

export function getAccount(id) {
  const account = listAccounts().find((a) => a.id === id)
  if (!account) throw Object.assign(new Error(t('That account no longer exists.')), { code: 'NO_ACCOUNT' })
  return account
}

// Adding an address that is already set up replaces that account in its place, keeping its label and color, and its
// calendars, tasks and contacts, once they are shown or stopped.
export function saveAccount(account) {
  const accounts = listAccounts()
  const existing = accounts.find((a) => a.id === account.id || a.email === account.email)
  const saved = { label: existing?.label, color: existing?.color, calendar: existing?.calendar, tasks: existing?.tasks, contacts: existing?.contacts, ...account, id: existing?.id ?? account.id ?? randomUUID() }
  writeData('accounts.json', existing ? accounts.map((a) => (a === existing ? saved : a)) : [...accounts, saved])
  return saved
}

/**
 * Saves an account with its password or refresh token, sealed first: where nothing can seal it, as on Linux without a
 * keyring, no account is left without one. An account that signs in through another (`via`) has none.
 */
export function saveAccountWithSecret(account, secret) {
  const sealed = secret === undefined ? undefined : seal(secret)
  const saved = saveAccount(account)
  if (sealed !== undefined) setSealed(saved.id, sealed)
  return saved
}

/**
 * Changes what the user sets for an account in Dispatch: its label, color, and the name recipients see.
 * @param {string} id
 * @param {Partial<Pick<import('../api/accounts.js').Account, 'label' | 'name' | 'color'>>} changes
 */
export function updateAccount(id, { label, color, name }) {
  const account = getAccount(id)
  const changes = {
    ...(typeof label === 'string' && { label: label.trim() }),
    ...(typeof name === 'string' && { name: name.trim() }),
    ...((color === null || (Number.isInteger(color) && color >= 0 && color < 360)) && { color }),
  }
  return saveAccount({ ...account, ...changes })
}

/** Removes the account and its secret, and what every module keeps by its ID: nothing can look it up or undo it later. */
export function removeAccount(id) {
  writeData('accounts.json', listAccounts().filter((a) => a.id !== id))
  removeSecret(id)
  forgetKept(id)
}

