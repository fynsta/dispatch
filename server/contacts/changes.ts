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

/** Drops the kept lists of the account, so the next read is complete. */
export const forgetChanges = (accountId: string) => db.unkeep(KEEPER, db.keptKeys(KEEPER).filter((key) => key.split(' ')[0] === accountId))

// Google refuses a token it can't read with a bare 400 INVALID_ARGUMENT, giving no reason.
const unknownToken = (error: unknown) => (error as Partial<Refusal>).status === 400 || Boolean((error as Partial<Refusal>).reasons?.includes('EXPIRED_SYNC_TOKEN'))

/**
 * A complete People API list (`people/me/connections`, `otherContacts`), fetched page by page with `get(params)` and kept
 * current via the sync token; deleted people are removed.
 */
export async function googleList(accountId: string, list: string, field: string, get: (params: string[][]) => Promise<any>): Promise<any[]> {
  const key = `${accountId} ${list}`
  const was = keptAt(key)
  const items: Map<string, any> = new Map(was?.items)
  let token: string | null = null
  try {
    const read = await googlePages((pageToken) => get([...(was ? [['syncToken', was.token]] : [['requestSyncToken', 'true']]), ['pageSize', '1000'], ...(pageToken ? [['pageToken', pageToken]] : [])]), field)
    for (const person of read.items) {
      if (person.metadata?.deleted) items.delete(person.resourceName)
      else items.set(person.resourceName ?? `#${items.size}`, person)
    }
    token = read.syncToken
  } catch (error) {
    if (was && unknownToken(error)) {
      forgetAt(key)
      return googleList(accountId, list, field, get)
    }
    throw error
  }
  if (token) keepAt(key, { token, items })
  else forgetAt(key)
  return [...items.values()]
}

/**
 * A complete contact folder via Graph's delta query: starts at `first`, fetches pages with `get(url)` and keeps current
 * via the delta link; removed contacts are dropped. `get` throws with the response `status`; 410 restarts from scratch.
 */
export async function graphDelta(accountId: string, folder: string, first: string, get: (url: string) => Promise<any>): Promise<any[]> {
  const key = `${accountId} ${folder}`
  const was = keptAt(key)
  const items: Map<string, any> = new Map(was?.items)
  let link: string | null = null
  try {
    const read = await graphPages(get, was?.token ?? first)
    for (const contact of read.items) {
      if (contact['@removed']) items.delete(contact.id)
      else items.set(contact.id, contact)
    }
    link = read.deltaLink
  } catch (error) {
    if (was && (error as { status?: number }).status === 410) {
      forgetAt(key)
      return graphDelta(accountId, folder, first, get)
    }
    throw error
  }
  if (link) keepAt(key, { token: link, items })
  else forgetAt(key)
  return [...items.values()]
}
