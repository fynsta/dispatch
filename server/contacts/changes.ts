import { deserialize, serialize } from 'node:v8'
import { googlePages, graphPages } from '../accounts/apis.ts'
import type { Refusal } from '../accounts/apis.ts'
import * as db from './db.ts'
import { HOUR_MS } from '../text/dates.ts'

type Kept = { token: string; items: Map<string, any> }
const KEEPER = 'changes'
const keptAt = (key: string) => {
  const bytes = db.keptValue(KEEPER, key)
  return bytes && (deserialize(bytes) as Kept)
}
const keepAt = (key: string, kept: Kept) => db.keep(KEEPER, key, serialize(kept))
const forgetAt = (key: string) => db.unkeep(KEEPER, [key])

const SELDOM_KEEPER = 'seldom'
const SELDOM_FOR = HOUR_MS

export function forgetChanges(accountId: string) {
  for (const keeper of [KEEPER, SELDOM_KEEPER]) db.unkeep(keeper, db.keptKeys(keeper).filter((key) => key.split(' ')[0] === accountId))
}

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
