// Cache reads shaped for the list: pages of a folder or inbox split, search results, conversations and a person's mail.
import { fold as folded } from '../text/fold.ts'
import { fromMail } from '../contacts/saved-names.ts'
import { counted, database } from './cacheDb.ts'
import { like, matching, type Condition } from './cacheQuery.ts'
import { woken } from './woken.ts'
import type { Summary } from '../api/mail.js'
import type { Split } from './splits.ts'
import { listedId } from './listed.ts'

/** A row of the `messages` table (see SCHEMA in cache.ts). */
export type MessageRow = {
rowid?: number; account: string; folder: string; uid: number; message_id: string|null; thread_id: string|null
parents: string; sender: string; recipients: string; from_text: string; to_text: string; cc_text: string; bcc_text: string
people: string; subject: string; date: string; seen: number; starred: number; draft: number; answered: number
forwarded: number; bulk: number; attachment: number; snippet: string; body: string|null; headers: Uint8Array|null; files: string|null
labels: string|null; html: Uint8Array|null; zone: string|null; action: string|null; images: number|null
reply_to: string|null; source: string|null; source_bytes: number|null; email_id: string|null; origin: string|null
meeting: number|null; list: string|null
}

// Maximum search results per account.
const FOUND = 200
// What the window's list groups a message under (`threadsOf`), so counts of what is left match its conversations.
const CONVERSATION = "coalesce(thread_id, json_extract(parents, '$[0]'), message_id, uid)"

/**
 * Messages from, to or cc `address`, newest first, skipping the folders in `skip`; a message in several folders (Gmail)
 * appears once. Each is a list summary with `files` (attachments, where known) and whether it concerns a `meeting`.
 */
export function withAddress(accountId: string, address: string, skip: string[] = []) {
  const db = database()
  const list = folded(address).match(/[\p{L}\p{N}]+/gu)
  if (!db || !list) return []
  // The full-text index narrows by the address's words; the bracketed address then matches exactly.
  const exact = like(`<${address}>`)
  const rows = (db
      .prepare(
        `SELECT * FROM messages WHERE account = ? AND rowid IN (SELECT rowid FROM text WHERE text MATCH ?)
         AND (fold(from_text) LIKE ? ESCAPE '\\' OR fold(to_text) LIKE ? ESCAPE '\\' OR fold(cc_text) LIKE ? ESCAPE '\\')
         AND folder NOT IN (${skip.map(() => '?').join(', ')})
       ORDER BY date DESC, uid DESC`,
      )
      .all(accountId, `people : "${list.join(' ')}"`, exact, exact, exact, ...skip) as MessageRow[])
  return withWoke(
    accountId,
    oncePerMessage(rows, (row) => row.message_id).map((row) => ({ ...summary(row), files: JSON.parse(row.files ?? '[]'), zone: row.zone || null, meeting: Boolean(row.meeting) })),
  )
}

/** `list` with a message in several folders once, as its first copy; one without a Message-ID always stays. */
export function oncePerMessage<T>(list: T[], idOf: (item: T) => string | null | undefined): T[] {
  const seen = new Set<string>()
  return list.filter((item) => {
    const id = idOf(item)
    return !id || (!seen.has(id) && Boolean(seen.add(id)))
  })
}

/** Unread count of a cached folder; with `split`, only messages in the inbox splits it names (see `homeIn`). */
export function unseen(accountId: string, path: string, split?: Split | null): number {
  const db = database()
  if (!db) return 0
  const { sql, params } = split ? homeIn(split) : { sql: '1', params: [] }
  return counted(db.prepare(`SELECT count(*) AS n FROM messages WHERE account = ? AND folder = ? AND seen = 0 AND (${sql})`).get(accountId, path, ...params))
}

/** `limit` messages of a folder starting at the `offset`th newest, as list summaries; with `split`, only those in the named inbox splits (see `homeIn`). */
export function page(accountId: string, path: string, offset: number, limit: number, split?: Split | null) {
  const db = database()
  if (!db) return []
  const { sql, params } = split ? homeIn(split) : { sql: '1', params: [] }
  const rows = (db.prepare(`SELECT * FROM messages WHERE account = ? AND folder = ? AND (${sql}) ORDER BY date DESC, uid DESC LIMIT ? OFFSET ?`).all(accountId, path, ...params, limit, offset) as MessageRow[])
  return withWoke(accountId, rows.map(summary))
}

