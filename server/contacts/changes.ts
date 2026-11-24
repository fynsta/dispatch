import { deserialize, serialize } from 'node:v8'
import { googlePages, graphPages } from '../accounts/apis.ts'
import type { Refusal } from '../accounts/apis.ts'
import * as db from './db.ts'

/*
 * Incremental reads of an account's contacts (used by google.ts and outlook.ts): Google's People API with a sync token, Microsoft Graph
 * with a delta link per contact folder. The items and token are kept in contacts.db per account and list, so a restart
 * asks only what changed too. A token the provider no longer
 * accepts (Google's expire after a week, or can't be read) restarts the list from scratch. The cache is dropped with the account and after
 * Dispatch writes to it, because Google can take minutes to show a change through a sync token.
 */

type Kept = { token: string; items: Map<string, any> }
// By `${account id} ${list}`: the items and the token for changes since.
const KEEPER = 'changes'
const keptAt = (key: string) => {
  const bytes = db.keptValue(KEEPER, key)
  return bytes && (deserialize(bytes) as Kept)
}
const keepAt = (key: string, kept: Kept) => db.keep(KEEPER, key, serialize(kept))
const forgetAt = (key: string) => db.unkeep(KEEPER, [key])

// By `${account id} ${what}`: what `seldom` read, when, and what it hung on.
const SELDOM_KEEPER = 'seldom'
const SELDOM_FOR = 3600_000

/** Drops the kept lists of the account, so the next read is complete. */
export function forgetChanges(accountId: string) {
  for (const keeper of [KEEPER, SELDOM_KEEPER]) db.unkeep(keeper, db.keptKeys(keeper).filter((key) => key.split(' ')[0] === accountId))
}

/**
 * What `read` gives of an account that seldom changes and has no sync token (Google's labels, its own profile), read
 * again after an hour, or at once when `on`, what it hangs on, is other than when it was read.
 */
export async function seldom<T>(accountId: string, what: string, on: string, read: () => Promise<T>): Promise<T> {
  const key = `${accountId} ${what}`
  const bytes = db.keptValue(SELDOM_KEEPER, key)
  const was = bytes && (deserialize(bytes) as { at: number; on: string; value: T })
  if (was && was.on === on && Date.now() - was.at < SELDOM_FOR) return was.value
  const value = await read()
  db.keep(SELDOM_KEEPER, key, serialize({ at: Date.now(), on, value }))
  return value
}

// Google refuses a token it can't read with a bare 400 INVALID_ARGUMENT, giving no reason.
const unknownToken = (error: unknown) => (error as Partial<Refusal>).status === 400 || Boolean((error as Partial<Refusal>).reasons?.includes('EXPIRED_SYNC_TOKEN'))

type Reading = {
  read: (token: string | undefined) => Promise<{ items: any[]; token: string | null }>
  removed: (item: any) => boolean
  idOf: (item: any, items: Map<string, any>) => string
  stale: (error: unknown) => boolean
}

/** A complete list kept under `key` and read from the token for changes since; a token the provider refuses as `stale` reads it whole again. */
async function changed(key: string, { read, removed, idOf, stale }: Reading): Promise<any[]> {
  const was = keptAt(key)
  const items: Map<string, any> = new Map(was?.items)
  let token: string | null = null
  try {
    const found = await read(was?.token)
    for (const item of found.items) {
      if (removed(item)) items.delete(idOf(item, items))
      else items.set(idOf(item, items), item)
    }
    token = found.token
  } catch (error) {
    if (was && stale(error)) {
      forgetAt(key)
      return changed(key, { read, removed, idOf, stale })
    }
    throw error
  }
  if (token) keepAt(key, { token, items })
  else forgetAt(key)
  return [...items.values()]
}

/**
 * A complete People API list (`people/me/connections`, `otherContacts`), fetched page by page with `get(params)` and kept
 * current via the sync token; deleted people are removed.
 */
export const googleList = (accountId: string, list: string, field: string, get: (params: string[][]) => Promise<any>) =>
  changed(`${accountId} ${list}`, {
    read: async (token) => {
      const found = await googlePages((pageToken) => get([...(token ? [['syncToken', token]] : [['requestSyncToken', 'true']]), ['pageSize', '1000'], ...(pageToken ? [['pageToken', pageToken]] : [])]), field)
      return { items: found.items, token: found.syncToken }
    },
    removed: (person) => Boolean(person.metadata?.deleted),
    idOf: (person, items) => person.resourceName ?? `#${items.size}`,
    stale: unknownToken,
  })

/**
 * A complete contact folder via Graph's delta query: starts at `first`, fetches pages with `get(url)` and keeps current
 * via the delta link; removed contacts are dropped. `get` throws with the response `status`; 410 restarts from scratch.
 */
export const graphDelta = (accountId: string, folder: string, first: string, get: (url: string) => Promise<any>) =>
  changed(`${accountId} ${folder}`, {
    read: async (token) => {
      const found = await graphPages(get, token ?? first)
      return { items: found.items, token: found.deltaLink }
    },
    removed: (contact) => Boolean(contact['@removed']),
    idOf: (contact) => contact.id,
    stale: (error) => (error as { status?: number }).status === 410,
  })
