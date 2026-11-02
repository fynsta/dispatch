// What more than one route file uses, and index.js too: accounts as the UI sees them, refusals, drafts saved to Drafts.
import { getAccount, listAccounts } from '../accounts/accounts.ts'
import { pgpInfo, smimeInfo } from '../trust/own-keys.ts'
import * as cache from '../mail/cache.ts'
import * as log from '../log.ts'
import * as mail from '../mail/mail.ts'
import * as outbox from '../mail/outbox.ts'
import * as smtp from '../mail/send.ts'
import { restOf, sourceOf } from '../mail/sources.ts'
import * as sync from '../mail/sync.ts'
import { t } from '../words.ts'

export type Draft = import('../api/compose.js').Draft
export type Saved = import('../api/compose.js').Saved
export type MailAccount = import('../mail/imap.ts').MailAccount
type MailItem = import('../api/mail.js').Item
type SavedSearch = import('../api/settings.js').SavedSearch

/**
 * What index.js hands each area's routes; what of it reaches the windows is checked against events.d.ts and server/api/.
 */
export type Context = {
  broadcast: import('../events.js').Broadcast
  tell: import('../events.js').Tell
  unreadCounts: () => Promise<import('../api/desktop.js').Unread>
  /** The last count, which the server makes again as anything changes it; counted only where none was yet. */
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

/**
 * Writes the lines a route answers as they come, a line of JSON each, of the type its route in server/api/ says; none
 * once the answer has ended, as when the window went.
 */
export const linesOf = <L>(res: import('../api/routes.js').Res<unknown, L>): (line: L) => void => (line) => void (!res.writableEnded && res.write(`${JSON.stringify(line)}\n`))

/**
 * Marks an answer that carries someone else's bytes (a sender's file, a site's icon), served from Dispatch's own address,
 * as nothing but the type it is sent as: never read as another, and never run as a page that could call the API.
 */
export const inert = <R extends { [more: string]: any }>(res: R): R => (res.set({ 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" }), res)

let written = { at: 0, addresses: (new Set() as Set<string>) }

/** Whom the user has written to, from the Sent folders of every account in the copy, worked out again after a sync changed it. */
export function writtenTo() {
  if (!cache.isOpen()) return new Set<string>()
  if (written.at) return written.addresses
  const places = listAccounts().flatMap((a: MailAccount) => (cache.folderList(a.id) ?? []).filter((f) => f.role === 'sent').map((f) => ({ account: a.id, path: f.path })))
  written = { at: Date.now(), addresses: cache.recipients(places) }
  return written.addresses
}

/** Has `writtenTo` work it out again the next time, after a sync that may have brought mail the user sent. */
export const writtenChanged = () => {
  written.at = 0
}

/** The refusal for a request whose body is not what the app sends: a 400, in place of a TypeError's 500. */
export const misfit = () => Object.assign(new Error(t('That isn’t something Dispatch can use.')), { status: 400 })

/** A job's time, which must be one Date can read, or it would never come due. */
export const isTime = (at: unknown) => typeof at === 'string' && !Number.isNaN(Date.parse(at))

/**
 * Saves a draft in its account's Drafts folder, in place of the version saved before (`saved`), and says where it is now.
 * A draft moved to another account by its From line leaves the old account's Drafts once it is safe in the new one's.
 */
export async function saveToDrafts({ saved, kept, ...draft }: Draft): Promise<Saved> {
  const account = getAccount(draft.accountId)
  // Each version with the same Message-ID, by which the save finds the copies of earlier ones the server took unbeknown.
  const messageId = kept ? `<draft.${String(kept).replace(/[^\w.-]/g, '')}@${account.email.split('@')[1]}>` : undefined
  const raw = await smtp.compose(account, { ...draft, ...(messageId && { messageId }) }, { forDrafts: true })
  const location = await mail.saveDraft(account, raw, saved?.accountId === account.id ? saved : null)
  if (saved && saved.accountId !== account.id) await outbox.discard(getAccount(saved.accountId), saved).catch(couldNotDiscard(saved))
  // The copy of Drafts has it already (mail.saveDraft); the sync brings its text.
  sync.soon(account, location.folder)
  return { accountId: account.id, ...location }
}

// The saves of each draft, by the ID it is kept by, one after another: each goes in place of the copy the one before made,
// though the composer that asked for it, or the window it was in, may have closed before hearing where that copy is.
const drafting: Map<string, Promise<Saved | null>> = new Map() // kept ID → the newest save, resolving to where its copy is, or to nothing when it failed

/**
 * Saves `draft` to Drafts once the saves of it before have gone, in place of the newest copy they made.
 */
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

/**
 * Where the newest copy of a draft is, once the saves of it under way have gone: `saved`, unless one made another.
 */
export async function newestCopy(id: string | undefined, saved: Saved | null | undefined) {
  const newest = id && (await drafting.get(id))
  if (id) drafting.delete(id)
  return newest ?? saved ?? null
}

/** Logs a saved draft that could not be deleted, which leaves a stale copy in Drafts. */
export const couldNotDiscard = (saved: Saved) => (error: unknown) => log.warn('drafts: could not delete the saved draft', { account: saved.accountId, folder: saved.folder, error })

/** An account as the UI sees it, without its servers. */
// `calendar` is the address of the account's calendars, once they are shown; `tasks`, there once a Google or Microsoft
// account's tasks are.
// With the addresses its S/MIME certificate and its PGP key are for, and whether they sign new mail, which the composer
// starts from.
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

/** Conversations, { items, ids, threadId } each, with the messages the list had not loaded, from the folder of their first item. */
export const withRest = (threads: import('../api/mail.js').Conversation[]) => Promise.all(threads.map(async (t) => ({ ...t, items: [...t.items, ...(await restOf([t], () => [t.items[0].folder]))] })))

/**
 * Runs `work` once per source and folder for the messages `items` names, and returns what each run returned.
 */
export async function byFolder<I extends { accountId: string; folder: string }, R>(items: I[], work: (source: ReturnType<typeof sourceOf>, folder: string, items: I[]) => Promise<R>) {
  const results: R[] = []
  for (const group of Map.groupBy(items, (item) => `${item.accountId}\n${item.folder}`).values()) {
    results.push(await work(sourceOf(group[0].accountId), group[0].folder, group))
  }
  return results
}
