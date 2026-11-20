import * as cache from './cache.ts'
import { scope } from '../query.ts'
import { anyOf, forGmail, criteria as toCriteria } from './criteria.ts'
import { t } from '../text/words.ts'
import { folderFor, knownFolders } from './folders.ts'
import { imap, inMailbox, opened, pack, type MailAccount } from './imap.ts'
import * as cached from './cacheReading.ts'
import * as cachePages from './cachePages.ts'
import { providerOf } from './providers.ts'
import { BODY_MOST, summaries } from './messages.ts'
import type { SearchObject, StatusObject } from 'imapflow'

export type Listed = Awaited<ReturnType<typeof summaries>>[number]

const PAGE = 50
// What list summaries fetch per message: envelope and flags; the headers that tie it into its conversation or mark it
// as list or machine mail; the Date header (for the sender's UTC offset); the structure and Content-Class (to tell if it
// concerns a meeting); and the first 2 KB of the body for the preview line. Gmail and hosts with OBJECTID also give the
// thread and the message's ID across folders; Gmail also gives its labels.
export const SUMMARY = {
  uid: true,
  flags: true,
  envelope: true,
  internalDate: true,
  threadId: true,
  emailId: true,
  labels: true,
  bodyStructure: true,
  headers: ['content-type', 'content-transfer-encoding', 'references', 'list-id', 'list-unsubscribe', 'precedence', 'auto-submitted', 'date', 'content-class'],
  bodyParts: [{ key: 'TEXT', maxLength: 2048 }],
}
// All headers: bodyText reads the content type from them, and the cache keeps them for the copy (see fromCopy).
export const BODY = { uid: true, headers: true, bodyParts: [{ key: 'TEXT', maxLength: BODY_MOST }] }

/**
 * A page of `size` messages: the newest up to sequence number `end` plus where the next older page ends; or with
 * `oldest` the oldest after UID `end` ("after:uid", since mail moved away from the start of the folder shifts later
 * sequence numbers) plus the next page's cursor. Also how many messages come after the page.
 */
