import { ImapFlow } from 'imapflow'
import { getSecret } from '../accounts/accounts.js'
import * as cache from './cache.js'
import * as log from '../log.js'
import * as reach from './reach.js'
import { accessToken } from '../accounts/oauth.js'
import { forGmail, criteria as toCriteria, scope } from './query.js'
import { t } from '../words.js'
import { SNOOZED, destinationFor, folderCache, folderFor, folders, graphMissing, noFolder, notMail, roleOf } from './folders.js'
import { bodyText, htmlOf, summaries } from './messages.js'
export { bodyText, filesIn, flagsOf, htmlOf, htmlPart, imageParts, imagesOf, isDrafts, message, original, ownLabels, piecesOf, source, sourceText, sources, sourcesOf, summaries, zoneIn } from './messages.js'
export { deleteFolder, deleteFoldersOnServer, destinationFor, doomedFolders, exchangeOwn, folderFor, folderSize, folderTree, folders, isExchange, isShared, keepFolders, keptFolders, makeFolder, makeFolderOnServer, newFolder, noFolder, renameFolder, renameFolderOnServer, renamedFolder, sharedOf, snoozeFolder } from './folders.js'

const PAGE = 50
// Envelope and flags, the headers that tie a message into its conversation and that say whether a list or a machine sent it,
// the Date header for the sender's offset from UTC,
// and the first 2 KB of the body for the preview line. Gmail, and hosts with OBJECTID, also say which thread a message is in
// and its ID in every folder, and Gmail which labels it has.
export const SUMMARY = {
  uid: true,
  flags: true,
  envelope: true,
  internalDate: true,
  threadId: true,
  emailId: true,
  labels: true,
  headers: ['content-type', 'content-transfer-encoding', 'references', 'list-id', 'list-unsubscribe', 'precedence', 'auto-submitted', 'date'],
  bodyParts: [{ key: 'TEXT', maxLength: 2048 }],
}
// The plain text kept of a message, as the sync fetches it and the watcher of new mail too: the start of its body.
export const BODY_MOST = 64 * 1024
export const BODY = { uid: true, headers: ['content-type', 'content-transfer-encoding'], bodyParts: [{ key: 'TEXT', maxLength: BODY_MOST }] }

/** Plain text is allowed only to this Mac, where a local bridge or test server listens. */
export const isLocal = (host) => ['localhost', '127.0.0.1', '::1'].includes(host)

/** How log lines name an account: by ID and server, not by address. */
export const about = (account) => ({ account: account.id, host: account.imap?.host })

/**
 * Why the server would not send a message, in words, from what it answered, rather than ImapFlow's "Command failed"; the
 * error as it was when the server said nothing more.
 */
export function failedWhy(account, error) {
  const who = { google: 'Gmail', microsoft: 'Outlook' }[account.kind] ?? account.imap.host
  const said = String(error.responseText ?? '')
    .replace(/\[[A-Z-]+\]\s*|\s*\((?:Failure|Success)\)\s*$/g, '')
    .trim()
  const words = (text) => Object.assign(new Error(text), { code: error.code })
  if (/too many simultaneous connections/i.test(said))
    return words(t('{host} has too many connections open for {account} just now, from Dispatch and the other apps and devices that read it. Try again in a few minutes.', { host: who, account: account.email }))
  if (/temporary|try again later/i.test(said)) return words(t('{host} has a passing problem and didn’t send this message. Try again in a few minutes.', { host: who }))
  if (error.code === 'NoConnection') return words(t('{host} broke off the connection before it sent this message. Try again in a moment.', { host: who }))
  if (said) return words(t('{host} wouldn’t send this message: “{said}.”', { host: who, said: said.replace(/[.\s]+$/, '') }))
  return error
}

async function credentials(account) {
  return account.kind === 'password'
    ? { user: account.username || account.email, pass: getSecret(account.id) }
    : { user: account.email, accessToken: await accessToken(account) }
}

/** A connection of its own, beside the one requests share, as sync.js keeps for syncing. */
export const connection = (account, options) => connect(account, undefined, options)

// A host that says too many connections are open, as Gmail does past 15 for every app, still counts the ones that went
// down unseen, as when the Mac slept or changed networks, until it times them out. Signing in again meanwhile, for each
// folder a sync goes through, only meets the same answer: no connection is tried for the account for a few minutes.
const CROWDED_FOR = 3 * 60_000
const crowded = new Map() // account id → { until, error }

async function connect(account, auth, options) {
  const { host, port } = account.imap
  const wait = crowded.get(account.id)
  if (wait && Date.now() < wait.until) throw wait.error
  crowded.delete(account.id)
  let client
  // A connection that cannot reach the server, or a token that cannot be renewed without one, marks the account offline.
  try {
    client = new ImapFlow({
      host,
      port,
      secure: port === 993,
      // Any other port must upgrade with STARTTLS, never fall back to plain text.
      doSTARTTLS: port === 993 ? undefined : !isLocal(host),
      auth: auth ?? (await credentials(account)),
      ...log.imapTrace(account),
      ...options,
    })
    // A dropped connection emits 'error'; unhandled, that would end the process. The next request reconnects.
    client.on('error', (error) => log.warn('imap: connection failed', { ...about(account), error }))
    await client.connect()
  } catch (error) {
    if (reach.unreachable(error)) reach.wentDown(account.id)
    if (/too many simultaneous connections/i.test(String(error.responseText ?? ''))) crowded.set(account.id, { until: Date.now() + CROWDED_FOR, error })
    throw error
  }
  reach.cameBack(account.id)
  return client
}

/** Logs in with the given password without keeping the connection. */
export async function verify(account, pass) {
  const client = await connect(account, { user: account.username || account.email, pass })
  await client.logout()
}

export const clients = new Map() // account id → Promise<ImapFlow>