/**
 * Keyset page of a folder: `limit` messages after the message `after` ({ date, uid } or a list summary), or from the
 * start, newest first (oldest first with `oldest`), plus how many come after the page. With `split`, only messages in
 * the named inbox splits (see `homeIn`). Pages continue from the last message rather than an offset, since mail moved
 * out of the folder in between would make an offset skip messages. A message back from snoozing sorts by its return
 * time, like new mail, so it lands on the first page however old it is.
 */
export function pageAfter(accountId: string, path: string, after: { date: string; uid: number; woke?: string | null } | null | undefined, limit: number, split?: Split | null, oldest = false): { messages: Summary[]; left: number } {
  const db = database()
  if (!db) return { messages: [], left: 0 }
  const { sql, params } = split ? homeIn(split) : { sql: '1', params: [] }
  const when = wokeOrDate(accountId, path)
  const beyond: (at: { date: string; uid: number; woke?: string | null } | null | undefined) => Condition = (at): Condition => (at ? { sql: `(${when.sql}, uid) ${oldest ? '>' : '<'} (?, ?)`, params: [...when.params, at.woke ?? at.date, at.uid] } : { sql: '1', params: [] })
  const from = beyond(after)
  const order = oldest ? 'ASC' : 'DESC'
  const rows = (db
      .prepare(`SELECT * FROM messages WHERE account = ? AND folder = ? AND (${sql}) AND ${from.sql} ORDER BY ${when.sql} ${order}, uid ${order} LIMIT ?`)
      .all(accountId, path, ...params, ...from.params, ...when.params, limit) as MessageRow[])
  const messages = withWoke(accountId, rows.map(summary))
  const rest = rows.length === limit ? beyond(messages.at(-1)) : null
  if (!rest) return { messages, left: 0 }
  const listed = `account = ? AND folder = ? AND (${sql})`
  const left = counted(
    db
      .prepare(`SELECT count(DISTINCT ${CONVERSATION}) AS n FROM messages WHERE ${listed} AND ${rest.sql} AND ${CONVERSATION} NOT IN (SELECT ${CONVERSATION} FROM messages WHERE ${listed} AND NOT ${rest.sql})`)
      .get(accountId, path, ...params, ...rest.params, accountId, path, ...params, ...rest.params),
  )
  return { messages, left }
}

/** SQL sort key for a folder's list: the time a message came back from snoozing (see `withWoke`), else its date. */
function wokeOrDate(accountId: string, path: string): Condition {
  const list = woken().filter((w) => w.accountId === accountId && w.folder === path && w.messageId)
  if (!list.length) return { sql: 'date', params: [] }
  const at: Map<string, string> = new Map()
  for (const w of list) if (!((at.get(w.messageId) ?? '') > w.at)) at.set(w.messageId, w.at)
  return {
    sql: `coalesce(CASE message_id ${[...at].map(() => 'WHEN ? THEN ?').join(' ')} END, date)`,
    params: [...at].flat(),
  }
}

/**
 * SQL for the messages of a split inbox (see splits.ts) whose split is one of `homes`. `queries` define the splits in
 * order (`me` stands for `own`) and a message belongs to the first that matches; a home is a query index, or -1 for the
 * inbox's own list (what no query matches).
 */
function homeIn({ queries, homes, own = [] }: Split, now = new Date()): Condition {
  const found = queries.map((q) => matching(q, now, own))
  const none = (list: Condition[]) => list.map((f) => `NOT (${f.sql})`)
  const home = (i: number) => (i < 0 ? none(found) : [found[i].sql, ...none(found.slice(0, i))])
  const paramsOf = (i: number) => (i < 0 ? found : [found[i], ...found.slice(0, i)]).flatMap((f) => f.params)
  if (!homes.length) return { sql: '0', params: [] }
  return { sql: homes.map((i) => `(${home(i).join(' AND ') || '1'})`).join(' OR '), params: homes.flatMap(paramsOf) }
}

