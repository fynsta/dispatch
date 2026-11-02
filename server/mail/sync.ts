import { listAccounts } from '../accounts/accounts.ts'
import { settings } from '../settings.ts'
import * as cache from './cache.ts'
import * as log from '../log.ts'
import * as mail from './mail.ts'
import * as outbox from './outbox.ts'
import * as scheduler from '../scheduler.ts'
import { during } from '../stalls.ts'
import { t } from '../words.ts'

/*
 * Keeps the copy of mail on this Mac (cache.js) in step with the servers, one folder at a time per account, over a
 * connection of the account's own, so that a long first sync does not hold up opening mail. Where the host has QRESYNC,
 * opening a folder says what went and which flags changed since the last sync, and what is new is above the UIDNEXT it
 * saw. Elsewhere each sync compares the UIDs the server has with those kept: what is new is fetched, newest first, and
 * what went is dropped; flags come from what changed since the last sync where the host has CONDSTORE, else from the
 * newest messages, and those of all once a day. Then the plain text of recent mail, the HTML of the newest, and the
 * names of attachments.
 */

const FIRST = 200 // the headers fetched first in a folder, after which its list shows from the copy
const BATCH = 1000 // headers at a time after those
const BODIES = 500 // plain texts per sync of a folder; a folder with more goes to the back of the queue for the rest
const FILES = 500 // messages per sync of a folder whose attachments' names are fetched, from their BODYSTRUCTURE
const ZONES = 2000 // messages per sync of a folder whose Date header is fetched for the sender's offset from UTC, as for plain texts
const MEETINGS = 2000 // messages per sync of a folder kept from before whose structure is fetched for whether it is about a meeting
const KEPT_DAYS = 365 // how far back the text and HTML of mail are kept unless Settings → Advanced says otherwise
const HTMLS = 200 // HTML parts per sync of a folder, as for plain texts
const IMAGES = 100 // messages per sync of a folder whose images are fetched, as for HTML, since each takes a fetch of its own
const IMAGES_TOTAL = 200 * 1024 * 1024 // the most all the images kept may come to; past it no more are fetched
const SOURCES = 200 // messages per sync of a folder kept as they came, as for HTML
const SOURCES_TOTAL = 5 * 1024 * 1024 * 1024 // the most all of them may come to, gzipped; past it no more are fetched
const ORIGINALS_DAYS = 90 // how far back mail is kept as it came unless Settings → Advanced says otherwise
const FLAGS = 2000 // the newest messages whose flags are checked on hosts without CONDSTORE
const ALL_FLAGS_EVERY = 24 * 3600_000 // and how often the flags of all of them are
const EVERY = 5 * 60_000
// On hosts without CONDSTORE, STATUS cannot tell of changed flags: their folders sync at least this often regardless.
const FLAGS_EVERY = 60 * 60_000
// The folders kept on Gmail, where labels are folders and All Mail has all of them.
const GMAIL = ['inbox', 'all', 'sent', 'drafts', 'spam', 'trash', 'snoozed']
// The order folders sync in the first time: what the list opens on first.
const FIRST_ROLES = ['inbox', 'sent', 'archive', 'all', 'drafts', 'snoozed']

type Account = import('../accounts/accounts.ts').Account
type ImapFlow = import('./mail.ts').ImapFlow
type Fetched = import('imapflow').FetchMessageObject
type Query = import('imapflow').FetchQueryObject
type Box = import('imapflow').MailboxObject & { qresync?: boolean }
type State = import('./cache.ts').FolderState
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
  touched?: Watch | null
  idle?: NodeJS.Timeout
}
type Stopped = Error & { stopped?: boolean }
/** Fetches `uids` and keys what came by UID. */
type Fetch<F> = (client: ImapFlow, uids: number[]) => Promise<Map<number, F>>
/** What a folder's UIDs came to against the copy: those that went and those missing, the flags and labels changed. */
type Found = { gone: number[]; missing: number[]; flags: number; allFlags?: boolean; state: State | null; qresync?: boolean }

