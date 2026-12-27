import * as cache from './cache.ts'
import * as cached from './cacheReading.ts'
import * as log from '../log.ts'
import * as reach from '../net/reach.ts'
import * as scheduler from '../scheduler.ts'
import { about, connection, logOut, opened, pack, type MailAccount } from './imap.ts'
import { htmlOf, summaries, textAndHead } from './messages.ts'
import type { FetchMessageObject, ImapFlow } from 'imapflow'
import { BODY, SUMMARY, type Listed } from './finding.ts'
import { MINUTE_MS, SECOND_MS } from '../text/dates.ts'
import { addWokenElsewhere } from './wokenElsewhere.ts'

type OnNew = (account: MailAccount, arrived: Listed[], about: { uidvalidity: string; late?: boolean }) => Promise<unknown>
type Watcher = { account: MailAccount; onNew: OnNew; onChange?: (account: MailAccount) => void; client: ImapFlow | null; timer: scheduler.Loop | undefined; failures: number; known: number | null; validity: string | null; queue: Promise<void> }
const watchers: Map<string, Watcher> = new Map()

reach.onChange((accountId, up) => up && connectNow(watchers.get(accountId)))

export function watch(account: MailAccount, onNew: OnNew, onChange?: (account: MailAccount) => void) {
  if (watchers.has(account.id)) return
  const watcher: Watcher = { account, onNew, onChange, client: null, timer: undefined, failures: 0, known: null, validity: null, queue: Promise.resolve() }
  watchers.set(account.id, watcher)
  connect(watcher)
}

const expected = new Set<string>()
export const expect = (accountId: string, messageId: string) => void expected.add(`${accountId} ${messageId}`)
export const unexpect = (accountId: string, messageId: string) => expected.delete(`${accountId} ${messageId}`)

const stillWatched = (watcher: Watcher) => watchers.get(watcher.account.id) === watcher

function connectNow(watcher: Watcher | undefined) {
  if (!watcher?.timer?.running) return
  watcher.timer.stop()
  watcher.failures = 0
  connect(watcher)
}

function connectLater(watcher: Watcher, error?: unknown) {
  if (!stillWatched(watcher)) return
  watcher.client = null
  watcher.timer?.stop()
  const wait = scheduler.backoff(30 * SECOND_MS, watcher.failures++, 10 * MINUTE_MS)
  watcher.timer = scheduler.after(wait, () => connect(watcher))
  const retry = `${wait / SECOND_MS}s`
  if (error) log.warn('watcher: could not connect', { ...about(watcher.account), retry, error })
  else log.info('watcher: connection closed', { ...about(watcher.account), retry })
}

async function connect(watcher: Watcher) {
  const { account, onChange } = watcher
  let client: ImapFlow | null = null
  try {
    // Some hosts drop a connection that idles too long; breaking IDLE every few minutes keeps it open.
    const live = await connection(account, { maxIdleTime: 4 * MINUTE_MS, autoIdleDelay: 0 })
    client = live
    if (!stillWatched(watcher)) return logOut(client)
    watcher.client = client
    client.on('close', () => connectLater(watcher))
    client.on('expunge', () => onChange?.(account))
    client.on('flags', () => onChange?.(account))
    client.on('exists', ({ count, prevCount }) => {
      onChange?.(account)
      if (count <= prevCount) return
      const fetch = () => (watcher.known === null ? live.fetchAll(`${prevCount + 1}:${count}`, SUMMARY) : newerThan(live, watcher.known))
      inTurn(watcher, 'watcher: could not handle new mail', () => passOn(watcher, live, fetch))
    })
    const inbox = await client.mailboxOpen('INBOX')
    watcher.failures = 0
    const { known: was, validity } = watcher
    watcher.validity = String(inbox?.uidValidity)
    if (inbox?.uidNext) watcher.known = Number(inbox.uidNext) - 1
    if (was != null && validity === watcher.validity && (watcher.known as number) > was)
      inTurn(watcher, 'watcher: could not handle mail that came while it was down', () => passOn(watcher, live, () => newerThan(live, was), true))
    log.info('watcher: watching the inbox', about(account))
  } catch (error) {
    client?.removeAllListeners('close')
    logOut(client)
    connectLater(watcher, error)
  }
}

export function lookForNew(accountId: string) {
  const watcher = watchers.get(accountId)
  const live = watcher?.client
  if (!watcher || !live) return
  inTurn(watcher, 'watcher: could not handle new mail', () => passOn(watcher, live, () => (watcher.known === null ? Promise.resolve([]) : newerThan(live, watcher.known))))
}

function inTurn(watcher: Watcher, failed: string, job: () => Promise<void>) {
  watcher.queue = watcher.queue.then(job).catch((error) => log.warn(failed, { ...about(watcher.account), error }))
}

const newerThan = async (client: ImapFlow, uid: number) => (await client.fetchAll(`${uid + 1}:*`, SUMMARY, { uid: true })).filter((m) => m.uid > uid)

async function passOn(watcher: Watcher, live: ImapFlow, fetch: () => Promise<FetchMessageObject[]>, late = false) {
  const { account } = watcher
  // ImapFlow's result also includes rows the server sent unsolicited: a UID and flags, no message.
  const found = (await fetch()).filter((m) => m.envelope)
  if (!found.length) return
  const top = found.reduce((most, m) => Math.max(most, m.uid), watcher.known ?? 0)
  const arrived = await summaries(account, 'INBOX', found, { full: true })
  log.info('watcher: new mail', { ...about(account), arrived: found.length, unread: arrived.filter((m) => !m.seen).length, ...(late && { late }) })
  const news = arrived.filter((m) => !(m.messageId && unexpect(account.id, m.messageId)))
  const stayed = news.length ? await watcher.onNew(account, news, { uidvalidity: String(opened(live).uidValidity), ...(late && { late }) }) : []
  watcher.known = top
  const kept = Array.isArray(stayed) ? arrived.filter((m) => !news.includes(m) || stayed.some((s) => s.uid === m.uid)) : arrived
  await keepArrived(account, live, kept)
}

async function keepArrived(account: MailAccount, client: ImapFlow, arrived: Listed[]) {
  if (!arrived.length || cached.folder(account.id, 'INBOX')?.uidvalidity !== String(opened(client).uidValidity)) return
  try {
    cache.put(account.id, 'INBOX', arrived)
    addWokenElsewhere(account.id, arrived.map((m) => m.messageId))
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
    cache.putHtml(account, 'INBOX', await htmlOf(client, uids))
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
