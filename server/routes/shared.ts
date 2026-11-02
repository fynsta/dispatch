// Helpers shared by several route files and index.ts: accounts as the UI sees them, refusals, draft saving.
import { getAccount, listAccounts } from '../accounts/accounts.ts'
import { pgpInfo, smimeInfo } from '../trust/own-keys.ts'
import { messageIdFor } from '../mail/addresses.ts'
import * as cache from '../mail/cache.ts'
import * as log from '../log.ts'
import * as mail from '../mail/mail.ts'
import * as outbox from '../mail/outbox.ts'
import * as smtp from '../mail/send.ts'
import { attachmentName, restOf, sourceOf } from '../mail/sources.ts'
import * as sync from '../mail/sync.ts'
import { refusal } from '../refusal.ts'
import { t } from '../words.ts'

export type Draft = import('../api/compose.js').Draft
export type Saved = import('../api/compose.js').Saved
export type MailAccount = import('../mail/imap.ts').MailAccount
type MailItem = import('../api/mail.js').Item
type SavedSearch = import('../api/settings.js').SavedSearch

/** What index.ts passes to each area's routes; what reaches the windows is checked against events.d.ts and server/api/. */
export type Context = {
  broadcast: import('../events.js').Broadcast
  tell: import('../events.js').Tell
  unreadCounts: () => Promise<import('../api/desktop.js').Unread>
  /** The previous count (the server recounts whenever something changes it); counts only if there is none yet. */
  lastUnread: () => Promise<import('../api/desktop.js').Unread>
  desktop: import('../api/desktop.js').Abilities | undefined
  handed: Map<string, { accountId: string; folder: string; uid: number }[]>
  page: (body: { html?: unknown; allowed?: unknown }) => [html: string, allowed: string[]]
  forgetAccount: (id: string) => Promise<unknown>
  calendarOn: () => boolean
  tasksOn: () => boolean
  remindersShown: () => boolean
  fetchCalendars: () => unknown
  fetchFeeds: () => unknown
  fetchReputation: () => unknown
  fetchTasks: () => unknown
  held: import('../events.js').ServerEvent[]
  host: string
  listening: () => number | undefined
  move: (items: MailItem[], to: import('../api/mail.js').MoveTo) => Promise<import('../api/mail.js').Moved[]>
  openExternal?: (url: string) => unknown
  sendNow: (draft: Draft) => Promise<import('../api/compose.js').Sent>
  showCalendars: (account: MailAccount, url?: string, options?: { quietly?: boolean }) => Promise<MailAccount>
  showTasks: (account: MailAccount, options?: { quietly?: boolean }) => Promise<MailAccount>
  speak: (chosen: string | undefined) => unknown
  synced: Set<string>
  tried: Set<string>
  watchAll: () => void
  withSplitMail: (searches?: SavedSearch[]) => Promise<SavedSearch[]>
  withTaskMail: (query: string) => Promise<string>
  withdrawRead: (items?: import('../notified.ts').Named[]) => void
}

/** Returns a writer that streams one JSON line per call, typed by the route's definition in server/api/; it writes nothing once the response has ended (e.g. the window went). */
export const linesOf = <L>(res: import('../api/routes.js').Res<unknown, L>): (line: L) => void => (line) => void (!res.writableEnded && res.write(`${JSON.stringify(line)}\n`))

/**
 * Hardens a response carrying someone else's bytes (a sender's file, a site's icon) served from Dispatch's own origin:
 * nosniff and a sandboxing CSP, so it is never read as another type or run as a page that could call the API.
 */
