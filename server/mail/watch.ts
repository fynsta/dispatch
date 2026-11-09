import * as cache from './cache.ts'
import * as cached from './cacheReading.ts'
import * as log from '../log.ts'
import * as scheduler from '../scheduler.ts'
import { about, connection, logOut, opened, pack, type MailAccount } from './imap.ts'
import { BODY_MOST, bodyText, htmlOf, summaries } from './messages.ts'
import { addWoken } from './woken.ts'
import type { FetchMessageObject, ImapFlow } from 'imapflow'
import { headOf } from '../text/mime.ts'
import { BODY, SUMMARY, type Listed } from './finding.ts'

export type Watcher = { client: ImapFlow | null; timer: scheduler.Loop | undefined; failures: number; known: number | null; validity: string | null }
const watchers: Map<string, Watcher> = new Map() // account id → { client, timer, failures }

/**
 * Keeps a second connection idling in the inbox and passes `onNew` the messages that arrive there, read or not (mail
 * read elsewhere is muted and filtered like any other), plus the inbox's UIDVALIDITY; `onNew` returns those that stay in
 * the inbox, which are stored in the cache with their text and HTML. Messages that arrived while the connection was down
 * are delivered the same way once it is reconnected, with `late` set. `onChange` is called for every change the server
 * announces there: mail arriving or leaving, and flag changes.
 */
export function watch(account: MailAccount, onNew: (account: MailAccount, arrived: Listed[], about: { uidvalidity: string; late?: boolean }) => Promise<unknown>, onChange?: (account: MailAccount) => void) {
  if (watchers.has(account.id)) return
  const watcher: Watcher = { client: null, timer: undefined, failures: 0, known: null, validity: null }
  watchers.set(account.id, watcher)
  // A connection that keeps failing waits longer before each retry, up to ten minutes.
  const retry: (error?: unknown) => void = (error): void => {
    if (watchers.get(account.id) !== watcher) return
    watcher.client = null
    watcher.timer?.stop()
    const wait = Math.min(30_000 * 2 ** watcher.failures++, 10 * 60_000)
    watcher.timer = scheduler.after(wait, start)
    if (error) log.warn('watcher: could not connect', { ...about(account), retry: `${wait / 1000}s`, error })
    else log.info('watcher: connection closed', { ...about(account), retry: `${wait / 1000}s` })
  }
  // New messages are fetched one batch at a time, in the order the server announced them.
  let queue = Promise.resolve()
  async function start() {
    let client: ImapFlow | null = null
    try {
      // Some hosts drop a connection that idles too long; breaking IDLE every few minutes keeps it open.
      // The server announces mail only during IDLE, which ImapFlow otherwise starts 15 seconds after the last command:
      // this connection re-enters IDLE immediately, after opening the inbox and after fetching new messages.
      const live = await connection(account, { maxIdleTime: 4 * 60_000, autoIdleDelay: 0 })
      client = live
      if (watchers.get(account.id) !== watcher) return logOut(client)
      watcher.client = client
      client.on('close', () => retry())
      client.on('expunge', () => onChange?.(account))
      client.on('flags', () => onChange?.(account))
      // The highest UID heard of; a connection opened after this one goes down starts from it. New mail is fetched by UID
      // above it, because by fetch time mail that left may have shifted the sequence numbers.
      const fetchNew = async (fetch: () => Promise<FetchMessageObject[]>, late: boolean = false) => {
        // ImapFlow's result also includes rows the server sent unsolicited (a flag change meanwhile): a UID and flags, no message.
        const found = (await fetch()).filter((m) => m.envelope)
        if (!found.length) return
        const top = found.reduce((most, m) => Math.max(most, m.uid), watcher.known ?? 0)
        const arrived = await summaries(account, 'INBOX', found, { full: true })
        log.info('watcher: new mail', { ...about(account), arrived: found.length, unread: arrived.filter((m) => !m.seen).length, ...(late && { late }) })
        // `onNew` returns what stays in the inbox once muted and filtered mail has left it, read or not.
        const stayed = await onNew(account, arrived, { uidvalidity: String(opened(live).uidValidity), ...(late && { late }) })
        // Advance only after handling: messages that couldn't be handled are fetched again with the next arrival, not forgotten.
        watcher.known = top
        const kept = Array.isArray(stayed) ? arrived.filter((m) => stayed.some((s) => s.uid === m.uid)) : arrived
        await keepArrived(account, live, kept)
      }
      client.on('exists', ({ count, prevCount }) => {
        onChange?.(account)
        if (count <= prevCount) return
        queue = queue
          .then(() => fetchNew(async () => (watcher.known === null ? await live.fetchAll(`${prevCount + 1}:${count}`, SUMMARY) : (await live.fetchAll(`${watcher.known + 1}:*`, SUMMARY, { uid: true })).filter((m) => m.uid > (watcher.known as number)))))
          .catch((error) => log.warn('watcher: could not handle new mail', { ...about(account), error }))
      })
      const inbox = await client.mailboxOpen('INBOX')
      // Being signed in doesn't mean watching: a host that accepts the login but fails on the inbox keeps being retried with longer waits.
      watcher.failures = 0
      // Mail that arrived while the previous connection was down is handled like new mail but marked `late`, so it is
      // announced only if recent. Skipped when the inbox's UIDVALIDITY changed, as the old UIDs mean nothing then.
      const { known: was, validity } = watcher
      watcher.validity = String(inbox?.uidValidity)
      if (inbox?.uidNext) watcher.known = Number(inbox.uidNext) - 1
      if (was != null && validity === watcher.validity && (watcher.known as number) > was) {
        queue = queue
          .then(() => fetchNew(async () => (await live.fetchAll(`${was + 1}:*`, SUMMARY, { uid: true })).filter((m) => m.uid > was), true))
          .catch((error) => log.warn('watcher: could not handle mail that came while it was down', { ...about(account), error }))
      }
      log.info('watcher: watching the inbox', about(account))
    } catch (error) {
      // A connection that couldn't open the inbox is closed rather than left for the server to count against the account.
      client?.removeAllListeners('close')
      logOut(client)
      retry(error)
    }
  }
  start()
}

