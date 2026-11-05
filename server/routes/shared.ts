// Helpers shared by several route files and index.ts: accounts as the UI sees them, refusals, streamed answers.
import { getAccount } from '../accounts/accounts.ts'
import { pgpInfo, smimeInfo } from '../trust/own-keys.ts'
import * as mail from '../mail/mail.ts'
import { attachmentName, restOf, sourceOf } from '../mail/sources.ts'
import { refusal } from '../refusal.ts'
import { t } from '../words.ts'
import type { MailAccount } from '../mail/imap.ts'
import type { Conversation } from '../api/mail.js'
import type { SavedSearch } from '../api/settings.js'
import type { Broadcast, ServerEvent, Tell } from '../events.js'
import type { Abilities, Unread } from '../api/desktop.js'
import type { Named } from '../notified.ts'
import type { Res } from '../api/routes.js'

/** What index.ts passes to each area's routes; what reaches the windows is checked against events.d.ts and server/api/. */
export type Context = {
  broadcast: Broadcast
  tell: Tell
  unreadCounts: () => Promise<Unread>
  /** The previous count (the server recounts whenever something changes it); counts only if there is none yet. */
  lastUnread: () => Promise<Unread>
  recount: () => void
  desktop: Abilities | undefined
  handed: Map<string, { accountId: string; folder: string; uid: number }[]>
  page: (body: { html?: unknown; allowed?: unknown }) => [html: string, allowed: string[]]
  remindersShown: () => boolean
  fetchCalendars: () => unknown
  fetchFeeds: () => unknown
  fetchReputation: () => unknown
  fetchTasks: () => unknown
  held: ServerEvent[]
  host: string
  listening: () => number | undefined
  openExternal?: (url: string) => unknown
  speak: (chosen: string | undefined) => unknown
  watchAll: () => void
  withSplitMail: (searches?: SavedSearch[]) => Promise<SavedSearch[]>
  withTaskMail: (query: string) => Promise<string>
  withdrawRead: (items?: Named[]) => void
}

/** Returns a writer that streams one JSON line per call, typed by the route's definition in server/api/; it writes nothing once the response has ended (e.g. the window went). */
export const linesOf = <L>(res: Res<unknown, L>): (line: L) => void => (line) => void (!res.writableEnded && res.write(`${JSON.stringify(line)}\n`))

/**
 * Hardens a response carrying someone else's bytes (a sender's file, a site's icon) served from Dispatch's own origin:
 * nosniff and a sandboxing CSP, so it is never read as another type or run as a page that could call the API.
 */
export const inert = <R extends { [more: string]: any }>(res: R): R => (res.set({ 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" }), res)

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
export const withRest = (threads: Conversation[]) => Promise.all(threads.map(async (thread) => ({ ...thread, items: [...thread.items, ...(await restOf([thread], () => [thread.items[0].folder]))] })))

/** Runs `work` once per source and folder for the given `items` and returns each run's result. */
export async function byFolder<I extends { accountId: string; folder: string }, R>(items: I[], work: (source: ReturnType<typeof sourceOf>, folder: string, items: I[]) => Promise<R>) {
  const results: R[] = []
  for (const group of Map.groupBy(items, (item) => `${item.accountId}\n${item.folder}`).values()) {
    results.push(await work(sourceOf(group[0].accountId), group[0].folder, group))
  }
  return results
}
