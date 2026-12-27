import type { ImapFlow, StatusObject } from 'imapflow'
import type { Account } from '../accounts/accounts.ts'
import type { Loop } from '../scheduler.ts'
import type * as outbox from './outbox.ts'
import * as imap from './imap.ts'

export type Status = { uidvalidity: string; uidNext: number; messages: number; modseq: string | null }

export type Syncer = {
  client: Promise<ImapFlow> | null
  queue: Promise<unknown>
  waiting: Map<string, Promise<number>>
  syncing: string | null
  downloading: boolean
  seen: Map<string, { status: Status; at: number }>
  skipped: Map<string, Set<number>>
  suspect: Map<string, Set<number>>
  hangUps: number
  heard: Set<string>
  listed: Map<string, StatusObject>
  touched?: ReturnType<typeof outbox.watch> | null
  idle?: Loop
  stopped?: boolean
}

export type Run = { account: Account; syncer: Syncer; path: string }

export const newSyncer = (): Syncer => ({
  client: null,
  queue: Promise.resolve(),
  waiting: new Map(),
  syncing: null,
  downloading: false,
  seen: new Map(),
  skipped: new Map(),
  suspect: new Map(),
  hangUps: 0,
  heard: new Set(),
  listed: new Map(),
})

export function uidsIn(byFolder: Map<string, Set<number>>, path: string) {
  if (!byFolder.has(path)) byFolder.set(path, new Set())
  return byFolder.get(path)!
}

export function alive({ syncer }: Run) {
  if (syncer.stopped || syncer.touched?.whole()) throw Object.assign(new Error('The sync was stopped.'), { stopped: true })
}

export const wasStopped = (error: unknown) => Boolean((error as { stopped?: boolean } | null)?.stopped)

export async function connection(run: Run) {
  alive(run)
  const { syncer } = run
  const open = await syncer.client?.catch(() => null)
  if (open?.usable) return open
  const connecting = imap.connection(run.account, { qresync: true })
  syncer.client = connecting
  const client = await connecting
  client.on('close', () => syncer.client === connecting && (syncer.client = null))
  return client
}

export const openPath = (client: ImapFlow) => (client.mailbox ? client.mailbox.path : undefined)

export async function reopened(run: Run) {
  const client = await connection(run)
  if (openPath(client) !== run.path) await client.mailboxOpen(run.path)
  return client
}

export function release(syncer: Syncer) {
  const was = syncer.client
  syncer.client = null
  was?.then(imap.logOut, () => {})
}