// The headers of a message the server fails on with SUMMARY, as Gmail does on some ("BYE System Error"), asked for with
// less: without the start of its text, then without the header fields and its structure too.
const without = (query: Query, ...keys: string[]): Query => Object.fromEntries(Object.entries(query).filter(([key]) => !keys.includes(key)))
const less = () => [without(mail.SUMMARY, 'bodyParts'), without(mail.SUMMARY, 'bodyParts', 'headers', 'bodyStructure')]

// A server that hangs up on a fetch is given a moment before Dispatch connects again, longer after each time: Gmail, after a
// few in a row, signs nobody in for a while ("Temporary system problem"). After HANG_UPS in one sync of a folder the rest
// waits for the next sync, which starts with the fewest messages a fetch still failed on (`suspect`).
const HANG_UPS = 6
// The sync's connection is let go once nothing waits to sync for a minute, rather than held open between rounds: hosts count
// open connections against an account (Gmail allows 15, for every app), and the next round connects again.
export const timing = { pause: 2000, idle: 60_000 } // in milliseconds; tests shorten them

const syncers: Map<string, Syncer> = new Map() // account id → its connection, queue and what it knows of each folder
let onChange: ((accountId: string) => void) | null = null
let timer: import('../scheduler.ts').Loop | null = null

/** Starts syncing every account now and every five minutes; `changed(accountId)` hears when a sync changed the copy. */
export function start(changed: (accountId: string) => void) {
  onChange = changed
  timer?.stop()
  timer = scheduler.every(EVERY, () => listAccounts().forEach(everything))
  listAccounts().forEach(everything)
}

/** Stops syncing, and closes the connections. */
export async function stopAll() {
  onChange = null
  timer?.stop()
  await Promise.all([...syncers.keys()].map(stop))
}

/** Stops syncing an account, as when it is removed or signs in again. */
export async function stop(id: string) {
  const syncer = syncers.get(id)
  syncers.delete(id)
  clearTimeout(syncer?.idle)
  // What is under way fails at its next step, and has let go of the account's mail once this answers.
  await syncer?.queue.catch(() => {})
  const client = await syncer?.client?.catch(() => null)
  await client?.logout().catch(() => {})
}

/** Syncs every folder the copy keeps of an account, the ones the list opens on first. */
export async function everything(account: Account) {
  if (!onChange) return
  try {
    const list = (await mail.folders(account)).filter((f) => (account.kind === 'google' ? GMAIL.includes(f.role as string) : f.role !== 'starred'))
    const rank = (f: { role: string | null }) => (FIRST_ROLES.includes(f.role as string) ? FIRST_ROLES.indexOf(f.role as string) : FIRST_ROLES.length)
    await Promise.all(list.toSorted((a, b) => rank(a) - rank(b)).map((f) => soon(account, f.path)))
  } catch (error) {
    log.failing(`sync ${account.id}`, 'sync: could not list the folders', { account: account.id, error })
  }
}

/**
 * Syncs a folder of an account after whatever syncs before it; a folder already waiting is not queued twice.
 * Resolves to how many messages came, went or changed. With `heard`, the server has just said something changed in
 * it, which STATUS may not show (flags, without CONDSTORE), so it is not skipped as unchanged.
 */
