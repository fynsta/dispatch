import { listAccounts, type Account } from '../accounts/accounts.ts'
import { settings } from '../settings.ts'
import * as cache from './cache.ts'
import * as cached from './cacheReading.ts'
import { onForget, onSignedInAgain } from '../forget.ts'
import { logOut } from './imap.ts'
import { providerOf } from './providers.ts'
import * as log from '../log.ts'
import * as outbox from './outbox.ts'
import * as scheduler from '../scheduler.ts'
import { during } from '../stalls.ts'
import { t } from '../text/words.ts'
import { wokenElsewhere } from './watch.ts'
import type { FetchMessageObject as Fetched, FetchQueryObject as Query, MailboxObject, SearchObject, StatusObject, ImapFlow } from 'imapflow'
import { headOf } from '../text/mime.ts'
import type { FolderState as State } from './cacheReading.ts'
import type { Loop } from '../scheduler.ts'
import * as cacheGmail from './cacheGmail.ts'
import * as finding from './finding.ts'
import * as mailFolders from './folders.ts'
import * as imap from './imap.ts'
import * as mailMessages from './messages.ts'
import { mayRead, whenShownAgain } from '../onScreen.ts'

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
const BODIES = 500 // plain texts per folder sync; a folder with more goes to the back of the queue for the rest
const FILES = 500 // messages per folder sync whose attachment names are fetched (from BODYSTRUCTURE)
const ZONES = 2000 // messages per folder sync whose Date header is fetched for the sender's UTC offset, like plain texts
const MEETINGS = 2000 // previously cached messages per folder sync whose structure is fetched to tell if they concern a meeting
const KEPT_DAYS = 365 // how far back text and HTML are kept unless Settings → Advanced says otherwise
const HTMLS = 200 // HTML parts per folder sync, like plain texts
const IMAGES = 100 // messages per folder sync whose images are fetched, like HTML; each needs its own fetch
const IMAGES_TOTAL = 200 * 1024 * 1024 // maximum total size of stored images; past it no more are fetched
const SOURCES = 200 // messages per folder sync stored as raw source, like HTML
const SOURCES_TOTAL = 5 * 1024 * 1024 * 1024 // maximum total gzipped size of stored sources; past it no more are fetched
const ORIGINALS_DAYS = 90 // how far back raw sources are kept unless Settings → Advanced says otherwise
const FLAGS = 2000 // newest messages whose flags are checked on hosts without CONDSTORE
const ALL_FLAGS_EVERY = 24 * 3600_000 // how often the flags of all messages are checked
const EVERY = 5 * 60_000
// Without CONDSTORE, STATUS can't report changed flags, so those folders sync at least this often regardless.
const FLAGS_EVERY = 60 * 60_000
// The order folders sync in the first time, most visible first.
const FIRST_ROLES = ['inbox', 'sent', 'archive', 'all', 'drafts', 'snoozed']

type Box = MailboxObject & { qresync?: boolean }
type Watch = ReturnType<typeof outbox.watch>
type Status = { uidvalidity: string; uidNext: number; messages: number; modseq: string | null }
type Syncer = {
  client: Promise<ImapFlow> | null
  queue: Promise<unknown>
  waiting: Map<string, Promise<number>>
  seen: Map<string, { status: Status; at: number }>
  skipped: Set<string>
  suspect: Map<string, Set<number>>
  hangUps: number
  heard: Set<string>
  listed: Map<string, StatusObject>
  touched?: Watch | null
  idle?: Loop
}
type Stopped = Error & { stopped?: boolean }
/** Fetches `uids` and returns the results keyed by UID. */
type Fetch<F> = (client: ImapFlow, uids: number[]) => Promise<Map<number, F>>
/** The difference between a folder's server UIDs and the cache: UIDs that vanished, UIDs missing from the cache, changed flags and labels. */
type Found = { gone: number[]; missing: number[]; flags: number; allFlags?: boolean; state: State | null; qresync?: boolean }

// A message the server fails on with SUMMARY (Gmail does this for some: "BYE System Error") is retried with less:
// first without the start of its text, then without the header fields and structure too.
const without = (query: Query, ...keys: string[]): Query => Object.fromEntries(Object.entries(query).filter(([key]) => !keys.includes(key)))
const less = () => [without(finding.SUMMARY, 'bodyParts'), without(finding.SUMMARY, 'bodyParts', 'headers', 'bodyStructure')]

