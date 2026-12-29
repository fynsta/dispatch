import { scope, withinDates } from '../query.ts'
import { anyOf, forGmail, criteria as toCriteria } from './criteria.ts'
import { serverCursor } from './cursors.ts'
import { t } from '../text/words.ts'
import { accountName } from '../accounts/names.ts'
import { folderFor, knownFolders } from './folders.ts'
import { deletesForGood, ROLE_NAMES } from './foldernames.ts'
import { fetchUid, imap, inMailbox, opened, pack, type MailAccount } from './imap.ts'
import * as cached from './cacheReading.ts'
import * as cachePages from './cachePages.ts'
import { oncePerMessage } from './listed.ts'
import { labelsAreFolders, providerOf } from './providers.ts'
import { BODY_MOST, BULK_HEADERS, summaries } from './messages.ts'
import { addressesOf } from './identities.ts'
import { ownBy } from '../text/addresses.ts'
import type { Place } from './cacheSearch.ts'
import type { SearchObject, StatusObject } from 'imapflow'

export type Listed = Awaited<ReturnType<typeof summaries>>[number]

const PAGE = 50
export const SUMMARY = {
  uid: true,
  flags: true,
  envelope: true,
  internalDate: true,
  threadId: true,
  emailId: true,
  labels: true,
  bodyStructure: true,
  headers: ['content-type', 'content-transfer-encoding', 'references', ...BULK_HEADERS.map((h) => h.name), 'date', 'content-class'],
  bodyParts: [{ key: 'TEXT', maxLength: 2048 }],
}
export const BODY = { uid: true, headers: true, bodyParts: [{ key: 'TEXT', maxLength: BODY_MOST }] }

export function page(account: MailAccount, path: string, end: number | string | null | undefined, oldest = false, size = PAGE) {
  return inMailbox(account, path, async (client) => {
    // NOOP updates the count of a mailbox that stayed open and may have grown.
    if (end == null) await client.noop()
    const exists = opened(client).exists
    if (oldest) {
      if (exists < 1) return { messages: [], next: null, left: 0 }
      const from = end == null ? 1 : Number(String(end).slice('after:'.length)) + 1
      const uids = ((await client.search({ uid: `${from}:*` }, { uid: true })) || []).filter((uid) => uid >= from).sort((a, b) => a - b)
      const these = uids.slice(0, size)
      if (!these.length) return { messages: [], next: null, left: 0 }
      const fetched = await client.fetchAll(these.join(','), SUMMARY, { uid: true })
      const left = uids.length - these.length
      return { messages: await summaries(account, path, fetched), next: left ? `after:${these.at(-1)}` : null, left }
    }
    const last = Math.min(Number(end ?? exists), exists)
    if (last < 1) return { messages: [], next: null, left: 0 }
    const first = Math.max(1, last - size + 1)
    const fetched = await client.fetchAll(`${first}:${last}`, SUMMARY)
    return { messages: await summaries(account, path, fetched), next: first > 1 ? first - 1 : null, left: first - 1 }
  })
}

export async function search(account: MailAccount, path: string, query: string, own: string[] = [], most = PAGE) {
  return (await searchPage(account, path, query, null, own, most)).messages
}

