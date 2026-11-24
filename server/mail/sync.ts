import type { FetchMessageObject as Fetched, MailboxObject, StatusObject } from 'imapflow'
import { findAccount, listAccounts, type Account } from '../accounts/accounts.ts'
import * as cache from './cache.ts'
import * as cached from './cacheReading.ts'
import { onForget, onSignedInAgain } from '../forget.ts'
import * as imap from './imap.ts'
import { providerOf } from './providers.ts'
import * as log from '../log.ts'
import * as outbox from './outbox.ts'
import * as scheduler from '../scheduler.ts'
import { during } from '../stalls.ts'
import type { Loop } from '../scheduler.ts'
import * as mailFolders from './folders.ts'
import * as mailMessages from './messages.ts'
import { mayRead, whenShownAgain } from '../onScreen.ts'
import * as reach from '../net/reach.ts'
import { alive, connection, newSyncer, release, uidsIn, wasStopped, type Run, type Syncer } from './syncConnection.ts'
import { changesIn, selected, statusOf, unchanged, type Found } from './syncFolderChanges.ts'
import { headersOf, inTurn } from './syncFailSafeFetch.ts'
import { backfill, wantingAny } from './syncBeyondHeaders.ts'

/*
 * Keeps the local mail cache (cache.ts) in sync with the servers, one folder at a time per account, over a dedicated
 * connection so a long first sync doesn't block opening mail. With QRESYNC, selecting a folder reports vanished UIDs and
 * changed flags since the last sync, and new mail is whatever lies above the UIDNEXT seen then. Otherwise each sync
 * compares the server's UIDs with the cached ones: new messages are fetched newest first and removed ones dropped;
 * flags come from changes since the last sync with CONDSTORE, else from the newest messages, plus all messages once a
 * day. After that come the plain text of recent mail, the HTML of the newest, and attachment names.
 */

const FIRST = 200 // headers fetched first in a folder, after which the list can show from the cache
const BATCH = 1000 // headers per fetch after those
const EVERY = 5 * 60_000
// The order folders sync in the first time, most visible first.
const FIRST_ROLES = ['inbox', 'sent', 'archive', 'all', 'drafts', 'snoozed']

// The sync's connection is closed after a minute with nothing queued instead of being held open between rounds: hosts
// count open connections per account (Gmail allows 15 across all apps); the next round reconnects.
export const timing = { idle: 60_000 } // milliseconds; tests shorten it

const syncers: Map<string, Syncer> = new Map() // account id → its connection, queue and per-folder state
let onChange: ((accountId: string) => void) | null = null
let timer: Loop | null = null

/** Starts syncing every account now and every five minutes; `changed(accountId)` is called when a sync changed the cache. */
export function start(changed: (accountId: string) => void) {
  onChange = changed
  timer?.stop()
  const round = () => mayRead('mail') && listAccounts().forEach(everything)
  timer = scheduler.every(EVERY, round)
  whenShownAgain('mail', round)
  reach.onChange(syncWhenBack)
  listAccounts().forEach(everything)
}

/** Syncs every folder of an account whose server answers again, as once the network is back. */
function syncWhenBack(accountId: string, up: boolean) {
  const account = findAccount(accountId)
  if (up && account) everything(account)
}

/** Stops syncing and closes the connections. */
export async function stopAll() {
  onChange = null
  timer?.stop()
  await Promise.all([...syncers.keys()].map(stop))
}

/** Stops syncing an account (removed or signing in again). */
export async function stop(id: string) {
  const syncer = syncers.get(id)
  if (!syncer) return
  syncers.delete(id)
  syncer.stopped = true
  syncer.idle?.stop()
  // A sync in progress fails at its next step; once this resolves it has released the account's mail.
  await syncer.queue.catch(() => {})
  await imap.logOut(await syncer.client?.catch(() => null))
}
onForget(stop)
onSignedInAgain(stop)

const rank = (role: string | null) => {
  const at = FIRST_ROLES.indexOf(role ?? '')
  return at < 0 ? FIRST_ROLES.length : at
}

/** Syncs every cached folder of an account, starting with the ones the list opens first. */
export async function everything(account: Account) {
  if (!onChange) return
  try {
    const asked = Date.now()
    const list = (await mailFolders.folders(account)).filter((f) => providerOf(account).syncs(f.role))
    const listed = mailFolders.statusesListedSince(account.id, asked)
    await Promise.all(list.toSorted((a, b) => rank(a.role) - rank(b.role)).map((f) => soon(account, f.path, { listed: listed.get(f.path) })))
  } catch (error) {
    log.failing(`sync ${account.id}`, 'sync: could not list the folders', { account: account.id, error })
  }
}

