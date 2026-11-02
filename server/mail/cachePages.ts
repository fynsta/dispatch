// The copy of mail read as the list shows it: pages of a folder or of a split of the inbox, a search's, a conversation's,
// and someone's mail. cache.js holds the database and says these again, so callers ask it.
import { fold as folded } from '../fold.ts'
import { counted, database } from './cacheDb.ts'
import { like, matching } from './cacheQuery.ts'
import { woken } from './woken.ts'

/**
 * A message as the copy keeps it, a row of `messages` (see cache.js's SCHEMA).
 */
export type MessageRow = {
rowid?: number; account: string; folder: string; uid: number; message_id: string|null; thread_id: string|null
parents: string; sender: string; recipients: string; from_text: string; to_text: string; cc_text: string; bcc_text: string
people: string; subject: string; date: string; seen: number; starred: number; draft: number; answered: number
forwarded: number; bulk: number; attachment: number; snippet: string; body: string|null; files: string|null
labels: string|null; html: Uint8Array|null; zone: string|null; action: string|null; images: number|null
reply_to: string|null; source: string|null; source_bytes: number|null; email_id: string|null; origin: string|null
meeting: number|null
}

export type Summary = import('../api/mail.js').Summary

export type Split = import('./splits.ts').Split

export type Condition = { sql: string; params: (string | number)[] }

// The most a search answers with, per account.
const FOUND = 200

/**
 * The messages of an account from, to or copied to `address`, newest first, leaving out the folders `skip`; a message in
 * two folders, as Gmail keeps them, shows once. Each as the list shows it, with `files`, its attachments where they are known, and whether it is about a `meeting`.
 */
export function withAddress(accountId: string, address: string, skip: string[] = []) {
  const db = database()
  const list = folded(address).match(/[\p{L}\p{N}]+/gu)
  if (!db || !list) return []
  // The index finds the address's words in the people a message names; the address itself, in angle brackets, is then exact.
  const exact = like(`<${address}>`)
  const rows = (db
      .prepare(
        `SELECT * FROM messages WHERE account = ? AND rowid IN (SELECT rowid FROM text WHERE text MATCH ?)
         AND (fold(from_text) LIKE ? ESCAPE '\\' OR fold(to_text) LIKE ? ESCAPE '\\' OR fold(cc_text) LIKE ? ESCAPE '\\')
         AND folder NOT IN (${skip.map(() => '?').join(', ')})
       ORDER BY date DESC, uid DESC`,
      )
      .all(accountId, `people : "${list.join(' ')}"`, exact, exact, exact, ...skip) as MessageRow[])
  const seen = new Set()
  return withWoke(
    accountId,
    rows.filter((row) => !row.message_id || (!seen.has(row.message_id) && seen.add(row.message_id))).map((row) => ({ ...summary(row), files: JSON.parse(row.files ?? '[]'), zone: row.zone || null, meeting: Boolean(row.meeting) })),
  )
}

/**
 * How many messages of a folder's copy are unread; with `split`, of those in the splits of the inbox it names (see `homeIn`).
 */
export function unseen(accountId: string, path: string, split?: Split | null): number {
  const db = database()
  if (!db) return 0
  const { sql, params } = split ? homeIn(split) : { sql: '1', params: [] }
  return counted(db.prepare(`SELECT count(*) AS n FROM messages WHERE account = ? AND folder = ? AND seen = 0 AND (${sql})`).get(accountId, path, ...params))
}

/**
 * The messages of a folder from the `offset`th newest on, `limit` of them, as the list shows them; with `split`, only
 * those in the splits of the inbox it names (see `homeIn`).
 */
export function page(accountId: string, path: string, offset: number, limit: number, split?: Split | null) {
  const db = database()
  if (!db) return []
  const { sql, params } = split ? homeIn(split) : { sql: '1', params: [] }
  const rows = (db.prepare(`SELECT * FROM messages WHERE account = ? AND folder = ? AND (${sql}) ORDER BY date DESC, uid DESC LIMIT ? OFFSET ?`).all(accountId, path, ...params, limit, offset) as MessageRow[])
  return withWoke(accountId, rows.map(summary))
}

