import { getAccount } from '../accounts/accounts.ts'
import { imip } from '../calendar/invite.ts'
import { messageIdFor } from '../text/addresses.ts'
import * as kept from './kept.ts'
import * as log from '../log.ts'
import * as outbox from './outbox.ts'
import * as reach from '../net/reach.ts'
import * as schedule from './schedule.ts'
import * as smtp from './send.ts'
import { afterSent, failureOf, reason, sentNotice } from './sending.ts'
import * as sync from './sync.ts'
import { t } from '../text/words.ts'
import type { Draft, Saved, Sent } from '../api/compose.js'
import type { CalendarAccount } from '../calendar/caldav.ts'
import type { MailAccount } from './imap.ts'
import type { Refused } from './send.ts'
import type { Mail } from '../calendar/davWriting.ts'
import * as drafts from './drafts.ts'

/*
 * Mail on its way out: a draft saved to Drafts, one save after another, and sent now, after which its saved copy goes;
 * and the mail a calendar change sends its guests.
 */

/**
 * Saves a draft in its account's Drafts folder, replacing the previously saved version (`saved`), and returns where it
 * now is. A draft moved to another account via its From line is removed from the old account's Drafts once safely in
 * the new one's.
 */
async function saveToDrafts({ saved, kept: keptAs, ...draft }: Draft): Promise<Saved> {
  const account = getAccount(draft.accountId)
  // Every version carries the same Message-ID, so a save can find copies of earlier versions the server stored unnoticed.
  const messageId = keptAs ? messageIdFor(account.email, `draft.${String(keptAs).replace(/[^\w.-]/g, '')}`) : undefined
  const raw = await smtp.compose(account, { ...draft, ...(messageId && { messageId }) }, { forDrafts: true })
  const location = await drafts.saveDraft(account, raw, saved?.accountId === account.id ? saved : null)
  if (saved && saved.accountId !== account.id) await outbox.discard(getAccount(saved.accountId), saved).catch(couldNotDiscard(saved))
  // mail.saveDraft already put it in the Drafts copy; the sync brings in its text.
  sync.soon(account, location.folder)
  return { accountId: account.id, ...location }
}

// Saves of one draft (by its kept ID) run one after another, each replacing the copy the previous one made, even if the
// composer or window that requested it closed before learning where that copy is.
const drafting: Map<string, Promise<Saved | null>> = new Map() // kept ID → the newest save, resolving to its copy's location, or null if it failed

/** Saves `draft` to Drafts after earlier saves of it finish, replacing the newest copy they made. */
export function saveDraft(draft: Draft) {
  const id = draft.kept
  if (!id) return saveToDrafts(draft)
  const before = drafting.get(id)
  const save = (before ?? Promise.resolve(null)).then((newest) => saveToDrafts({ ...draft, saved: newest ?? draft.saved }))
  drafting.set(
    id,
    save.catch(() => before ?? null),
  )
  return save
}

/** Where the draft's newest copy is once its pending saves finish: `saved`, unless a pending save made a newer one. */
export async function newestCopy(id: string | undefined, saved: Saved | null | undefined) {
  const newest = id && (await drafting.get(id))
  if (id) drafting.delete(id)
  return newest ?? saved ?? null
}

/** Logs a saved draft that could not be deleted, leaving a stale copy in Drafts. */
export const couldNotDiscard = (saved: Saved) => (error: unknown) => log.warn('drafts: could not delete the saved draft', { account: saved.accountId, folder: saved.folder, error })

/** Deletes the copy a draft was saved as in Drafts, and the one kept on this Mac, once it went or waits to go. */
export async function discardCopies(keptAs: string | undefined, saved: Saved | null | undefined) {
  if (keptAs) kept.forget(keptAs)
  const copy = await newestCopy(keptAs, saved)
  if (copy) await outbox.discard(getAccount(copy.accountId), copy).catch(couldNotDiscard(copy))
}

/** Sends a message now, like /api/send; if its server is unreachable, it waits with the scheduled mail until it is not. */
export async function sendNow({ accountId, saved, kept: keptAs, remind, ...draft }: Draft): Promise<Sent> {
  const account = getAccount(accountId)
  const later = async () => {
    schedule.sendLater({ accountId, ...draft, ...(remind && { remind }) }, new Date().toISOString(), { soon: true })
    await discardCopies(keptAs, saved)
    return { queued: true }
  }
  if (reach.isDown(account.id)) return later()
  // The Message-ID is chosen here so replies can be matched to a message with a reminder, and so the open conversation
  // can recognise its copy in Sent as the former draft.
  const messageId = messageIdFor(account.email)
  let unsaved: Refused | void
  try {
    unsaved = await smtp.send(account, { ...draft, messageId })
  } catch (error) {
    const failure = failureOf(error)
    // The server may have taken it before the connection broke: it must not go again.
    if (failure === 'mayHaveGone') throw new Error(t('It may or may not have been sent: the connection broke while it was ({error}). Look in Sent before sending it again.', { error: reason(error) }), { cause: error })
    if (failure === 'unreachable') return later()
    throw error
  }
  await afterSent(account, { accountId, ...draft, remind }, messageId)
  await discardCopies(keptAs, saved)
  return { messageId, ...(unsaved && { warning: sentNotice(draft, unsaved) }) }
}

/** Sends the iMIP mail a calendar change needs (calendar/writing.ts): invitations, cancellations or replies, from the calendar's account. */
export async function mailGuests(account: CalendarAccount, guestMail: Mail[] = []) {
  if (!account) return
  for (const { method, ics, to, summary, from } of guestMail) {
    const unsaved = await smtp.send(account as unknown as MailAccount, imip({ method, ics, to, summary, name: account.name || account.email, from }))
    if (unsaved?.refused) log.warn('calendars: mailed guests, but the server refused some', { account: account.id, refused: unsaved.refused.length, error: unsaved })
    else if (unsaved) log.warn('calendars: mailed guests, but could not save to Sent', { account: account.id, error: unsaved })
    log.info('calendars: mailed guests', { account: account.id, method, guests: to.length })
  }
}
