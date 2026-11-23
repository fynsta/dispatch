import { findAccount, getAccount, saveAccount } from './accounts/accounts.ts'
import * as addressBooks from './contacts/addressbooks.ts'
import * as caldav from './calendar/caldav.ts'
import * as calendars from './calendar/calendars.ts'
import * as gcal from './calendar/gcal.ts'
import * as mscal from './calendar/mscal.ts'
import { onSignedInAgain } from './forget.ts'
import * as log from './log.ts'
import { hookable } from './hookable.ts'
import { refusal } from './refusal.ts'
import { calendarOn, peopleOn, tasksOn } from './settings.ts'
import * as gtasks from './tasks/gtasks.ts'
import * as mstodo from './tasks/mstodo.ts'
import { t } from './text/words.ts'
import type { Broadcast } from './events.js'
import type { MailAccount } from './mail/imap.ts'
import * as syncing from './tasks/syncing.ts'
import * as db from './tasks/db.ts'

/*
 * What an account allows besides its mail, shown once allowed: its calendars, a Google or Microsoft account's tasks, an
 * IMAP account's contacts from its host's CardDAV server. The windows are told through `changed`, which startServer sets
 * with `onShown`.
 */

const shown = hookable<{ changed: Broadcast }>({ changed: () => {} })
const hooks = shown.hooks
export const onShown = shown.onWrite

/**
 * Shows an account's calendars: from the provider for Google and Microsoft (once allowed), from the host's CalDAV
 * server at `url` (or its usual location) for IMAP. With `quietly`, does nothing if the setting was changed while it asked.
 */
export async function showCalendars(account: MailAccount, url?: string, { quietly = false } = {}) {
  const home = account.kind === 'google' ? await gcal.checkAccess(account) : account.kind === 'microsoft' ? await mscal.checkAccess(account) : await caldav.find(account, url)
  const current = getAccount(account.id)
  if (quietly && current.calendar !== undefined) return current
  const saved = saveAccount({ ...current, calendar: { url: home } })
  log.info('calendars: shown for an account', { account: account.id })
  await calendars.refreshNow(account.id, { list: true })
  hooks.changed({ type: 'calendar' })
  // The same CalDAV server may hold the account's tasks.
  if (tasksOn()) await syncing.refreshNow(account.id).then((changed) => changed && hooks.changed({ type: 'tasks' }))
  return saved
}

/**
 * Shows a Google or Microsoft account's tasks once allowed; an IMAP account's come with its calendars. With `quietly`,
 * does nothing if the setting was changed while it asked.
 */
export async function showTasks(account: MailAccount, { quietly = false } = {}) {
  if (account.via) throw refusal(400, t('A shared mailbox has no tasks of its own in Dispatch.'))
  if (account.kind === 'google') await gtasks.checkAccess(account)
  else if (account.kind === 'microsoft') await mstodo.checkAccess(account)
  else throw refusal(400, t('An IMAP account’s tasks show with its calendars.'))
  const current = getAccount(account.id)
  if (quietly && current.tasks !== undefined) return current
  const saved = saveAccount({ ...current, tasks: true })
  log.info('tasks: shown for an account', { account: account.id })
  await syncing.refreshNow(account.id)
  hooks.changed({ type: 'tasks' })
  return saved
}

/** Stops showing an account's calendars, and the tasks an IMAP account's come with, and forgets their copies. */
export function hideCalendars(id: string) {
  const { calendar: _, ...account } = getAccount(id)
  calendars.forget(id)
  db.forget(id)
  const saved = saveAccount({ ...account, calendar: null })
  hooks.changed({ type: 'calendar' })
  hooks.changed({ type: 'tasks' })
  return saved
}

/** Stops showing a Google or Microsoft account's tasks, and forgets their copy. */
export function hideTasks(id: string) {
  const { tasks: _, ...account } = getAccount(id)
  db.forget(id)
  const saved = saveAccount({ ...account, tasks: false })
  hooks.changed({ type: 'tasks' })
  return saved
}

/** Reads an IMAP account's contacts from its host's CardDAV server with the account's login; Google's and Outlook's come with the account (saved.ts). */
async function readContacts(account: MailAccount) {
  if (addressBooks.list().some((book) => book.account === account.id)) return
  await addressBooks.add({ kind: 'carddav', account: account.id })
  log.info('address books: read an account’s contacts', { account: account.id })
  hooks.changed({ type: 'address-books' })
}

// Accounts shown what they allow since Dispatch started; one signed in again may allow more.
const tried: Set<string> = new Set()
onSignedInAgain((accountId) => tried.delete(accountId))

/**
 * Once per run, shows what an account allows besides mail. Skipped when already shown or stopped (`calendar` or
 * `contacts` null, `tasks` false). An IMAP account whose host has none isn't tried again; Google and Microsoft accounts
 * are tried again at the next start or sign-in because they may have allowed it since.
 */
export function showWhatIsAllowed(account: MailAccount) {
  if (tried.has(account.id)) return
  tried.add(account.id)
  const leaveBe = (field: 'calendar' | 'tasks' | 'contacts', none: null | false) => (error: unknown) => {
    const current = findAccount(account.id)
    if (account.kind === 'password' && current && current[field] === undefined) saveAccount({ ...current, [field]: none })
    log.info(`${field}: not shown on its own`, { account: account.id, error })
  }
  if (account.calendar === undefined && calendarOn()) showCalendars(account, undefined, { quietly: true }).catch(leaveBe('calendar', null))
  if (account.tasks === undefined && account.kind !== 'password' && tasksOn()) showTasks(account, { quietly: true }).catch(leaveBe('tasks', false))
  if (account.contacts === undefined && account.kind === 'password' && peopleOn()) readContacts(account).catch(leaveBe('contacts', null))
}
