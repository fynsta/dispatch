import type { FetchMessageObject as Fetched, ImapFlow, MailboxObject, SearchObject, StatusObject } from 'imapflow'
import * as cache from './cache.ts'
import * as cached from './cacheReading.ts'
import type { FolderState as State } from './cacheReading.ts'
import * as imap from './imap.ts'
import * as mailMessages from './messages.ts'
import { providerOf } from './providers.ts'
import { alive, connection, openPath, type Run, type Status } from './syncConnection.ts'
import { DAY_MS } from '../text/dates.ts'
import { t } from '../text/words.ts'

const FLAGS = 2000 // newest messages whose flags are checked on hosts without CONDSTORE
const ALL_FLAGS_EVERY = DAY_MS // how often the flags of all messages are checked
// Without CONDSTORE, STATUS can't report changed flags, so those folders sync at least this often regardless.
const FLAGS_EVERY = 60 * 60_000

type Box = MailboxObject & { qresync?: boolean }

/** A folder as SELECT found it; with QRESYNC also what changed since the last sync. */
export type Selected = { box: Box; vanished: number[]; flagged: Map<number, Set<string>> }

/** The difference between a folder's server UIDs and the cache: UIDs that vanished, UIDs missing from the cache, changed flags and labels. */
export type Found = { gone: number[]; missing: number[]; flags: number; allFlags?: boolean; state: State | null; qresync?: boolean }

/** A folder's STATUS, or what SELECT tells of the same. Every host supports STATUS. */
export const statusOf = (box: Pick<Partial<Box>, 'uidValidity' | 'uidNext' | 'exists' | 'highestModseq'> & { messages?: number }): Status => ({
  uidvalidity: String(box.uidValidity),
  uidNext: Number(box.uidNext),
  messages: Number(box.exists ?? box.messages),
  modseq: box.highestModseq ? String(box.highestModseq) : null,
})

const same = (a: Status, b: Status) => a.uidvalidity === b.uidvalidity && a.uidNext === b.uidNext && a.messages === b.messages && a.modseq === b.modseq

/** Whether a folder on a host without CONDSTORE is due for a fetch of all its messages' flags. */
const allFlagsDue = (state: State | null) => !state?.flagsChecked || Date.parse(state.flagsChecked) < Date.now() - ALL_FLAGS_EVERY

/**
 * Whether nothing changed in the folder since the last sync, so it can be skipped; STATUS answers this without SELECT,
 * and the folders' listing without a connection of the sync's own where the host lists their status with them.
 */
export async function unchanged(run: Run) {
  const { account, syncer, path } = run
  const seen = syncer.seen.get(path)
  const listed = syncer.listed.get(path)
  syncer.listed.delete(path)
  const folder = cached.folder(account.id, path)
  if (!seen || !folder?.complete) return false
  if (!seen.status.modseq && (seen.at < Date.now() - FLAGS_EVERY || allFlagsDue(folder))) return false
  if (listed) return same(statusOf(listed), seen.status)
  const client = await connection(run)
  // For the folder this connection has open, STATUS may reflect only what the connection has heard, not the current state.
  if (openPath(client) === path) return false
  const now = await client.status(path, { messages: true, uidNext: true, uidValidity: true, highestModseq: Boolean(seen.status.modseq) })
  return same(statusOf(now as StatusObject), seen.status)
}

/**
 * SELECTs a folder (also if already open) to see its current state; only the sync's queue uses the connection. With
 * QRESYNC and a folder synced before it also hears what changed since.
 */
export async function selected(client: ImapFlow, path: string, state: State | null): Promise<Selected> {
  const vanished: number[] = []
  const flagged: Map<number, Set<string>> = new Map()
  if (!(state?.complete && state.modseq && state.uidnext && client.enabled.has('QRESYNC'))) return { box: await client.mailboxOpen(path), vanished, flagged }
  const heardGone = (e: { vanished?: boolean; path: string; uid: number }) => e.vanished && e.path === path && vanished.push(e.uid)
  const heardFlags = (e: { uid?: number; path: string; flags: Set<string> }) => e.uid && e.path === path && flagged.set(e.uid, e.flags)
  client.on('expunge', heardGone)
  client.on('flags', heardFlags)
  try {
    return { box: await client.mailboxOpen(path, { uidValidity: state.uidvalidity as string, changedSince: state.modseq }), vanished, flagged }
  } finally {
    client.off('expunge', heardGone)
    client.off('flags', heardFlags)
  }
}