export async function imap(account) {
  const pending = clients.get(account.id)
  if (pending) {
    const client = await pending.catch(() => null)
    if (client?.usable) return client
    // Another request may already be reconnecting.
    if (clients.get(account.id) !== pending) return imap(account)
  }
  const next = connect(account)
  clients.set(account.id, next)
  next.then(
    () => {
      log.recovered(`imap ${account.id}`)
      log.info('imap: connected', about(account))
    },
    (error) => {
      if (clients.get(account.id) === next) clients.delete(account.id)
      log.failing(`imap ${account.id}`, 'imap: could not connect', { ...about(account), error })
    },
  )
  return next
}

/** Finds out whether the account's server answers, over the shared connection, which connects again if it has to. */
export async function reconnect(account) {
  try {
    // NOOP succeeds whatever the server says; STATUS answers false when it cannot be asked.
    const client = await imap(account)
    answered(client, await client.status('INBOX', { messages: true }))
  } catch (error) {
    if (reach.unreachable(error)) reach.wentDown(account.id)
    throw error
  }
  reach.cameBack(account.id)
}

export async function forget(id) {
  const client = await clients.get(id)?.catch(() => null)
  clients.delete(id)
  crowded.delete(id)
  folderCache.delete(id)
  graphMissing.delete(id)
  notMail.delete(id)
  contactCache.delete(id)
  unwatch(id)
  await client?.logout().catch(() => {})
}

export async function inMailbox(account, path, work) {
  const client = await imap(account)
  const lock = await client.getMailboxLock(path)
  try {
    return await work(client)
  } finally {
    lock.release()
  }
}

/** How many messages the account's Drafts has: from the copy once all of it is in, else as the server counts them; 0 with no Drafts. */
export async function draftCount(account) {
  const path = await folderFor(account, 'drafts')
  if (!path) return 0
  if (cache.folder(account.id, path)?.complete) return cache.count(account.id, path)
  const client = await imap(account)
  return (await client.status(path, { messages: true }))?.messages ?? 0
}

/**
 * The conversations the account's drafts answer, as the copy has its Drafts: by the Message-IDs each draft answers and, on
 * Gmail, its thread ID. A draft that answers nothing starts a conversation of its own, and is left out; on Gmail, which
 * threads a draft by its subject too, one in a conversation by its thread ID alone is kept.
 */
export async function draftReplies(account) {
  const path = await folderFor(account, 'drafts')
  if (!path) return []
  const google = account.kind === 'google'
  return cache
    .page(account.id, path, 0, 500)
    .filter((m) => m.parents.length || (google && m.threadId))
    .map((m) => ({ threadId: m.threadId, ids: m.parents }))
}

/**
 * The newest messages up to sequence number `end`, and where the next older page ends; or with `oldest` the oldest after
 * the UID `end` ("after:uid"), as mail moved away from the start of the folder moves the sequence numbers after it, and
 * the cursor of the next page. With how many come after the page, of `size` messages.
 */
export function page(account, path, end, oldest = false, size = PAGE) {
  return inMailbox(account, path, async (client) => {
    // A mailbox that stayed open may have grown since; NOOP brings its count up to date before the first page.
    if (end == null) await client.noop()
    const exists = client.mailbox.exists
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
    const last = Math.min(end ?? exists, exists)
    if (last < 1) return { messages: [], next: null, left: 0 }
    const first = Math.max(1, last - size + 1)
    const fetched = await client.fetchAll(`${first}:${last}`, SUMMARY)
    return { messages: await summaries(account, path, fetched), next: first > 1 ? first - 1 : null, left: first - 1 }
  })
}

/**
 * Searches, newest first, in the folders the query's `in:` names, or else in the folder `path` and wherever else mail is kept:
 * All Mail on Gmail, which reads the query itself; Inbox, Done and Sent elsewhere, where query.js makes IMAP SEARCH of it,
 * `me` there being one of `own`, the account's addresses. A message in two of the folders shows once, from the first, so
 * what is in the folder being looked at acts from there.
 */
export async function search(account, path, query, own = [], most = PAGE) {
  return (await searchPage(account, path, query, null, own, most)).messages
}

/**
 * A page of what `search` finds, the newest `most` of all its folders together, or with `at` the next: "imap:" and, by
 * folder, the UID it goes on below, null for from its newest; a folder done with is left out. Each folder gives its
 * newest `most` below that, of which the page takes those as new as the page's oldest, from each folder's newest down
 * to the first it leaves, which comes again on a later page. So the pages go back in time across the folders, as long
 * as each folder's UIDs do, and a message in two of them, being as old in both, comes on one page. Also the cursor of
 * the next page, and how many come after this one.
 */
export async function searchPage(account, path, query, at = null, own = [], most = PAGE) {
  const google = account.kind === 'google'
  const { text } = scope(query)
  const below = at ? JSON.parse(String(at).slice('imap:'.length)) : null
  const pages = []
  for (const { path: folder, also } of await searchFolders(account, path, query)) {
    if (below && !(folder in below)) continue
    const raw = [forGmail(text), also].filter(Boolean).join(' ')
    const page = await findIn(account, folder, google ? (raw ? { gmraw: raw } : { all: true }) : toCriteria(text, new Date(), own), below?.[folder], most)
    pages.push({ folder, ...page })
  }
  const newest = (a, b) => b.date.localeCompare(a.date) || b.uid - a.uid
  const all = pages.flatMap((p) => p.messages)
  const taken = new Set(all.toSorted(newest).slice(0, most))
  // A copy of one taken goes with it, so it doesn't come again on the next page.
  const ids = new Set([...taken].map((m) => m.messageId).filter(Boolean))
  for (const m of all) if (m.messageId && ids.has(m.messageId)) taken.add(m)
  const shown = []
  const next = {}
  let left = 0
  for (const { folder, messages, left: unfetched } of pages) {
    const run = messages.toSorted((a, b) => b.uid - a.uid)
    const upTo = run.findIndex((m) => !taken.has(m))
    const these = upTo === -1 ? run : run.slice(0, upTo)
    shown.push(...these)
    const rest = unfetched + run.length - these.length
    if (rest) (next[folder] = these.length ? these.at(-1).uid : (below?.[folder] ?? null)), (left += rest)
  }
  // A message in two of the folders shows once, from the first.
  const seen = new Set()
  const messages = shown.filter((m) => !m.messageId || (!seen.has(m.messageId) && seen.add(m.messageId))).sort(newest)
  return { messages, next: left ? `imap:${JSON.stringify(next)}` : null, left }
}

