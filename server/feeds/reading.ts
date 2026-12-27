import * as scheduler from '../scheduler.ts'
import { clauses, flagOf, isAnywhere, KEYS, placeClauses, type Token } from '../query.ts'
import { ALWAYS, contains, containsAny, dated, fullTextIn, matchingBy, NEVER, type Condition } from '../mail/cacheQuery.ts'
import { writtenIn } from '../text/languages.ts'
import { readable } from './pages.ts'
import { fetchArticle, lacksArticle } from './articleFetching.ts'
import { stripTags } from '../text/html.ts'
import { addDays, SECOND_MS } from '../text/dates.ts'
import { t } from '../text/words.ts'
import { folderPath } from './spanning.ts'
import { data, feedsWhere, itemOf, ITEMS_WITH_FEED, type ItemRow, type ListedRow } from './store.ts'
import type { Message } from '../api/mail.ts'
import { feedCursor, type Position } from '../mail/cursors.ts'
import { FEEDS, listedId } from '../mail/listed.ts'

const PAGE = 50
const FOUND = 200
const ARTICLE_WAIT = SECOND_MS

function ofFeeds(path: string): Condition {
  const feeds = feedsWhere(path)
  return { sql: `forgotten = 0 AND feed IN (SELECT id FROM feeds WHERE ${feeds.sql})`, params: feeds.params }
}

const dayStart = (now: Date, ahead = 0) => addDays(now, ahead).toISOString()

function inFolder(path: string, now = new Date()): Condition {
  if (path === 'today') return { sql: 'forgotten = 0 AND date >= ? AND date < ?', params: [dayStart(now), dayStart(now, 1)] }
  if (path === 'starred') return { sql: 'forgotten = 0 AND starred = 1', params: [] }
  if (path === 'unread') return { sql: 'forgotten = 0 AND seen = 0', params: [] }
  return ofFeeds(path)
}

const beyond = (oldest: boolean, { date, uid }: Position): Condition => ({ sql: `(date, uid) ${oldest ? '>' : '<'} (?, ?)`, params: [date, uid] })

const itemsWhere = ({ sql, params }: Condition, order: string, most: number) =>
  data().prepare(`${ITEMS_WITH_FEED} WHERE ${sql} ORDER BY ${order} LIMIT ?`).all(...params, most) as ListedRow[]

const countWhere = ({ sql, params }: Condition) => (data().prepare(`SELECT count(*) AS n FROM items WHERE ${sql}`).get(...params) as { n: number }).n

const both = (a: Condition, b: Condition): Condition => ({ sql: `${a.sql} AND ${b.sql}`, params: [...a.params, ...b.params] })

export function page(path: string, at?: string | number | null, oldest = false, size = PAGE) {
  const where = inFolder(path)
  const position = feedCursor.read(at)
  const after = position ? beyond(oldest, position) : ALWAYS
  const rows = itemsWhere(both(where, after), oldest ? 'date ASC, uid ASC' : 'date DESC, uid DESC', size)
  const last = rows[rows.length - 1]
  const left = rows.length === size ? countWhere(both(where, beyond(oldest, last))) : 0
  return { messages: rows.map((row) => summary(row, path)), next: left ? feedCursor.write({ date: last.date, uid: last.uid }) : null, left }
}

export function search(path: string, text: string, now = new Date(), most = FOUND) {
  const where = inFolder(path, now)
  const found = matchingBy([...clauses(text), ...placeClauses(text)], (token) => term(token, now))
  const rows = itemsWhere(both(where, found), 'date DESC, uid DESC', most)
  return rows.map((row) => summary(row, path))
}

const words = fullTextIn('item_text', 'uid')

function term({ key, value, raw }: Token, now: Date): Condition {
  if (!key || !value) return words(raw)
  switch (key) {
    case 'from':
    case 'with':
      return containsAny(['feeds.title', 'author', 'feeds.url'], [value])
    case 'in':
      return isAnywhere(value) ? ALWAYS : containsAny(['feeds.title', 'feeds.folder'], [value])
    case 'subject':
      return contains('items.title', value)
    case 'is': {
      const flag = flagOf(value)
      return flag && flag.field !== 'bulk' ? { sql: `${flag.field} = ?`, params: [flag.value ? 1 : 0] } : NEVER
    }
  }
  return dated({ key, value }, now) ?? (KEYS.has(key) ? NEVER : words(raw))
}

const messageIdOf = (row: Pick<ListedRow, 'uid'>) => `<${row.uid}@${FEEDS}.dispatch.invalid>`

function summary(row: ListedRow, path: string) {
  return {
    id: listedId({ accountId: FEEDS, folder: path, uid: row.uid }),
    accountId: FEEDS,
    folder: path,
    uid: row.uid,
    messageId: messageIdOf(row),
    parents: [],
    threadId: null,
    from: { name: row.feed_title, address: row.feed_url },
    to: [],
    subject: row.title,
    date: row.date,
    woke: null,
    seen: Boolean(row.seen),
    starred: Boolean(row.starred),
    draft: false,
    bulk: true,
    snippet: row.text.replace(/\s+/g, ' ').slice(0, 240),
    feed: row.feed,
    link: row.link,
    external: row.external,
    version: row.version,
  }
}

export async function message(uid: number | string, { whole = false } = {}): Promise<Message> {
  const opened = itemOf(uid)
  if (!opened) throw new Error(t('This item is gone.'))
  const article = lacksArticle(opened) ? await (whole ? fetchArticle(opened) : scheduler.within(fetchArticle(opened), ARTICLE_WAIT)) : 'settled'
  const row = itemOf(uid) ?? opened
  const shown = (row.feed_articles && row.article) || row.html
  const html = shown && readable(shown)
  const language = writtenIn(html ? stripTags(html) : (row.text ?? ''))
  return {
    subject: row.title,
    from: { name: row.author ? `${row.author} (${row.feed_title})` : row.feed_title, address: row.feed_url },
    replyTo: [],
    to: [],
    cc: [],
    date: row.date,
    messageId: messageIdOf(row),
    references: [],
    html,
    text: row.text,
    ...(language && { language }),
    unsubscribe: 'none',
    attachments: [],
    link: row.link,
    external: row.external,
    ...(!article && { fetching: true }),
    ...(article === 'failed' && { articleFailed: true }),
  }
}

export function unreadUids(path: string) {
  const where = inFolder(path)
  return (data().prepare(`SELECT uid FROM items WHERE ${where.sql} AND seen = 0 ORDER BY uid`).all(...where.params) as Pick<ItemRow, 'uid'>[]).map((r) => r.uid)
}

export function unreadByPlace(now = new Date()) {
  const rows = (data().prepare('SELECT feed, folder, count(*) AS n FROM items JOIN feeds ON feeds.id = items.feed WHERE forgotten = 0 AND seen = 0 GROUP BY feed').all() as { feed: string, folder: string | null, n: number }[])
  const counts: Record<string, number> & { INBOX: number; today: number } = { INBOX: 0, today: countWhere(both(inFolder('today', now), inFolder('unread'))) }
  for (const r of rows) {
    counts.INBOX += r.n
    counts[r.feed] = r.n
    if (r.folder) counts[folderPath(r.folder)] = (counts[folderPath(r.folder)] ?? 0) + r.n
  }
  return counts
}