/**
 * The messages of a conversation in `folders`, oldest first: those with the host's `threadId` and those that have or
 * answer one of the Message-IDs `ids`, followed transitively through replies to replies and the threads they are in, as
 * Gmail splits a thread where a reply changes the subject. A message in several folders appears once, from the first.
 */
export function conversation(accountId: string, folders: string[], { threadId, ids = [] }: { threadId?: string | null; ids?: string[] }) {
  const db = database()
  if (!db) return []
  const inFolders = `folder IN (${folders.map(() => '?').join(', ')})`
  const found: Map<number, MessageRow> = new Map()
  const known = new Set(ids)
  const threads = new Set(threadId ? [threadId] : [])
  let [frontier, newThreads] = [[...known], [...threads]]
  for (let round = 0; (frontier.length || newThreads.length) && round < 10 && found.size < 500; round++) {
    const marks = (list: string[]) => list.map(() => '?').join(', ')
    const more = (db
        .prepare(
          `SELECT rowid, * FROM messages WHERE account = ? AND ${inFolders}
           AND (thread_id IN (${marks(newThreads)}) OR message_id IN (${marks(frontier)})
             OR rowid IN (SELECT message FROM refs WHERE account = ? AND ref IN (${marks(frontier)})))`,
        )
        .all(accountId, ...folders, ...newThreads, ...frontier, accountId, ...frontier) as (MessageRow & { rowid: number })[])
    ;[frontier, newThreads] = [[], []]
    for (const row of more) {
      if (found.has(row.rowid)) continue
      found.set(row.rowid, row)
      for (const id of [row.message_id, ...JSON.parse(row.parents)]) if (id && !known.has(id)) (known.add(id), frontier.push(id))
      if (row.thread_id && !threads.has(row.thread_id)) (threads.add(row.thread_id), newThreads.push(row.thread_id))
    }
  }
  return withWoke(accountId, once([...found.values()].map(summary), folders)).sort((a, b) => a.date.localeCompare(b.date) || a.uid - b.uid)
}

/** Deduplicates messages across folders, keeping the copy from the folder listed first in `folders`. */
function once(messages: Summary[], folders: string[]) {
  const rank = (m: Summary) => folders.indexOf(m.folder)
  return oncePerMessage(messages.toSorted((a, b) => rank(a) - rank(b)), (m) => m.messageId)
}

export type Place = { path: string; outOf?: string | null }

export type After = { date: string; uid: number; folder?: string; id?: string | null }

/**
 * Searches the folders `places` ({ path, outOf }, as mail.searchFolders names them) with a Gmail-style query (parsed by
 * query.ts, ignoring `in:` terms). Supports: words and "phrases" in subject, people and plain text (a bare word also
 * matches as a prefix); from:, to:, cc:, bcc: and with: (from, to or cc) by name or address, with `me` meaning one of
 * `own`; subject:, label:, filename:, has:attachment, rfc822msgid:, is:, before:, after:, older_than:, newer_than:; any
 * term negated with a leading -, and OR between terms. Newest first, a message in several folders appears once (from
 * the first); at most `most` results.
 */
export function search(accountId: string, places: Place[], text: string, now = new Date(), own: string[] = [], most = FOUND) {
  return searchPage(accountId, places, text, { now, own, most }).messages
}

