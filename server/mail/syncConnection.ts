import type { ImapFlow, StatusObject } from 'imapflow'
import type { Account } from '../accounts/accounts.ts'
import type { Loop } from '../scheduler.ts'
import type * as outbox from './outbox.ts'
import * as imap from './imap.ts'

/** What STATUS says of a folder; unchanged, no mail came or went, and with CONDSTORE no flag changed. */
export type Status = { uidvalidity: string; uidNext: number; messages: number; modseq: string | null }

/** An account's sync: its connection, its queue of folder syncs and what it remembers of each folder. */
export type Syncer = {
  client: Promise<ImapFlow> | null
  queue: Promise<unknown>
  waiting: Map<string, Promise<number>>
  seen: Map<string, { status: Status; at: number }>
  /** By folder, messages the server fails on even with less, not asked for again until Dispatch restarts. */
  skipped: Map<string, Set<number>>
  /** By folder, messages a fetch failed on when the sync gave up, asked for apart from the rest next time. */
  suspect: Map<string, Set<number>>
  hangUps: number
  heard: Set<string>
  listed: Map<string, StatusObject>
  touched?: ReturnType<typeof outbox.watch> | null
  idle?: Loop
  stopped?: boolean
}

/** A folder being synced, by its account's syncer. */
export type Run = { account: Account; syncer: Syncer; path: string }

export const newSyncer = (): Syncer => ({
  client: null,
  queue: Promise.resolve(),
  waiting: new Map(),
  seen: new Map(),
  skipped: new Map(),
  suspect: new Map(),
  hangUps: 0,
  heard: new Set(),
  listed: new Map(),
})

/** The UIDs `byFolder` holds for `path`, added to in place. */
export function uidsIn(byFolder: Map<string, Set<number>>, path: string) {
  if (!byFolder.has(path)) byFolder.set(path, new Set())
  return byFolder.get(path)!
}

/**
 * Throws a stop signal once the account's syncing was stopped, or the folder was cleared, renamed or deleted while it
 * synced: a sync in progress then discards its work instead of storing it.
 */
export function alive({ syncer }: Run) {
  if (syncer.stopped || syncer.touched?.whole()) throw Object.assign(new Error('The sync was stopped.'), { stopped: true })
}

export const wasStopped = (error: unknown) => Boolean((error as { stopped?: boolean } | null)?.stopped)

/** The sync's own connection, opened again if the server hung up. */
export async function connection(run: Run) {
  alive(run)
  const { syncer } = run
  const open = await syncer.client?.catch(() => null)
  if (open?.usable) return open
  // With QRESYNC, selecting a folder reports what changed since the last sync.
  const connecting = imap.connection(run.account, { qresync: true })
  syncer.client = connecting
  const client = await connecting
  // A released connection is closed later, after the next may have opened; it still needs to log out.
  client.on('close', () => syncer.client === connecting && (syncer.client = null))
  return client
}

/** The path of the folder open on the connection, if any. */
export const openPath = (client: ImapFlow) => (client.mailbox ? client.mailbox.path : undefined)

/** The sync's connection with the run's folder open. */
export async function reopened(run: Run) {
  const client = await connection(run)
  if (openPath(client) !== run.path) await client.mailboxOpen(run.path)
  return client
}

/** Logs the sync's connection out; the next sync connects again. The server counts it until then, so it isn't left open. */
export function release(syncer: Syncer) {
  const was = syncer.client
  syncer.client = null
  was?.then(imap.logOut, () => {})
}
