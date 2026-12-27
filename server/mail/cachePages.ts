import { fold as folded } from '../text/fold.ts'
import { fromMail } from '../contacts/saved-names.ts'
import { counted, database } from './cacheDb.ts'
import { ALWAYS, like, matching, type Condition } from './cacheQuery.ts'
import { withWoke, woken } from './woken.ts'
import type { SearchOrder, Summary } from '../api/mail.ts'
import type { Split } from './splits.ts'
import { attachedBytes, listedId, oncePerMessage, withFiles } from './listed.ts'
import { filePassage, foundPreview } from './preview.ts'
import { foundInFiles } from './cacheFileTexts.ts'
import { soughtTokens } from '../query.ts'

export type MessageRow = {
rowid?: number; account: string; folder: string; uid: number; message_id: string|null; thread_id: string|null
parents: string; sender: string; recipients: string; from_text: string; to_text: string; cc_text: string; bcc_text: string
people: string; subject: string; date: string; seen: number; starred: number; draft: number; answered: number
forwarded: number; bulk: number; attachment: number; snippet: string; body: string|null; headers: Uint8Array|null; files: string|null
labels: string|null; html: Uint8Array|null; zone: string|null; action: string|null; images: number|null
reply_to: string|null; source: string|null; source_bytes: number|null; file_text: string|null; email_id: string|null; origin: string|null
meeting: number|null; list: string|null
}

const FOUND = 200

const marks = (list: unknown[]) => list.map(() => '?').join(', ')
const CONVERSATION = "coalesce(thread_id, json_extract(parents, '$[0]'), message_id, uid)"

export function withAddress(accountId: string, address: string, skip: string[] = []) {
  const db = database()
  const list = folded(address).match(/[\p{L}\p{N}]+/gu)
  if (!db || !list) return []
  const exact = like(`<${address}>`)
  const rows = (db
      .prepare(
        `SELECT * FROM messages WHERE account = ? AND rowid IN (SELECT rowid FROM text WHERE text MATCH ?)
         AND (fold(from_text) LIKE ? ESCAPE '\\' OR fold(to_text) LIKE ? ESCAPE '\\' OR fold(cc_text) LIKE ? ESCAPE '\\')
         AND folder NOT IN (${marks(skip)})
       ORDER BY date DESC, uid DESC`,
      )
      .all(accountId, `people : "${list.join(' ')}"`, exact, exact, exact, ...skip) as MessageRow[])
  return withWoke(
    accountId,
    oncePerMessage(rows, (row) => row.message_id).map((row) => ({ ...summary(row), files: JSON.parse(row.files ?? '[]'), zone: row.zone || null, meeting: Boolean(row.meeting) })),
  )
}

export function unseen(accountId: string, path: string, split?: Split | null): number {
  const db = database()
  if (!db) return 0
  const { sql, params } = homeIn(split)
  return counted(db.prepare(`SELECT count(*) AS n FROM messages WHERE account = ? AND folder = ? AND seen = 0 AND (${sql})`).get(accountId, path, ...params))
}

export function page(accountId: string, path: string, offset: number, limit: number, split?: Split | null) {
  const db = database()
  if (!db) return []
  const { sql, params } = homeIn(split)
  const rows = (db.prepare(`SELECT * FROM messages WHERE account = ? AND folder = ? AND (${sql}) ORDER BY date DESC, uid DESC LIMIT ? OFFSET ?`).all(accountId, path, ...params, limit, offset) as MessageRow[])
  return withWoke(accountId, rows.map(summary))
}