/**
 * What changed in the folder: as QRESYNC told it where it can, else by comparing UIDs. Removed messages and changed
 * flags are put in the copy here; those the user changed meanwhile are left as the copy has them.
 */
export async function changesIn(run: Run, client: ImapFlow, state: State | null, folder: Selected): Promise<Found> {
  return (state && folder.box.qresync && (await resynced(run, client, state, folder))) || compared(run, client, state, folder.box)
}

/** What changed according to QRESYNC, plus new mail above the last sync's UIDNEXT; null where the counts don't add up. */
async function resynced(run: Run, client: ImapFlow, state: State, { box, vanished, flagged }: Selected): Promise<Found | null> {
  const { account, path } = run
  const touched = run.syncer.touched!
  const known = new Set(cache.uids(account.id, path))
  const gone = touched.untouched(vanished.filter((uid) => known.has(uid)))
  const uidnext = state.uidnext!
  const newer = Number(box.uidNext) > uidnext ? await searched(client, { uid: `${uidnext}:*` }) : []
  alive(run)
  // `n:*` always includes the newest message, even if its UID is below n.
  const missing = touched.untouched(newer.filter((uid) => uid >= uidnext && !known.has(uid))).sort((a, b) => b - a)
  // Placeholder UIDs await the server's real UIDs; the server's folder count doesn't include them.
  const there = [...known].filter((uid) => uid > 0).length
  if (there - gone.length + missing.length !== box.exists) return null
  cache.remove(account.id, path, gone)
  const inDrafts = mailMessages.isDrafts(account.id, path)
  const changed = touched.untouched([...flagged.keys()])
  const flags = cache.putFlags(account.id, path, new Map(changed.map((uid) => [uid, mailMessages.flagsOf({ flags: flagged.get(uid) }, inDrafts)])))
  return { gone, missing, flags, state, qresync: true }
}

/** What changed, found by comparing the folder's UIDs with the copy's, plus flag changes from changedFlags. */
async function compared(run: Run, client: ImapFlow, state: State | null, box: Box): Promise<Found> {
  const { account, path } = run
  const touched = run.syncer.touched!
  const kept = cache.uids(account.id, path)
  const has = new Set(await uidsThere(client, state, box, kept.filter((uid) => uid > 0)))
  alive(run)
  const gone = touched.untouched(kept.filter((uid) => !has.has(uid)))
  cache.remove(account.id, path, gone)
  const { flags, all } = state ? await changedFlags(run, client, state, box, kept.filter((uid) => has.has(uid))) : { flags: 0, all: false }
  const known = new Set(kept)
  const missing = touched.untouched([...has].filter((uid) => !known.has(uid))).sort((a, b) => b - a)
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

/**
 * Updates cached flags (and Gmail labels): with CONDSTORE what changed since the last sync, otherwise those of the
 * newest messages plus all messages once a day. Returns how many changed and whether all were fetched.
 */
async function changedFlags(run: Run, client: ImapFlow, state: State, box: Box, uids: number[]) {
  if (!uids.length) return { flags: 0, all: false }
  const { account, path } = run
  const modseq = statusOf(box).modseq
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
  alive(run)
  const changed = new Set(run.syncer.touched!.untouched(fetched.map((m) => m.uid)))
  fetched = fetched.filter((m) => changed.has(m.uid))
  const inDrafts = mailMessages.isDrafts(account.id, path)
  const flags = cache.putFlags(account.id, path, new Map(fetched.filter((m) => m.flags).map((m) => [m.uid, mailMessages.flagsOf(m, inDrafts)])))
  const labels = cache.putLabels(account.id, path, new Map(fetched.flatMap((m): [number, string[]][] => (m.labels ? [[m.uid, mailMessages.ownLabels(m.labels)]] : []))))
  return { flags: flags + labels, all }
}
