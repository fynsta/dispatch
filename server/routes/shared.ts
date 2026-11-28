import { getAccount, listAccounts } from '../accounts/accounts.ts'
import * as identities from '../mail/identities.ts'
import { pgpInfo, smimeInfo } from '../trust/own-keys.ts'
import { restOf, sourceOf } from '../mail/sources.ts'
import { attachmentName, readMessage } from '../mail/reading.ts'
import { refusal } from '../refusal.ts'
import * as log from '../log.ts'
import { t } from '../text/words.ts'
import { isTime } from '../text/dates.ts'
import type { MailAccount } from '../mail/imap.ts'
import type { Conversation } from '../api/mail.js'
import type { SavedSearch, Settings } from '../api/settings.js'
import type { Broadcast, Tell } from '../events.js'
import type { Abilities, Unread } from '../api/desktop.js'
import type { Named } from '../system/notified.ts'
import type { Res } from '../api/routes.js'
import type { Identity } from '../api/accounts.js'

export const identitiesByAccount = async (): Promise<Record<string, Identity[]>> =>
  Object.fromEntries(await Promise.all(listAccounts().map(async (account) => [account.id, await identities.identities(account)])))

export type Context = {
  broadcast: Broadcast
  tell: Tell
  unreadCounts: () => Promise<Unread>
  lastUnread: () => Promise<Unread>
  restart: (changes: Partial<Settings>) => void
  desktop: Abilities | undefined
  listening: () => number | undefined
  openExternal?: (url: string) => unknown
  watchAll: () => void
  withSplitMail: (searches?: SavedSearch[]) => Promise<SavedSearch[]>
  withTaskMail: (query: string) => Promise<string>
  withdrawRead: (items?: Named[]) => void
  calendarNews: () => unknown
}

export const linesOf = <L>(res: Res<unknown, L>): (line: L) => void => (line) => void (!res.writableEnded && res.write(`${JSON.stringify(line)}\n`))

export async function streamed<L>(res: Res<unknown, L>, failed: string, work: (say: (line: L) => void, signal: AbortSignal) => Promise<unknown>) {
  const stop = new AbortController()
  res.on('close', () => stop.abort())
  res.type('application/x-ndjson')
  const say = linesOf(res)
  try {
    await work(say, stop.signal)
  } catch (error) {
    if (!stop.signal.aborted) {
      const { message, download } = error as Error & { download?: string }
      log.warn(failed, { error })
      say({ error: message, ...(download && { download }) } as L)
    }
  }
  res.end()
}

export const inert = <R extends { [more: string]: any }>(res: R): R => (res.set({ 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" }), res)

export const misfit = () => refusal(400, t('That isn’t something Dispatch can use.'))

export function needsTime(...values: unknown[]) {
  if (!values.every(isTime)) throw refusal(400, t('That is not a time.'))
}

export async function failsWith<T>(status: number, work: () => Promise<T>) {
  try {
    return await work()
  } catch (error) {
    throw refusal(status, (error as Error).message)
  }
}

export function needsApp<K extends keyof Abilities>(desktop: Abilities | undefined, ability: K, message: string) {
  if (!desktop?.[ability]) throw refusal(404, message)
  return desktop as Abilities & { [P in K]-?: NonNullable<Abilities[P]> }
}

export async function attachmentAt({ account, folder, uid, index }: { account: string; folder: string; uid: number | string; index: number | string }) {
  const attachment = (await readMessage(getAccount(account), folder, uid)).attachments[Number(index)]
  if (!attachment) throw refusal(404, t('No such attachment.'))
  return { attachment, name: attachmentName(attachment, Number(index)) }
}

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


export const withRest = (threads: Conversation[]) => Promise.all(threads.map(async (thread) => ({ ...thread, items: [...thread.items, ...(await restOf([thread], () => [thread.items[0].folder]))] })))

export async function byFolder<I extends { accountId: string; folder: string }, R>(items: I[], work: (source: ReturnType<typeof sourceOf>, folder: string, items: I[]) => Promise<R>) {
  const results: R[] = []
  for (const group of Map.groupBy(items, (item) => `${item.accountId}\n${item.folder}`).values()) {
    results.push(await work(sourceOf(group[0].accountId), group[0].folder, group))
  }
  return results
}