export function soon(account: Account, path: string, { heard = false } = {}): Promise<number> {
  if (!onChange) return Promise.resolve(0)
  let syncer = syncers.get(account.id)
  if (!syncer) syncers.set(account.id, (syncer = { client: null, queue: Promise.resolve(), waiting: new Map(), seen: new Map(), skipped: new Set(), suspect: new Map(), hangUps: 0, heard: new Set() }))
  if (heard) syncer.heard.add(path)
  const waiting = syncer.waiting.get(path)
  if (waiting) return waiting
  clearTimeout(syncer.idle)
  const run = syncer.queue.then(async () => {
    syncer.waiting.delete(path)
    if (syncers.get(account.id) !== syncer) return 0
    try {
      // What the user did offline goes to the server first, or the sync would bring back what was there before; what they
      // do while it syncs, it leaves alone.
      await outbox.ready(account.id)
      syncer.touched = outbox.watch(account.id, path)
      const changes = await during('sync', () => sync(account, syncer, path))
      log.recovered(`sync ${account.id} ${path}`)
      return changes
    } catch (error) {
      if (!(error as Stopped).stopped) log.failing(`sync ${account.id} ${path}`, 'sync: failed', { account: account.id, folder: path, error })
      // The next sync connects again; this one is closed, not left open, as the server counts it until it times out.
      const was = syncer.client
      syncer.client = null
      was?.then((client) => client.logout()).catch(() => {})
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
    clearTimeout(syncer.idle)
    syncer.idle = setTimeout(() => letGo(syncer), timing.idle)
    syncer.idle.unref?.()
  })
  return run
}

/** Logs the sync's connection out, once its syncs are done; the next connects again. */
function letGo(syncer: Syncer) {
  if (syncer.waiting.size) return
  const was = syncer.client
  syncer.client = null
  was?.then((client) => client.logout()).catch(() => {})
}

/**
 * The moment from which on the text and HTML of mail, and the images it shows, are kept: Settings → Advanced's days (0 for
 * all of it), else KEPT_DAYS.
 */
export function keptSince(now = Date.now()) {
  const kept = Number(settings().keepMail ?? KEPT_DAYS)
  const days = Number.isFinite(kept) && kept >= 0 ? kept : KEPT_DAYS
  // Days that reach before any date there is keep all of it.
  const since = new Date(days > 0 ? now - days * 24 * 3600_000 : 0)
  return (Number.isNaN(since.getTime()) ? new Date(0) : since).toISOString()
}

/** Lets go of the text, HTML and images kept of mail older than Settings → Advanced keeps, as when it was made shorter. */
export const trimMail = () => cache.dropOld(keptSince())

/**
 * The moment from which on mail is kept as it came, so it opens offline in full, attachments and all: Settings →
 * Advanced's days, else ORIGINALS_DAYS, and no further back than text and HTML are kept, which are worked out from it;
 * null where it says 0, to keep none.
 */
export function originalsSince(now = Date.now()) {
  const days = Number(settings().keepOriginals ?? ORIGINALS_DAYS)
  if (days === 0) return null
  const since = new Date(now - (Number.isFinite(days) && days > 0 ? days : ORIGINALS_DAYS) * 24 * 3600_000).toISOString()
  const kept = keptSince(now)
  return since > kept ? since : kept
}

/** Lets go of the mail kept as it came older than Settings → Advanced keeps, or all of it where it keeps none. */
export const trimOriginals = () => cache.dropOldSources(originalsSince() ?? new Date(8.64e15).toISOString())

/** The day from which on plain text is kept, as search reads one: older mail's words are the server's to find. */
export function textSince(now = new Date()) {
  const since = new Date(keptSince(now.getTime()))
  return `${since.getFullYear()}/${since.getMonth() + 1}/${since.getDate()}`
}

/** The path of the folder a connection has open, if it has one. */
const openPath = (client: ImapFlow) => (client.mailbox ? client.mailbox.path : undefined)

/** The sync's connection with `path` open, connecting again if the server hung up. */
async function reopened(account: Account, syncer: Syncer, path: string) {
  const client = await connection(account, syncer)
  if (openPath(client) !== path) await client.mailboxOpen(path)
  return client
}

/**
 * Fetches with `fetch(client, uids)`, which gives a Map by UID, and hands what came to `keep` with the UIDs asked for, in one go as servers mostly
 * answer. Where the server fails or hangs up on a batch, as Gmail does on a message it can't read, the batch is halved
 * until that message is alone, so the rest comes all the same; resolves to the UIDs it failed on alone. Past HANG_UPS in
 * this sync it fails, the batch it failed on last kept as `suspect` for the next; not reaching the server fails it too.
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
    await new Promise((resolve) => setTimeout(resolve, timing.pause * syncer.hangUps))
    if (uids.length === 1) {
      suspect.delete(uids[0])
      log.warn('sync: the server failed on a message', { account: account.id, folder: path, uid: uids[0], error })
      return uids
    }
    const half = Math.ceil(uids.length / 2)
    return [...(await tolerant(account, syncer, path, uids.slice(0, half), fetch, keep)), ...(await tolerant(account, syncer, path, uids.slice(half), fetch, keep))]
  }
  // An account stopped meanwhile, as when removed, keeps nothing more.
  alive(account, syncer)
  // What goes wrong keeping it is this Mac's, not the server's: it fails the sync.
  await keep(got, uids)
  uids.forEach((uid) => suspect.delete(uid))
  return []
}

/** The messages of a folder a fetch failed on when its sync stopped, which later fetches ask for apart from the rest. */
function suspectIn(syncer: Syncer, path: string) {
  if (!syncer.suspect.has(path)) syncer.suspect.set(path, new Set())
  return syncer.suspect.get(path)!
}

/** `uids` in two lists, those a fetch failed on before last, so that the rest is not held up by them. */
function inTurn(syncer: Syncer, path: string, uids: number[]) {
  const suspect = suspectIn(syncer, path)
  return [uids.filter((uid) => !suspect.has(uid)), uids.filter((uid) => suspect.has(uid))].filter((list) => list.length)
}

/**
 * Fetches `uids` as `tolerant` does and keeps each part as it comes with `put`, a Map by UID of `value(what came)`, or `none`
 * for one the server no longer has or failed on alone, so that neither is asked for again.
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

/** Fetches with `query` and keys what came by UID. */
const byUid = (query: Query): Fetch<Fetched> => async (client, uids) => new Map((await client.fetchAll(mail.pack(uids), query, { uid: true })).map((m) => [m.uid, m]))

/**
 * Fetches the headers of new messages as SUMMARY has them, and with less for one the server fails on, handing each part to
 * `keep` as it comes; one it fails on even then is left out of this sync, and of later ones until Dispatch starts again.
 */
async function headersOf(account: Account, syncer: Syncer, path: string, uids: number[], keep: (fetched: Map<number, Fetched>) => unknown) {
  const failed = await tolerant(account, syncer, path, uids, byUid(mail.SUMMARY), keep)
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
 * Throws, as a stop, once the account's syncing has been stopped, or the folder was cleared, renamed or deleted while it
 * synced: what a sync under way then does is dropped, not kept.
 */
function alive(account: Account, syncer: Syncer) {
  if (syncers.get(account.id) !== syncer || syncer.touched?.whole()) throw Object.assign(new Error('The sync was stopped.'), { stopped: true })
}

async function connection(account: Account, syncer: Syncer) {
  alive(account, syncer)
  const open = await syncer.client?.catch(() => null)
  if (open?.usable) return open
  // With QRESYNC, opening a folder says what changed in it since the last sync.
  const connecting = mail.connection(account, { qresync: true })
  syncer.client = connecting
  const client = await connecting
  // One let go of closes later, once the next may be open: that one is still to log out.
  client.on('close', () => syncer.client === connecting && (syncer.client = null))
  return client
}

/**
 * What STATUS says of a folder, to compare with what the last sync saw: the same UIDVALIDITY, UIDNEXT and count mean no
 * mail came or went, and with CONDSTORE the same HIGHESTMODSEQ that no flag changed either. Every host has STATUS.
 */
const statusOf = (box: Pick<Partial<Box>, 'uidValidity' | 'uidNext' | 'exists' | 'highestModseq'> & { messages?: number }): Status => ({
  uidvalidity: String(box.uidValidity),
  uidNext: Number(box.uidNext),
  messages: Number(box.exists ?? box.messages),
  modseq: box.highestModseq ? String(box.highestModseq) : null,
})
const same = (a: Status, b: Status) => a.uidvalidity === b.uidvalidity && a.uidNext === b.uidNext && a.messages === b.messages && a.modseq === b.modseq

/** Whether nothing in the folder changed since the last sync, so it need not be synced; STATUS answers that without SELECT. */
async function unchanged(account: Account, syncer: Syncer, client: ImapFlow, path: string) {
  const seen = syncer.seen.get(path)
  if (!seen || !cache.folder(account.id, path)?.complete) return false
  if (!seen.status.modseq && seen.at < Date.now() - FLAGS_EVERY) return false
  if (cache.wantingBodies(account.id, path, keptSince(), 1).length) return false
  if (cache.wantingHtml(account.id, path, keptSince(), 1).length) return false
  if (cache.imageBytes() < IMAGES_TOTAL && cache.wantingImages(account.id, path, keptSince(), 1).length) return false
  const originals = originalsSince()
  if (originals && cache.sourceBytes() < SOURCES_TOTAL && cache.wantingSources(account.id, path, originals, 1).length) return false
  if (cache.wantingZones(account.id, path, keptSince(), 1).length) return false
  if (!seen.status.modseq && allFlagsDue(cache.folder(account.id, path))) return false
  // Of the folder this connection has open, STATUS may say what the connection has heard, not what is there now.
  if (openPath(client) === path) return false
  const now = await client.status(path, { messages: true, uidNext: true, uidValidity: true, highestModseq: Boolean(seen.status.modseq) })
  return same(statusOf(now as import('imapflow').StatusObject), seen.status)
}

async function sync(account: Account, syncer: Syncer, path: string) {
  syncer.hangUps = 0
  const client = await connection(account, syncer)
  // What the server said changed is looked at whatever STATUS says; what it says after this one starts is a sync of its own.
  if (!syncer.heard.delete(path) && (await unchanged(account, syncer, client, path))) return 0
  let state = cache.folder(account.id, path)
  const { box, vanished, flagged } = await open(client, path, state)
  alive(account, syncer)
  const live = () => alive(account, syncer)
  const uidvalidity = String(box.uidValidity)
  const modseq = box.highestModseq ? String(box.highestModseq) : null
  const status = statusOf(box)
  // Another UIDVALIDITY means the UIDs name other messages now.
  if (state && state.uidvalidity !== uidvalidity) {
    cache.dropFolder(account.id, path)
    // The messages a fetch failed on were of the folder as it was: their UIDs are other messages' now.
    for (const key of syncer.skipped) if (key.startsWith(`${path} `) && /^\d+$/.test(key.slice(path.length + 1))) syncer.skipped.delete(key)
    syncer.suspect.delete(path)
    state = null
  }
  const touched = syncer.touched!
  const found = (state && box.qresync && (await resynced(account, client, path, state, box, vanished, flagged, live, touched))) || (await compared(account, client, path, state, box, modseq, live, touched))
  const { gone, flags } = found
  const wanted = found.missing.filter((uid) => !syncer.skipped.has(`${path} ${uid}`))
  const keep = async (fetched: Map<number, Fetched>) => {
    cache.put(account.id, path, await mail.summaries(account, path, [...fetched.values()], { full: true }))
    // A first sync cut short goes on from here the next time.
    if (!state) state = (cache.saveFolder(account.id, path, { uidvalidity }), cache.folder(account.id, path))
  }
  for (const list of inTurn(syncer, path, wanted)) {
    for (let i = 0; i < list.length; ) await headersOf(account, syncer, path, list.slice(i, (i += i ? BATCH : FIRST)), keep)
  }
  live()
  // A first sync fetched every message's flags with its headers.
  const flagsChecked = found.allFlags || !found.state ? new Date().toISOString() : null
  cache.saveFolder(account.id, path, { uidvalidity, modseq, complete: true, uidnext: Number(box.uidNext) || null, flagsChecked })
  syncer.seen.set(path, { status, at: Date.now() })
  // On Gmail, which messages its other folders have, whose copies there share what they have, before any of it is fetched again.
  const ids = await emailIds(account, syncer, path)
  // The newest mail whole, with its text, HTML, images and files from it; older mail's piece by piece.
  const sources = await recentSources(account, syncer, path)
  const bodies = await recentBodies(account, syncer, path)
  const html = await recentHtml(account, syncer, path)
  const images = await recentImages(account, syncer, path)
  const files = await attachedFiles(account, syncer, path)
  const zones = await senderZones(account, syncer, path)
  const meetings = await meetingMail(account, syncer, path)
  // Messages that left the folder leave their files behind.
  if (gone.length || !found.state) cache.sweep()
  const changes = gone.length + wanted.length + flags
  if (changes || ids || bodies || html || images || files || zones || meetings || sources) log.info('sync: synced', { account: account.id, folder: path, qresync: Boolean(found.qresync), new: wanted.length, gone: gone.length, flags, ids, bodies, html, images, files, zones, meetings, sources })
  // New HTML can give rows a page to point to and a better preview.
  if (changes || html || ids) onChange?.(account.id)
  const more = bodies === BODIES || html === HTMLS || images === IMAGES || files === FILES || zones === ZONES || meetings === MEETINGS || sources === SOURCES
  // Not for an account stopped meanwhile, which soon() would start syncing again.
  if (more && syncers.get(account.id) === syncer) soon(account, path)
  return changes
}

/**
 * SELECTs a folder, also one open already: it says what the folder has now; only this queue uses the connection. With
 * QRESYNC and a folder synced before it is asked what changed since: `vanished`, the UIDs that went, and `flagged`, the
 * flags that changed, by UID.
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
 * What changed in a folder as QRESYNC told it, and the new mail above the UIDNEXT the last sync saw; null if the copy
 * would then not have as many messages as the folder, which compared() puts right. What the user changed meanwhile
 * (`touched`) is left as the copy has it.
 */
async function resynced(account: Account, client: ImapFlow, path: string, state: State, box: Box, vanished: number[], flagged: Map<number, Set<string>>, live: () => void, touched: Watch): Promise<Found | null> {
  const known = new Set(cache.uids(account.id, path))
  const gone = touched.untouched(vanished.filter((uid) => known.has(uid)))
  // `n:*` always names the newest message, even one below n.
  const uidnext = state.uidnext as number
  const newer = Number(box.uidNext) > uidnext ? await searched(client, { uid: `${uidnext}:*` }) : []
  live()
  const missing = touched.untouched(newer.filter((uid) => uid >= uidnext && !known.has(uid))).sort((a, b) => b - a)
  // Stand-ins wait for the server's UIDs: the folder does not count them.
  const there = [...known].filter((uid) => uid > 0).length
  if (there - gone.length + missing.length !== box.exists) return null
  cache.remove(account.id, path, gone)
  const inDrafts = mail.isDrafts(account.id, path)
  const changed = new Set(touched.untouched([...flagged.keys()]))
  const flags = cache.putFlags(account.id, path, new Map([...flagged].filter(([uid]) => changed.has(uid)).map(([uid, list]) => [uid, mail.flagsOf({ flags: list }, inDrafts)])))
  return { gone, missing, flags, state, qresync: true }
}

/**
 * What changed in a folder, found by comparing its UIDs with those kept, and its flags as changedFlags brings them; what
 * the user changed meanwhile (`touched`) is left as the copy has it.
 */
async function compared(account: Account, client: ImapFlow, path: string, state: State | null, box: Box, modseq: string | null, live: () => void, touched: Watch): Promise<Found> {
  const there = box.exists ? await searched(client, { all: true }) : []
  live()
  const kept = cache.uids(account.id, path)
  const has = new Set(there)
  const gone = touched.untouched(kept.filter((uid) => !has.has(uid)))
  cache.remove(account.id, path, gone)
  const { flags, all } = state ? await changedFlags(account, client, path, state, modseq, kept.filter((uid) => has.has(uid)), live, touched) : { flags: 0, all: false }
  const known = new Set(kept)
  const missing = touched.untouched(there.filter((uid) => !known.has(uid))).sort((a, b) => b - a)
  return { gone, missing, flags, allFlags: all, state }
}

/**
 * The UIDs UID SEARCH finds. ImapFlow answers one that failed with false: that stops the folder's sync, rather than reading
 * as a folder without those messages, which would take them out of the copy.
 */
async function searched(client: ImapFlow, query: import('imapflow').SearchObject) {
  const uids = await client.search(query, { uid: true })
  if (!Array.isArray(uids)) throw new Error(t('The server would not search the folder.'))
  return uids
}

/** Whether a folder on a host without CONDSTORE is due to have the flags of all its messages fetched. */
const allFlagsDue = (state: State | null) => !state?.flagsChecked || Date.parse(state.flagsChecked) < Date.now() - ALL_FLAGS_EVERY

/**
 * Brings the flags kept up to date, and on Gmail the labels: what changed since `state.modseq` with CONDSTORE, else those of
 * the newest messages, and once a day those of all, but for those the user changed meanwhile (`touched`). Says how many
 * changed, and whether all were fetched.
 */
async function changedFlags(account: Account, client: ImapFlow, path: string, state: State, modseq: string | null, uids: number[], live: () => void, touched: Watch) {
  if (!uids.length) return { flags: 0, all: false }
  const query = { uid: true, flags: true, labels: account.kind === 'google' }
  let fetched: Fetched[]
  let all = false
  if (modseq && state.modseq && client.enabled.has('CONDSTORE')) {
    if (modseq === state.modseq) return { flags: 0, all: false }
    fetched = await client.fetchAll('1:*', query, { uid: true, changedSince: BigInt(state.modseq) })
  } else if ((all = allFlagsDue(state))) {
    fetched = await client.fetchAll('1:*', query)
  } else {
    fetched = await client.fetchAll(mail.pack(uids.toSorted((a, b) => b - a).slice(0, FLAGS)), query, { uid: true })
  }
  live()
  const changed = new Set(touched.untouched(fetched.map((m) => m.uid)))
  fetched = fetched.filter((m) => changed.has(m.uid))
  const inDrafts = mail.isDrafts(account.id, path)
  const flags = cache.putFlags(account.id, path, new Map(fetched.filter((m) => m.flags).map((m) => [m.uid, mail.flagsOf(m, inDrafts)])))
  return { flags: flags + cache.putLabels(account.id, path, new Map(fetched.flatMap((m): [number, string[]][] => (m.labels ? [[m.uid, mail.ownLabels(m.labels)]] : [])))), all }
}

/** Fetches the HTML of the newest messages that have none kept yet, up to HTMLS of them; returns how many. */
async function recentHtml(account: Account, syncer: Syncer, path: string) {
  const since = keptSince()
  let done = 0
  while (done < HTMLS) {
    const uids = cache.wantingHtml(account.id, path, since, Math.min(100, HTMLS - done))
    if (!uids.length) break
    await eachKept(account, syncer, path, uids, mail.htmlOf, (html) => html, '', (html) => cache.putHtml(account.id, path, html))
    done += uids.length
  }
  return done
}

/**
 * Fetches the images the HTML of recent messages shows from their own parts, up to IMAGES messages; returns how many. They
 * come after the HTML in the same round, for the same days, and stop once the images kept come to IMAGES_TOTAL.
 */
async function recentImages(account: Account, syncer: Syncer, path: string) {
  const since = keptSince()
  let done = 0
  while (done < IMAGES && cache.imageBytes() < IMAGES_TOTAL) {
    const wanting = cache.wantingImages(account.id, path, since, Math.min(50, IMAGES - done))
    if (!wanting.length) break
    const of = new Map(wanting.map((w) => [w.uid, w]))
    const fetch = (client: ImapFlow, uids: number[]) => mail.imagesOf(client, uids.map((uid) => of.get(uid)!))
    await eachKept(account, syncer, path, [...of.keys()], fetch, (images) => images, [], (images) => cache.putImages(account.id, path, images))
    done += wanting.length
  }
  return done
}

/**
 * Fetches recent messages as they came, up to SOURCES of them, for them to open offline in full, and keeps their text,
 * HTML, images and attachments' names worked out from them, which the fetches of each then find kept; returns how many.
 * They come first in a sync round, for the days Settings → Advanced says, and stop at SOURCES_TOTAL; a message too large
 * to keep gets its pieces the other way.
 */
async function recentSources(account: Account, syncer: Syncer, path: string) {
  const since = originalsSince()
  let done = 0
  while (since && done < SOURCES && cache.sourceBytes() < SOURCES_TOTAL) {
    const uids = cache.wantingSources(account.id, path, since, Math.min(50, SOURCES - done))
    if (!uids.length) break
    const whole = async (m: Parameters<typeof mail.piecesOf>[0]) => ({ source: m.source, ...(await mail.piecesOf(m)) })
    await eachKept(account, syncer, path, uids, mail.sourcesOf, whole, null, (kept) => {
      cache.putSources(account.id, path, new Map([...kept].map(([uid, m]) => [uid, m?.source ?? null])))
      const of = <P extends 'body' | 'html' | 'images' | 'files'>(piece: P) => new Map([...kept].flatMap(([uid, m]): [number, NonNullable<typeof m>[P]][] => (m ? [[uid, m[piece]]] : [])))
      cache.putBodies(account.id, path, of('body'))
      cache.putHtml(account.id, path, of('html'))
      cache.putImages(account.id, path, of('images'))
      cache.putFiles(account.id, path, of('files'))
    })
    done += uids.length
  }
  return done
}

/** Fetches the plain text of recent messages that have none kept yet, up to BODIES of them; returns how many. */
async function recentBodies(account: Account, syncer: Syncer, path: string) {
  const since = keptSince()
  let done = 0
  while (done < BODIES) {
    const uids = cache.wantingBodies(account.id, path, since, Math.min(100, BODIES - done))
    if (!uids.length) break
    await eachKept(account, syncer, path, uids, byUid(mail.BODY), async (m) => (await mail.bodyText(m)).slice(0, mail.BODY_MOST), '', (bodies) => cache.putBodies(account.id, path, bodies))
    done += uids.length
  }
  return done
}

/**
 * Fetches the Date header of the last year's messages kept from before the copy had their sender's offset from UTC, up to
 * ZONES of them; returns how many. Mail fetched since has it from the start.
 */
async function senderZones(account: Account, syncer: Syncer, path: string) {
  const since = keptSince()
  let done = 0
  while (done < ZONES) {
    const uids = cache.wantingZones(account.id, path, since, Math.min(1000, ZONES - done))
    if (!uids.length) break
    const date = (m: Fetched) => mail.zoneIn(m.headers?.toString() ?? '')
    await eachKept(account, syncer, path, uids, byUid({ uid: true, headers: ['date'] }), date, '', (zones) => cache.putZones(account.id, path, zones))
    done += uids.length
  }
  return done
}

/**
 * Fetches the structure of messages kept from before the copy knew whether mail is about a meeting, up to MEETINGS of
 * them; returns how many. Mail fetched since has it from the start.
 */
async function meetingMail(account: Account, syncer: Syncer, path: string) {
  let done = 0
  while (done < MEETINGS) {
    const uids = cache.wantingMeetings(account.id, path, Math.min(1000, MEETINGS - done))
    if (!uids.length) break
    await eachKept(account, syncer, path, uids, byUid({ uid: true, bodyStructure: true, headers: ['content-class'] }), mail.aboutMeeting, false, (meetings) => cache.putMeetings(account.id, path, meetings))
    done += uids.length
  }
  return done
}

/**
 * Fetches Gmail's IDs of the messages kept from before the copy had them, which the headers of mail fetched since bring,
 * all of a folder in one sync as they are small; '' for each where the host has none. Returns how many.
 */
async function emailIds(account: Account, syncer: Syncer, path: string) {
  let done = 0
  for (let uids: number[]; (uids =cache.wantingEmailIds(account.id, path, 5000)).length; done += uids.length) {
    await eachKept(account, syncer, path, uids, byUid({ uid: true, emailId: true }), (m) => m.emailId ?? '', '', (ids) => cache.putEmailIds(account.id, path, ids))
  }
  return done
}

/** Fetches what attachments messages with them have, up to FILES messages; returns how many. */
async function attachedFiles(account: Account, syncer: Syncer, path: string) {
  let done = 0
  while (done < FILES) {
    const uids = cache.wantingFiles(account.id, path, Math.min(100, FILES - done))
    if (!uids.length) break
    const names = (m: Fetched) => mail.filesIn(m.bodyStructure)
    await eachKept(account, syncer, path, uids, byUid({ uid: true, bodyStructure: true }), names, [], (files) => cache.putFiles(account.id, path, files))
    done += uids.length
  }
  return done
}
