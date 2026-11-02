/*
 * Incremental reads of an account's contacts (used by pictures.ts): Google's People API with a sync token, Microsoft Graph
 * with a delta link per contact folder. The items and token are cached per account and list. A token the provider no longer
 * accepts (Google's expire after a week) restarts the list from scratch. The cache is dropped with the account and after
 * Dispatch writes to it, because Google can take minutes to show a change through a sync token.
 */

type Kept = { token: string; items: Map<string, any> }
const kept: Map<string, Kept> = new Map() // `${account id} ${list}` → cached items and the token for changes since

/** Drops the cached lists of the account, so the next read is complete. */
export function forgetChanges(accountId: string) {
  for (const key of kept.keys()) if (key.split(' ')[0] === accountId) kept.delete(key)
}

/** Whether a Google error body says the sync token is expired. */
export const expired = (body: { error?: { message?: string; details?: { reason?: string }[] } }) =>
  Boolean(body.error?.details?.some((d) => d.reason === 'EXPIRED_SYNC_TOKEN') || /sync token/i.test(body.error?.message ?? ''))

/**
 * A complete People API list (`people/me/connections`, `otherContacts`), fetched page by page with `get(params)` and kept
 * current via the sync token; deleted people are removed. `get` throws with `expired` set when Google rejects the token.
 */
export async function googleList(accountId: string, list: string, field: string, get: (params: string[][]) => Promise<any>): Promise<any[]> {
  const key = `${accountId} ${list}`
  const was = kept.get(key)
  const items: Map<string, any> = new Map(was?.items)
  let token: string | null = null
  let pageToken: string | undefined
  try {
    do {
      const page = await get([...(was ? [['syncToken', was.token]] : [['requestSyncToken', 'true']]), ['pageSize', '1000'], ...(pageToken ? [['pageToken', pageToken]] : [])])
      for (const person of page[field] ?? []) {
        if (person.metadata?.deleted) items.delete(person.resourceName)
        else items.set(person.resourceName ?? `#${items.size}`, person)
      }
      pageToken = page.nextPageToken
      token = page.nextSyncToken ?? token
    } while (pageToken)
  } catch (error) {
    if (was && (error as { expired?: boolean }).expired) {
      kept.delete(key)
      return googleList(accountId, list, field, get)
    }
    throw error
  }
  if (token) kept.set(key, { token, items })
  else kept.delete(key)
  return [...items.values()]
}

/**
 * A complete contact folder via Graph's delta query: starts at `first`, fetches pages with `get(url)` and keeps current
 * via the delta link; removed contacts are dropped. `get` throws with the response `status`; 410 restarts from scratch.
 */
export async function graphDelta(accountId: string, folder: string, first: string, get: (url: string) => Promise<any>): Promise<any[]> {
  const key = `${accountId} ${folder}`
  const was = kept.get(key)
  const items: Map<string, any> = new Map(was?.items)
  let url: string | undefined = was?.token ?? first
  let link: string | null = null
  try {
    while (url) {
      const page = await get(url)
      for (const contact of page.value ?? []) {
        if (contact['@removed']) items.delete(contact.id)
        else items.set(contact.id, contact)
      }
      url = page['@odata.nextLink']
      link = page['@odata.deltaLink'] ?? link
    }
  } catch (error) {
    if (was && (error as { status?: number }).status === 410) {
      kept.delete(key)
      return graphDelta(accountId, folder, first, get)
    }
    throw error
  }
  if (link) kept.set(key, { token: link, items })
  else kept.delete(key)
  return [...items.values()]
}