/**
 * Queues a folder sync after the current ones; a folder already queued isn't queued twice. Resolves to how many
 * messages came, went or changed. `heard` means the server just reported a change in the folder that STATUS may not
 * show (flags without CONDSTORE), so the sync isn't skipped as unchanged. `listed` is the folder's STATUS as the folders'
 * listing just gave it, which a sync asked for otherwise doesn't trust.
 */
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
  syncer.queue = queued
  queued.then(() => syncer.queue === queued && releaseWhenIdle(syncer))
  return queued
}

/** Syncs a folder once the user's offline changes have reached the server; a failure is logged and the connection released. */
async function syncLogged(run: Run) {
  const { account, syncer, path } = run
  try {
    // Otherwise the sync would restore the old state; changes made while it runs are left alone.
    await outbox.ready(account.id)
    syncer.touched = outbox.watch(account.id, path)
    const changes = await during('sync', () => sync(run))
    log.recovered(`sync ${account.id} ${path}`)
    return changes
  } catch (error) {
    if (!wasStopped(error)) log.failing(`sync ${account.id} ${path}`, 'sync: failed', { account: account.id, folder: path, error })
    release(syncer)
    return 0
  } finally {
    syncer.touched?.stop()
    syncer.touched = null
  }
}

/** Releases the sync's connection once nothing is queued for a while. */
function releaseWhenIdle(syncer: Syncer) {
  syncer.idle?.stop()
  syncer.idle = scheduler.after(timing.idle, () => syncer.waiting.size || release(syncer))
}

async function sync(run: Run) {
  const { account, syncer, path } = run
  syncer.hangUps = 0
  // A change the server reported is examined whatever STATUS says; changes reported after this sync starts get a sync of their own.
  if (!syncer.heard.delete(path) && !wantingAny(run) && (await unchanged(run))) return 0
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
  const { done, more } = await backfill(run)
  // Messages that left the folder leave orphaned source files, which are swept here.
  if (found.gone.length || !found.state) cache.sweep()
  const changes = found.gone.length + wanted.length + found.flags
  if (changes || Object.values(done).some(Boolean)) log.info('sync: synced', { account: account.id, folder: path, qresync: Boolean(found.qresync), new: wanted.length, gone: found.gone.length, flags: found.flags, ...done })
  // New HTML can supply a row's action link and a better preview.
  if (changes || done.html || done.ids) onChange?.(account.id)
  if (more && !syncer.stopped) soon(account, path)
  return changes
}

/** Forgets what the copy holds of a folder whose UIDVALIDITY changed, as its UIDs now name other messages. */
function startOver({ account, syncer, path }: Run) {
  if (!cached.folder(account.id, path)) return
  cache.dropFolder(account.id, path)
  syncer.skipped.delete(path)
  syncer.suspect.delete(path)
}

/** Fetches and keeps the headers of new messages, newest first, a few at first so the list can show them soon. */
async function fetchHeaders(run: Run, uids: number[], uidvalidity: string) {
  const { account, path } = run
  const keep = async (fetched: Map<number, Fetched>) => {
    const summarised = await mailMessages.summaries(account, path, [...fetched.values()], { full: true })
    cache.put(account.id, path, summarised)
    if (path === 'INBOX') cache.wokenElsewhere(account.id, summarised.map((m) => m.messageId))
    // An interrupted first sync resumes from here next time.
    if (!cached.folder(account.id, path)) cache.saveFolder(account.id, path, { uidvalidity })
  }
  for (const list of inTurn(run, uids)) {
    for (let i = 0; i < list.length; ) await headersOf(run, list.slice(i, (i += i ? BATCH : FIRST)), keep)
  }
}

/** Notes the folder as synced to `box`, for the next sync to compare with. */
function saveSynced({ account, syncer, path }: Run, found: Found, box: MailboxObject) {
  const status = statusOf(box)
  // The first sync fetched every message's flags together with its headers.
  const flagsChecked = found.allFlags || !found.state ? new Date().toISOString() : null
  cache.saveFolder(account.id, path, { uidvalidity: status.uidvalidity, modseq: status.modseq, complete: true, uidnext: status.uidNext || null, flagsChecked })
  syncer.seen.set(path, { status, at: Date.now() })
}
