import type { StatusObject } from 'imapflow'
import { findAccount, listAccounts, type Account } from '../accounts/accounts.ts'
import * as cached from './cacheReading.ts'
import { onForget, onSignedInAgain } from '../forget.ts'
import * as imap from './imap.ts'
import { providerOf } from './providers.ts'
import * as log from '../log.ts'
import * as outbox from './outbox.ts'
import * as connections from './connections.ts'
import { endAllDownloading, endDownloading, startDownloading } from './downloading.ts'
import * as scheduler from '../scheduler.ts'
import { during } from '../stalls.ts'
import type { Loop } from '../scheduler.ts'
import * as mailFolders from './folders.ts'
import { mayRead, whenShownAgain } from '../onScreen.ts'
import * as reach from '../net/reach.ts'
import { newSyncer, release, wasStopped, type Run, type Syncer } from './syncConnection.ts'
import { syncFolder } from './syncFolder.ts'
import { syncLabels } from './syncLabels.ts'
import { trimMail, trimOriginals } from './mailKeptSince.ts'
import { DAY_MS, MINUTE_MS } from '../text/dates.ts'

const EVERY = 5 * MINUTE_MS
const FIRST_ROLES = ['inbox', 'sent', 'archive', 'all', 'drafts', 'snoozed']

export const timing = { idle: MINUTE_MS }

const syncers: Map<string, Syncer> = new Map()
let onChange: ((accountId: string) => void) | null = null
let loops: Loop[] = []

export function start(changed: (accountId: string) => void) {
  onChange = changed
  stopLoops()
  trim()
  const round = () => mayRead('mail') && everyAccount()
  loops = [scheduler.every(EVERY, round), scheduler.every(DAY_MS, trim)]
  whenShownAgain('mail', round)
  reach.onChange(syncWhenBack)
  everyAccount()
}

const stopLoops = () => loops.forEach((loop) => loop.stop())

function trim() {
  try {
    trimMail()
    trimOriginals()
  } catch (error) {
    log.warn('sync: could not let go of old mail', { error })
  }
}

function syncWhenBack(accountId: string, up: boolean) {
  const account = findAccount(accountId)
  if (up && account) everyFolder(account)
}

export async function stopAll() {
  onChange = null
  stopLoops()
  await Promise.all([...syncers.keys()].map(stop))
}

export async function stop(id: string) {
  const syncer = syncers.get(id)
  if (!syncer) return
  syncers.delete(id)
  endAllDownloading(id)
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

export const everyAccount = () => listAccounts().forEach(everyFolder)

export async function everyFolder(account: Account) {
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

export async function refresh(account: Account) {
  await connections.reconnect(account)
  await everyFolder(account)
}

function syncerOf(accountId: string) {
  const syncer = syncers.get(accountId) ?? newSyncer()
  syncers.set(accountId, syncer)
  return syncer
}

export function soon(account: Account, path: string, { heard = false, listed }: { heard?: boolean; listed?: StatusObject } = {}): Promise<number> {
  if (!onChange) return Promise.resolve(0)
  const syncer = syncerOf(account.id)
  if (heard) syncer.heard.add(path)
  if (listed) syncer.listed.set(path, listed)
  else syncer.listed.delete(path)
  const waiting = syncer.waiting.get(path)
  if (waiting) return waiting
  syncer.idle?.stop()
  const queued = syncer.queue.then(() => {
    syncer.waiting.delete(path)
    return syncer.stopped ? 0 : syncNow({ account, syncer, path })
  })
  syncer.waiting.set(path, queued)
  if (!cached.isCopied(account.id, path)) startDownloading(account.id, path)
  syncer.queue = queued
  queued.then(() => syncer.queue === queued && releaseWhenIdle(syncer))
  return queued
}

async function syncNow(run: Run) {
  const { account, syncer, path } = run
  const changed = () => onChange?.(account.id)
  try {
    await outbox.ready(account.id)
    syncer.touched = outbox.watch(account.id, path)
    const { changes, more } = await during('sync', () => syncFolder(run, changed))
    if (more && !syncer.stopped) soon(account, path)
    log.recovered(`sync ${account.id} ${path}`)
    syncLabels(account, path, changes, changed)
    return changes
  } catch (error) {
    if (!wasStopped(error)) log.failing(`sync ${account.id} ${path}`, 'sync: failed', { account: account.id, folder: path, error })
    release(syncer)
    return 0
  } finally {
    if (!syncer.stopped && !syncer.waiting.has(path)) endDownloading(account.id, path)
    syncer.touched?.stop()
    syncer.touched = null
  }
}

function releaseWhenIdle(syncer: Syncer) {
  syncer.idle?.stop()
  syncer.idle = scheduler.after(timing.idle, () => syncer.waiting.size || release(syncer))
}