/**
 * The messages of a folder newest first, or with `oldest` oldest first, `limit` of them after the message `after`
 * ({ date, uid }, or a message as the list shows it) or from the first, as the list shows them, and how many come after
 * them; with `split`, only those in the splits of the inbox it names (see `homeIn`). The list's pages go by the last
 * message rather than by how many came before, as mail moved out of the folder since would make a count skip as many.
 * A message back from snoozing goes by when it came back, as new mail would, so it is on the first page however old it is.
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
  const left = rest ? counted(db.prepare(`SELECT count(*) AS n FROM messages WHERE account = ? AND folder = ? AND (${sql}) AND ${rest.sql}`).get(accountId, path, ...params, ...rest.params)) : 0
  return { messages, left }
}

/**
 * What a folder's list goes by, as SQL: when a message came back from snoozing (see `withWoke`), else its date.
 */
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
 * The messages of a split inbox (see splits.js) whose split is one of `homes`, as SQL: the inbox's splits find what
 * `queries` do, `me` in them one of `own`, in this order, and a message is in the first that finds it; a home is the index of a query, or -1 for
 * the inbox's own list, what none of them finds.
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
 * The messages of a conversation in `folders`: those with the host's thread ID `threadId`, or else those that have or
 * answer one of the Message-IDs `ids`, and those that have or answer theirs, as far as replies to replies go. A message in
 * two of the folders shows once, from the first; oldest first.
 */
export function conversation(accountId: string, folders: string[], { threadId, ids = [] }: { threadId?: string | null; ids?: string[] }) {
  const db = database()
  if (!db) return []
  const inFolders = `folder IN (${folders.map(() => '?').join(', ')})`
  let rows: MessageRow[]
  if (threadId) {
    rows = (db.prepare(`SELECT * FROM messages WHERE account = ? AND thread_id = ? AND ${inFolders}`).all(accountId, threadId, ...folders) as MessageRow[])
  } else {
    const found: Map<number, MessageRow> = new Map()
    const known = new Set(ids)
    let frontier = [...known]
    for (let round = 0; frontier.length && round < 10 && found.size < 500; round++) {
      const list = frontier.map(() => '?').join(', ')
      const more = (db
          .prepare(
            `SELECT rowid, * FROM messages WHERE account = ? AND ${inFolders}
             AND (message_id IN (${list}) OR rowid IN (SELECT message FROM refs WHERE account = ? AND ref IN (${list})))`,
          )
          .all(accountId, ...folders, ...frontier, accountId, ...frontier) as (MessageRow & { rowid: number })[])
      frontier = []
      for (const row of more) {
        if (found.has(row.rowid)) continue
        found.set(row.rowid, row)
        for (const id of [row.message_id, ...JSON.parse(row.parents)]) if (id && !known.has(id)) (known.add(id), frontier.push(id))
      }
    }
    rows = [...found.values()]
  }
  return withWoke(accountId, once(rows.map(summary), folders)).sort((a, b) => a.date.localeCompare(b.date) || a.uid - b.uid)
}

/**
 * Messages in several folders once each, from the folder that comes first in `folders`.
 */
function once(messages: Summary[], folders: string[]) {
  const rank = (m: Summary) => folders.indexOf(m.folder)
  const seen = new Set()
  return messages
    .toSorted((a, b) => rank(a) - rank(b))
    .filter((m) => !m.messageId || (!seen.has(m.messageId) && seen.add(m.messageId)))
}

export type Place = { path: string; outOf?: string | null }

export type After = { date: string; uid: number; folder?: string; id?: string | null }