/**
 * Where a search looks: the folders the query's `in:` names, or else the folder `path` and, `wide`, every other folder
 * but Spam and Trash, as the copy on this Mac can; else All Mail on Gmail, Inbox, Done and Sent elsewhere.
 * Each is { path, also, outOf }, `also` what Gmail has to be told besides: it has no Done folder, only mail out of the inbox,
 * which is the mail of All Mail that is not also in the folder `outOf`.
 */
export async function searchFolders(account, path, query, { wide = false } = {}) {
  const google = account.kind === 'google'
  const list = folderCache.get(account.id) ?? (await folders(account))
  const { places, without } = scope(query)
  const named = (place) =>
    list.find((f) => f.role === place) ?? list.find((f) => [f.name, f.path].some((n) => n.toLowerCase() === place.toLowerCase()))
  // All Mail on Gmail has everything but Spam and Trash; Starred elsewhere is a view of other folders.
  const kept = list.filter((f) => (google ? f.role === 'all' : !['starred', 'spam', 'trash'].includes(f.role)))
  const binned = list.filter((f) => ['spam', 'trash'].includes(f.role))
  const where = (places ?? [null]).flatMap((place) => {
    if (!place && wide) return [{ path }, ...kept.map((f) => ({ path: f.path }))]
    if (!place) return [path, ...(google ? ['all'] : ['inbox', 'archive', 'sent']).map((role) => named(role)?.path)].map((p) => ({ path: p }))
    if (google && place === 'archive') return [{ path: named('all')?.path, also: '-in:inbox', outOf: 'INBOX' }]
    if (place === 'anywhere') return [...kept, ...binned].map((f) => ({ path: f.path }))
    const folder = named(place)
    if (!folder) throw new Error(t('{account} has no folder “{folder}”.', { account: account.email, folder: place }))
    return [{ path: folder.path }]
  })
  const ruledOut = new Set(without.map((place) => named(place)?.path))
  return where.filter((w, i) => w.path && !ruledOut.has(w.path) && where.findIndex((v) => v.path === w.path) === i)
}

/**
 * The whole conversation a thread in `path` belongs to, oldest first: found by Gmail's or the host's thread ID,
 * or else by the Message-IDs `ids` its messages have and refer to. Beside the folder itself it looks in All Mail on Gmail,
 * and elsewhere in Sent and Archive, where the replies and the earlier messages are.
 */
export async function conversation(account, path, { threadId, ids }) {
  const found = []
  for (const folder of await conversationFolders(account, path)) found.push(...(await inConversation(account, folder, { threadId, ids })))
  // A message in the folder and in All Mail, or in two folders, shows once, from where it was found first.
  const seen = new Set()
  return found
    .filter((m) => !m.messageId || (!seen.has(m.messageId) && seen.add(m.messageId)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.uid - b.uid)
}

/** Where a conversation in `path` is looked for: there, and in All Mail on Gmail, elsewhere in Sent, Archive and Drafts. */
export async function conversationFolders(account, path) {
  const others = account.kind === 'google' ? ['all'] : ['sent', 'archive', 'drafts']
  return [...new Set([path, ...(await Promise.all(others.map((role) => folderFor(account, role))))].filter(Boolean))]
}

/** The messages of a conversation that are in `folder`, found by its thread ID or the Message-IDs `ids` its messages have and answer. */
export function inConversation(account, folder, { threadId, ids = [] }) {
  const byId = ids.slice(0, 40).flatMap((id) => [{ header: { 'message-id': id } }, { header: { references: id } }, { header: { 'in-reply-to': id } }])
  if (!threadId && !byId.length) return []
  return findIn(account, folder, threadId ? { threadId } : { or: byId }).then((found) => found.messages)
}

/** The messages in `folder` that came through a list, by its List-Id; the host's search finds the ID among the header's words. */
export async function inList(account, folder, id) {
  return (await findIn(account, folder, { header: { 'list-id': id } })).messages.filter((m) => m.list === id)
}

/**
 * The newest `most` of the messages in `folder` that match an ImapFlow search query, or those with a UID below `below`; how many
 * older ones there are, and the lowest UID of those found.
 */
function findIn(account, folder, query, below = null, most = PAGE) {
  return inMailbox(account, folder, async (client) => {
    const uids = ((await client.search(query, { uid: true })) || []).filter((uid) => !below || uid < below).sort((a, b) => a - b)
    const these = uids.slice(-most)
    const messages = these.length ? await summaries(account, folder, await client.fetchAll(pack(these), SUMMARY, { uid: true })) : []
    return { messages, left: uids.length - these.length, lowest: these[0] ?? null }
  })
}

/** UIDs as the shortest IMAP set: [1, 2, 3, 7] as 1:3,7. A long list of them would make a command longer than some hosts take. */
export function pack(uids) {
  const sorted = [...new Set(uids)].sort((a, b) => a - b)
  const parts = []
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i]
    while (sorted[i + 1] === sorted[i] + 1) i++
    parts.push(start === sorted[i] ? String(start) : `${start}:${sorted[i]}`)
  }
  return parts.join(',')
}

