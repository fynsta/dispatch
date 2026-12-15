import type { FetchMessageObject as Fetched, FetchQueryObject as Query, ImapFlow } from 'imapflow'
import * as finding from './finding.ts'
import * as imap from './imap.ts'
import * as log from '../log.ts'
import * as scheduler from '../scheduler.ts'
import { alive, reopened, uidsIn, type Run } from './syncConnection.ts'
import { SECOND_MS } from '../text/dates.ts'

// After a few hang-ups in a row Gmail refuses all sign-ins for a while ("Temporary system problem").
const HANG_UPS = 6
export const pauses = { afterHangUp: 2 * SECOND_MS }

export type Fetch<F> = (client: ImapFlow, uids: number[]) => Promise<Map<number, F>>

export const byUid = (query: Query): Fetch<Fetched> => async (client, uids) => new Map((await client.fetchAll(imap.pack(uids), query, { uid: true })).map((m) => [m.uid, m]))

// Gmail fails SUMMARY for some messages ("BYE System Error"): they are asked for with less.
const without = (query: Query, ...keys: string[]): Query => Object.fromEntries(Object.entries(query).filter(([key]) => !keys.includes(key)))
const less = () => [without(finding.SUMMARY, 'bodyParts'), without(finding.SUMMARY, 'bodyParts', 'headers', 'bodyStructure')]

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
  await keep(got, uids)
  uids.forEach((uid) => suspect.delete(uid))
  return []
}

export function inTurn({ syncer, path }: Run, uids: number[]) {
  const suspect = uidsIn(syncer.suspect, path)
  return [uids.filter((uid) => !suspect.has(uid)), uids.filter((uid) => suspect.has(uid))].filter((list) => list.length)
}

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

export async function headersOf(run: Run, uids: number[], keep: (fetched: Map<number, Fetched>) => unknown) {
  for (const uid of await tolerant(run, uids, byUid(finding.SUMMARY), keep))
    if (!(await withLess(run, uid, keep))) uidsIn(run.syncer.skipped, run.path).add(uid)
}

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
