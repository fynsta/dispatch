import type { FetchMessageObject as Fetched, FetchQueryObject as Query, ImapFlow } from 'imapflow'
import * as finding from './finding.ts'
import * as imap from './imap.ts'
import * as log from '../log.ts'
import * as scheduler from '../scheduler.ts'
import { alive, reopened, uidsIn, type Run } from './syncConnection.ts'

// After a server hangs up on a fetch, wait before reconnecting, longer each time: after a few in a row Gmail refuses all
// sign-ins for a while ("Temporary system problem"). After HANG_UPS in one folder sync the rest waits for the next sync,
// which starts with the smallest set of messages a fetch still failed on (`suspect`).
const HANG_UPS = 6
export const pauses = { afterHangUp: 2000 } // milliseconds; tests shorten it

/** Fetches `uids` and returns the results keyed by UID. */
export type Fetch<F> = (client: ImapFlow, uids: number[]) => Promise<Map<number, F>>

/** Fetches with `query` and returns the results keyed by UID. */
export const byUid = (query: Query): Fetch<Fetched> => async (client, uids) => new Map((await client.fetchAll(imap.pack(uids), query, { uid: true })).map((m) => [m.uid, m]))

// A message the server fails on with SUMMARY (Gmail does this for some: "BYE System Error") is asked for with less:
// first without the start of its text, then without the header fields and structure too.
const without = (query: Query, ...keys: string[]): Query => Object.fromEntries(Object.entries(query).filter(([key]) => !keys.includes(key)))
const less = () => [without(finding.SUMMARY, 'bodyParts'), without(finding.SUMMARY, 'bodyParts', 'headers', 'bodyStructure')]

/**
 * Fetches with `fetch(client, uids)` and passes the result to `keep` along with the requested UIDs, in one batch where
 * possible. If the server fails or hangs up on a batch (Gmail does for a message it can't read), the batch is halved
 * until the failing message is alone so the rest still arrives; resolves to the UIDs that failed alone. After HANG_UPS
 * in this sync it fails, keeping the last failing batch as `suspect` for the next sync; being unable to reach the
 * server fails it too.
 */
async function tolerant<F>(run: Run, uids: number[], fetch: Fetch<F>, keep: (got: Map<number, F>, uids: number[]) => unknown): Promise<number[]> {
  const { syncer } = run
  const client = await reopened(run)
  const suspect = uidsIn(syncer.suspect, run.path)
  let got: Map<number, F>
  try {
    got = await fetch(client, uids)
  } catch (error) {
    syncer.hangUps += 1
    if (syncer.hangUps >= HANG_UPS) {
      uids.forEach((uid) => suspect.add(uid))
      throw error
    }
    await scheduler.pause(pauses.afterHangUp * syncer.hangUps)
    if (uids.length === 1) {
      suspect.delete(uids[0])
      log.warn('sync: the server failed on a message', { account: run.account.id, folder: run.path, uid: uids[0], error })
      return uids
    }
    const half = Math.ceil(uids.length / 2)
    return [...(await tolerant(run, uids.slice(0, half), fetch, keep)), ...(await tolerant(run, uids.slice(half), fetch, keep))]
  }
  alive(run)
  // A failure while storing is local, not the server's, so it fails the sync.
  await keep(got, uids)
  uids.forEach((uid) => suspect.delete(uid))
  return []
}

/** `uids` in turns: first those no fetch failed on before, then the rest, so these don't hold up the others. */
export function inTurn({ syncer, path }: Run, uids: number[]) {
  const suspect = uidsIn(syncer.suspect, path)
  return [uids.filter((uid) => !suspect.has(uid)), uids.filter((uid) => suspect.has(uid))].filter((list) => list.length)
}

/**
 * Fetches `uids` as `tolerant` does and stores each result with `put` as a Map by UID of `value(result)`, or `none` for
 * messages the server no longer has or that failed alone, so neither is asked for again.
 */
export async function eachKept<F, V>(run: Run, uids: number[], fetch: Fetch<F>, value: (m: F) => V | Promise<V>, none: V, put: (kept: Map<number, V>) => void) {
  for (const list of inTurn(run, uids)) {
    const failed = await tolerant(run, list, fetch, async (got, asked) => {
      const kept = new Map(asked.map((uid) => [uid, none]))
      for (const [uid, m] of got) kept.set(uid, await value(m))
      put(kept)
    })
    if (failed.length) put(new Map(failed.map((uid) => [uid, none])))
  }
}

/**
 * Fetches the headers of new messages (SUMMARY), with fewer fields for messages the server fails on, passing each part to
 * `keep` as it arrives; a message that still fails is skipped in this and later syncs until Dispatch restarts.
 */
export async function headersOf(run: Run, uids: number[], keep: (fetched: Map<number, Fetched>) => unknown) {
  for (const uid of await tolerant(run, uids, byUid(finding.SUMMARY), keep))
    if (!(await withLess(run, uid, keep))) uidsIn(run.syncer.skipped, run.path).add(uid)
}

/** Fetches one message's headers with less and less until the server gives them; whether it did. */
async function withLess(run: Run, uid: number, keep: (fetched: Map<number, Fetched>) => unknown) {
  for (const [i, query] of less().entries()) {
    let got = false
    await tolerant(run, [uid], byUid(query), async (fetched) => {
      if (fetched.size) (await keep(fetched), (got = true))
    })
    if (!got) continue
    log.info('sync: fetched a message with less', { account: run.account.id, folder: run.path, uid, without: i ? 'header fields and text' : 'text' })
    return true
  }
  return false
}
