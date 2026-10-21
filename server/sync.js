import { listAccounts } from './accounts.js'
import * as cache from './cache.js'
import * as log from './log.js'
import * as mail from './mail.js'
import * as outbox from './outbox.js'

/*
 * Keeps the copy of mail on this Mac (cache.js) in step with the servers, one folder at a time per account, over a
 * connection of the account's own, so that a long first sync does not hold up opening mail. Each sync compares the UIDs
 * the server has with those kept: what is new is fetched, newest first, and what went is dropped. Flags come from what
 * changed since the last sync where the host has CONDSTORE, else from the newest messages. Then the plain text of recent mail,
 * and the names of attachments.
 */

const FIRST = 200 // the headers fetched first in a folder, after which its list shows from the copy
const BATCH = 1000 // headers at a time after those
const BODIES = 500 // plain texts per sync of a folder; a folder with more goes to the back of the queue for the rest
const BODY = { uid: true, headers: ['content-type', 'content-transfer-encoding'], bodyParts: [{ key: 'TEXT', maxLength: 64 * 1024 }] }
const FILES = 500 // messages per sync of a folder whose attachments' names are fetched, from their BODYSTRUCTURE
const RECENT = 365 * 24 * 3600_000 // how far back plain text is kept
const FLAGS = 2000 // the newest messages whose flags are checked on hosts without CONDSTORE
const EVERY = 5 * 60_000
// On hosts without CONDSTORE, STATUS cannot tell of changed flags: their folders sync at least this often regardless.
const FLAGS_EVERY = 60 * 60_000
// The folders kept on Gmail, where labels are folders and All Mail has all of them.
const GMAIL = ['inbox', 'all', 'sent', 'drafts', 'spam', 'trash', 'snoozed']
// The order folders sync in the first time: what the list opens on first.
const FIRST_ROLES = ['inbox', 'sent', 'archive', 'all', 'drafts', 'snoozed']

const syncers = new Map() // account id → { client: Promise<ImapFlow> | null, queue: Promise, waiting: Map<path, Promise<number>>, seen: Map<path, …> }
let onChange = null
let timer = null

/** Starts syncing every account now and every five minutes; `changed(accountId)` hears when a sync changed the copy. */
export function start(changed) {
  onChange = changed
  clearInterval(timer)
  timer = setInterval(() => listAccounts().forEach(everything), EVERY)
  timer.unref?.()
  listAccounts().forEach(everything)
}

/** Stops syncing, and closes the connections. */
export async function stopAll() {
  onChange = null
  clearInterval(timer)
  await Promise.all([...syncers.keys()].map(stop))
}

/** Stops syncing an account, as when it is removed or signs in again. */
export async function stop(id) {
  const syncer = syncers.get(id)
  syncers.delete(id)
  const client = await syncer?.client?.catch(() => null)
  await client?.logout().catch(() => {})
}

/** Syncs every folder the copy keeps of an account, the ones the list opens on first. */
export async function everything(account) {
  if (!onChange) return
  try {
    const list = (await mail.folders(account)).filter((f) => (account.kind === 'google' ? GMAIL.includes(f.role) : f.role !== 'starred'))
    const rank = (f) => (FIRST_ROLES.includes(f.role) ? FIRST_ROLES.indexOf(f.role) : FIRST_ROLES.length)
    await Promise.all(list.toSorted((a, b) => rank(a) - rank(b)).map((f) => soon(account, f.path)))
  } catch (error) {
    log.failing(`sync ${account.id}`, 'sync: could not list the folders', { account: account.id, error })
  }
}

/**
 * Syncs a folder of an account after whatever syncs before it; a folder already waiting is not queued twice.
 * Resolves to how many messages came, went or changed.
 */
export function soon(account, path) {
  if (!onChange) return Promise.resolve(0)
  let syncer = syncers.get(account.id)
  if (!syncer) syncers.set(account.id, (syncer = { client: null, queue: Promise.resolve(), waiting: new Map(), seen: new Map() }))
  const waiting = syncer.waiting.get(path)
  if (waiting) return waiting
  const run = syncer.queue.then(async () => {
    syncer.waiting.delete(path)
    if (syncers.get(account.id) !== syncer) return 0
    try {
      // What the user did offline goes to the server first, or the sync would bring back what was there before.
      await outbox.ready(account.id)
      const changes = await sync(account, syncer, path)
      log.recovered(`sync ${account.id} ${path}`)
      return changes
    } catch (error) {
      log.failing(`sync ${account.id} ${path}`, 'sync: failed', { account: account.id, folder: path, error })
      // The next sync connects again.
      syncer.client = null
      return 0
    }
  })
  syncer.waiting.set(path, run)
  syncer.queue = run
  return run
}

/** The day from which on plain text is kept, as search reads one: older mail's words are the server's to find. */
export function textSince(now = new Date()) {
  const since = new Date(now.getTime() - RECENT)
  return `${since.getFullYear()}/${since.getMonth() + 1}/${since.getDate()}`
}

async function connection(account, syncer) {
  const open = await syncer.client?.catch(() => null)
  if (open?.usable) return open
  syncer.client = mail.connection(account)
  const client = await syncer.client
  client.on('close', () => syncers.get(account.id) === syncer && (syncer.client = null))
  return client
}

/**
 * What STATUS says of a folder, to compare with what the last sync saw: the same UIDVALIDITY, UIDNEXT and count mean no
 * mail came or went, and with CONDSTORE the same HIGHESTMODSEQ that no flag changed either. Every host has STATUS.
 */