// After a server hangs up on a fetch, wait before reconnecting, longer each time: after a few in a row Gmail refuses all
// sign-ins for a while ("Temporary system problem"). After HANG_UPS in one folder sync the rest waits for the next sync,
// which starts with the smallest set of messages a fetch still failed on (`suspect`).
const HANG_UPS = 6
// The sync's connection is closed after a minute with nothing queued instead of being held open between rounds: hosts
// count open connections per account (Gmail allows 15 across all apps); the next round reconnects.
export const timing = { pause: 2000, idle: 60_000 } // milliseconds; tests shorten them

const syncers: Map<string, Syncer> = new Map() // account id → its connection, queue and per-folder state
let onChange: ((accountId: string) => void) | null = null
let timer: Loop | null = null
let originalsKept: (account: Account, path: string, uids: number[]) => void = () => {}

/** Has `kept(account, path, uids)` called with the messages whose source a sync has just stored. */
export const onOriginals = (kept: typeof originalsKept) => void (originalsKept = kept)

/** Starts syncing every account now and every five minutes; `changed(accountId)` is called when a sync changed the cache. */
export function start(changed: (accountId: string) => void) {
  onChange = changed
  timer?.stop()
  const round = () => mayRead('mail') && listAccounts().forEach(everything)
  timer = scheduler.every(EVERY, round)
  whenShownAgain('mail', round)
  listAccounts().forEach(everything)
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
  syncers.delete(id)
  syncer?.idle?.stop()
  // A sync in progress fails at its next step; once this resolves it has released the account's mail.
  await syncer?.queue.catch(() => {})
  const client = await syncer?.client?.catch(() => null)
  await logOut(client)
}
onForget(stop)
onSignedInAgain(stop)

