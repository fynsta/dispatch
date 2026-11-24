import * as cache from './cache.ts'
import * as cached from './cacheReading.ts'
import * as log from '../log.ts'
import * as scheduler from '../scheduler.ts'
import { about, connection, logOut, opened, pack, type MailAccount } from './imap.ts'
import { htmlOf, summaries, textAndHead } from './messages.ts'
import type { FetchMessageObject, ImapFlow } from 'imapflow'
import { BODY, SUMMARY, type Listed } from './finding.ts'

type Watcher = { client: ImapFlow | null; timer: scheduler.Loop | undefined; failures: number; known: number | null; validity: string | null }
const watchers: Map<string, Watcher> = new Map()

export function watch(account: MailAccount, onNew: (account: MailAccount, arrived: Listed[], about: { uidvalidity: string; late?: boolean }) => Promise<unknown>, onChange?: (account: MailAccount) => void) {
  if (watchers.has(account.id)) return
  const watcher: Watcher = { client: null, timer: undefined, failures: 0, known: null, validity: null }
  watchers.set(account.id, watcher)
  const retry: (error?: unknown) => void = (error): void => {
    if (watchers.get(account.id) !== watcher) return
    watcher.client = null
    watcher.timer?.stop()
    const wait = scheduler.backoff(30_000, watcher.failures++, 10 * 60_000)
    watcher.timer = scheduler.after(wait, start)
    if (error) log.warn('watcher: could not connect', { ...about(account), retry: `${wait / 1000}s`, error })
    else log.info('watcher: connection closed', { ...about(account), retry: `${wait / 1000}s` })
  }
  let queue = Promise.resolve()
  async function start() {
    let client: ImapFlow | null = null
    try {
      // Some hosts drop a connection that idles too long; breaking IDLE every few minutes keeps it open.
      const live = await connection(account, { maxIdleTime: 4 * 60_000, autoIdleDelay: 0 })
      client = live
      if (watchers.get(account.id) !== watcher) return logOut(client)
      watcher.client = client
      client.on('close', () => retry())
      client.on('expunge', () => onChange?.(account))
      client.on('flags', () => onChange?.(account))
      const fetchNew = async (fetch: () => Promise<FetchMessageObject[]>, late: boolean = false) => {
        // ImapFlow's result also includes rows the server sent unsolicited: a UID and flags, no message.
        const found = (await fetch()).filter((m) => m.envelope)
        if (!found.length) return
        const top = found.reduce((most, m) => Math.max(most, m.uid), watcher.known ?? 0)
        const arrived = await summaries(account, 'INBOX', found, { full: true })
        log.info('watcher: new mail', { ...about(account), arrived: found.length, unread: arrived.filter((m) => !m.seen).length, ...(late && { late }) })
        const stayed = await onNew(account, arrived, { uidvalidity: String(opened(live).uidValidity), ...(late && { late }) })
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
      watcher.failures = 0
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
      client?.removeAllListeners('close')
      logOut(client)
      retry(error)
    }
  }
  start()
}

async function keepArrived(account: MailAccount, client: ImapFlow, arrived: Listed[]) {
  if (!arrived.length || cached.folder(account.id, 'INBOX')?.uidvalidity !== String(opened(client).uidValidity)) return
  try {
    cache.put(account.id, 'INBOX', arrived)
    cache.wokenElsewhere(account.id, arrived.map((m) => m.messageId))
    const uids = arrived.map((m) => m.uid)
    const bodies = new Map<number, string>(uids.map((uid) => [uid, '']))
    const headers = new Map<number, string>()
    for (const m of await client.fetchAll(pack(uids), BODY, { uid: true })) {
      const kept = await textAndHead(m)
      bodies.set(m.uid, kept.body)
      headers.set(m.uid, kept.headers)
    }
    cache.putBodies(account.id, 'INBOX', bodies)
    cache.putHeaders(account.id, 'INBOX', headers)
    cache.putHtml(account.id, 'INBOX', await htmlOf(client, uids))
  } catch (error) {
    log.warn('watcher: could not keep new mail', { ...about(account), error })
  }
}

export function unwatch(id: string) {
  const watcher = watchers.get(id)
  if (!watcher) return
  watchers.delete(id)
  watcher.timer?.stop()
  logOut(watcher.client)
}

export const unwatchAll = () => [...watchers.keys()].forEach(unwatch)