export const inert = <R extends { [more: string]: any }>(res: R): R => (res.set({ 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" }), res)

let written = { at: 0, addresses: (new Set() as Set<string>) }

/** The addresses the user has written to, taken from every account's Sent folders in the copy; recomputed after a sync changes them. */
export function writtenTo() {
  if (!cache.isOpen()) return new Set<string>()
  if (written.at) return written.addresses
  const places = listAccounts().flatMap((account: MailAccount) => (cache.folderList(account.id) ?? []).filter((folder) => folder.role === 'sent').map((folder) => ({ account: account.id, path: folder.path })))
  written = { at: Date.now(), addresses: cache.recipients(places) }
  return written.addresses
}

/** Makes `writtenTo` recompute on its next call, after a sync that may have brought in mail the user sent. */
export const writtenChanged = () => {
  written.at = 0
}

/** The refusal for a request whose body isn't what the app sends: a 400 instead of a TypeError's 500. */
export const misfit = () => refusal(400, t('That isn’t something Dispatch can use.'))

/** What `work` answers; anything it throws is refused with `status`, keeping its message. */
export async function failsWith<T>(status: number, work: () => Promise<T>) {
  try {
    return await work()
  } catch (error) {
    throw refusal(status, (error as Error).message)
  }
}

type Abilities = import('../api/desktop.js').Abilities

/** The desktop app, when it has `ability`; otherwise refuses with a 404 saying `message` (e.g. in the server of its own). */
export function needsApp<K extends keyof Abilities>(desktop: Abilities | undefined, ability: K, message: string) {
  if (!desktop?.[ability]) throw refusal(404, message)
  return desktop as Abilities & { [P in K]-?: NonNullable<Abilities[P]> }
}

/** A message's attachment by its index, with the file name it saves under; refuses with a 404 when there is none. */
export async function attachmentAt({ account, folder, uid, index }: { account: string; folder: string; uid: number | string; index: number | string }) {
  const attachment = (await mail.message(getAccount(account), folder, uid)).attachments[Number(index)]
  if (!attachment) throw refusal(404, t('No such attachment.'))
  return { attachment, name: attachmentName(attachment, Number(index)) }
}

/** Whether `at` is a time Date can parse; an unparseable job time would never come due. */
export const isTime = (at: unknown) => typeof at === 'string' && !Number.isNaN(Date.parse(at))

/**
 * Saves a draft in its account's Drafts folder, replacing the previously saved version (`saved`), and returns where it
 * now is. A draft moved to another account via its From line is removed from the old account's Drafts once safely in
 * the new one's.
 */
export async function saveToDrafts({ saved, kept, ...draft }: Draft): Promise<Saved> {
  const account = getAccount(draft.accountId)
  // Every version carries the same Message-ID, so a save can find copies of earlier versions the server stored unnoticed.
  const messageId = kept ? messageIdFor(account.email, `draft.${String(kept).replace(/[^\w.-]/g, '')}`) : undefined
  const raw = await smtp.compose(account, { ...draft, ...(messageId && { messageId }) }, { forDrafts: true })
  const location = await mail.saveDraft(account, raw, saved?.accountId === account.id ? saved : null)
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

/** An account as the UI sees it, without its servers. */
// `calendar` is the account's calendar address once calendars are shown; `tasks` is present once a Google or Microsoft
// account's tasks are shown. `smime` and `pgp` carry the addresses their certificate or key is for and whether they sign
// new mail, which the composer starts from.
export const shown = ({ id, kind, via, sendRefused, sendsOnBehalf, name, email, label, color, calendar, tasks }: Omit<MailAccount, 'calendar'> & { calendar?: unknown }) => {
  const [smime, pgp] = [smimeInfo(id), pgpInfo(id)]
  const home = (calendar as { url: string } | null | undefined)?.url ?? null
  return {
    id,
    kind,
    ...(via && { via }),
    ...(sendRefused && { sendRefused }),
    ...(sendsOnBehalf && { sendsOnBehalf }),
    name,
    email,
    label,
    color,
    calendar: home,
    ...(tasks && { tasks: true }),
    smime: smime && { addresses: smime.addresses, sign: smime.sign },
    pgp: pgp && { addresses: pgp.addresses, sign: pgp.sign },
  }
}

export const servers = (account: Pick<MailAccount, 'kind' | 'imap' | 'smtp'> & { id?: string }) => ({ account: account.id, kind: account.kind, imap: `${account.imap?.host}:${account.imap?.port}`, smtp: `${account.smtp?.host}:${account.smtp?.port}` })

/** Adds to each conversation ({ items, ids, threadId }) the messages the list hadn't loaded, looked up in the folder of its first item. */
export const withRest = (threads: import('../api/mail.js').Conversation[]) => Promise.all(threads.map(async (thread) => ({ ...thread, items: [...thread.items, ...(await restOf([thread], () => [thread.items[0].folder]))] })))

/** Runs `work` once per source and folder for the given `items` and returns each run's result. */
export async function byFolder<I extends { accountId: string; folder: string }, R>(items: I[], work: (source: ReturnType<typeof sourceOf>, folder: string, items: I[]) => Promise<R>) {
  const results: R[] = []
  for (const group of Map.groupBy(items, (item) => `${item.accountId}\n${item.folder}`).values()) {
    results.push(await work(sourceOf(group[0].accountId), group[0].folder, group))
  }
  return results
}