/** Syncs every cached folder of an account, starting with the ones the list opens first. */
export async function everything(account: Account) {
  if (!onChange) return
  try {
    const asked = Date.now()
    const list = (await mailFolders.folders(account)).filter((f) => providerOf(account).syncs(f.role))
    const listed = mailFolders.statusesListedSince(account.id, asked)
    const rank = (f: { role: string | null }) => (FIRST_ROLES.includes(f.role as string) ? FIRST_ROLES.indexOf(f.role as string) : FIRST_ROLES.length)
    await Promise.all(list.toSorted((a, b) => rank(a) - rank(b)).map((f) => soon(account, f.path, { listed: listed.get(f.path) })))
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
  let syncer = syncers.get(account.id)
  if (!syncer) syncers.set(account.id, (syncer = { client: null, queue: Promise.resolve(), waiting: new Map(), seen: new Map(), skipped: new Set(), suspect: new Map(), hangUps: 0, heard: new Set(), listed: new Map() }))
  if (heard) syncer.heard.add(path)
  if (listed) syncer.listed.set(path, listed)
  else syncer.listed.delete(path)
  const waiting = syncer.waiting.get(path)
  if (waiting) return waiting
  syncer.idle?.stop()
  const run = syncer.queue.then(async () => {
    syncer.waiting.delete(path)
    if (syncers.get(account.id) !== syncer) return 0
    try {
      // Changes the user made offline are sent to the server first, or the sync would restore the old state; changes made
      // while the sync runs are left alone.
      await outbox.ready(account.id)
      syncer.touched = outbox.watch(account.id, path)
      const changes = await during('sync', () => sync(account, syncer, path))
      log.recovered(`sync ${account.id} ${path}`)
      return changes
    } catch (error) {
      if (!(error as Stopped).stopped) log.failing(`sync ${account.id} ${path}`, 'sync: failed', { account: account.id, folder: path, error })
      // The next sync reconnects; this connection is closed rather than abandoned, since the server counts it until it times out.
      const was = syncer.client
      syncer.client = null
      was?.then(logOut, () => {})
      return 0
    } finally {
      syncer.touched?.stop()
      syncer.touched = null
    }
  })
  syncer.waiting.set(path, run)
  syncer.queue = run
  run.then(() => {
    if (syncer.queue !== run) return
    syncer.idle?.stop()
    syncer.idle = scheduler.after(timing.idle, () => letGo(syncer))
  })
  return run
}

/** Logs the sync connection out once its syncs are done; the next sync reconnects. */
function letGo(syncer: Syncer) {
  if (syncer.waiting.size) return
  const was = syncer.client
  syncer.client = null
  was?.then(logOut, () => {})
}

/** The cutoff from which text, HTML and inline images are stored: Settings → Advanced's days (0 for all), else KEPT_DAYS. */
export function keptSince(now = Date.now()) {
  const kept = Number(settings().keepMail ?? KEPT_DAYS)
  const days = Number.isFinite(kept) && kept >= 0 ? kept : KEPT_DAYS
  // A day count reaching back before any possible date keeps everything.
  const since = new Date(days > 0 ? now - days * 24 * 3600_000 : 0)
  return (Number.isNaN(since.getTime()) ? new Date(0) : since).toISOString()
}

/** Deletes stored text, HTML and images older than the Settings → Advanced cutoff, e.g. after the period was shortened. */
export const trimMail = () => cache.dropOld(keptSince())

/**
 * The cutoff from which raw sources are stored so mail opens fully offline, attachments included: Settings →
 * Advanced's days, else ORIGINALS_DAYS, and no further back than text and HTML are kept (they are derived from the
 * source). Null when the setting is 0 (keep none).
 */
function originalsSince(now = Date.now()) {
  const days = Number(settings().keepOriginals ?? ORIGINALS_DAYS)
  if (days === 0) return null
  const since = new Date(now - (Number.isFinite(days) && days > 0 ? days : ORIGINALS_DAYS) * 24 * 3600_000).toISOString()
  const kept = keptSince(now)
  return since > kept ? since : kept
}

/** Deletes stored raw sources older than the Settings → Advanced cutoff, or all of them when none are kept. */
export const trimOriginals = () => cache.dropOldSources(originalsSince() ?? new Date(8.64e15).toISOString())

/** The cutoff from which plain text is cached for search; words in older mail are found by asking the server. */
export function textSince(now = new Date()) {
  const since = new Date(keptSince(now.getTime()))
  return `${since.getFullYear()}/${since.getMonth() + 1}/${since.getDate()}`
}

/** The path of the folder open on the connection, if any. */
const openPath = (client: ImapFlow) => (client.mailbox ? client.mailbox.path : undefined)

/** The sync connection with `path` open, reconnecting if the server hung up. */
async function reopened(account: Account, syncer: Syncer, path: string) {
  const client = await connection(account, syncer)
  if (openPath(client) !== path) await client.mailboxOpen(path)
  return client
}

/**
 * Fetches with `fetch(client, uids)` (returning a Map by UID) and passes the result to `keep` along with the requested
 * UIDs, in one batch where possible. If the server fails or hangs up on a batch (Gmail does for a message it can't
 * read), the batch is halved until the failing message is alone so the rest still arrives; resolves to the UIDs that
 * failed alone. After HANG_UPS in this sync it fails, storing the last failing batch as `suspect` for the next sync;
 * being unable to reach the server fails it too.
 */
async function tolerant<F>(account: Account, syncer: Syncer, path: string, uids: number[], fetch: Fetch<F>, keep: (got: Map<number, F>, uids: number[]) => unknown): Promise<number[]> {
  const client = await reopened(account, syncer, path)
  const suspect = suspectIn(syncer, path)
  let got: Map<number, F>
  try {
    got = await fetch(client, uids)
  } catch (error) {
    syncer.hangUps += 1
    if (syncer.hangUps >= HANG_UPS) {
      uids.forEach((uid) => suspect.add(uid))
      throw error
    }
    await scheduler.pause(timing.pause * syncer.hangUps)
    if (uids.length === 1) {
      suspect.delete(uids[0])
      log.warn('sync: the server failed on a message', { account: account.id, folder: path, uid: uids[0], error })
      return uids
    }
    const half = Math.ceil(uids.length / 2)
    return [...(await tolerant(account, syncer, path, uids.slice(0, half), fetch, keep)), ...(await tolerant(account, syncer, path, uids.slice(half), fetch, keep))]
  }
  // An account stopped in the meantime (e.g. removed) stores nothing more.
  alive(account, syncer)
  // A failure while storing is local, not the server's, so it fails the sync.
  await keep(got, uids)
  uids.forEach((uid) => suspect.delete(uid))
  return []
}

/** Messages a fetch failed on when the folder's sync stopped; later fetches request them separately from the rest. */
function suspectIn(syncer: Syncer, path: string) {
  if (!syncer.suspect.has(path)) syncer.suspect.set(path, new Set())
  return syncer.suspect.get(path)!
}

/** Splits `uids` into two lists: those a fetch failed on previously and the rest, so the rest isn't held up. */
function inTurn(syncer: Syncer, path: string, uids: number[]) {
  const suspect = suspectIn(syncer, path)
  return [uids.filter((uid) => !suspect.has(uid)), uids.filter((uid) => suspect.has(uid))].filter((list) => list.length)
}

/**
 * Fetches `uids` as `tolerant` does and stores each result with `put` as a Map by UID of `value(result)`, or `none` for
 * messages the server no longer has or that failed alone, so neither is requested again.
 */
async function eachKept<F, V>(account: Account, syncer: Syncer, path: string, uids: number[], fetch: Fetch<F>, value: (m: F) => V | Promise<V>, none: V, put: (kept: Map<number, V>) => void) {
  for (const list of inTurn(syncer, path, uids)) {
    const failed = await tolerant(account, syncer, path, list, fetch, async (got, asked) => {
      const kept = new Map(asked.map((uid) => [uid, none]))
      for (const [uid, m] of got) kept.set(uid, await value(m))
      put(kept)
    })
    if (failed.length) put(new Map(failed.map((uid) => [uid, none])))
  }
}

/** Fetches with `query` and returns the results keyed by UID. */
const byUid = (query: Query): Fetch<Fetched> => async (client, uids) => new Map((await client.fetchAll(imap.pack(uids), query, { uid: true })).map((m) => [m.uid, m]))

/**
 * Fetches the headers of new messages (SUMMARY), with fewer fields for messages the server fails on, passing each part to
 * `keep` as it arrives; a message that still fails is skipped in this and later syncs until Dispatch restarts.
 */
async function headersOf(account: Account, syncer: Syncer, path: string, uids: number[], keep: (fetched: Map<number, Fetched>) => unknown) {
  const failed = await tolerant(account, syncer, path, uids, byUid(finding.SUMMARY), keep)
  for (const uid of failed) {
    let got = false
    for (const [i, query] of less().entries()) {
      await tolerant(account, syncer, path, [uid], byUid(query), async (fetched) => {
        if (fetched.size) (await keep(fetched), (got = true))
      })
      if (!got) continue
      log.info('sync: fetched a message with less', { account: account.id, folder: path, uid, without: i ? 'header fields and text' : 'text' })
      break
    }
    if (!got) syncer.skipped.add(`${path} ${uid}`)
  }
}

/**
 * Throws a stop signal once the account's syncing was stopped, or the folder was cleared, renamed or deleted while it
 * synced: a sync in progress then discards its work instead of storing it.
 */
function alive(account: Account, syncer: Syncer) {
  if (syncers.get(account.id) !== syncer || syncer.touched?.whole()) throw Object.assign(new Error('The sync was stopped.'), { stopped: true })
}

async function connection(account: Account, syncer: Syncer) {
  alive(account, syncer)
  const open = await syncer.client?.catch(() => null)
  if (open?.usable) return open
  // With QRESYNC, selecting a folder reports what changed since the last sync.
  const connecting = imap.connection(account, { qresync: true })
  syncer.client = connecting
  const client = await connecting
  // A released connection is closed later, after the next may have opened; it still needs to log out.
  client.on('close', () => syncer.client === connecting && (syncer.client = null))
  return client
}

/**
 * A folder's STATUS, compared with what the last sync saw: unchanged UIDVALIDITY, UIDNEXT and message count mean no mail
 * came or went, and with CONDSTORE an unchanged HIGHESTMODSEQ means no flag changed. Every host supports STATUS.
 */
const statusOf = (box: Pick<Partial<Box>, 'uidValidity' | 'uidNext' | 'exists' | 'highestModseq'> & { messages?: number }): Status => ({
  uidvalidity: String(box.uidValidity),
  uidNext: Number(box.uidNext),
  messages: Number(box.exists ?? box.messages),
  modseq: box.highestModseq ? String(box.highestModseq) : null,
})
const same = (a: Status, b: Status) => a.uidvalidity === b.uidvalidity && a.uidNext === b.uidNext && a.messages === b.messages && a.modseq === b.modseq

/**
 * Whether nothing changed in the folder since the last sync, so it can be skipped; STATUS answers this without SELECT,
 * and the folders' listing without a connection of the sync's own where the host lists their status with them.
 */
async function unchanged(account: Account, syncer: Syncer, path: string) {
  const seen = syncer.seen.get(path)
  const listed = syncer.listed.get(path)
  syncer.listed.delete(path)
  if (!seen || !cached.folder(account.id, path)?.complete) return false
  if (!seen.status.modseq && seen.at < Date.now() - FLAGS_EVERY) return false
  if (cache.wantingBodies(account.id, path, keptSince(), 1).length) return false
  if (cache.wantingHtml(account.id, path, keptSince(), 1).length) return false
  if (cache.imageBytes() < IMAGES_TOTAL && cache.wantingImages(account.id, path, keptSince(), 1).length) return false
  const originals = originalsSince()
  if (originals && cache.sourceBytes() < SOURCES_TOTAL && cache.wantingSources(account.id, path, originals, 1).length) return false
  if (cache.wantingZones(account.id, path, keptSince(), 1).length) return false
  if (!seen.status.modseq && allFlagsDue(cached.folder(account.id, path))) return false
  if (listed) return same(statusOf(listed), seen.status)
  const client = await connection(account, syncer)
  // For the folder this connection has open, STATUS may reflect only what the connection has heard, not the current state.
  if (openPath(client) === path) return false
  const now = await client.status(path, { messages: true, uidNext: true, uidValidity: true, highestModseq: Boolean(seen.status.modseq) })
  return same(statusOf(now as StatusObject), seen.status)
}

async function sync(account: Account, syncer: Syncer, path: string) {
  syncer.hangUps = 0
  // A change the server reported is examined whatever STATUS says; changes reported after this sync starts get a sync of their own.
  if (!syncer.heard.delete(path) && (await unchanged(account, syncer, path))) return 0
  const client = await connection(account, syncer)
  let state = cached.folder(account.id, path)
  const { box, vanished, flagged } = await open(client, path, state)
  alive(account, syncer)
  const live = () => alive(account, syncer)
  const uidvalidity = String(box.uidValidity)
  const modseq = box.highestModseq ? String(box.highestModseq) : null
  const status = statusOf(box)
  // A different UIDVALIDITY means the UIDs now refer to other messages.
  if (state && state.uidvalidity !== uidvalidity) {
    cache.dropFolder(account.id, path)
    // The failed fetches concerned the old folder; those UIDs now belong to other messages.
    for (const key of syncer.skipped) if (key.startsWith(`${path} `) && /^\d+$/.test(key.slice(path.length + 1))) syncer.skipped.delete(key)
    syncer.suspect.delete(path)
    state = null
  }
  const touched = syncer.touched!
  const found = (state && box.qresync && (await resynced(account, client, path, state, box, vanished, flagged, live, touched))) || (await compared(account, client, path, state, box, modseq, live, touched))
  const { gone, flags } = found
  const wanted = found.missing.filter((uid) => !syncer.skipped.has(`${path} ${uid}`))
  const keep = async (fetched: Map<number, Fetched>) => {
    const summarised = await mailMessages.summaries(account, path, [...fetched.values()], { full: true })
    cache.put(account.id, path, summarised)
    if (path === 'INBOX') wokenElsewhere(account.id, summarised.map((m) => m.messageId))
    // An interrupted first sync resumes from here next time.
    if (!state) state = (cache.saveFolder(account.id, path, { uidvalidity }), cached.folder(account.id, path))
  }
  for (const list of inTurn(syncer, path, wanted)) {
    for (let i = 0; i < list.length; ) await headersOf(account, syncer, path, list.slice(i, (i += i ? BATCH : FIRST)), keep)
  }
  live()
  // The first sync fetched every message's flags together with its headers.
  const flagsChecked = found.allFlags || !found.state ? new Date().toISOString() : null
  cache.saveFolder(account.id, path, { uidvalidity, modseq, complete: true, uidnext: Number(box.uidNext) || null, flagsChecked })
  syncer.seen.set(path, { status, at: Date.now() })
  // On Gmail: find out which messages other folders already have and share their cached data before fetching anything again.
  const ids = await emailIds(account, syncer, path)
  // The newest mail is fetched whole (text, HTML, images and files derive from the source); older mail piece by piece.
  const sources = await recentSources(account, syncer, path)
  const bodies = await recentBodies(account, syncer, path)
  const html = await recentHtml(account, syncer, path)
  const images = await recentImages(account, syncer, path)
  const files = await attachedFiles(account, syncer, path)
  const zones = await senderZones(account, syncer, path)
  const meetings = await meetingMail(account, syncer, path)
  // Messages that left the folder leave orphaned source files, which are swept here.
  if (gone.length || !found.state) cache.sweep()
  const changes = gone.length + wanted.length + flags
  if (changes || ids || bodies || html || images || files || zones || meetings || sources) log.info('sync: synced', { account: account.id, folder: path, qresync: Boolean(found.qresync), new: wanted.length, gone: gone.length, flags, ids, bodies, html, images, files, zones, meetings, sources })
  // New HTML can supply a row's action link and a better preview.
  if (changes || html || ids) onChange?.(account.id)
  const more = bodies === BODIES || html === HTMLS || images === IMAGES || files === FILES || zones === ZONES || meetings === MEETINGS || sources === SOURCES
  // Skipped for an account stopped in the meantime, which soon() would otherwise start syncing again.
  if (more && syncers.get(account.id) === syncer) soon(account, path)
  return changes
}

/**
 * SELECTs a folder (also if already open) to see its current state; only this queue uses the connection. With QRESYNC
 * and a previously synced folder it also asks what changed since: `vanished` (UIDs that went) and `flagged` (changed
 * flags by UID).
 */
async function open(client: ImapFlow, path: string, state: State | null): Promise<{ box: Box; vanished: number[]; flagged: Map<number, Set<string>> }> {
  const vanished: number[] = []
  const flagged: Map<number, Set<string>> = new Map()
  const resync = Boolean(state?.complete && state.modseq && state.uidnext && client.enabled.has('QRESYNC'))
  if (!resync) return { box: await client.mailboxOpen(path), vanished, flagged }
  const heardGone = (e: { vanished?: boolean; path: string; uid: number }) => e.vanished && e.path === path && vanished.push(e.uid)
  const heardFlags = (e: { uid?: number; path: string; flags: Set<string> }) => e.uid && e.path === path && flagged.set(e.uid, e.flags)
  client.on('expunge', heardGone)
  client.on('flags', heardFlags)
  try {
    return { box: await client.mailboxOpen(path, { uidValidity: state!.uidvalidity as string, changedSince: state!.modseq as string }), vanished, flagged }
  } finally {
    client.off('expunge', heardGone)
    client.off('flags', heardFlags)
  }
}

/**
 * What changed in a folder according to QRESYNC, plus new mail above the UIDNEXT of the last sync. Null if the cache
 * wouldn't then have as many messages as the folder, which compared() corrects. Changes the user made meanwhile
 * (`touched`) are left as the cache has them.
 */
async function resynced(account: Account, client: ImapFlow, path: string, state: State, box: Box, vanished: number[], flagged: Map<number, Set<string>>, live: () => void, touched: Watch): Promise<Found | null> {
  const known = new Set(cache.uids(account.id, path))
  const gone = touched.untouched(vanished.filter((uid) => known.has(uid)))
  // `n:*` always includes the newest message, even if its UID is below n.
  const uidnext = state.uidnext as number
  const newer = Number(box.uidNext) > uidnext ? await searched(client, { uid: `${uidnext}:*` }) : []
  live()
  const missing = touched.untouched(newer.filter((uid) => uid >= uidnext && !known.has(uid))).sort((a, b) => b - a)
  // Placeholder UIDs await the server's real UIDs; the server's folder count doesn't include them.
  const there = [...known].filter((uid) => uid > 0).length
  if (there - gone.length + missing.length !== box.exists) return null
  cache.remove(account.id, path, gone)
  const inDrafts = mailMessages.isDrafts(account.id, path)
  const changed = new Set(touched.untouched([...flagged.keys()]))
  const flags = cache.putFlags(account.id, path, new Map([...flagged].filter(([uid]) => changed.has(uid)).map(([uid, list]) => [uid, mailMessages.flagsOf({ flags: list }, inDrafts)])))
  return { gone, missing, flags, state, qresync: true }
}

/**
 * What changed in a folder, found by comparing its UIDs with the cached ones, plus flag changes from changedFlags.
 * Changes the user made meanwhile (`touched`) are left as the cache has them.
 */
async function compared(account: Account, client: ImapFlow, path: string, state: State | null, box: Box, modseq: string | null, live: () => void, touched: Watch): Promise<Found> {
  const kept = cache.uids(account.id, path)
  const there = await uidsThere(client, state, box, kept.filter((uid) => uid > 0))
  live()
  const has = new Set(there)
  const gone = touched.untouched(kept.filter((uid) => !has.has(uid)))
  cache.remove(account.id, path, gone)
  const { flags, all } = state ? await changedFlags(account, client, path, state, modseq, kept.filter((uid) => has.has(uid)), live, touched) : { flags: 0, all: false }
  const known = new Set(kept)
  const missing = touched.untouched(there.filter((uid) => !known.has(uid))).sort((a, b) => b - a)
  return { gone, missing, flags, allFlags: all, state }
}

/**
 * The folder's UIDs. When the copy's (`onServer`) and those given since the last sync (UIDNEXT) add up to the folder's
 * count, none went, and only the new ones are searched for. Gmail's HIGHESTMODSEQ is the account's, so its folders are
 * synced again after any change anywhere; this spares them a search of all their UIDs, which in All Mail is most of the
 * sync's work.
 */
async function uidsThere(client: ImapFlow, state: State | null, box: Box, onServer: number[]) {
  if (!box.exists) return []
  const since = state?.complete ? state.uidnext : null
  if (since) {
    // `n:*` always includes the newest message, even if its UID is below n.
    const newer = Number(box.uidNext) > since ? (await searched(client, { uid: `${since}:*` })).filter((uid) => uid >= since) : []
    if (onServer.length + newer.length === box.exists) return [...onServer, ...newer]
  }
  return searched(client, { all: true })
}

/**
 * The UIDs UID SEARCH returns. ImapFlow returns false for a failed search; that stops the folder's sync instead of being
 * read as "no such messages", which would delete them from the cache.
 */
async function searched(client: ImapFlow, query: SearchObject) {
  const uids = await client.search(query, { uid: true })
  if (!Array.isArray(uids)) throw new Error(t('The server would not search the folder.'))
  return uids
}

/** Whether a folder on a host without CONDSTORE is due for a fetch of all its messages' flags. */
const allFlagsDue = (state: State | null) => !state?.flagsChecked || Date.parse(state.flagsChecked) < Date.now() - ALL_FLAGS_EVERY

/**
 * Updates cached flags (and Gmail labels): with CONDSTORE what changed since `state.modseq`, otherwise those of the
 * newest messages plus all messages once a day, except messages the user changed meanwhile (`touched`). Returns how many
 * changed and whether all were fetched.
 */
async function changedFlags(account: Account, client: ImapFlow, path: string, state: State, modseq: string | null, uids: number[], live: () => void, touched: Watch) {
  if (!uids.length) return { flags: 0, all: false }
  const query = { uid: true, flags: true, labels: providerOf(account).labels }
  let fetched: Fetched[]
  let all = false
  if (modseq && state.modseq && client.enabled.has('CONDSTORE')) {
    if (modseq === state.modseq) return { flags: 0, all: false }
    fetched = await client.fetchAll('1:*', query, { uid: true, changedSince: BigInt(state.modseq) })
  } else if ((all = allFlagsDue(state))) {
    fetched = await client.fetchAll('1:*', query)
  } else {
    fetched = await client.fetchAll(imap.pack(uids.toSorted((a, b) => b - a).slice(0, FLAGS)), query, { uid: true })
  }
  live()
  const changed = new Set(touched.untouched(fetched.map((m) => m.uid)))
  fetched = fetched.filter((m) => changed.has(m.uid))
  const inDrafts = mailMessages.isDrafts(account.id, path)
  const flags = cache.putFlags(account.id, path, new Map(fetched.filter((m) => m.flags).map((m) => [m.uid, mailMessages.flagsOf(m, inDrafts)])))
  return { flags: flags + cache.putLabels(account.id, path, new Map(fetched.flatMap((m): [number, string[]][] => (m.labels ? [[m.uid, mailMessages.ownLabels(m.labels)]] : [])))), all }
}

/** Fetches the HTML of the newest messages that lack stored HTML, up to HTMLS; returns how many. */
async function recentHtml(account: Account, syncer: Syncer, path: string) {
  const since = keptSince()
  let done = 0
  while (done < HTMLS) {
    const uids = cache.wantingHtml(account.id, path, since, Math.min(100, HTMLS - done))
    if (!uids.length) break
    await eachKept(account, syncer, path, uids, mailMessages.htmlOf, (html) => html, '', (html) => cache.putHtml(account.id, path, html))
    done += uids.length
  }
  return done
}

/**
 * Fetches inline images that recent messages' HTML shows from their own parts, up to IMAGES messages; returns how many.
 * Runs after the HTML in the same round, for the same days, and stops once stored images reach IMAGES_TOTAL.
 */
async function recentImages(account: Account, syncer: Syncer, path: string) {
  const since = keptSince()
  let done = 0
  while (done < IMAGES && cache.imageBytes() < IMAGES_TOTAL) {
    const wanting = cache.wantingImages(account.id, path, since, Math.min(50, IMAGES - done))
    if (!wanting.length) break
    const of = new Map(wanting.map((w) => [w.uid, w]))
    const fetch = (client: ImapFlow, uids: number[]) => mailMessages.imagesOf(client, uids.map((uid) => of.get(uid)!))
    await eachKept(account, syncer, path, [...of.keys()], fetch, (images) => images, [], (images) => cache.putImages(account.id, path, images))
    done += wanting.length
  }
  return done
}

/**
 * Fetches recent messages as raw source, up to SOURCES, so they open fully offline, and stores the text, HTML, images
 * and attachment names derived from them (so the separate fetches find them already stored); returns how many. This
 * runs first in a sync round, for the days Settings → Advanced sets, and stops at SOURCES_TOTAL; a message too large
 * to store gets its parts fetched individually instead.
 */
async function recentSources(account: Account, syncer: Syncer, path: string) {
  const since = originalsSince()
  let done = 0
  while (since && done < SOURCES && cache.sourceBytes() < SOURCES_TOTAL) {
    const uids = cache.wantingSources(account.id, path, since, Math.min(50, SOURCES - done))
    if (!uids.length) break
    const whole = async (m: Parameters<typeof mailMessages.piecesOf>[0]) => ({ source: m.source, ...(await mailMessages.piecesOf(m)) })
    await eachKept(account, syncer, path, uids, mailMessages.sourcesOf, whole, null, (kept) => {
      cache.putSources(account.id, path, new Map([...kept].map(([uid, m]) => [uid, m?.source ?? null])))
      const of = <P extends 'body' | 'headers' | 'html' | 'images' | 'files'>(piece: P) => new Map([...kept].flatMap(([uid, m]): [number, NonNullable<typeof m>[P]][] => (m ? [[uid, m[piece]]] : [])))
      cache.putBodies(account.id, path, of('body'))
      cache.putHeaders(account.id, path, of('headers'))
      cache.putHtml(account.id, path, of('html'))
      cache.putImages(account.id, path, of('images'))
      cache.putFiles(account.id, path, of('files'))
      originalsKept(account, path, [...kept].flatMap(([uid, m]) => (m?.source ? [uid] : [])))
    })
    done += uids.length
  }
  return done
}

/** Fetches the plain text of recent messages that lack stored text, up to BODIES; returns how many. */
async function recentBodies(account: Account, syncer: Syncer, path: string) {
  const since = keptSince()
  let done = 0
  while (done < BODIES) {
    const uids = cache.wantingBodies(account.id, path, since, Math.min(100, BODIES - done))
    if (!uids.length) break
    const read = async (m: Fetched) => ({ body: (await mailMessages.bodyText(m)).slice(0, mailMessages.BODY_MOST), headers: headOf(m.headers?.toString() ?? '') })
    await eachKept(account, syncer, path, uids, byUid(finding.BODY), read, { body: '', headers: '' }, (kept) => {
      cache.putBodies(account.id, path, new Map([...kept].map(([uid, m]) => [uid, m.body])))
      cache.putHeaders(account.id, path, new Map([...kept].map(([uid, m]) => [uid, m.headers])))
    })
    done += uids.length
  }
  return done
}

/**
 * Backfills the sender's UTC offset (from the Date header) of the last year's messages cached before it was stored, up
 * to ZONES; returns how many. Mail fetched since has it from the start.
 */
async function senderZones(account: Account, syncer: Syncer, path: string) {
  const since = keptSince()
  let done = 0
  while (done < ZONES) {
    const uids = cache.wantingZones(account.id, path, since, Math.min(1000, ZONES - done))
    if (!uids.length) break
    const date = (m: Fetched) => mailMessages.zoneIn(m.headers?.toString() ?? '')
    await eachKept(account, syncer, path, uids, byUid({ uid: true, headers: ['date'] }), date, '', (zones) => cache.putZones(account.id, path, zones))
    done += uids.length
  }
  return done
}

/**
 * Backfills whether messages concern a meeting (from their structure) for those cached before that was stored, up to
 * MEETINGS; returns how many. Mail fetched since has it from the start.
 */
async function meetingMail(account: Account, syncer: Syncer, path: string) {
  let done = 0
  while (done < MEETINGS) {
    const uids = cache.wantingMeetings(account.id, path, Math.min(1000, MEETINGS - done))
    if (!uids.length) break
    await eachKept(account, syncer, path, uids, byUid({ uid: true, bodyStructure: true, headers: ['content-class'] }), mailMessages.aboutMeeting, false, (meetings) => cache.putMeetings(account.id, path, meetings))
    done += uids.length
  }
  return done
}

/**
 * Backfills Gmail IDs for messages cached before they were stored (newer mail gets them with its headers); all of a
 * folder in one sync since they are small; '' where the host has none. Returns how many.
 */
async function emailIds(account: Account, syncer: Syncer, path: string) {
  let done = 0
  for (let uids: number[]; (uids =cacheGmail.wantingEmailIds(account.id, path, 5000)).length; done += uids.length) {
    await eachKept(account, syncer, path, uids, byUid({ uid: true, emailId: true }), (m) => m.emailId ?? '', '', (ids) => cacheGmail.putEmailIds(account.id, path, ids))
  }
  return done
}

/** Fetches the attachment names of messages that have attachments, up to FILES messages; returns how many. */
async function attachedFiles(account: Account, syncer: Syncer, path: string) {
  let done = 0
  while (done < FILES) {
    const uids = cache.wantingFiles(account.id, path, Math.min(100, FILES - done))
    if (!uids.length) break
    const names = (m: Fetched) => mailMessages.filesIn(m.bodyStructure)
    await eachKept(account, syncer, path, uids, byUid({ uid: true, bodyStructure: true }), names, [], (files) => cache.putFiles(account.id, path, files))
    done += uids.length
  }
  return done
}