export async function searchPage(account: MailAccount, path: string, query: string, at: string | null = null, own: string[] = [], most = PAGE) {
  const gmail = labelsAreFolders(account)
  const { text } = scope(query)
  const below = serverCursor.read(at)
  const pages = []
  for (const { path: folder, also, outOf } of await searchFolders(account, path, query)) {
    if (below && !(folder in below)) continue
    const raw = [forGmail(text), also].filter(Boolean).join(' ')
    const now = new Date()
    const page = await findIn(account, folder, gmail ? (raw ? { gmraw: raw } : { all: true }) : toCriteria(text, now, own), below?.[folder], most)
    const elsewhere = outOf ? await threadsIn(account, outOf, page.messages) : null
    pages.push({ folder, ...page, messages: page.messages.filter((m) => !elsewhere?.has(m.threadId) && (gmail || withinDates(text, new Date(m.date), now))) })
  }
  const newest = (a: Listed, b: Listed) => b.date.localeCompare(a.date) || b.uid - a.uid
  const all = pages.flatMap((p) => p.messages)
  const taken = new Set(all.toSorted(newest).slice(0, most))
  const ids = new Set([...taken].map((m) => m.messageId).filter(Boolean))
  for (const m of all) if (m.messageId && ids.has(m.messageId)) taken.add(m)
  const shown: Listed[] = []
  const next: Record<string, number | null> = {}
  let left = 0
  for (const { folder, messages, left: unfetched, lowest } of pages) {
    const run = messages.toSorted((a, b) => b.uid - a.uid)
    const upTo = run.findIndex((m) => !taken.has(m))
    const these = upTo === -1 ? run : run.slice(0, upTo)
    shown.push(...these)
    const rest = unfetched + run.length - these.length
    if (rest) (next[folder] = upTo === -1 ? lowest : (these.at(-1)?.uid ?? below?.[folder] ?? null)), (left += rest)
  }
  const messages = oncePerMessage(shown, (m) => m.messageId).sort(newest)
  return { messages, next: left ? serverCursor.write(next) : null, left }
}

type SearchedPlace = Place & { also?: string }

export async function searchFolders(account: MailAccount, path: string, query: string) {
  const gmail = labelsAreFolders(account)
  const folders = await knownFolders(account)
  const { places, without } = scope(query)
  const named = (place: string) =>
    folders.byRole(place) ?? folders.all.find((f) => [f.name, f.path].some((n) => n.toLowerCase() === place.toLowerCase()))
  const binned = folders.all.filter(deletesForGood)
  const kept = folders.all.filter((f) => (gmail ? f.role === 'all' : f.role !== 'starred' && !deletesForGood(f)))
  const where = (places ?? [null]).flatMap((place): SearchedPlace[] => {
    if (!place) return [{ path }, ...kept.map((f) => ({ path: f.path }))]
    if (gmail && place === 'archive') return kept.map((f) => ({ path: f.path, also: '-in:inbox -in:sent -in:drafts', outOf: 'INBOX', notAlsoIn: ['sent', 'drafts'].flatMap((role) => folders.byRole(role)?.path ?? []) }))
    if (place === 'anywhere') return [...kept, ...binned].map((f) => ({ path: f.path }))
    const folder = named(place)
    if (!folder && Object.hasOwn(ROLE_NAMES, place)) return []
    if (!folder) throw new Error(t('{account} has no folder “{folder}”.', { account: accountName(account), folder: place }))
    return [{ path: folder.path }]
  })
  const ruledOut = new Set(without.map((place) => named(place)?.path))
  return where.filter((w, i) => w.path && !ruledOut.has(w.path) && where.findIndex((v) => v.path === w.path) === i)
}

export async function conversation(account: MailAccount, path: string, { threadId, ids }: { threadId?: string | null; ids?: string[] }) {
  const found = []
  for (const folder of await conversationFolders(account, path)) found.push(...(await inConversation(account, folder, { threadId, ids })))
  return oncePerMessage(found, (m) => m.messageId).sort((a, b) => a.date.localeCompare(b.date) || a.uid - b.uid)
}

export async function conversationFolders(account: MailAccount, path: string) {
  const others = new Set((['inbox', 'sent', 'archive', 'drafts'] as const).map(providerOf(account).keptIn))
  return [...new Set([path, ...(await Promise.all([...others].map((role) => folderFor(account, role))))].filter((p) => p !== undefined))]
}