const statusOf = (box) => ({
  uidvalidity: String(box.uidValidity),
  uidNext: Number(box.uidNext),
  messages: Number(box.exists ?? box.messages),
  modseq: box.highestModseq ? String(box.highestModseq) : null,
})
const same = (a, b) => a.uidvalidity === b.uidvalidity && a.uidNext === b.uidNext && a.messages === b.messages && a.modseq === b.modseq

/** Whether nothing in the folder changed since the last sync, so it need not be synced; STATUS answers that without SELECT. */
async function unchanged(account, syncer, client, path) {
  const seen = syncer.seen.get(path)
  if (!seen || !cache.folder(account.id, path)?.complete) return false
  if (!seen.status.modseq && seen.at < Date.now() - FLAGS_EVERY) return false
  if (cache.wantingBodies(account.id, path, new Date(Date.now() - RECENT).toISOString(), 1).length) return false
  // Of the folder this connection has open, STATUS may say what the connection has heard, not what is there now.
  if (client.mailbox?.path === path) return false
  const now = await client.status(path, { messages: true, uidNext: true, uidValidity: true, highestModseq: Boolean(seen.status.modseq) })
  return same(statusOf(now), seen.status)
}

async function sync(account, syncer, path) {
  const client = await connection(account, syncer)
  if (await unchanged(account, syncer, client, path)) return 0
  // SELECT each time, also of the folder open already: it says what the folder has now. Only this queue uses the connection.
  const box = await client.mailboxOpen(path)
  const uidvalidity = String(box.uidValidity)
  const modseq = box.highestModseq ? String(box.highestModseq) : null
  const status = statusOf(box)
  let state = cache.folder(account.id, path)
  // Another UIDVALIDITY means the UIDs name other messages now.
  if (state && state.uidvalidity !== uidvalidity) {
    cache.dropFolder(account.id, path)
    state = null
  }
  const there = box.exists ? ((await client.search({ all: true }, { uid: true })) || []) : []
  const kept = cache.uids(account.id, path)
  const has = new Set(there)
  const gone = kept.filter((uid) => !has.has(uid))
  cache.remove(account.id, path, gone)
  const flags = state ? await changedFlags(account, client, path, state, modseq, kept.filter((uid) => has.has(uid))) : 0
  const known = new Set(kept)
  const missing = there.filter((uid) => !known.has(uid)).sort((a, b) => b - a)
  for (let i = 0; i < missing.length; ) {
    const batch = missing.slice(i, (i += i ? BATCH : FIRST))
    const fetched = await client.fetchAll(mail.pack(batch), mail.SUMMARY, { uid: true })
    cache.put(account.id, path, await mail.summaries(account, path, fetched, { full: true }))
    // A first sync cut short goes on from here the next time.
    if (!state) state = (cache.saveFolder(account.id, path, { uidvalidity }), cache.folder(account.id, path))
  }
  cache.saveFolder(account.id, path, { uidvalidity, modseq, complete: true })
  syncer.seen.set(path, { status, at: Date.now() })
  const bodies = await recentBodies(account, client, path)
  const files = await attachedFiles(account, client, path)
  const changes = gone.length + missing.length + flags
  if (changes || bodies || files) log.info('sync: synced', { account: account.id, folder: path, new: missing.length, gone: gone.length, flags, bodies, files })
  if (changes) onChange?.(account.id)
  if (bodies === BODIES || files === FILES) soon(account, path)
  return changes
}

/**
 * Brings the flags kept up to date, and on Gmail the labels: what changed since `state.modseq` with CONDSTORE, else those of
 * the newest messages.
 */
async function changedFlags(account, client, path, state, modseq, uids) {
  if (!uids.length) return 0
  const query = { uid: true, flags: true, labels: account.kind === 'google' }
  let fetched
  if (modseq && state.modseq && client.enabled.has('CONDSTORE')) {
    if (modseq === state.modseq) return 0
    fetched = await client.fetchAll('1:*', query, { uid: true, changedSince: BigInt(state.modseq) })
  } else {
    fetched = await client.fetchAll(mail.pack(uids.toSorted((a, b) => b - a).slice(0, FLAGS)), query, { uid: true })
  }
  const flags = cache.putFlags(account.id, path, new Map(fetched.filter((m) => m.flags).map((m) => [m.uid, m.flags])))
  return flags + cache.putLabels(account.id, path, new Map(fetched.filter((m) => m.labels).map((m) => [m.uid, mail.ownLabels(m.labels)])))
}

/** Fetches the plain text of recent messages that have none kept yet, up to BODIES of them; returns how many. */
async function recentBodies(account, client, path) {
  const since = new Date(Date.now() - RECENT).toISOString()
  let done = 0
  while (done < BODIES) {
    const uids = cache.wantingBodies(account.id, path, since, Math.min(100, BODIES - done))
    if (!uids.length) break
    const bodies = new Map(uids.map((uid) => [uid, '']))
    for (const m of await client.fetchAll(mail.pack(uids), BODY, { uid: true })) bodies.set(m.uid, (await mail.bodyText(m)).slice(0, 64 * 1024))
    cache.putBodies(account.id, path, bodies)
    done += uids.length
  }
  return done
}

/** Fetches what attachments messages with them have, up to FILES messages; returns how many. */
async function attachedFiles(account, client, path) {
  let done = 0
  while (done < FILES) {
    const uids = cache.wantingFiles(account.id, path, Math.min(100, FILES - done))
    if (!uids.length) break
    // One that has gone from the server meanwhile keeps none, rather than being asked for again.
    const files = new Map(uids.map((uid) => [uid, []]))
    for (const m of await client.fetchAll(mail.pack(uids), { uid: true, bodyStructure: true }, { uid: true })) files.set(m.uid, mail.filesIn(m.bodyStructure))
    cache.putFiles(account.id, path, files)
    done += uids.length
  }
  return done
}
