import type { FetchMessageObject as Fetched, MailboxObject, StatusObject } from 'imapflow'
import { findAccount, listAccounts, type Account } from '../accounts/accounts.ts'
import * as cache from './cache.ts'
import * as cached from './cacheReading.ts'
import { onForget, onSignedInAgain } from '../forget.ts'
import * as imap from './imap.ts'
import { providerOf } from './providers.ts'
import * as log from '../log.ts'
import * as outbox from './outbox.ts'
import * as categories from './categories.ts'
import * as connections from './connections.ts'
import { expiring } from '../expiring.ts'
import * as scheduler from '../scheduler.ts'
import { during } from '../stalls.ts'
import type { Loop } from '../scheduler.ts'
import * as mailFolders from './folders.ts'
import * as mailMessages from './messages.ts'
import * as mailWatch from './watch.ts'
import { mayRead, whenShownAgain } from '../onScreen.ts'
import * as reach from '../net/reach.ts'
import { alive, connection, newSyncer, release, uidsIn, wasStopped, type Run, type Syncer } from './syncConnection.ts'
import { changesIn, selected, statusOf, unchanged, type Found } from './syncFolderChanges.ts'
import { headersOf, inTurn } from './syncFailSafeFetch.ts'
import { backfill, wantingAny } from './syncBeyondHeaders.ts'
import { MINUTE_MS } from '../text/dates.ts'

const FIRST = 200
const BATCH = 1000
const EVERY = 5 * MINUTE_MS
const LABELS_EVERY = MINUTE_MS
const FIRST_ROLES = ['inbox', 'sent', 'archive', 'all', 'drafts', 'snoozed']

export const timing = { idle: MINUTE_MS }

const syncers: Map<string, Syncer> = new Map()
let onChange: ((accountId: string) => void) | null = null
let timer: Loop | null = null

export function start(changed: (accountId: string) => void) {
  onChange = changed
  timer?.stop()
  const round = () => mayRead('mail') && listAccounts().forEach(everything)
  timer = scheduler.every(EVERY, round)
  whenShownAgain('mail', round)
  reach.onChange(syncWhenBack)
  listAccounts().forEach(everything)
}

function syncWhenBack(accountId: string, up: boolean) {
  const account = findAccount(accountId)
  if (up && account) everything(account)
}

export async function stopAll() {
  onChange = null
  timer?.stop()
  await Promise.all([...syncers.keys()].map(stop))
}

export async function stop(id: string) {
  const syncer = syncers.get(id)
  if (!syncer) return
  syncers.delete(id)
  setDownloading(syncer, false)
  syncer.stopped = true
  syncer.idle?.stop()
  await syncer.queue.catch(() => {})
  await imap.logOut(await syncer.client?.catch(() => null))
}
onForget(stop)
onSignedInAgain(stop)

const rank = (role: string | null) => {
  const at = FIRST_ROLES.indexOf(role ?? '')
  return at < 0 ? FIRST_ROLES.length : at
}

export async function everything(account: Account) {
  if (!onChange) return
  try {
    const asked = Date.now()
    const list = (await mailFolders.listFolders(account)).filter((f) => providerOf(account).syncs(f.role))
    const listed = mailFolders.statusesListedSince(account.id, asked)
    await Promise.all(list.toSorted((a, b) => rank(a.role) - rank(b.role)).map((f) => soon(account, f.path, { listed: listed.get(f.path) })))
  } catch (error) {
    log.failing(`sync ${account.id}`, 'sync: could not list the folders', { account: account.id, error })
  }
}

function foldersDownloading(accountId: string) {
  const syncer = syncers.get(accountId)
  if (!syncer) return []
  return [...(syncer.syncing ? [syncer.syncing] : []), ...syncer.waiting.keys()].filter((path) => !cached.isCopied(accountId, path))
}

export const isDownloading = (accountId: string, paths: string[]) => foldersDownloading(accountId).some((path) => paths.includes(path))

export const downloadingAccounts = () => [...syncers].flatMap(([id, syncer]) => (syncer.downloading ? [id] : []))

let downloadingChanged = () => {}
export const onDownloading = (changed: () => void) => void (downloadingChanged = changed)

function setDownloading(syncer: Syncer, downloading: boolean) {
  if (syncer.downloading === downloading) return
  syncer.downloading = downloading
  downloadingChanged()
}

function endDownloadingIfDone({ account, syncer }: Run) {
  if (!foldersDownloading(account.id).length) setDownloading(syncer, false)
}

export async function refresh(account: Account) {
  await connections.reconnect(account)
  await everything(account)
}

export function soon(account: Account, path: string, { heard = false, listed }: { heard?: boolean; listed?: StatusObject } = {}): Promise<number> {
  if (!onChange) return Promise.resolve(0)
  const syncer = syncers.get(account.id) ?? syncers.set(account.id, newSyncer()).get(account.id)!
  if (heard) syncer.heard.add(path)
  if (listed) syncer.listed.set(path, listed)
  else syncer.listed.delete(path)
  const waiting = syncer.waiting.get(path)
  if (waiting) return waiting
  syncer.idle?.stop()
  const queued = syncer.queue.then(() => {
    syncer.waiting.delete(path)
    return syncer.stopped ? 0 : syncLogged({ account, syncer, path })
  })
  syncer.waiting.set(path, queued)
  if (!cached.isCopied(account.id, path)) setDownloading(syncer, true)
  syncer.queue = queued
  queued.then(() => syncer.queue === queued && releaseWhenIdle(syncer))
  return queued
}

