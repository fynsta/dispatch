import * as cached from './cacheReading.ts'
import { afterOf, newestMatches, searchPage, withPassages } from './cacheSearch.ts'
import { copyCursor, serverCursor } from './cursors.ts'
import * as finding from './finding.ts'
import { identities } from './identities.ts'
import { keptSince, originalsSince } from './mailKeptSince.ts'
import { labelsAreFolders, providerOf } from './providers.ts'
import { byRelevanceTo } from './relevant.ts'
import { isMe, serversOnly, tokens } from '../query.ts'
import type { MailAccount } from './imap.ts'
import type { SearchOrder, Summary } from '../api/mail.ts'

export type PageOfFound = { at?: string | null; most?: number; order?: SearchOrder }

const BEST = 20
const RANKED_NEWEST = 2000

const addressesForMe = async (account: MailAccount, q: string) => (tokens(q).some((t) => t.key && isMe(t.value)) ? (await identities(account)).map((i) => i.email) : [])

const copyCanAnswer = (account: MailAccount, q: string) => cached.isCopied(account.id) && !serversOnly(q, providerOf(account))

async function copiedPlaces(account: MailAccount, path: string, q: string) {
  const places = await finding.searchFolders(account, path, q)
  return { places, copied: places.filter((p) => cached.folder(account.id, p.path)) }
}

export async function bestIn(account: MailAccount, path: string, q: string) {
  if (!copyCanAnswer(account, q)) return []
  const { copied } = await copiedPlaces(account, path, q)
  const newest = newestMatches(account.id, copied, q, { own: await addressesForMe(account, q), most: RANKED_NEWEST })
  return withPassages(byRelevanceTo(q, newest).slice(0, BEST), q)
}

export async function searchCopyFirst(account: MailAccount, path: string, q: string, { at, most, order }: PageOfFound): Promise<{ messages: Summary[]; next: string | null; left: number; deeper?: boolean }> {
  const cursor = copyCursor.read(at)
  if (cursor != null && !cached.isCopied(account.id)) return { messages: [], next: null, left: 0 }
  const own = await addressesForMe(account, q)
  if (!copyCanAnswer(account, q) || serverCursor.read(at) != null) return finding.searchPage(account, path, q, at, own, most)
  const { places, copied } = await copiedPlaces(account, path, q)
  const { messages, left } = searchPage(account.id, copied, q, { after: cursor ? JSON.parse(cursor) : null, own, most, order })
  const last = messages.at(-1)
  return {
    messages,
    next: left && last ? copyCursor.write(JSON.stringify(afterOf(last))) : null,
    left,
    ...(!at && { deeper: copied.length < places.length || tokens(q).some((t) => !t.key) }),
  }
}

export async function searchDeeper(account: MailAccount, path: string, q: string, { at, most }: PageOfFound) {
  const own = await addressesForMe(account, q)
  if (!copyCanAnswer(account, q)) return finding.searchPage(account, path, q, at, own, most)
  const { places, copied } = await copiedPlaces(account, path, q)
  return finding.searchPage(account, path, copied.length < places.length ? q : `${q} ${beyondCopy(account)}`, at, own, most)
}

function beyondCopy(account: MailAccount) {
  const beforeText = before(keptSince())
  // Gmail searches what attachments say; most IMAP servers don't.
  if (!labelsAreFolders(account)) return beforeText
  const originals = originalsSince()
  return `{${beforeText} ${originals ? `(has:attachment ${before(originals)})` : 'has:attachment'}}`
}

function before(date: string) {
  const since = new Date(date)
  return `before:${since.getFullYear()}/${since.getMonth() + 1}/${since.getDate()}`
}

export async function firstFound<T>(accounts: MailAccount[], query: string, read: (account: MailAccount, m: Summary) => Promise<T | null | undefined | false>) {
  for (const account of accounts) {
    for (const m of (await searchCopyFirst(account, 'INBOX', query, { most: 5 }).catch(() => ({ messages: [] }))).messages) {
      const found = await read(account, m)
      if (found) return { account, m, found }
    }
  }
  return null
}
