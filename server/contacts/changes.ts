/*
 * The accounts' contacts read whole once, then only what changed since (pictures.ts reads them through these): Google's
 * People API by a sync token, Microsoft Graph by a delta link per contact folder. What was read is kept here with its
 * token, by account and list; a token the provider no longer knows, Google's after a week, starts the list again from
 * whole. Forgotten with the account, or after Dispatch writes to it: Google says a change can take minutes to show by a
 * token, so the read after a write is a whole one.
 */

type Kept = { token: string; items: Map<string, any> }
const kept: Map<string, Kept> = new Map() // `${account id} ${list}` → what it held, and the token for what changed since

/** Forgets what was read of the account's lists, so each is read whole next. */
export function forgetChanges(accountId: string) {
  for (const key of kept.keys()) if (key.split(' ')[0] === accountId) kept.delete(key)
}

/** An error Google answers a sync token with that it no longer knows. */
export const expired = (body: { error?: { message?: string; details?: { reason?: string }[] } }) =>
  Boolean(body.error?.details?.some((d) => d.reason === 'EXPIRED_SYNC_TOKEN') || /sync token/i.test(body.error?.message ?? ''))

/**
 * A People API list (`people/me/connections`, `otherContacts`), by `get(params)` for a page: all of it, kept up to date
 * by its sync token, the people Google says were deleted taken out. `get` throws with `expired` set for a token Google no
 * longer knows.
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
 * A contact folder's contacts by Graph's delta, `first` the delta query to begin with and `get(url)` a page: all of
 * them, kept up to date by the delta link, those Graph says were removed taken out. `get` throws with the `status`
 * Graph answered; a delta link Graph no longer knows (410) starts again from whole.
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