/**
 * The messages in the inbox with a UID above `uid`, as the copy keeps them, if its UIDVALIDITY is still `uidvalidity`;
 * else none. Answers with the inbox's UIDVALIDITY and UIDNEXT too, as strings and a number.
 */
export function arrivedSince(account, uidvalidity, uid) {
  return inMailbox(account, 'INBOX', async (client) => {
    // UIDNEXT as SELECT said it may be old by now; after NOOP, STATUS says what it is.
    await client.noop()
    const status = await client.status('INBOX', { uidNext: true, uidValidity: true, messages: true })
    const now = { uidvalidity: String(status.uidValidity), uidNext: Number(status.uidNext) }
    if (now.uidvalidity !== uidvalidity || !status.messages || now.uidNext <= uid + 1) return { ...now, messages: [] }
    const fetched = await client.fetchAll(`${uid + 1}:*`, SUMMARY, { uid: true })
    // `n:*` always names the newest message, even one below n.
    return { ...now, messages: await summaries(account, 'INBOX', fetched.filter((m) => m.uid > uid && m.envelope), { full: true }) }
  })
}

export function references(m) {
  const header = m.headers?.toString().match(/^references:(.*(?:\r?\n[ \t].*)*)/im)?.[1] ?? ''
  return header.match(/<[^<>\s]+>/g) ?? []
}

/**
 * Puts mail from files into `path`, as mailfiles.js reads it: each message read and flagged as it was, dated as it was
 * sent, but none whose Message-ID its folder has already, so that importing a file again adds only what is new. Over a
 * connection of its own, like `sources`. `onProgress(imported)` hears of each one. One the server refuses is counted in
 * `failed`; a connection lost ends the import, saying how far it got.
 *
 * Messages with `folders`, from Outlook's archives, go into a folder named after the file, `name`, with the archive's
 * folders made again in it: inside `path` where that is a folder of the user's own, else at the top, as folders cannot go
 * in Inbox, Sent and the others. A folder of that name already there is used again. Its path is answered as `folder`,
 * and as `shown` the folder in it that took the most mail.
 */
export async function importInto(account, path, messages, { onProgress, name } = {}) {
  const client = await connection(account)
  const counts = { imported: 0, skipped: 0, failed: 0 }
  const into = new Map() // folder → how many went in
  let archive
  try {
    const list = await client.list()
    const there = new Set(list.map((f) => f.path))
    const delimiter = list.find((f) => f.path === path)?.delimiter ?? list.find((f) => f.delimiter)?.delimiter ?? '/'
    const shown = list.find((f) => f.path === path)
    const own = shown && !shown.specialUse && shown.path.toUpperCase() !== 'INBOX' && !SNOOZED.includes(shown.name)
    // A folder's name may not have the delimiter in it, which would make it two.
    const clean = (folder) => folder.replaceAll(delimiter, ' ').trim() || 'Folder'
    const stem = clean(String(name ?? '').replace(/\.[^.]*$/, '') || 'Imported mail')
    const folderOf = (m) => {
      if (!m.folders) return path
      archive ??= own ? `${path}${delimiter}${stem}` : stem
      return [archive, ...m.folders.map(clean)].join(delimiter)
    }

    // Each folder is made, and those it is in, which a server may otherwise leave as names that hold only folders.
    const made = async (folder) => {
      const parts = folder.split(delimiter)
      for (let i = archive ? archive.split(delimiter).length : parts.length; i <= parts.length; i++) {
        const path = parts.slice(0, i).join(delimiter)
        if (there.has(path) && !list.find((f) => f.path === path)?.flags.has('\\Noselect')) continue
        await client.mailboxCreate(path).catch((error) => {
          if (!/exist/i.test(`${error.responseText ?? ''} ${error.serverResponseCode ?? ''}`)) throw error
        })
        there.add(path)
      }
    }
    const have = new Map() // folder → Message-IDs in it
    const known = async (folder) => {
      if (have.has(folder)) return have.get(folder)
      const ids = new Set()
      if (!there.has(folder) || list.find((f) => f.path === folder)?.flags.has('\\Noselect')) {
        await made(folder)
      } else {
        await client.mailboxOpen(folder, { readOnly: true })
        if (client.mailbox.exists) for await (const m of client.fetch('1:*', { envelope: true })) if (m.envelope?.messageId) ids.add(m.envelope.messageId)
        await client.mailboxClose()
      }
      have.set(folder, ids)
      return ids
    }

    for await (const m of messages) {
      const folder = folderOf(m)
      // The archive's folder shows, even where none of its mail is at its top.
      if (archive && !have.has(archive)) await known(archive)
      const ids = await known(folder)
      if (m.messageId && ids.has(m.messageId)) {
        counts.skipped++
        continue
      }
      try {
        const flags = [m.seen && '\\Seen', m.flagged && '\\Flagged'].filter(Boolean)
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
  } finally {
    await client.logout().catch(() => {})
  }
  // The folders made show once listed again.
  if (archive) await folders(account).catch((error) => log.warn('import: could not list the folders again', { ...about(account), error }))
  log.info('import: done', { ...about(account), ...counts, archive: Boolean(archive) })
  // The folder that took the most mail is the one to show, as the archive's own folder may hold only folders.
  const most = [...into].reduce((a, b) => (b[1] > a[1] ? b : a), [archive, 0])[0]
  return archive ? { ...counts, folder: archive, shown: most } : counts
}

/** The headers that say how to unsubscribe from a message's list, without marking it read. */
export function listHeaders(account, path, uid) {
  return inMailbox(account, path, async (client) => {
    const fetched = await client.fetchOne(String(uid), { headers: ['list-unsubscribe', 'list-unsubscribe-post'] }, { uid: true })
    if (!fetched) throw new Error(t('This message is gone; it may have been moved.'))
    return fetched.headers?.toString() ?? ''
  })
}

/** Brings this connection's view of `path` up to date: a message that the watching connection saw arrive is not in it until then. */
export const refresh = (account, path) => inMailbox(account, path, (client) => client.noop())

export async function setFlag(account, path, uids, flag, value) {
  await inMailbox(account, path, async (client) => {
    await toldOf(account, client, path, uids)
    return answered(client, await (value ? client.messageFlagsAdd(pack(uids), [flag], { uid: true }) : client.messageFlagsRemove(pack(uids), [flag], { uid: true })))
  })
  cache.setFlag(account.id, path, uids.map(Number), flag, value)
}

/**
 * Moves `messages` ({ uid, messageId }) to the folder with `to.role`, or to `to.path`; messages in Trash or Spam are deleted for good.
 * Returns what `restore` needs to move them back, or null when they cannot come back.
 */
export async function move(account, path, messages, to) {
  // On Gmail, Done takes the Inbox label off, wherever it is done: moving out of a label's folder would take that label off
  // instead, and out of Starred the star, leaving the mail in the inbox. So the inbox's copies go, found by Gmail's IDs of them
  // (their Message-IDs where the copy has none); without any, the mail is done already.
  if (isGmailDone(account, path, to) && (await roleOf(account, path)) !== 'snoozed') {
    const inInbox = await inMailbox(account, 'INBOX', async (client) =>
      (await Promise.all(messages.map(async (m) => ({ uid: await uidOf(client, m.messageId, gmailIdOf(account, m, path)), messageId: m.messageId })))).filter((m) => m.uid),
    )
    return inInbox.length ? move(account, 'INBOX', inInbox, to) : null
  }
  // Gmail has no Archive folder: moving to All Mail removes the Inbox label, which is how Gmail archives.
  const destination = to.path ?? (await destinationFor(account, path, to.role))
  if (!destination) throw noFolder(account, to.role)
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
    // Hosts without UIDPLUS do not say where the messages went; restore then finds them by Message-ID.
    const moved = messages.map((m) => ({ was: m.uid, uid: uidMap?.get(m.uid), messageId: m.messageId }))
    cache.copy(account.id, path, destination, moved.map((m) => ({ from: m.was, to: m.uid })))
    return { accountId: account.id, from: destination, to: path, messages: moved }
  })
}

