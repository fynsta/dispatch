import { counted, database, marks } from './cacheDb.ts'
import { allOf, ALWAYS, anyOf, matching, not, type Condition } from './cacheQuery.ts'
import { summary, type MessageRow } from './cacheRows.ts'
import { oncePerMessageIn } from './listed.ts'
import { withWoke, woken } from './woken.ts'
import type { Summary } from '../api/mail.ts'
import type { Split } from './splits.ts'

const CONVERSATION = "coalesce(thread_id, json_extract(parents, '$[0]'), message_id, uid)"

const listedIn = (accountId: string, path: string, split?: Split | null) => allOf([{ sql: 'account = ? AND folder = ?', params: [accountId, path] }, homeIn(split)])

export function unseen(accountId: string, path: string, split?: Split | null): number {
  const listed = listedIn(accountId, path, split)
  return counted(database()?.prepare(`SELECT count(*) AS n FROM messages WHERE ${listed.sql} AND seen = 0`).get(...listed.params))
}

export function page(accountId: string, path: string, offset: number, limit: number, split?: Split | null) {
  const db = database()
  if (!db) return []
  const listed = listedIn(accountId, path, split)
  const rows = db.prepare(`SELECT * FROM messages WHERE ${listed.sql} ORDER BY date DESC, uid DESC LIMIT ? OFFSET ?`).all(...listed.params, limit, offset) as MessageRow[]
  return withWoke(accountId, rows.map(summary))
}

type Listed = { date: string; uid: number; woke?: string | null }

export function pageAfter(accountId: string, path: string, after: Listed | null | undefined, limit: number, split?: Split | null, oldest = false): { messages: Summary[]; left: number } {
  const db = database()
  if (!db) return { messages: [], left: 0 }
  const listed = listedIn(accountId, path, split)
  const when = wokeOrDate(accountId, path)
  const beyond = (at: Listed): Condition => ({ sql: `(${when.sql}, uid) ${oldest ? '>' : '<'} (?, ?)`, params: [...when.params, at.woke ?? at.date, at.uid] })
  const shown = allOf([listed, after ? beyond(after) : ALWAYS])
  const order = oldest ? 'ASC' : 'DESC'
  const rows = db
    .prepare(`SELECT * FROM messages WHERE ${shown.sql} ORDER BY ${when.sql} ${order}, uid ${order} LIMIT ?`)
    .all(...shown.params, ...when.params, limit) as MessageRow[]
  const messages = withWoke(accountId, rows.map(summary))
  const last = messages.at(-1)
  if (!last || rows.length < limit) return { messages, left: 0 }
  const rest = allOf([listed, beyond(last)])
  const before = allOf([listed, not(beyond(last))])
  const left = counted(
    db
      .prepare(`SELECT count(DISTINCT ${CONVERSATION}) AS n FROM messages WHERE ${rest.sql} AND ${CONVERSATION} NOT IN (SELECT ${CONVERSATION} FROM messages WHERE ${before.sql})`)
      .get(...rest.params, ...before.params),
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

function homeIn(split: Split | null | undefined): Condition {
  if (!split) return ALWAYS
  const { queries, homes, own = [] } = split
  const now = new Date()
  const found = queries.map((q) => matching(q, now, own))
  return anyOf(homes.map((i) => allOf(i < 0 ? found.map(not) : [found[i], ...found.slice(0, i).map(not)])))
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
  return withWoke(accountId, oncePerMessageIn(folders, [...found.values()].map(summary))).sort((a, b) => a.date.localeCompare(b.date) || a.uid - b.uid)
}
