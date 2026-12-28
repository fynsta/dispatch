import { randomUUID } from 'node:crypto'
import { getAccount } from '../accounts/accounts.ts'
import * as cacheSources from './cacheSources.ts'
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
import type { Draft, Saved, Sent } from '../api/compose.ts'
import type { CalendarAccount } from '../calendar/caldav.ts'
import type { MailAccount } from './imap.ts'
import type { Went } from './send.ts'
import type { Mail } from '../calendar/davWriting.ts'
import * as drafts from './drafts.ts'
import { addressedAs } from './identities.ts'
import { readMessage } from './reading.ts'
import { askedBy, receiptFor, saveReceipt } from './receipts.ts'
import { refusal } from '../refusal.ts'

async function saveToDrafts({ saved, kept: keptAs, ...draft }: Draft): Promise<Saved> {
  const account = getAccount(draft.accountId)
  const messageId = keptAs ? messageIdFor(account.email, `draft.${String(keptAs).replace(/[^\w.-]/g, '')}`) : undefined
  const raw = await smtp.compose(account, { ...draft, ...(messageId && { messageId }) }, { forDrafts: true })
  const location = await drafts.saveDraft(account, raw, saved?.accountId === account.id ? saved : null)
  if (saved && saved.accountId !== account.id) await outbox.discard(getAccount(saved.accountId), saved).catch(couldNotDiscard(saved))
  sync.soon(account, location.folder)
  return { accountId: account.id, ...location }
}

const drafting: Map<string, Promise<Saved | null>> = new Map()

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

export async function newestCopy(id: string | undefined, saved: Saved | null | undefined) {
  const newest = id && (await drafting.get(id))
  if (id) drafting.delete(id)
  return newest ?? saved ?? null
}

const couldNotDiscard = (saved: Saved) => (error: unknown) => log.warn('drafts: could not delete the saved draft', { account: saved.accountId, folder: saved.folder, error })

export async function discardCopies(keptAs: string | undefined, saved: Saved | null | undefined) {
  if (keptAs) kept.forget(keptAs)
  const copy = await newestCopy(keptAs, saved)
  if (copy) await outbox.discard(getAccount(copy.accountId), copy).catch(couldNotDiscard(copy))
}

export async function answerReceipt(account: MailAccount, { folder, uid }: { folder: string; uid: number | string }, { send, automatically }: { send: boolean; automatically: boolean }) {
  const parsed = await readMessage(account, folder, uid)
  const asked = askedBy(parsed)
  if (!asked) throw refusal(400, t('This message asks for no read receipt.'))
  if (send) {
    const from = await addressedAs(account, [parsed.to, parsed.cc].flat().flatMap((a) => a?.value ?? []))
    // Not saved to Sent, like other mail apps; Gmail and Microsoft save it there themselves.
    await smtp.deliver(account, await receiptFor(parsed, from, { automatically }), { from: from.address, recipients: [asked.address], inReplyTo: parsed.messageId, toSent: false })
  }
  if (parsed.messageId) saveReceipt(parsed.messageId, send ? 'sent' : 'refused')
  await outbox.flag(account, folder, [Number(uid)], '$MDNSent', true).catch((error) => log.warn('receipt: not marked $MDNSent', { account: account.id, error }))
  log.info(send ? 'receipt: sent' : 'receipt: refused', { account: account.id, automatically })
}

type Deleted = { accountId: string; raw: Buffer | null; queued: string | null }

const deletedDrafts: Map<string, Set<Deleted>> = new Map()
outbox.onDiscarded((id, raw) => {
  for (const deleted of deletedDrafts.values()) for (const draft of deleted) if (draft.queued === id) draft.raw = raw
})

export async function deleteDrafts(items: { accountId: string; folder: string; uid: number }[]) {
  const deleted: Set<Deleted> = new Set()
  for (const item of items) {
    const account = getAccount(item.accountId)
    // Keep the raw bytes: a draft from another app may be 8-bit text in its own charset, which a string would alter.
    const raw = cacheSources.keptSource(account.id, item.folder, Number(item.uid))
    const queued = await outbox.discard(account, item, { read: !raw })
    if (raw || queued) deleted.add({ accountId: account.id, raw, queued })
  }
  if (!deleted.size) return null
  const undo = randomUUID()
  deletedDrafts.set(undo, deleted)
  if (deletedDrafts.size > 20) deletedDrafts.delete(deletedDrafts.keys().next().value as string)
  return undo
}

export async function undeleteDrafts(undo: string) {
  const deleted = deletedDrafts.get(undo)
  if (!deleted?.size) return null
  const restored: Saved[] = []
  let failure: unknown = null
  for (const draft of [...deleted]) {
    if (await deletionCalledOff(draft)) deleted.delete(draft)
    else if (!draft.raw) failure ??= refusal(404, t('That can’t be undone.'))
    else if (deleted.delete(draft)) {
      try {
        const account = getAccount(draft.accountId)
        const at = await drafts.saveDraft(account, draft.raw, null)
        sync.soon(account, at.folder)
        restored.push({ accountId: account.id, ...at })
      } catch (error) {
        failure = error
        deleted.add(draft)
      }
    }
  }
  return { restored, failure }
}

async function deletionCalledOff({ accountId, raw, queued }: Deleted) {
  if (!queued) return false
  if (outbox.cancel(queued)) return true
  if (raw) return false
  await outbox.ready(accountId).catch(() => {})
  return Boolean(outbox.cancel(queued))
}

export async function sendNow({ accountId, saved, kept: keptAs, remind, ...draft }: Draft): Promise<Sent> {
  const account = getAccount(accountId)
  const later = async () => {
    schedule.sendLater({ accountId, ...draft, ...(remind && { remind }) }, new Date().toISOString(), { soon: true })
    await discardCopies(keptAs, saved)
    return { queued: true }
  }
  if (reach.isDown(account.id)) return later()
  let went: Went
  try {
    went = await smtp.send(account, draft)
  } catch (error) {
    const failure = failureOf(error)
    if (failure === 'mayHaveGone') throw new Error(t('It may not have been sent: the connection broke ({error}). Check Sent before sending it again.', { error: reason(error) }), { cause: error })
    if (failure === 'later') return later()
    throw error
  }
  const { messageId, unsaved } = went
  await afterSent(account, { accountId, ...draft, remind }, messageId)
  await discardCopies(keptAs, saved)
  return { messageId, ...(unsaved && { warning: sentNotice(draft, unsaved) }) }
}

export async function mailGuests(account: CalendarAccount, guestMail: Mail[] = []) {
  if (!account) return
  for (const { method, ics, to, summary, from } of guestMail) {
    const { unsaved } = await smtp.send(account as unknown as MailAccount, imip({ method, ics, to, summary, name: account.name || account.email, from }))
    if (unsaved?.refused) log.warn('calendars: mailed guests, but the server refused some', { account: account.id, refused: unsaved.refused.length, error: unsaved })
    else if (unsaved) log.warn('calendars: mailed guests, but could not save to Sent', { account: account.id, error: unsaved })
    log.info('calendars: mailed guests', { account: account.id, method, guests: to.length })
  }
}