/**
 * Searches the folders `places` ({ path, outOf }, as mail.searchFolders names them) for a query in Gmail's words, as query.js reads them, without its `in:` terms: words and
 * "phrases" in the subject, the people and the plain text, a bare word also as the start of a longer one; from:, to:, cc:,
 * bcc: and with: (from, to or cc) in a name or address, `me` one of `own`, the account's addresses; subject: in the subject, label: among Gmail's labels,
 * filename: in an attachment's name, has:attachment, rfc822msgid:, is:, before:, after:, older_than:, newer_than:,
 * each turned around by a leading -, and either of those OR joins. Newest first, a message in two of the folders once, from the first;
 * at most `most` of them.
 */
export function search(accountId: string, places: Place[], text: string, now = new Date(), own: string[] = [], most = FOUND) {
  return searchPage(accountId, places, text, { now, own, most }).messages
}

/**
 * A page of what `search` finds, the first or that after the message `after` ({ date, uid, folder, id }, the last one shown), and
 * how many messages come after it; `most` to a page.
 */
export function searchPage(accountId: string, places: Place[], text: string, { after = null, own = [], now = new Date(), most = FOUND }: { after?: After | null; own?: string[]; now?: Date; most?: number } = {}): { messages: Summary[]; left: number } {
  const db = database()
  if (!db || !places.length) return { messages: [], left: 0 }
  const folders = places.map((p) => p.path)
  // A folder's mail, or with `outOf` only what is not in that folder as well.
  const inPlace = places.map((p) => (p.outOf ? "(folder = ? AND coalesce(message_id, '') NOT IN (SELECT message_id FROM messages WHERE account = ? AND folder = ? AND message_id IS NOT NULL))" : 'folder = ?'))
  const found = matching(text, now, own)
  const where = ['account = ?', `(${inPlace.join(' OR ')})`, `(${found.sql})`]
  const params = [accountId, ...places.flatMap((p) => (p.outOf ? [p.path, accountId, p.outOf] : [p.path])), ...found.params]
  // After the last one shown, whose copy in another of the folders may come next. A UID is a folder's own, so another
  // folder's message may have the same time and UID; one without a Message-ID has no copies to leave out.
  const beyond: (at: After) => Condition = (at): Condition => ({ sql: "(date, uid, folder) < (?, ?, ?) AND (? = '' OR coalesce(message_id, '') != ?)", params: [at.date, at.uid, at.folder ?? '', at.id ?? '', at.id ?? ''] })
  const from = after ? beyond(after) : { sql: '1', params: [] }
  const select = db.prepare(`SELECT * FROM messages WHERE ${where.join(' AND ')} AND ${from.sql} ORDER BY date DESC, uid DESC, folder DESC LIMIT ?`)
  // Copies of a message in one folder, or in the folders, make fewer messages than rows: read on until there are a page of them.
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

/**
 * A kept message as the list shows it, as mail.ts summarises one.
 */
export function summary(row: MessageRow): Summary {
  return {
    id: `${row.account}:${row.folder}:${row.uid}`,
    accountId: row.account,
    folder: row.folder,
    uid: row.uid,
    messageId: row.message_id,
    parents: JSON.parse(row.parents),
    threadId: row.thread_id,
    from: JSON.parse(row.sender),
    to: JSON.parse(row.recipients),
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
    ...(row.origin && { origin: JSON.parse(row.origin) }),
    ...(row.action && { action: JSON.parse(row.action) }),
  }
}

/**
 * When messages came back from snoozing, which is kept apart from them, as for those fetched live.
 */
export function withWoke<M extends { folder: string; messageId?: string | null }>(accountId: string, messages: M[]): M[] {
  const list = woken().filter((w) => w.accountId === accountId)
  if (!list.length) return messages
  const at = new Map(list.map((w) => [`${w.folder}\n${w.messageId}`, w.at]))
  return messages.map((m) => ({ ...m, woke: at.get(`${m.folder}\n${m.messageId}`) ?? null }))
}