export function page(account: MailAccount, path: string, end: number | string | null | undefined, oldest = false, size = PAGE) {
  return inMailbox(account, path, async (client) => {
    // A mailbox that stayed open may have grown; NOOP updates its count before the first page.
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

/**
 * Searches, newest first, in the folders the query's `in:` names, or else in the folder `path` and wherever else mail is
 * kept: All Mail on Gmail (which evaluates the query itself); Inbox, Done and Sent elsewhere, where query.ts turns it
 * into an IMAP SEARCH (`me` is one of `own`, the account's addresses). A message in several folders appears once, from
 * the first, so what is in the folder being viewed acts from there.
 */
export async function search(account: MailAccount, path: string, query: string, own: string[] = [], most = PAGE) {
  return (await searchPage(account, path, query, null, own, most)).messages
}

/**
 * A page of `search` results: the newest `most` across all its folders, or with `at` the next page. The cursor is
 * "imap:" plus, per folder, the UID to continue below (null to start from the newest); finished folders are omitted.
 * Each folder yields its newest `most` below that UID, and the page takes those not older than the page's oldest message,
 * from each folder's newest down to the first one it leaves out, which reappears on a later page. So pages go back in time
 * across the folders as long as each folder's UIDs do, and a message in two folders, being equally old in both, lands on
 * one page. Also returns the next cursor and how many results follow this page.
 */
export async function searchPage(account: MailAccount, path: string, query: string, at: string | null = null, own: string[] = [], most = PAGE) {
  const { labels } = providerOf(account)
  const { text } = scope(query)
  const below: Record<string, number | null> | null = at ? JSON.parse(String(at).slice('imap:'.length)) : null
  const pages = []
  for (const { path: folder, also } of await searchFolders(account, path, query)) {
    if (below && !(folder in below)) continue
    const raw = [forGmail(text), also].filter(Boolean).join(' ')
    const page = await findIn(account, folder, labels ? (raw ? { gmraw: raw } : { all: true }) : toCriteria(text, new Date(), own), below?.[folder], most)
    pages.push({ folder, ...page })
  }
  const newest = (a: Listed, b: Listed) => b.date.localeCompare(a.date) || b.uid - a.uid
  const all = pages.flatMap((p) => p.messages)
  const taken = new Set(all.toSorted(newest).slice(0, most))
  // A copy of a message already taken goes with it, so it doesn't reappear on the next page.
  const ids = new Set([...taken].map((m) => m.messageId).filter(Boolean))
  for (const m of all) if (m.messageId && ids.has(m.messageId)) taken.add(m)
  const shown: Listed[] = []
  const next: Record<string, number | null> = {}
  let left = 0
  for (const { folder, messages, left: unfetched } of pages) {
    const run = messages.toSorted((a, b) => b.uid - a.uid)
    const upTo = run.findIndex((m) => !taken.has(m))
    const these = upTo === -1 ? run : run.slice(0, upTo)
    shown.push(...these)
    const rest = unfetched + run.length - these.length
    if (rest) (next[folder] = these.length ? these[these.length - 1].uid : (below?.[folder] ?? null)), (left += rest)
  }
  // A message in several folders appears once, from the first.
  const seen: Set<string> = new Set()
  const messages = shown.filter((m) => !m.messageId || (!seen.has(m.messageId) && seen.add(m.messageId))).sort(newest)
  return { messages, next: left ? `imap:${JSON.stringify(next)}` : null, left }
}

/**
 * The folders a search covers: those the query's `in:` names, otherwise the folder `path` and, if `wide`, every other
 * folder except Spam and Trash (as the cache can); otherwise All Mail on Gmail, or Inbox, Done and Sent elsewhere.
 * Each is { path, also, outOf }; `also` is extra query text for Gmail, which has no Done folder: Done is the mail of All
 * Mail that is not also in the folder `outOf`.
 */
export async function searchFolders(account: MailAccount, path: string, query: string, { wide = false } = {}) {
  const { labels } = providerOf(account)
  const list = await knownFolders(account)
  const { places, without } = scope(query)
  const named = (place: string) =>
    list.find((f) => f.role === place) ?? list.find((f) => [f.name, f.path].some((n) => n.toLowerCase() === place.toLowerCase()))
  // On Gmail, All Mail has everything except Spam and Trash; on other hosts Starred is a view of other folders.
  const kept = list.filter((f) => (labels ? f.role === 'all' : !['starred', 'spam', 'trash'].includes(f.role ?? '')))
  const binned = list.filter((f) => ['spam', 'trash'].includes(f.role ?? ''))
  const where: { path: string | undefined; also?: string; outOf?: string }[] = (places ?? [null]).flatMap((place) => {
    if (!place && wide) return [{ path }, ...kept.map((f) => ({ path: f.path }))]
    if (!place) return [path, ...(labels ? ['all'] : ['inbox', 'archive', 'sent']).map((role) => named(role)?.path)].map((p) => ({ path: p }))
    if (labels && place === 'archive') return [{ path: named('all')?.path, also: '-in:inbox', outOf: 'INBOX' }]
    if (place === 'anywhere') return [...kept, ...binned].map((f) => ({ path: f.path }))
    const folder = named(place)
    if (!folder) throw new Error(t('{account} has no folder “{folder}”.', { account: account.email, folder: place }))
    return [{ path: folder.path }]
  })
  const ruledOut = new Set(without.map((place) => named(place)?.path))
  return (where.filter((w, i) => w.path && !ruledOut.has(w.path) && where.findIndex((v) => v.path === w.path) === i) as { path: string, also?: string, outOf?: string }[])
}

/**
 * The whole conversation a thread in `path` belongs to, oldest first: found by Gmail's or the host's thread ID, or
 * else by the Message-IDs `ids` of its messages and those they reference. Besides the folder itself it searches All
 * Mail on Gmail, and elsewhere the inbox, Sent and Archive, where replies and earlier messages live.
 */
export async function conversation(account: MailAccount, path: string, { threadId, ids }: { threadId?: string | null; ids?: string[] }) {
  const found = []
  for (const folder of await conversationFolders(account, path)) found.push(...(await inConversation(account, folder, { threadId, ids })))
  // A message in several folders (or in the folder and All Mail) appears once, from where it was found first.
  const seen: Set<string> = new Set()
  return found
    .filter((m) => !m.messageId || (!seen.has(m.messageId) && seen.add(m.messageId)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.uid - b.uid)
}

/** The folders searched for a conversation in `path`: that folder, plus All Mail on Gmail or the inbox, Sent, Archive and Drafts elsewhere. */
export async function conversationFolders(account: MailAccount, path: string) {
  const others = new Set((['inbox', 'sent', 'archive', 'drafts'] as const).map(providerOf(account).keptIn))
  return [...new Set([path, ...(await Promise.all([...others].map((role) => folderFor(account, role))))].filter((p) => p !== undefined))]
}

/**
 * The messages of a conversation in `folder`, found by thread ID and by the Message-IDs `ids` that its messages have or
 * answer, as Gmail starts a new thread where a reply changes the subject.
 */
export function inConversation(account: MailAccount, folder: string, { threadId, ids = [] }: { threadId?: string | null; ids?: string[] }): Promise<Listed[]> | Listed[] {
  const byId = ids.slice(0, 40).flatMap((id): SearchObject[] => [{ header: { 'message-id': id } }, { header: { references: id } }, { header: { 'in-reply-to': id } }])
  const query = anyOf([...(threadId ? [{ threadId }] : []), ...byId])
  if (!query) return []
  return findIn(account, folder, query).then((found) => found.messages)
}

/** The messages in `folder` that came through a mailing list, by List-Id; the host's header search matches the ID among the header's words. */
export async function inList(account: MailAccount, folder: string, id: string) {
  return (await findIn(account, folder, { header: { 'list-id': id } })).messages.filter((m) => m.list === id)
}

/**
 * The newest `most` messages in `folder` matching an ImapFlow search query (or only those with a UID below `below`),
 * plus how many older matches there are and the lowest UID found.
 */
function findIn(account: MailAccount, folder: string, query: SearchObject, below: number | null = null, most = PAGE) {
  return inMailbox(account, folder, async (client) => {
    const uids = ((await client.search(query, { uid: true })) || []).filter((uid) => !below || uid < below).sort((a, b) => a - b)
    const these = uids.slice(-most)
    const messages = these.length ? await summaries(account, folder, await client.fetchAll(pack(these), SUMMARY, { uid: true })) : []
    return { messages, left: uids.length - these.length, lowest: these[0] ?? null }
  })
}

/**
 * The inbox messages with a UID above `uid`, as the cache stores them, if the inbox's UIDVALIDITY is still
 * `uidvalidity`; otherwise none. Also returns the inbox's UIDVALIDITY (string) and UIDNEXT (number).
 */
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

/** The headers describing how to unsubscribe from a message's list, among all the copy keeps; doesn't mark the message read. */
export async function listHeaders(account: MailAccount, path: string, uid: number | string) {
  const kept = cache.kept(account.id, path, Number(uid))?.headers
  if (kept) return kept
  return inMailbox(account, path, async (client) => {
    const fetched = await client.fetchOne(String(uid), { headers: ['list-unsubscribe', 'list-unsubscribe-post'] }, { uid: true })
    if (!fetched) throw new Error(t('This message is gone; it may have been moved.'))
    return fetched.headers?.toString() ?? ''
  })
}

/** How many messages in the account's inbox are unread. */
export async function unread(account: MailAccount) {
  // Once the inbox is fully cached (it syncs whenever the server reports a change), the cache supplies the count, also offline.
  if (cached.folder(account.id, 'INBOX')?.complete) return cachePages.unseen(account.id, 'INBOX')
  const client = await imap(account)
  // With the inbox open, the server answers STATUS from what this connection has seen, and the connection only hears of
  // new mail at its next command or once it idles again, 15 seconds after its last one. NOOP is that command.
  if (client.mailbox && client.mailbox.path === 'INBOX') await client.noop()
  return ((await client.status('INBOX', { unseen: true })) || null)?.unseen ?? 0
}

/** Whether someone has replied to the message with `messageId`, in the inbox or wherever mail goes once done. */
export async function answeredBySomeone(account: MailAccount, messageId: string) {
  const places = ['INBOX', await folderFor(account, providerOf(account).keptIn('archive'))].filter((p) => p !== undefined)
  for (const folder of new Set(places)) {
    const found = await inConversation(account, folder, { ids: [messageId] })
    if (found.some((m) => m.messageId !== messageId && m.parents.includes(messageId) && m.from.address?.toLowerCase() !== account.email)) return true
  }
  return false
}