/**
 * Stores mail that just arrived in the cache, with its text and HTML, over the watcher connection, which is open anyway
 * (the sync's may not be, e.g. when the host refuses more connections); the message then opens without asking the
 * server. Only into a cache of the same inbox (UIDVALIDITY); what can't be fetched here is left for the sync.
 */
async function keepArrived(account: MailAccount, client: ImapFlow, arrived: Listed[]) {
  if (!arrived.length || cached.folder(account.id, 'INBOX')?.uidvalidity !== String(opened(client).uidValidity)) return
  try {
    cache.put(account.id, 'INBOX', arrived)
    wokenElsewhere(account.id, arrived.map((m) => m.messageId))
    const uids = arrived.map((m) => m.uid)
    const bodies = new Map<number, string>(uids.map((uid) => [uid, '']))
    const headers = new Map<number, string>()
    for (const m of await client.fetchAll(pack(uids), BODY, { uid: true })) {
      bodies.set(m.uid, (await bodyText(m)).slice(0, BODY_MOST))
      headers.set(m.uid, headOf(m.headers?.toString() ?? ''))
    }
    cache.putBodies(account.id, 'INBOX', bodies)
    cache.putHeaders(account.id, 'INBOX', headers)
    cache.putHtml(account.id, 'INBOX', await htmlOf(client, uids))
  } catch (error) {
    log.warn('watcher: could not keep new mail', { ...about(account), error })
  }
}

/**
 * Records as woken now the messages just come into the inbox that the cache still has in the account's Snoozed folder:
 * another app woke them, as Outlook does with what was snoozed there.
 */
export function wokenElsewhere(accountId: string, messageIds: (string | null)[]) {
  const snoozed = cached.folderList(accountId)?.find((f) => f.role === 'snoozed')?.path
  if (!snoozed) return
  const at = new Date().toISOString()
  const back = messageIds.filter((id): id is string => cached.copiesOf(accountId, id).some((copy) => copy.folder === snoozed))
  if (back.length) addWoken(...back.map((messageId) => ({ accountId, folder: 'INBOX', messageId, at })))
}

export function unwatch(id: string) {
  const watcher = watchers.get(id)
  if (!watcher) return
  watchers.delete(id)
  watcher.timer?.stop()
  logOut(watcher.client)
}

export const unwatchAll = () => [...watchers.keys()].forEach(unwatch)