export function pageAfter(accountId: string, path: string, after: { date: string; uid: number; woke?: string | null } | null | undefined, limit: number, split?: Split | null, oldest = false): { messages: Summary[]; left: number } {
  const db = database()
  if (!db) return { messages: [], left: 0 }
  const { sql, params } = homeIn(split)
  const when = wokeOrDate(accountId, path)
  const beyond: (at: { date: string; uid: number; woke?: string | null } | null | undefined) => Condition = (at): Condition => (at ? { sql: `(${when.sql}, uid) ${oldest ? '>' : '<'} (?, ?)`, params: [...when.params, at.woke ?? at.date, at.uid] } : ALWAYS)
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

function homeIn(split: Split | null | undefined, now = new Date()): Condition {
  if (!split) return ALWAYS
  const { queries, homes, own = [] } = split
  const found = queries.map((q) => matching(q, now, own))
  const none = (list: Condition[]) => list.map((f) => `NOT (${f.sql})`)
  const home = (i: number) => (i < 0 ? none(found) : [found[i].sql, ...none(found.slice(0, i))])
  const paramsOf = (i: number) => (i < 0 ? found : [found[i], ...found.slice(0, i)]).flatMap((f) => f.params)
  if (!homes.length) return { sql: '0', params: [] }
  return { sql: homes.map((i) => `(${home(i).join(' AND ') || '1'})`).join(' OR '), params: homes.flatMap(paramsOf) }
}

export function conversation(accountId: string, folders: string[], { threadId, ids = [] }: { threadId?: string | null; ids?: string[] }) {
  const db = database()
  if (!db) return []
  const inFolders = `folder IN (${marks(folders)})`
  const found: Map<number, MessageRow> = new Map()
  const known = new Set(ids)
  const threads = new Set(threadId ? [threadId] : [])
  let [frontier, newThreads] = [[...known], [...threads]]
  for (let round = 0; (frontier.length || newThreads.length) && round < 10 && found.size < 500; round++) {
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

function once(messages: Summary[], folders: string[]) {
  const rank = (m: Summary) => folders.indexOf(m.folder)
  return oncePerMessage(messages.toSorted((a, b) => rank(a) - rank(b)), (m) => m.messageId)
}

export type Place = { path: string; outOf?: string | null }

export type After = { date: string; uid: number; folder?: string; id?: string | null; bytes?: number }

export const afterOf = (last: Summary): After => ({ date: last.date, uid: last.uid, folder: last.folder, id: last.messageId, bytes: attachedBytes(last) })

type Falling = { keys: string[]; at: (after: After) => (string | number)[] }

const NEWEST: Falling = { keys: ['date', 'uid', 'folder'], at: ({ date, uid, folder = '' }) => [date, uid, folder] }
const LARGEST: Falling = {
  keys: ["(SELECT coalesce(sum(value ->> '$.size'), 0) FROM json_each(coalesce(files, '[]')))", ...NEWEST.keys],
  at: (after) => [after.bytes ?? 0, ...NEWEST.at(after)],
}

const byFalling = ({ at }: Falling) => (a: Summary, b: Summary) => {
  const [first, second] = [at(afterOf(a)), at(afterOf(b))]
  const differs = first.findIndex((value, i) => value !== second[i])
  if (differs < 0) return 0
  return first[differs] < second[differs] ? 1 : -1
}

function matchingIn(accountId: string, places: Place[], text: string, now: Date, own: string[]) {
  const inPlace = places.map((p) => (p.outOf ? "(folder = ? AND coalesce(message_id, '') NOT IN (SELECT message_id FROM messages WHERE account = ? AND folder = ? AND message_id IS NOT NULL))" : 'folder = ?'))
  const found = matching(text, now, own)
  return {
    where: ['account = ?', `(${inPlace.join(' OR ')})`, `(${found.sql})`],
    params: [accountId, ...places.flatMap((p) => (p.outOf ? [p.path, accountId, p.outOf] : [p.path])), ...found.params],
  }
}

export function newestMatches(accountId: string, places: Place[], text: string, { own = [], now = new Date(), most }: { own?: string[]; now?: Date; most: number }): Summary[] {
  const db = database()
  if (!db || !places.length) return []
  const { where, params } = matchingIn(accountId, places, text, now, own)
  const rows = db.prepare(`SELECT * FROM messages WHERE ${where.join(' AND ')} ORDER BY date DESC, uid DESC LIMIT ?`).all(...params, most) as MessageRow[]
  return withWoke(accountId, once(rows.map(summary), places.map((p) => p.path)))
}

export function searchPage(accountId: string, places: Place[], text: string, { after = null, own = [], now = new Date(), most = FOUND, order }: { after?: After | null; own?: string[]; now?: Date; most?: number; order?: SearchOrder } = {}): { messages: Summary[]; left: number } {
  const db = database()
  if (!db || !places.length) return { messages: [], left: 0 }
  const folders = places.map((p) => p.path)
  const { where, params } = matchingIn(accountId, places, text, now, own)
  const falling = order === 'largest' ? LARGEST : NEWEST
  const { keys } = falling
  const beyond = (at: After): Condition => ({ sql: `(${keys.join(', ')}) < (${marks(keys)}) AND (? = '' OR coalesce(message_id, '') != ?)`, params: [...falling.at(at), at.id ?? '', at.id ?? ''] })
  const from = after ? beyond(after) : ALWAYS
  const select = db.prepare(`SELECT * FROM messages WHERE ${where.join(' AND ')} AND ${from.sql} ORDER BY ${keys.map((key) => `${key} DESC`).join(', ')} LIMIT ?`)
  let messages
  for (let limit = most * folders.length; ; limit *= 4) {
    const rows = (select.all(...params, ...from.params, limit) as MessageRow[])
    messages = withWoke(accountId, once(rows.map(summary), folders))
      .sort(byFalling(falling))
      .slice(0, most)
    if (messages.length >= most || rows.length < limit) break
  }
  messages = withPassages(messages, text)
  if (messages.length < most) return { messages, left: 0 }
  const rest = beyond(afterOf(messages.at(-1) as Summary))
  const left = counted(
    db.prepare(`SELECT count(DISTINCT coalesce(message_id, folder || ' ' || uid)) AS n FROM messages WHERE ${where.join(' AND ')} AND ${rest.sql}`).get(...params, ...rest.params),
  )
  return { messages, left }
}

export function withPassages(messages: Summary[], query: string): Summary[] {
  const db = database()
  if (!db) return messages
  const sought = soughtTokens(query)
  const select = db.prepare('SELECT rowid, body, file_text FROM messages WHERE account = ? AND folder = ? AND uid = ?')
  return messages.map((message) => {
    const row = select.get(message.accountId, message.folder, message.uid) as { rowid: number; body: string | null; file_text: string | null } | undefined
    if (!row) return message
    const found = foundInFiles(row, sought)
    if (!found) return { ...message, snippet: foundPreview(message, row.body, query) }
    const { file, token } = found
    return { ...message, snippet: filePassage(file.text, token.value), foundIn: { name: file.name, type: file.type } }
  })
}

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
    ...withFiles(row.files ? JSON.parse(row.files) : []),
    ...(row.origin && { origin: JSON.parse(row.origin) }),
    ...(row.action && { action: JSON.parse(row.action) }),
  }
}