export function inConversation(account: MailAccount, folder: string, { threadId, ids = [] }: { threadId?: string | null; ids?: string[] }): Promise<Listed[]> | Listed[] {
  const byId = ids.slice(0, 40).flatMap((id): SearchObject[] => [{ header: { 'message-id': id } }, { header: { references: id } }, { header: { 'in-reply-to': id } }])
  const query = anyOf([...(threadId ? [{ threadId }] : []), ...byId])
  if (!query) return []
  return findIn(account, folder, query).then((found) => found.messages)
}

export async function inList(account: MailAccount, folder: string, id: string) {
  return (await findIn(account, folder, { header: { 'list-id': id } })).messages.filter((m) => m.list === id)
}

function findIn(account: MailAccount, folder: string, query: SearchObject, below: number | null = null, most = PAGE) {
  return inMailbox(account, folder, async (client) => {
    const uids = ((await client.search(query, { uid: true })) || []).filter((uid) => !below || uid < below).sort((a, b) => a - b)
    const these = uids.slice(-most)
    const messages = these.length ? await summaries(account, folder, await client.fetchAll(pack(these), SUMMARY, { uid: true })) : []
    return { messages, left: uids.length - these.length, lowest: these[0] ?? null }
  })
}

function threadsIn(account: MailAccount, folder: string, messages: Listed[]) {
  const query = anyOf([...new Set(messages.map((m) => m.threadId))].flatMap((threadId) => (threadId ? [{ threadId }] : [])))
  if (!query) return null
  return inMailbox(account, folder, async (client) => {
    const uids = (await client.search(query, { uid: true })) || []
    const found = uids.length ? await client.fetchAll(pack(uids), { uid: true, threadId: true }, { uid: true }) : []
    return new Set<string | null | undefined>(found.flatMap((m) => m.threadId ?? []))
  })
}

export function arrivedSince(account: MailAccount, uidvalidity: string | null | undefined, uid: number) {
  return inMailbox(account, 'INBOX', async (client) => {
    // UIDNEXT from SELECT may be stale; after NOOP, STATUS returns the current value.
    await client.noop()
    const status = (await client.status('INBOX', { uidNext: true, uidValidity: true, messages: true }) as StatusObject)
    const now = { uidvalidity: String(status.uidValidity), uidNext: Number(status.uidNext) }
    if (now.uidvalidity !== uidvalidity || !status.messages || now.uidNext <= uid + 1) return { ...now, messages: [] }
    const fetched = await client.fetchAll(`${uid + 1}:*`, SUMMARY, { uid: true })
    // `n:*` always includes the newest message, even if its UID is below n.
    return { ...now, messages: await summaries(account, 'INBOX', fetched.filter((m) => m.uid > uid && m.envelope), { full: true }) }
  })
}

export async function listHeaders(account: MailAccount, path: string, uid: number | string) {
  const kept = cached.kept(account.id, path, Number(uid))?.headers
  if (kept) return kept
  return inMailbox(account, path, async (client) => {
    const fetched = await fetchUid(client, uid, { headers: ['list-unsubscribe', 'list-unsubscribe-post'] })
    if (!fetched) throw new Error(t('This message is gone; it may have been moved.'))
    return fetched.headers?.toString() ?? ''
  })
}

export async function unread(account: MailAccount) {
  if (cached.isCopied(account.id)) return cachePages.unseen(account.id, 'INBOX')
  const client = await imap(account)
  // With the inbox open, STATUS answers from what this connection has heard, which it learns only at its next command (NOOP).
  if (client.mailbox && client.mailbox.path === 'INBOX') await client.noop()
  return ((await client.status('INBOX', { unseen: true })) || null)?.unseen ?? 0
}

export async function answeredBySomeone(account: MailAccount, messageId: string) {
  const places = ['INBOX', await folderFor(account, providerOf(account).keptIn('archive'))].filter((p) => p !== undefined)
  const isOwn = ownBy(addressesOf(account))
  for (const folder of new Set(places)) {
    const found = await inConversation(account, folder, { ids: [messageId] })
    if (found.some((m) => m.messageId !== messageId && m.parents.includes(messageId) && !isOwn(m.from))) return true
  }
  return false
}