/**
 * Whether a move is Done on Gmail from somewhere other than the inbox: from a label's folder, Starred or Important. Snoozed
 * mail is out of the inbox, and is done by leaving Snoozed.
 */
export const isGmailDone = (account, path, to) => account.kind === 'google' && to.role === 'archive' && !to.path && path !== 'INBOX'

/** Deletes every message in `path` for good, as Clear Trash does, and returns how many went. */
export async function emptyFolder(account, path) {
  return inMailbox(account, path, async (client) => {
    const uids = (await client.search({ all: true }, { uid: true })) || []
    if (uids.length) await expunge(client, uids)
    cache.remove(account.id, path, uids)
    return uids.length
  })
}

/**
 * Adds Gmail labels to conversations and takes others off, by their folders' paths, without moving them: each conversation,
 * { threadId, ids }, is found in All Mail by Gmail's thread ID or else its messages' Message-IDs, so every message of it
 * gets them, as Gmail labels a conversation. A label taken off takes the conversation out of that label's folder.
 */
export async function label(account, conversations, { add = [], remove = [] }) {
  if (account.kind !== 'google') throw new Error(t('{account} has folders, not labels.', { account: account.email }))
  const all = await folderFor(account, 'all')
  if (!all) throw new Error(t('{account} has no All Mail.', { account: account.email }))
  await inMailbox(account, all, async (client) => {
    const uids = []
    for (const { threadId, ids = [] } of conversations) {
      const byId = ids.filter(Boolean).map((messageId) => {
        const emailId = gmailIdOf(account, { messageId })
        return emailId ? { emailId } : { header: { 'message-id': messageId } }
      })
      const query = threadId ? { threadId } : byId.length > 1 ? { or: byId } : byId[0]
      if (query) uids.push(...((await client.search(query, { uid: true })) || []))
    }
    if (!uids.length) return
    await toldOf(account, client, all, uids)
    if (add.length) answered(client, await client.messageFlagsAdd(pack(uids), add, { uid: true, useLabels: true }))
    if (remove.length) answered(client, await client.messageFlagsRemove(pack(uids), remove, { uid: true, useLabels: true }))
  })
  cache.label(account.id, conversations, { add, remove })
}