/** A page of `search` results: the first, or the one after the last-shown message `after` ({ date, uid, folder, id }), with `most` per page and how many remain after it. */
export function searchPage(accountId: string, places: Place[], text: string, { after = null, own = [], now = new Date(), most = FOUND }: { after?: After | null; own?: string[]; now?: Date; most?: number } = {}): { messages: Summary[]; left: number } {
  const db = database()
  if (!db || !places.length) return { messages: [], left: 0 }
  const folders = places.map((p) => p.path)
  // A folder's mail; with `outOf`, only messages that are not also in that folder.
  const inPlace = places.map((p) => (p.outOf ? "(folder = ? AND coalesce(message_id, '') NOT IN (SELECT message_id FROM messages WHERE account = ? AND folder = ? AND message_id IS NOT NULL))" : 'folder = ?'))
  const found = matching(text, now, own)
  const where = ['account = ?', `(${inPlace.join(' OR ')})`, `(${found.sql})`]
  const params = [accountId, ...places.flatMap((p) => (p.outOf ? [p.path, accountId, p.outOf] : [p.path])), ...found.params]
  // Continue after the last message shown, whose copy in another folder may come next. UIDs are per folder, so another
  // folder's message can share the same time and UID; a message without a Message-ID has no copies to exclude.
  const beyond: (at: After) => Condition = (at): Condition => ({ sql: "(date, uid, folder) < (?, ?, ?) AND (? = '' OR coalesce(message_id, '') != ?)", params: [at.date, at.uid, at.folder ?? '', at.id ?? '', at.id ?? ''] })
  const from = after ? beyond(after) : { sql: '1', params: [] }
  const select = db.prepare(`SELECT * FROM messages WHERE ${where.join(' AND ')} AND ${from.sql} ORDER BY date DESC, uid DESC, folder DESC LIMIT ?`)
  // Duplicate copies yield fewer messages than rows, so keep reading until a full page of distinct messages is collected.
  let messages
  for (let limit = most * folders.length; ; limit *= 4) {
    const rows = (select.all(...params, ...from.params, limit) as MessageRow[])
    messages = withWoke(accountId, once(rows.map(summary), folders))
      .sort((a, b) => b.date.localeCompare(a.date) || b.uid - a.uid || Number(a.folder < b.folder) - Number(a.folder > b.folder))
      .slice(0, most)
    if (messages.length >= most || rows.length < limit) break
  }
  if (messages.length < most) return { messages, left: 0 }
  const last = (messages.at(-1) as Summary)
  const rest = beyond({ date: last.date, uid: last.uid, folder: last.folder, id: last.messageId })
  const left = counted(
    db.prepare(`SELECT count(DISTINCT coalesce(message_id, folder || ' ' || uid)) AS n FROM messages WHERE ${where.join(' AND ')} AND ${rest.sql}`).get(...params, ...rest.params),
  )
  return { messages, left }
}

/** The files a list summary names, left out when there are none. */
export const listedFiles = (files: NonNullable<Summary['files']>) => (files.length ? { files } : {})

/** A cached message as a list summary, matching what messages.ts produces for live messages. */
export function summary(row: MessageRow): Summary {
  return {
    id: listedId({ accountId: row.account, folder: row.folder, uid: row.uid }),
    accountId: row.account,
    folder: row.folder,
    uid: row.uid,
    messageId: row.message_id,
    parents: JSON.parse(row.parents),
    threadId: row.thread_id,
    from: fromMail(JSON.parse(row.sender)),
    to: JSON.parse(row.recipients).map(fromMail),
    subject: row.subject,
    date: row.date,
    woke: null,
    seen: Boolean(row.seen),
    starred: Boolean(row.starred),
    draft: Boolean(row.draft),
    answered: Boolean(row.answered),
    forwarded: Boolean(row.forwarded),
    bulk: Boolean(row.bulk),
    ...(row.labels != null && { labels: JSON.parse(row.labels) }),
    snippet: row.snippet,
    ...listedFiles(row.files ? JSON.parse(row.files) : []),
    ...(row.origin && { origin: JSON.parse(row.origin) }),
    ...(row.action && { action: JSON.parse(row.action) }),
  }
}

/** Adds the time each message came back from snoozing (stored separately from the messages), as is done for live-fetched ones. */
export function withWoke<M extends { folder: string; messageId?: string | null }>(accountId: string, messages: M[]): M[] {
  const list = woken().filter((w) => w.accountId === accountId)
  if (!list.length) return messages
  const at = new Map(list.map((w) => [`${w.folder}\n${w.messageId}`, w.at]))
  return messages.map((m) => ({ ...m, woke: at.get(`${m.folder}\n${m.messageId}`) ?? null }))
}