const labelsRead = expiring<string, true>(LABELS_EVERY)

function keepLabels(account: Account, path: string, changes: number) {
  if (providerOf(account).labels !== 'categories' || outbox.labelsWaiting(account.id)) return
  if (changes) categories.copyLabelsInto(account, path)
  if (path === 'INBOX' && !labelsRead.get(account.id)) void readLabels(account)
}

async function readLabels(account: Account) {
  labelsRead.set(account.id, true)
  try {
    if (await categories.copyLabels(account)) onChange?.(account.id)
    log.recovered(`categories sync ${account.id}`)
  } catch (error) {
    log.failing(`categories sync ${account.id}`, 'sync: could not read Outlook’s categories', { account: account.id, error })
  }
}

async function syncLogged(run: Run) {
  const { account, syncer, path } = run
  syncer.syncing = path
  try {
    await outbox.ready(account.id)
    syncer.touched = outbox.watch(account.id, path)
    const changes = await during('sync', () => sync(run))
    log.recovered(`sync ${account.id} ${path}`)
    keepLabels(account, path, changes)
    return changes
  } catch (error) {
    if (!wasStopped(error)) log.failing(`sync ${account.id} ${path}`, 'sync: failed', { account: account.id, folder: path, error })
    release(syncer)
    return 0
  } finally {
    syncer.syncing = null
    endDownloadingIfDone(run)
    syncer.touched?.stop()
    syncer.touched = null
  }
}

function releaseWhenIdle(syncer: Syncer) {
  syncer.idle?.stop()
  syncer.idle = scheduler.after(timing.idle, () => syncer.waiting.size || release(syncer))
}

async function sync(run: Run) {
  const { account, syncer, path } = run
  syncer.hangUps = 0
  if (!syncer.heard.delete(path) && !wantingAny(run) && (await unchanged(run))) {
    cache.markSynced(account.id, path)
    return 0
  }
  const client = await connection(run)
  const folder = await selected(client, path, cached.folder(account.id, path))
  alive(run)
  const { box } = folder
  const uidvalidity = String(box.uidValidity)
  if (cached.folder(account.id, path)?.uidvalidity !== uidvalidity) startOver(run)
  const found = await changesIn(run, client, cached.folder(account.id, path), folder)
  const skipped = uidsIn(syncer.skipped, path)
  const wanted = found.missing.filter((uid) => !skipped.has(uid))
  await fetchHeaders(run, wanted, uidvalidity)
  alive(run)
  saveSynced(run, found, box)
  if (!found.state?.complete) {
    endDownloadingIfDone(run)
    onChange?.(account.id)
  }
  const { done, more } = await backfill(run)
  if (found.gone.length || !found.state) cache.sweep()
  const changes = found.gone.length + wanted.length + found.flags
  if (changes || Object.values(done).some(Boolean)) log.info('sync: synced', { account: account.id, folder: path, qresync: Boolean(found.qresync), new: wanted.length, gone: found.gone.length, flags: found.flags, ...done })
  if (changes || done.html || done.ids || done.invites) onChange?.(account.id)
  // Gmail may announce new mail over IDLE many seconds after another connection already sees it.
  if (path === 'INBOX' && wanted.length) mailWatch.lookForNew(account.id)
  if (more && !syncer.stopped) soon(account, path)
  return changes
}

function startOver({ account, syncer, path }: Run) {
  if (!cached.folder(account.id, path)) return
  cache.dropFolder(account.id, path)
  syncer.skipped.delete(path)
  syncer.suspect.delete(path)
}

async function fetchHeaders(run: Run, uids: number[], uidvalidity: string) {
  const { account, path } = run
  const keep = async (fetched: Map<number, Fetched>) => {
    const summarised = await mailMessages.summaries(account, path, [...fetched.values()], { full: true })
    cache.put(account.id, path, summarised)
    if (path === 'INBOX') cache.wokenElsewhere(account.id, summarised.map((m) => m.messageId))
    if (!cached.folder(account.id, path)) cache.saveFolder(account.id, path, { uidvalidity })
  }
  for (const list of inTurn(run, uids)) {
    for (let i = 0; i < list.length; ) await headersOf(run, list.slice(i, (i += i ? BATCH : FIRST)), keep)
  }
}

function saveSynced({ account, syncer, path }: Run, found: Found, box: MailboxObject) {
  const status = statusOf(box)
  const flagsChecked = found.allFlags || !found.state ? new Date().toISOString() : null
  cache.saveFolder(account.id, path, { uidvalidity: status.uidvalidity, modseq: status.modseq, complete: true, uidnext: status.uidNext || null, flagsChecked })
  syncer.seen.set(path, { status, at: Date.now() })
}