/** Moves messages back to where `move` took them from, and returns their UIDs there as { was, uid }. */
export async function restore(account, { from, to, messages }) {
  // On Gmail, archived mail is still in All Mail; it goes back by getting its label again, not by leaving All Mail.
  const role = await roleOf(account, to)
  const label = account.kind === 'google' && from === (await folderFor(account, 'all')) && (role === 'inbox' || role === null) ? (role === 'inbox' ? '\\Inbox' : to) : null
  const restored = await inMailbox(account, from, async (client) => {
    const located = await Promise.all(messages.map(async (m) => ({ ...m, uid: m.uid ?? (await uidOf(client, m.messageId, gmailIdOf(account, m))) })))
    const present = located.filter((m) => m.uid)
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
    // They are back: one not found, as when the connection fails now, is the next sync of `to`'s to bring.
    await inMailbox(account, to, async (client) => {
      for (const m of restored) m.uid ??= await uidOf(client, m.messageId, gmailIdOf(account, m))
    }).catch((error) => log.warn('imap: could not find messages moved back', { ...about(account), error }))
  }
  // With a label the message stays in All Mail as well.
  cache.copy(account.id, from, to, restored.map((m) => ({ from: m.from, to: m.uid })), { keep: Boolean(label) })
  return restored.map(({ was, uid }) => ({ was, uid: uid ?? null }))
}

/**
 * Makes sure Gmail has told this connection of the messages with `uids` in the folder it has open: it answers OK to an
 * action on one it has not, and does nothing, though a search finds it. That is so of mail that arrived after the folder
 * was selected, which only its EXISTS tells of, at a NOOP and not at every one, and not to be told which UIDs; so the
 * folder is selected again, which tells of all of it.
 */
async function toldOf(account, client, path, uids) {
  if (account.kind !== 'google' || !uids.length) return
  if (Math.max(...uids.map(Number)) < client.mailbox.uidNext) return
  await client.mailboxClose()
  await client.mailboxOpen(path)
}

/**
 * Moves messages, by their UIDs as an IMAP set, from the folder open on `client` to `destination`, and answers with ImapFlow's
 * { uidMap } of their new UIDs, if the host says them. A host without MOVE has them copied and then deleted here, by `expunge`,
 * rather than as ImapFlow would, whose EXPUNGE could take other messages with them.
 */
async function moveOn(client, uids, destination) {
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
 * Deletes messages for good, by their UIDs (a list, or an IMAP set), from the folder open on `client`; throws if the server
 * refuses. With UIDPLUS, UID EXPUNGE takes only them. Without it, EXPUNGE takes every message marked \Deleted, also those
 * another app marked and has yet to expunge itself: those lose the mark while it runs, and get it back after.
 */
async function expunge(client, uids) {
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

/** Whether the host has an extension, which IMAP4rev2, once enabled, has as its own: MOVE and UIDPLUS among them. */
const has = (client, name) => client.capabilities.has(name) || Boolean(client.enabled?.has('IMAP4REV2'))

/** An IMAP set of UIDs, such as 1:3,7, as a list. */
const expand = (set) =>
  String(set)
    .split(',')
    .flatMap((part) => {
      const [start, end = start] = part.split(':').map(Number)
      return Array.from({ length: end - start + 1 }, (_, i) => start + i)
    })

/**
 * ImapFlow answers a command that failed with false, also one whose connection dropped: that one throws, as the server
 * could not be reached, so that what it was to do waits rather than passing for done (see outbox.js).
 */
function answered(client, result) {
  if (result === false && !client.usable) throw Object.assign(new Error('Connection not available'), { code: 'NoConnection' })
  return result
}

/** The UID of the message with `messageId` in `path`, if it is there. */
export const uidFor = (account, path, messageId) => inMailbox(account, path, (client) => uidOf(client, messageId, gmailIdOf(account, { messageId })))

/**
 * Gmail's ID of a message ({ uid, messageId, emailId }, in `folder` if it is a UID), from itself or else the copy; undefined
 * off Gmail, or where it is not known.
 */
function gmailIdOf(account, { uid, messageId, emailId }, folder) {
  if (account.kind !== 'google') return undefined
  return emailId ?? cache.emailIdOf(account.id, { folder, uid, messageId }) ?? undefined
}

/**
 * The UID of the message in the open folder, found by Gmail's ID of it if it is known, which Gmail finds at once; Gmail answers a
 * search by Message-ID late for mail that is new, which is how it is found where there is no such ID.
 */
async function uidOf(client, messageId, emailId) {
  if (!messageId && !emailId) return undefined
  const uids = (await client.search(emailId ? { emailId } : { header: { 'message-id': messageId } }, { uid: true })) || []
  return uids.at(-1)
}

export async function unread(account) {
  // Once the inbox is all in the copy, which syncs as the server tells of a change there, the copy counts, offline too.
  if (cache.folder(account.id, 'INBOX')?.complete) return cache.unseen(account.id, 'INBOX')
  const client = await imap(account)
  // With the inbox open, the server answers STATUS from what this connection has seen of it, and the connection
  // only hears of new mail at its next command or once it idles again, 15 seconds after its last one. NOOP is that command.
  if (client.mailbox?.path === 'INBOX') await client.noop()
  return (await client.status('INBOX', { unseen: true }))?.unseen ?? 0
}

/**
 * Puts a message from Sent back in the inbox, unread, as a reminder: a copy of it, or on Gmail the Inbox label.
 * Returns whether the message was in Sent.
 */
export async function sentToInbox(account, messageId) {
  const sent = await folderFor(account, 'sent')
  if (!sent || !messageId) return false
  const found = await inMailbox(account, sent, async (client) => {
    const uid = await uidOf(client, messageId, gmailIdOf(account, { messageId }))
    if (!uid) return false
    if (account.kind === 'google') await client.messageFlagsAdd(String(uid), ['\\Inbox'], { uid: true, useLabels: true })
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

/** Whether someone else has answered the message with `messageId`, in the inbox or wherever mail goes once done. */
export async function answeredBySomeone(account, messageId) {
  const places = ['INBOX', await folderFor(account, account.kind === 'google' ? 'all' : 'archive')].filter(Boolean)
  for (const folder of new Set(places)) {
    const found = await inConversation(account, folder, { ids: [messageId] })
    if (found.some((m) => m.messageId !== messageId && m.parents.includes(messageId) && m.from.address?.toLowerCase() !== account.email)) return true
  }
  return false
}

export async function saveToSent(account, raw) {
  const sent = await folderFor(account, 'sent')
  if (sent) await (await imap(account)).append(sent, raw, ['\\Seen'])
}

/**
 * Saves a draft to the Drafts folder, in place of its earlier version `previous` ({ folder, uid, uidvalidity }), and
 * returns where it is.
 */
export async function saveDraft(account, raw, previous) {
  const folder = await folderFor(account, 'drafts')
  if (!folder) throw noFolder(account, 'drafts')
  let { uid, uidValidity } = await (await imap(account)).append(folder, raw, ['\\Draft', '\\Seen'])
  // A host without UIDPLUS doesn't say the UID it gave; the draft is the newest with its Message-ID.
  if (!uid) {
    const messageId = messageIdOf(raw)
    if (messageId) ({ uid, uidValidity } = await inMailbox(account, folder, async (client) => ({ uid: await uidOf(client, messageId), uidValidity: client.mailbox.uidValidity })))
  }
  if (uid) await keepDraft(account, folder, uid, uidValidity).catch((error) => log.warn('drafts: could not keep the saved draft in the copy', { ...about(account), error }))
  if (previous) await discardDraft(account, previous).catch((error) => log.warn('drafts: could not delete the earlier version', { ...about(account), error }))
  if (uid) await discardStrays(account, folder, raw, uid).catch((error) => log.warn('drafts: could not delete an earlier copy', { ...about(account), error }))
  return { folder, uid: uid ?? null, ...(uid && uidValidity && { uidvalidity: String(uidValidity) }) }
}

/**
 * Deletes the other copies in Drafts of the draft saved as `uid`, found by its Message-ID, which each save of it keeps: those
 * of saves the server took though the connection dropped before it said so, which no later save knew to replace.
 */
async function discardStrays(account, folder, raw, uid) {
  const messageId = messageIdOf(raw)
  if (!messageId) return
  const strays = await inMailbox(account, folder, async (client) => ((await client.search({ header: { 'message-id': messageId } }, { uid: true })) || []).filter((other) => other !== uid))
  for (const stray of strays) await discardDraft(account, { folder, uid: stray })
}

/**
 * Puts a draft just saved in the copy of Drafts, where the copy has all of it, so that it is counted and listed at once
 * rather than once Drafts syncs, which may wait behind the other folders'; the sync fetches its text as for any other.
 */
async function keepDraft(account, folder, uid, uidValidity) {
  const kept = cache.folder(account.id, folder)
  if (!kept?.complete || (uidValidity && kept.uidvalidity !== String(uidValidity))) return
  const fetched = await inMailbox(account, folder, (client) => client.fetchAll(String(uid), SUMMARY, { uid: true }))
  cache.put(account.id, folder, await summaries(account, folder, fetched, { full: true }))
}

/** The Message-ID in a message's header, if it has one. */
function messageIdOf(raw) {
  const text = Buffer.from(raw).toString('latin1')
  const end = text.search(/\r?\n\r?\n/)
  return (end < 0 ? text : text.slice(0, end)).match(/^message-id:\s*(<[^>\s]+>)/im)?.[1]
}

/**
 * Deletes a saved draft. Gmail would keep a message deleted from Drafts in All Mail, so there it goes through Trash.
 * With `uidvalidity`, only while the folder is still the one the UID was given in: in one made anew, it is another message.
 */
export async function discardDraft(account, { folder, uid, uidvalidity }) {
  if (!uid) return
  const trash = account.kind === 'google' ? await folderFor(account, 'trash') : null
  let anew = false
  const moved = await inMailbox(account, folder, async (client) => {
    if ((anew = Boolean(uidvalidity) && String(client.mailbox.uidValidity) !== String(uidvalidity))) return
    await toldOf(account, client, folder, [uid])
    return trash ? moveOn(client, String(uid), trash) : expunge(client, [Number(uid)])
  })
  if (anew) return log.warn('drafts: the folder was made anew, so the draft is no longer there to delete', { ...about(account), folder })
  cache.remove(account.id, folder, [Number(uid)])
  // Out of Drafts it is discarded; one left in Gmail's Trash goes from there in 30 days.
  const inTrash = trash ? moved.uidMap?.get(Number(uid)) : undefined
  if (inTrash) {
    await inMailbox(account, trash, async (client) => {
      await toldOf(account, client, trash, [inTrash])
      await expunge(client, [inTrash])
    }).catch((error) => log.warn('drafts: could not delete a discarded draft from Trash', { ...about(account), error }))
  }
}

const contactCache = new Map() // account id → { at, people }
export const ROBOT = /^(no-?reply|do-?not-?reply|mailer-daemon|postmaster|bounce|notifications?)\b/i

/** The people in the newest 500 messages of Sent, whom the account wrote to, and of the inbox, who wrote to it, with how often. */
export async function contacts(account) {
  const cached = contactCache.get(account.id)
  if (cached && cached.at > Date.now() - 15 * 60_000) return cached.people
  const people = new Map()
  const count = (person, weight) => {
    const address = person.address?.toLowerCase()
    if (!address || address === account.email || ROBOT.test(address)) return
    const known = people.get(address) ?? { name: '', address, weight: 0 }
    known.name ||= person.name ?? ''
    known.weight += weight
    people.set(address, known)
  }
  const recent = async (path) =>
    path
      ? inMailbox(account, path, async (client) =>
          client.mailbox.exists ? client.fetchAll(`${Math.max(1, client.mailbox.exists - 499)}:*`, { envelope: true }) : [],
        )
      : []
  for (const m of await recent(await folderFor(account, 'sent'))) [...(m.envelope?.to ?? []), ...(m.envelope?.cc ?? [])].forEach((p) => count(p, 3))
  for (const m of await recent('INBOX')) (m.envelope?.from ?? []).forEach((p) => count(p, 1))
  const list = [...people.values()]
  contactCache.set(account.id, { at: Date.now(), people: list })
  return list
}

const watchers = new Map() // account id → { client, timer, failures }

/**
 * Keeps a second connection idling in the inbox and passes `onNew` the messages that arrive there, read or not (mail read
 * elsewhere is muted and filtered as any), and the inbox's
 * UIDVALIDITY, which answers with those that stay in the inbox; they are kept in the copy with their text and HTML.
 * Those that came while the connection was down, once it is made again, come the same way, with `late` set;
 * `onChange` hears of every change the server announces there: mail that arrives or goes, and flags.
 */
export function watch(account, onNew, onChange) {
  if (watchers.has(account.id)) return
  const watcher = { client: null, timer: null, failures: 0, known: null, validity: null }
  watchers.set(account.id, watcher)
  // A connection that fails again waits longer before the next try, up to ten minutes.
  const retry = (error) => {
    if (watchers.get(account.id) !== watcher) return
    watcher.client = null
    clearTimeout(watcher.timer)
    const wait = Math.min(30_000 * 2 ** watcher.failures++, 10 * 60_000)
    watcher.timer = setTimeout(start, wait)
    if (error) log.warn('watcher: could not connect', { ...about(account), retry: `${wait / 1000}s`, error })
    else log.info('watcher: connection closed', { ...about(account), retry: `${wait / 1000}s` })
  }
  // New messages are fetched one batch at a time, in the order the server announced them.
  let queue = Promise.resolve()
  async function start() {
    let client = null
    try {
      // Some hosts drop a connection that idles for long; breaking IDLE every few minutes keeps it open.
      // The server only announces mail during IDLE, which ImapFlow otherwise starts 15 seconds after the last command:
      // this connection goes back to it at once, after opening the inbox and after fetching what arrived.
      client = await connect(account, undefined, { maxIdleTime: 4 * 60_000, autoIdleDelay: 0 })
      if (watchers.get(account.id) !== watcher) return client.logout().catch(() => {})
      watcher.client = client
      client.on('close', () => retry())
      client.on('expunge', () => onChange?.(account))
      client.on('flags', () => onChange?.(account))
      // The highest UID heard of, which a connection made after this one went down starts from. New mail is fetched by UID
      // above it: by the time it is fetched, mail that left before it may have changed its sequence numbers.
      const fetchNew = async (fetch, late) => {
        // ImapFlow's answer also holds rows the server sent unasked, as a flag changed meanwhile: a UID and flags, no message.
        const found = (await fetch()).filter((m) => m.envelope)
        if (!found.length) return
        const top = found.reduce((most, m) => Math.max(most, m.uid), watcher.known ?? 0)
        const arrived = await summaries(account, 'INBOX', found, { full: true })
        log.info('watcher: new mail', { ...about(account), arrived: found.length, unread: arrived.filter((m) => !m.seen).length, ...(late && { late }) })
        // `onNew` answers with what stays in the inbox, once muted and filtered mail has left it, read or not.
        const stayed = await onNew(account, arrived, { uidvalidity: String(client.mailbox.uidValidity), ...(late && { late }) })
        // Only once it is handled: what could not be is fetched again with the next that arrives, not forgotten.
        watcher.known = top
        const kept = Array.isArray(stayed) ? arrived.filter((m) => stayed.some((s) => s.uid === m.uid)) : arrived
        await keepArrived(account, client, kept)
      }
      client.on('exists', ({ count, prevCount }) => {
        onChange?.(account)
        if (count <= prevCount) return
        queue = queue
          .then(() => fetchNew(async () => (watcher.known === null ? await client.fetchAll(`${prevCount + 1}:${count}`, SUMMARY) : (await client.fetchAll(`${watcher.known + 1}:*`, SUMMARY, { uid: true })).filter((m) => m.uid > watcher.known))))
          .catch((error) => log.warn('watcher: could not handle new mail', { ...about(account), error }))
      })
      const inbox = await client.mailboxOpen('INBOX')
      // Signed in is not yet watching: a host that lets it in and fails on the inbox goes on being tried after longer waits.
      watcher.failures = 0
      // What came while the connection before this one was down is handled as new mail is, but `late`, for it to be told of
      // only if it is recent. Not in an inbox whose UIDs have changed since: they say nothing then.
      const { known: was, validity } = watcher
      watcher.validity = String(inbox?.uidValidity)
      if (inbox?.uidNext) watcher.known = Number(inbox.uidNext) - 1
      if (was != null && validity === watcher.validity && watcher.known > was) {
        queue = queue
          .then(() => fetchNew(async () => (await client.fetchAll(`${was + 1}:*`, SUMMARY, { uid: true })).filter((m) => m.uid > was), true))
          .catch((error) => log.warn('watcher: could not handle mail that came while it was down', { ...about(account), error }))
      }
      log.info('watcher: watching the inbox', about(account))
    } catch (error) {
      // A connection made that could not open the inbox is closed, not left for the server to count against the account.
      client?.removeAllListeners('close')
      client?.logout().catch(() => {})
      retry(error)
    }
  }
  start()
}

/** Logs out every connection: the ones requests share and the ones idling in inboxes, as when Dispatch quits. */
export async function closeAll() {
  const shared = [...clients.values()]
  clients.clear()
  for (const id of [...watchers.keys()]) unwatch(id)
  await Promise.all(shared.map((pending) => pending.then((client) => client.logout()).catch(() => {})))
}

/**
 * Keeps mail that just arrived in the copy, with its text and HTML, over the connection that heard of it, which is open
 * anyway: the sync's may not be, as when the host refuses more connections, and the message then opens without asking the
 * server. Only into a copy of the same inbox (UIDVALIDITY); what can't be fetched here the sync fetches later.
 */
async function keepArrived(account, client, arrived) {
  if (!arrived.length || cache.folder(account.id, 'INBOX')?.uidvalidity !== String(client.mailbox.uidValidity)) return
  try {
    cache.put(account.id, 'INBOX', arrived)
    const uids = arrived.map((m) => m.uid)
    const bodies = new Map(uids.map((uid) => [uid, '']))
    for (const m of await client.fetchAll(pack(uids), BODY, { uid: true })) bodies.set(m.uid, (await bodyText(m)).slice(0, BODY_MOST))
    cache.putBodies(account.id, 'INBOX', bodies)
    cache.putHtml(account.id, 'INBOX', await htmlOf(client, uids))
  } catch (error) {
    log.warn('watcher: could not keep new mail', { ...about(account), error })
  }
}

function unwatch(id) {
  const watcher = watchers.get(id)
  if (!watcher) return
  watchers.delete(id)
  clearTimeout(watcher.timer)
  watcher.client?.logout().catch(() => {})
}
