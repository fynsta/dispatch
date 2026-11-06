import * as cache from './cache.ts'
import { onForget, onSignedInAgain } from '../forget.ts'
import * as log from '../log.ts'
import * as reach from '../reach.ts'
import * as scheduler from '../scheduler.ts'
import { anyOf, forGmail, criteria as toCriteria, scope } from './query.ts'
import { t } from '../words.ts'
import { SNOOZED, destinationFor, folderCache, folderFor, folders, graphMissing, knownFolders, noFolder, notMail, roleOf } from './folders.ts'
import { about, clients, connection, disconnect, imap, inMailbox, logOut, opened, pack, withConnection, type MailAccount } from './imap.ts'
import { providerOf } from './providers.ts'
import { BODY_MOST, bodyText, htmlOf, references, summaries } from './messages.ts'
import { isRobot } from './addresses.ts'
import { wokenElsewhere } from './woken.ts'
import type { FetchMessageObject, ImapFlow, MessageAddressObject, SearchObject, StatusObject } from 'imapflow'
import { headOf } from './mime.ts'
import type { FileMessage } from './mailfiles.ts'
import type { Moved } from '../api/mail.js'
import type { Saved } from '../api/compose.js'

export type Listed = Awaited<ReturnType<typeof summaries>>[number]

export type Moving = { uid?: number | null; messageId?: string | null }
export { about, clients, connection, imap, inMailbox, isLocal, pack, verify } from './imap.ts'
export { aboutMeeting, BODY_MOST, bodyText, filesIn, flagsOf, htmlOf, htmlPart, imageParts, imagesOf, isDrafts, message, original, ownLabels, piecesOf, references, source, sourceText, sources, sourcesOf, summaries, zoneIn } from './messages.ts'
export { deleteFolder, deleteFoldersOnServer, destinationFor, doomedFolders, exchangeOwn, folderFor, folderSize, folderTree, folders, isExchange, isShared, keepFolders, keptFolders, makeFolder, makeFolderOnServer, newFolder, noFolder, onFoldersChanged, renameFolder, renameFolderOnServer, renamedFolder, sharedOf, shownFolders, snoozeFolder } from './folders.ts'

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

/** The server's own explanation for a failed command in place of ImapFlow's generic "Command failed"; the original error if the server said nothing more. */
export function failedWhy(account: MailAccount, error: Error & { code?: string; responseText?: string }) {
  const who = providerOf(account).host ?? account.imap?.host
  const said = String(error.responseText ?? '')
    .replace(/\[[A-Z-]+\]\s*|\s*\((?:Failure|Success)\)\s*$/g, '')
    .trim()
  const words = (text: string) => Object.assign(new Error(text), { code: error.code })
  if (/too many simultaneous connections/i.test(said))
    return words(t('{host} has too many connections open for {account} just now, from Dispatch and the other apps and devices that read it. Try again in a few minutes.', { host: who, account: account.email }))
  if (/temporary|try again later/i.test(said)) return words(t('{host} has a passing problem and didn’t send this message. Try again in a few minutes.', { host: who }))
  if (error.code === 'NoConnection') return words(t('{host} broke off the connection before it sent this message. Try again in a moment.', { host: who }))
  if (said) return words(t('{host} wouldn’t send this message: “{said}.”', { host: who, said: said.replace(/[.\s]+$/, '') }))
  return error
}

/** Checks whether the account's server answers, over the shared connection (reconnecting if needed). */
export async function reconnect(account: MailAccount) {
  try {
    // NOOP succeeds regardless; STATUS returns false when the server can't be reached.
    const client = await imap(account)
    answered(client, await client.status('INBOX', { messages: true }))
  } catch (error) {
    if (reach.unreachable(error)) reach.wentDown(account.id)
    throw error
  }
  reach.cameBack(account.id)
}

export async function forget(id: string) {
  folderCache.delete(id)
  graphMissing.delete(id)
  notMail.delete(id)
  contactCache.delete(id)
  unwatch(id)
  await disconnect(id)
}
onForget(forget)
onSignedInAgain(forget)

/** How many messages the account's Drafts holds: from the cache once it has all of them, else the server's count; 0 with no Drafts folder. */
export async function draftCount(account: MailAccount) {
  const path = await folderFor(account, 'drafts')
  if (!path) return 0
  if (cache.folder(account.id, path)?.complete) return cache.count(account.id, path)
  const client = await imap(account)
  return ((await client.status(path, { messages: true })) || null)?.messages ?? 0
}

/**
 * The conversations the account's drafts reply to, from the cached Drafts: by the Message-IDs each draft answers and, on
 * Gmail, its thread ID. A draft that answers nothing starts its own conversation and is excluded; on Gmail, which also
 * threads drafts by subject, a draft counts as in a conversation by its thread ID alone.
 */
export async function draftReplies(account: MailAccount) {
  const path = await folderFor(account, 'drafts')
  if (!path) return []
  const { labels } = providerOf(account)
  return cache
    .page(account.id, path, 0, 500)
    .filter((m) => m.parents.length || (labels && m.threadId))
    .map((m) => ({ threadId: m.threadId, ids: m.parents }))
}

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
 * Mail on Gmail, and elsewhere Sent and Archive, where replies and earlier messages live.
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

/** The folders searched for a conversation in `path`: that folder, plus All Mail on Gmail or Sent, Archive and Drafts elsewhere. */
export async function conversationFolders(account: MailAccount, path: string) {
  const others = new Set((['sent', 'archive', 'drafts'] as const).map(providerOf(account).keptIn))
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

/**
 * Imports mail from files (read by mailfiles.ts) into `path`: each message keeps its read and flagged state and its
 * sent date, and a message whose Message-ID the folder already has is skipped, so re-importing a file adds only new
 * mail. Uses a dedicated connection, like `sources`. `onProgress(imported)` is called per message. A message the server
 * refuses is counted in `failed`; a lost connection ends the import and reports how far it got.
 *
 * Messages with `folders` (from Outlook archives) go into a folder named after the file (`name`), with the archive's
 * folders recreated inside it: under `path` if that is a user's own folder, otherwise at the top level, since folders
 * can't go in Inbox, Sent and the other special folders. An existing folder of that name is reused. Returns its path as
 * `folder` and, as `shown`, the folder inside it that received the most mail.
 */
export async function importInto(account: MailAccount, path: string, messages: AsyncIterable<FileMessage>, { onProgress, name }: { onProgress?: (imported: number) => void; name?: string } = {}) {
  const counts = { imported: 0, skipped: 0, failed: 0 }
  const into: Map<string, number> = new Map() // folder → number of messages imported
  let archive: string | undefined
  await withConnection(account, async (client) => {
    const list = await client.list()
    const there = new Set(list.map((f) => f.path))
    const delimiter = list.find((f) => f.path === path)?.delimiter ?? list.find((f) => f.delimiter)?.delimiter ?? '/'
    const shown = list.find((f) => f.path === path)
    const own = shown && !shown.specialUse && shown.path.toUpperCase() !== 'INBOX' && !SNOOZED.includes(shown.name)
    // A folder name can't contain the delimiter, which would split it into two folders.
    const clean = (folder: string) => folder.replaceAll(delimiter, ' ').trim() || 'Folder'
    const stem = clean(String(name ?? '').replace(/\.[^.]*$/, '') || 'Imported mail')
    const folderOf = (m: FileMessage) => {
      if (!m.folders) return path
      archive ??= own ? `${path}${delimiter}${stem}` : stem
      return [archive, ...m.folders.map(clean)].join(delimiter)
    }

    // Create each folder and its ancestors, which a server may otherwise leave as names that only hold folders.
    const made = async (folder: string) => {
      const parts = folder.split(delimiter)
      for (let i = archive ? archive.split(delimiter).length : parts.length; i <= parts.length; i++) {
        const path = parts.slice(0, i).join(delimiter)
        if (there.has(path) && !list.find((f) => f.path === path)?.flags.has('\\Noselect')) continue
        await client.mailboxCreate(path).catch((error: { responseText?: string; serverResponseCode?: string }) => {
          if (!/exist/i.test(`${error.responseText ?? ''} ${error.serverResponseCode ?? ''}`)) throw error
        })
        there.add(path)
      }
    }
    const have: Map<string, Set<string>> = new Map() // folder → its Message-IDs
    const known = async (folder: string) => {
      if (have.has(folder)) return (have.get(folder) as Set<string>)
      const ids: Set<string> = new Set()
      if (!there.has(folder) || list.find((f) => f.path === folder)?.flags.has('\\Noselect')) {
        await made(folder)
      } else {
        await client.mailboxOpen(folder, { readOnly: true })
        if (opened(client).exists) for await (const m of client.fetch('1:*', { envelope: true })) if (m.envelope?.messageId) ids.add(m.envelope.messageId)
        await client.mailboxClose()
      }
      have.set(folder, ids)
      return ids
    }

    for await (const m of messages) {
      const folder = folderOf(m)
      // The archive's folder is shown even when none of the mail is at its top level.
      if (archive && !have.has(archive)) await known(archive)
      const ids = await known(folder)
      if (m.messageId && ids.has(m.messageId)) {
        counts.skipped++
        continue
      }
      try {
        const flags = [m.seen && '\\Seen', m.flagged && '\\Flagged'].filter((f) => typeof f === 'string')
        if (!(await client.append(folder, m.raw, flags, m.date))) throw new Error(t('The server did not take it.'))
        if (m.messageId) ids.add(m.messageId)
        into.set(folder, (into.get(folder) ?? 0) + 1)
        counts.imported++
        onProgress?.(counts.imported)
      } catch (error) {
        if (!client.usable) throw Object.assign(new Error(t('{n} messages were imported before {account} could no longer be reached.', { n: counts.imported, account: account.email })), counts)
        counts.failed++
        log.warn('import: a message was refused', { ...about(account), error })
      }
    }
  })
  // The created folders appear once the folder list is fetched again.
  if (archive) await folders(account).catch((error) => log.warn('import: could not list the folders again', { ...about(account), error }))
  log.info('import: done', { ...about(account), ...counts, archive: Boolean(archive) })
  // Show the folder that took the most mail, since the archive's own folder may hold only folders.
  const most = [...into].reduce((a, b) => (b[1] > a[1] ? b : a), ([archive, 0] as [string | undefined, number]))[0]
  return archive ? { ...counts, folder: archive, shown: most } : counts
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

/** Refreshes this connection's view of `path`; a message that the watcher connection saw arrive isn't visible here until then. */
export const refresh = (account: MailAccount, path: string) => inMailbox(account, path, (client) => client.noop())

export async function setFlag(account: MailAccount, path: string, uids: number[], flag: string, value: boolean) {
  await inMailbox(account, path, async (client) => {
    await toldOf(account, client, path, uids)
    return answered(client, await (value ? client.messageFlagsAdd(pack(uids), [flag], { uid: true }) : client.messageFlagsRemove(pack(uids), [flag], { uid: true })))
  })
  cache.setFlag(account.id, path, uids.map(Number), flag, value)
}

/**
 * Moves `messages` ({ uid, messageId }) to the folder with role `to.role`, or to `to.path`; messages moved from Trash or
 * Spam are deleted permanently. Returns what `restore` needs to move them back, or null when they can't come back.
 */
export async function move(account: MailAccount, path: string, messages: { uid: number; messageId?: string | null }[], to: { role?: string; path?: string }): Promise<Moved | null> {
  // On Gmail, Done removes the Inbox label wherever it is done from: moving out of a label's folder would remove that
  // label instead (and out of Starred the star), leaving the mail in the inbox. So the inbox copies are the ones moved,
  // found by their Gmail IDs (or Message-IDs where the cache has none); if there are none, the mail is already done.
  if (isGmailDone(account, path, to) && (await roleOf(account, path)) !== 'snoozed') {
    const inInbox = await inMailbox(account, 'INBOX', async (client) =>
      (await Promise.all(messages.map(async (m) => ({ uid: await uidOf(client, m.messageId, gmailIdOf(account, m, path)), messageId: m.messageId })))).filter((m) => m.uid),
    )
    return inInbox.length ? move(account, 'INBOX', (inInbox as { uid: number, messageId?: string | null }[]), to) : null
  }
  // Gmail has no Archive folder: moving to All Mail removes the Inbox label, which is how Gmail archives.
  const role = (to.role as string)
  const destination = to.path ?? (await destinationFor(account, path, role))
  if (!destination) throw noFolder(account, role)
  const uids = pack(messages.map((m) => m.uid))
  return inMailbox(account, path, async (client) => {
    await toldOf(account, client, path, messages.map((m) => m.uid))
    if (destination === path) {
      if (to.role === 'trash') {
        await expunge(client, messages.map((m) => m.uid))
        cache.remove(account.id, path, messages.map((m) => m.uid))
      }
      return null
    }
    const { uidMap } = await moveOn(client, uids, destination)
    // Hosts without UIDPLUS don't report where the messages went; restore then finds them by Message-ID.
    const moved = messages.map((m) => ({ was: m.uid, uid: uidMap?.get(m.uid), messageId: m.messageId ?? null }))
    cache.copy(account.id, path, destination, moved.map((m) => ({ from: m.was, to: m.uid })))
    return { accountId: account.id, from: destination, to: path, messages: moved }
  })
}

/** Whether a move is Done on Gmail from somewhere other than the inbox (a label's folder, Starred or Important). Snoozed mail is already out of the inbox and is done by leaving Snoozed. */
export const isGmailDone = (account: MailAccount, path: string, to: { role?: string; path?: string }) => providerOf(account).labels && to.role === 'archive' && !to.path && path !== 'INBOX'

/** Permanently deletes every message in `path` (Clear Trash); returns how many were deleted. */
export async function emptyFolder(account: MailAccount, path: string) {
  return inMailbox(account, path, async (client) => {
    const uids = (await client.search({ all: true }, { uid: true })) || []
    if (uids.length) await expunge(client, uids)
    cache.remove(account.id, path, uids)
    return uids.length
  })
}

/**
 * Adds and removes Gmail labels (by folder path) on conversations without moving them: each conversation
 * ({ threadId, ids }) is found in All Mail by Gmail's thread ID and its messages' Message-IDs, so every message of
 * it gets the label, as Gmail labels a conversation. Removing a label takes the conversation out of that label's folder.
 */
export async function label(account: MailAccount, conversations: { threadId?: string | null; ids?: string[] }[], { add = [], remove = [] }: { add?: string[]; remove?: string[] }) {
  if (!providerOf(account).labels) throw new Error(t('{account} has folders, not labels.', { account: account.email }))
  const all = await folderFor(account, 'all')
  if (!all) throw new Error(t('{account} has no All Mail.', { account: account.email }))
  await inMailbox(account, all, async (client) => {
    const uids: number[] = []
    for (const { threadId, ids = [] } of conversations) {
      const byId = ids.filter(Boolean).map((messageId): SearchObject => {
        const emailId = gmailIdOf(account, { messageId })
        return emailId ? { emailId } : { header: { 'message-id': messageId } }
      })
      const query = anyOf([...(threadId ? [{ threadId }] : []), ...byId])
      if (query) uids.push(...((await client.search(query, { uid: true })) || []))
    }
    if (!uids.length) return
    await toldOf(account, client, all, uids)
    if (add.length) answered(client, await client.messageFlagsAdd(pack(uids), add, { uid: true, useLabels: true }))
    if (remove.length) answered(client, await client.messageFlagsRemove(pack(uids), remove, { uid: true, useLabels: true }))
  })
  cache.label(account.id, conversations, { add, remove })
}

/** Moves messages back to where `move` took them from; returns their UIDs there as { was, uid }. */
export async function restore(account: MailAccount, { from, to, messages }: Omit<Moved, 'accountId'>) {
  // On Gmail archived mail is still in All Mail, so it goes back by regaining its label rather than by leaving All Mail.
  const role = await roleOf(account, to)
  const label = providerOf(account).labels && from === (await folderFor(account, 'all')) && (role === 'inbox' || role === null) ? (role === 'inbox' ? '\\Inbox' : to) : null
  const restored = await inMailbox(account, from, async (client): Promise<{ was: number; from: number; uid?: number; messageId: string | null }[]> => {
    const located = await Promise.all(messages.map(async (m) => ({ ...m, uid: m.uid ?? (await uidOf(client, m.messageId, gmailIdOf(account, m))) })))
    const present = located.filter((m): m is typeof m & { uid: number } => Boolean(m.uid))
    if (!present.length) return []
    await toldOf(account, client, from, present.map((m) => m.uid))
    const uids = pack(present.map((m) => m.uid))
    if (label) {
      answered(client, await client.messageFlagsAdd(uids, [label], { uid: true, useLabels: true }))
      return present.map((m) => ({ was: m.was, from: m.uid, messageId: m.messageId }))
    }
    const { uidMap } = await moveOn(client, uids, to)
    return present.map((m) => ({ was: m.was, from: m.uid, uid: uidMap?.get(m.uid), messageId: m.messageId }))
  })
  if (restored.some((m) => !m.uid)) {
    // They are back: one not found (e.g. the connection fails now) is left for the next sync of `to` to bring in.
    await inMailbox(account, to, async (client) => {
      for (const m of restored) m.uid ??= await uidOf(client, m.messageId, gmailIdOf(account, m))
    }).catch((error) => log.warn('imap: could not find messages moved back', { ...about(account), error }))
  }
  // With a label the message stays in All Mail as well.
  cache.copy(account.id, from, to, restored.map((m) => ({ from: m.from, to: m.uid })), { keep: Boolean(label) })
  return restored.map(({ was, uid }) => ({ was, uid: uid ?? null }))
}

/**
 * Makes sure Gmail has told this connection about the messages with `uids` in the open folder: for a message it hasn't
 * announced, Gmail answers OK to an action and does nothing, though a search finds it. This happens with mail that
 * arrived after the folder was selected, which only an EXISTS response announces (at a NOOP, not every one, and without
 * saying which UIDs), so the folder is selected again, which reveals everything.
 */
async function toldOf(account: MailAccount, client: ImapFlow, path: string, uids: (number | string)[]) {
  if (!providerOf(account).labels || !uids.length) return
  if (Math.max(...uids.map(Number)) < opened(client).uidNext) return
  await client.mailboxClose()
  await client.mailboxOpen(path)
}

/**
 * Moves messages (UIDs as an IMAP set) from the folder open on `client` to `destination`; returns ImapFlow's { uidMap }
 * of the new UIDs if the host reports them. A host without MOVE gets a copy followed by our own `expunge`, instead of
 * ImapFlow's, whose EXPUNGE could remove other messages marked \Deleted.
 */
async function moveOn(client: ImapFlow, uids: string, destination: string): Promise<{ uidMap?: Map<number, number> }> {
  if (has(client, 'MOVE')) {
    const result = answered(client, await client.messageMove(uids, destination, { uid: true }))
    if (result === false) throw new Error(t('The server would not move the messages.'))
    return result ?? {}
  }
  const copied = answered(client, await client.messageCopy(uids, destination, { uid: true }))
  if (!copied) throw new Error(t('The server would not move the messages.'))
  await expunge(client, uids)
  return copied
}

/**
 * Permanently deletes messages (UIDs as a list or IMAP set) from the folder open on `client`; throws if the server
 * refuses. With UIDPLUS, UID EXPUNGE removes only them. Without it, EXPUNGE removes every message marked \Deleted,
 * including ones another app marked and hasn't expunged yet: those lose the mark while it runs and get it back after.
 */
async function expunge(client: ImapFlow, uids: string | number[]) {
  const refused = () => new Error(t('The server would not delete the messages.'))
  if (has(client, 'UIDPLUS')) {
    if (answered(client, await client.messageDelete(typeof uids === 'string' ? uids : pack(uids), { uid: true })) === false) throw refused()
    return
  }
  const ours = new Set(typeof uids === 'string' ? expand(uids) : uids.map(Number))
  const others = ((await client.search({ deleted: true }, { uid: true })) || []).filter((uid) => !ours.has(uid))
  if (others.length && answered(client, await client.messageFlagsRemove(pack(others), ['\\Deleted'], { uid: true })) === false) throw refused()
  try {
    if (answered(client, await client.messageDelete(pack([...ours]), { uid: true })) === false) throw refused()
  } finally {
    if (others.length && client.usable) await client.messageFlagsAdd(pack(others), ['\\Deleted'], { uid: true }).catch(() => {})
  }
}

/** Whether the host supports an extension, also counting those built into IMAP4rev2 once enabled (MOVE, UIDPLUS). */
const has = (client: ImapFlow, name: string) => client.capabilities.has(name) || Boolean(client.enabled?.has('IMAP4REV2'))

/** Expands an IMAP UID set such as 1:3,7 into a list. */
const expand = (set: string) =>
  String(set)
    .split(',')
    .flatMap((part) => {
      const [start, end = start] = part.split(':').map(Number)
      return Array.from({ length: end - start + 1 }, (_, i) => start + i)
    })

/**
 * ImapFlow returns false for a failed command, including one whose connection dropped. A dropped connection is thrown
 * as unreachable so the action stays queued instead of passing for done (see outbox.ts).
 */
function answered<T>(client: ImapFlow, result: T) {
  if (result === false && !client.usable) throw Object.assign(new Error('Connection not available'), { code: 'NoConnection' })
  return result
}

/** The UID of the message with `messageId` in `path`, if present. */
export const uidFor = (account: MailAccount, path: string, messageId: string) => inMailbox(account, path, (client) => uidOf(client, messageId, gmailIdOf(account, { messageId })))

/** Gmail's ID of a message ({ uid, messageId, emailId }, with `folder` if given by UID), taken from the message itself or else the cache; undefined off Gmail or when unknown. */
function gmailIdOf(account: MailAccount, { uid, messageId, emailId }: Moving & { emailId?: string }, folder: string | undefined = undefined) {
  if (!providerOf(account).labels) return undefined
  return emailId ?? cache.emailIdOf(account.id, { folder, uid, messageId }) ?? undefined
}

/**
 * The UID of the message in the open folder, found by its Gmail ID when known (Gmail finds that immediately); a
 * Message-ID search answers late for new mail on Gmail, which is the fallback when there's no Gmail ID.
 */
async function uidOf(client: ImapFlow, messageId: string | null | undefined, emailId?: string) {
  if (!messageId && !emailId) return undefined
  const uids = (await client.search(emailId ? { emailId } : { header: { 'message-id': messageId as string } }, { uid: true })) || []
  return uids.at(-1)
}

export async function unread(account: MailAccount) {
  // Once the inbox is fully cached (it syncs whenever the server reports a change), the cache supplies the count, also offline.
  if (cache.folder(account.id, 'INBOX')?.complete) return cache.unseen(account.id, 'INBOX')
  const client = await imap(account)
  // With the inbox open, the server answers STATUS from what this connection has seen, and the connection only hears of
  // new mail at its next command or once it idles again, 15 seconds after its last one. NOOP is that command.
  if (client.mailbox && client.mailbox.path === 'INBOX') await client.noop()
  return ((await client.status('INBOX', { unseen: true })) || null)?.unseen ?? 0
}

/** Returns a message from Sent to the inbox, unread, as a reminder (a copy, or on Gmail the Inbox label); returns whether it was in Sent. */
export async function sentToInbox(account: MailAccount, messageId: string | null | undefined) {
  const sent = await folderFor(account, 'sent')
  if (!sent || !messageId) return false
  const found = await inMailbox(account, sent, async (client) => {
    const uid = await uidOf(client, messageId, gmailIdOf(account, { messageId }))
    if (!uid) return false
    if (providerOf(account).labels) await client.messageFlagsAdd(String(uid), ['\\Inbox'], { uid: true, useLabels: true })
    else await client.messageCopy(String(uid), 'INBOX', { uid: true })
    return true
  })
  if (!found) return false
  await inMailbox(account, 'INBOX', async (client) => {
    await client.noop()
    const uid = await uidOf(client, messageId, gmailIdOf(account, { messageId }))
    if (uid) await client.messageFlagsRemove(String(uid), ['\\Seen'], { uid: true })
  })
  return true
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

export async function saveToSent(account: MailAccount, raw: Buffer) {
  const sent = await folderFor(account, 'sent')
  if (sent) await (await imap(account)).append(sent, raw, ['\\Seen'])
}

/** Saves a draft to Drafts, replacing its earlier version `previous` ({ folder, uid, uidvalidity }); returns where it is now. */
export async function saveDraft(account: MailAccount, raw: Buffer, previous?: { folder: string; uid: number | null; uidvalidity?: number | string } | null): Promise<Omit<Saved, 'accountId'>> {
  const folder = await folderFor(account, 'drafts')
  if (!folder) throw noFolder(account, 'drafts')
  let { uid, uidValidity }: { uid?: number; uidValidity?: bigint } =(await (await imap(account)).append(folder, raw, ['\\Draft', '\\Seen'])) || {}
  // A host without UIDPLUS doesn't report the UID it assigned; the draft is the newest message with its Message-ID.
  if (!uid) {
    const messageId = messageIdOf(raw)
    if (messageId) ({ uid, uidValidity } = await inMailbox(account, folder, async (client) => ({ uid: await uidOf(client, messageId), uidValidity: opened(client).uidValidity })))
  }
  if (uid) await keepDraft(account, folder, uid, uidValidity).catch((error) => log.warn('drafts: could not keep the saved draft in the copy', { ...about(account), error }))
  if (previous) await discardDraft(account, previous).catch((error) => log.warn('drafts: could not delete the earlier version', { ...about(account), error }))
  if (uid) await discardStrays(account, folder, raw, uid).catch((error) => log.warn('drafts: could not delete an earlier copy', { ...about(account), error }))
  return { folder, uid: uid ?? null, ...(uid && uidValidity && { uidvalidity: String(uidValidity) }) }
}

/**
 * Deletes other copies in Drafts of the draft saved as `uid`, found by its Message-ID (kept across saves): copies from
 * saves the server accepted though the connection dropped before confirming, so no later save knew to replace them.
 */
async function discardStrays(account: MailAccount, folder: string, raw: Buffer, uid: number) {
  const messageId = messageIdOf(raw)
  if (!messageId) return
  const strays = await inMailbox(account, folder, async (client) => ((await client.search({ header: { 'message-id': messageId } }, { uid: true })) || []).filter((other) => other !== uid))
  for (const stray of strays) await discardDraft(account, { folder, uid: stray })
}

/**
 * Adds a just-saved draft to the cached Drafts (when the cache holds the whole folder), so it is counted and listed
 * immediately instead of after Drafts syncs, which may queue behind other folders; the sync then fetches its text like any other.
 */
async function keepDraft(account: MailAccount, folder: string, uid: number, uidValidity: bigint | undefined) {
  const kept = cache.folder(account.id, folder)
  if (!kept?.complete || (uidValidity && kept.uidvalidity !== String(uidValidity))) return
  const fetched = await inMailbox(account, folder, (client) => client.fetchAll(String(uid), SUMMARY, { uid: true }))
  cache.put(account.id, folder, await summaries(account, folder, fetched, { full: true }))
}

/** The Message-ID in a message's headers, if any. */
function messageIdOf(raw: Buffer) {
  const text = Buffer.from(raw).toString('latin1')
  const end = text.search(/\r?\n\r?\n/)
  return (end < 0 ? text : text.slice(0, end)).match(/^message-id:\s*(<[^>\s]+>)/im)?.[1]
}

/**
 * Deletes a saved draft. Gmail keeps a message deleted from Drafts in All Mail, so there it goes through Trash. With
 * `uidvalidity`, only while the folder is still the one the UID came from: in a recreated folder the UID is another message.
 */
export async function discardDraft(account: MailAccount, { folder, uid, uidvalidity }: { folder: string; uid: number | null; uidvalidity?: number | string }) {
  if (!uid) return
  const trash = providerOf(account).labels ? await folderFor(account, 'trash') : null
  let anew = false
  const moved = await inMailbox(account, folder, async (client) => {
    if ((anew = Boolean(uidvalidity) && String(opened(client).uidValidity) !== String(uidvalidity))) return
    await toldOf(account, client, folder, [uid])
    return trash ? moveOn(client, String(uid), trash) : expunge(client, [Number(uid)])
  })
  if (anew) return log.warn('drafts: the folder was made anew, so the draft is no longer there to delete', { ...about(account), folder })
  cache.remove(account.id, folder, [Number(uid)])
  // Out of Drafts it is discarded; a message left in Gmail's Trash is deleted from there after 30 days.
  const inTrash = trash ? (moved as { uidMap?: Map<number, number> }).uidMap?.get(Number(uid)) : undefined
  if (trash && inTrash) {
    await inMailbox(account, trash, async (client) => {
      await toldOf(account, client, trash, [inTrash])
      await expunge(client, [inTrash])
    }).catch((error) => log.warn('drafts: could not delete a discarded draft from Trash', { ...about(account), error }))
  }
}

export type Contact = { name: string; address: string; weight: number }
const contactCache: Map<string, { at: number; people: Contact[] }> = new Map() // account id → { at, people }

/** People from the newest 500 messages of Sent (recipients) and of the inbox (senders), with how often each occurs. */
export async function contacts(account: MailAccount) {
  const cached = contactCache.get(account.id)
  if (cached && cached.at > Date.now() - 15 * 60_000) return cached.people
  const people: Map<string, Contact> = new Map()
  const count = (person: MessageAddressObject, weight: number) => {
    const address = person.address?.toLowerCase()
    if (!address || address === account.email || isRobot(address)) return
    const known = people.get(address) ?? { name: '', address, weight: 0 }
    known.name ||= person.name ?? ''
    known.weight += weight
    people.set(address, known)
  }
  const recent = async (path: string | undefined) =>
    path
      ? inMailbox(account, path, async (client) =>
          opened(client).exists ? client.fetchAll(`${Math.max(1, opened(client).exists - 499)}:*`, { envelope: true }) : [],
        )
      : []
  for (const m of await recent(await folderFor(account, 'sent'))) [...(m.envelope?.to ?? []), ...(m.envelope?.cc ?? [])].forEach((p) => count(p, 3))
  for (const m of await recent('INBOX')) (m.envelope?.from ?? []).forEach((p) => count(p, 1))
  const list = [...people.values()]
  contactCache.set(account.id, { at: Date.now(), people: list })
  return list
}

export type Watcher = { client: ImapFlow | null; timer: scheduler.Loop | undefined; failures: number; known: number | null; validity: string | null }
const watchers: Map<string, Watcher> = new Map() // account id → { client, timer, failures }

/**
 * Keeps a second connection idling in the inbox and passes `onNew` the messages that arrive there, read or not (mail
 * read elsewhere is muted and filtered like any other), plus the inbox's UIDVALIDITY; `onNew` returns those that stay in
 * the inbox, which are stored in the cache with their text and HTML. Messages that arrived while the connection was down
 * are delivered the same way once it is reconnected, with `late` set. `onChange` is called for every change the server
 * announces there: mail arriving or leaving, and flag changes.
 */
export function watch(account: MailAccount, onNew: (account: MailAccount, arrived: Listed[], about: { uidvalidity: string; late?: boolean }) => Promise<unknown>, onChange?: (account: MailAccount) => void) {
  if (watchers.has(account.id)) return
  const watcher: Watcher = { client: null, timer: undefined, failures: 0, known: null, validity: null }
  watchers.set(account.id, watcher)
  // A connection that keeps failing waits longer before each retry, up to ten minutes.
  const retry: (error?: unknown) => void = (error): void => {
    if (watchers.get(account.id) !== watcher) return
    watcher.client = null
    watcher.timer?.stop()
    const wait = Math.min(30_000 * 2 ** watcher.failures++, 10 * 60_000)
    watcher.timer = scheduler.after(wait, start)
    if (error) log.warn('watcher: could not connect', { ...about(account), retry: `${wait / 1000}s`, error })
    else log.info('watcher: connection closed', { ...about(account), retry: `${wait / 1000}s` })
  }
  // New messages are fetched one batch at a time, in the order the server announced them.
  let queue = Promise.resolve()
  async function start() {
    let client: ImapFlow | null = null
    try {
      // Some hosts drop a connection that idles too long; breaking IDLE every few minutes keeps it open.
      // The server announces mail only during IDLE, which ImapFlow otherwise starts 15 seconds after the last command:
      // this connection re-enters IDLE immediately, after opening the inbox and after fetching new messages.
      const live = await connection(account, { maxIdleTime: 4 * 60_000, autoIdleDelay: 0 })
      client = live
      if (watchers.get(account.id) !== watcher) return logOut(client)
      watcher.client = client
      client.on('close', () => retry())
      client.on('expunge', () => onChange?.(account))
      client.on('flags', () => onChange?.(account))
      // The highest UID heard of; a connection opened after this one goes down starts from it. New mail is fetched by UID
      // above it, because by fetch time mail that left may have shifted the sequence numbers.
      const fetchNew = async (fetch: () => Promise<FetchMessageObject[]>, late: boolean = false) => {
        // ImapFlow's result also includes rows the server sent unsolicited (a flag change meanwhile): a UID and flags, no message.
        const found = (await fetch()).filter((m) => m.envelope)
        if (!found.length) return
        const top = found.reduce((most, m) => Math.max(most, m.uid), watcher.known ?? 0)
        const arrived = await summaries(account, 'INBOX', found, { full: true })
        log.info('watcher: new mail', { ...about(account), arrived: found.length, unread: arrived.filter((m) => !m.seen).length, ...(late && { late }) })
        // `onNew` returns what stays in the inbox once muted and filtered mail has left it, read or not.
        const stayed = await onNew(account, arrived, { uidvalidity: String(opened(live).uidValidity), ...(late && { late }) })
        // Advance only after handling: messages that couldn't be handled are fetched again with the next arrival, not forgotten.
        watcher.known = top
        const kept = Array.isArray(stayed) ? arrived.filter((m) => stayed.some((s) => s.uid === m.uid)) : arrived
        await keepArrived(account, live, kept)
      }
      client.on('exists', ({ count, prevCount }) => {
        onChange?.(account)
        if (count <= prevCount) return
        queue = queue
          .then(() => fetchNew(async () => (watcher.known === null ? await live.fetchAll(`${prevCount + 1}:${count}`, SUMMARY) : (await live.fetchAll(`${watcher.known + 1}:*`, SUMMARY, { uid: true })).filter((m) => m.uid > (watcher.known as number)))))
          .catch((error) => log.warn('watcher: could not handle new mail', { ...about(account), error }))
      })
      const inbox = await client.mailboxOpen('INBOX')
      // Being signed in doesn't mean watching: a host that accepts the login but fails on the inbox keeps being retried with longer waits.
      watcher.failures = 0
      // Mail that arrived while the previous connection was down is handled like new mail but marked `late`, so it is
      // announced only if recent. Skipped when the inbox's UIDVALIDITY changed, as the old UIDs mean nothing then.
      const { known: was, validity } = watcher
      watcher.validity = String(inbox?.uidValidity)
      if (inbox?.uidNext) watcher.known = Number(inbox.uidNext) - 1
      if (was != null && validity === watcher.validity && (watcher.known as number) > was) {
        queue = queue
          .then(() => fetchNew(async () => (await live.fetchAll(`${was + 1}:*`, SUMMARY, { uid: true })).filter((m) => m.uid > was), true))
          .catch((error) => log.warn('watcher: could not handle mail that came while it was down', { ...about(account), error }))
      }
      log.info('watcher: watching the inbox', about(account))
    } catch (error) {
      // A connection that couldn't open the inbox is closed rather than left for the server to count against the account.
      client?.removeAllListeners('close')
      logOut(client)
      retry(error)
    }
  }
  start()
}

/** Logs out every connection, shared and idling, e.g. when Dispatch quits. */
export async function closeAll() {
  const shared = [...clients.values()]
  clients.clear()
  for (const id of [...watchers.keys()]) unwatch(id)
  await Promise.all(shared.map((pending) => pending.then(logOut, () => {})))
}

/**
 * Stores mail that just arrived in the cache, with its text and HTML, over the watcher connection, which is open anyway
 * (the sync's may not be, e.g. when the host refuses more connections); the message then opens without asking the
 * server. Only into a cache of the same inbox (UIDVALIDITY); what can't be fetched here is left for the sync.
 */
async function keepArrived(account: MailAccount, client: ImapFlow, arrived: Awaited<ReturnType<typeof summaries>>) {
  if (!arrived.length || cache.folder(account.id, 'INBOX')?.uidvalidity !== String(opened(client).uidValidity)) return
  try {
    cache.put(account.id, 'INBOX', arrived)
    wokenElsewhere(account.id, arrived.map((m) => m.messageId))
    const uids = arrived.map((m) => m.uid)
    const bodies = new Map<number, string>(uids.map((uid) => [uid, '']))
    const headers = new Map<number, string>()
    for (const m of await client.fetchAll(pack(uids), BODY, { uid: true })) {
      bodies.set(m.uid, (await bodyText(m)).slice(0, BODY_MOST))
      headers.set(m.uid, headOf(m.headers?.toString() ?? ''))
    }
    cache.putBodies(account.id, 'INBOX', bodies)
    cache.putHeaders(account.id, 'INBOX', headers)
    cache.putHtml(account.id, 'INBOX', await htmlOf(client, uids))
  } catch (error) {
    log.warn('watcher: could not keep new mail', { ...about(account), error })
  }
}

function unwatch(id: string) {
  const watcher = watchers.get(id)
  if (!watcher) return
  watchers.delete(id)
  watcher.timer?.stop()
  logOut(watcher.client)
}
