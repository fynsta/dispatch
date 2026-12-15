import * as log from '../log.ts'
import * as scheduler from '../scheduler.ts'
import type { Failure } from '../net/http.ts'
import { clauses, flagOf, isAnywhere, KEYS, placeClauses, type Token } from '../query.ts'
import { ALWAYS, contains, containsAny, dated, fullTextIn, matchingBy, NEVER, type Condition } from '../mail/cacheQuery.ts'
import { writtenIn } from '../text/languages.ts'
import { withEmbedsLinked } from './pages.ts'
import { isAbout, readArticle, showsMedia } from './article.ts'
import { stripTags } from '../text/html.ts'
import { addDays, SECOND_MS } from '../text/dates.ts'
import { t } from '../text/words.ts'
import { getPage } from './web.ts'
import { folderPath } from './spanning.ts'
import { data, feedsWhere, inTransaction, itemOf, ITEMS_WITH_FEED, type ItemRow, type ListedRow } from './store.ts'
import type { To } from '../mail/outboxActions.ts'
import type { Message, Moved } from '../api/mail.ts'
import { cursorAt, FEEDS, listedId, positionAt, type Position } from '../mail/listed.ts'

const PAGE = 50
const FOUND = 200
const ARTICLE_WAIT = SECOND_MS
const WHOLE_ARTICLE_RATIO = 1.2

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

export function page(path: string, at?: string | number | null, oldest = false, size = PAGE) {
  const where = inFolder(path)
  const after = at ? beyond(oldest, positionAt(String(at))) : ALWAYS
  const order = oldest ? 'date ASC, uid ASC' : 'date DESC, uid DESC'
  const rows = (data()
      .prepare(`${ITEMS_WITH_FEED} WHERE ${where.sql} AND ${after.sql} ORDER BY ${order} LIMIT ?`)
      .all(...where.params, ...after.params, size) as ListedRow[])
  const last = rows[rows.length - 1]
  const next = rows.length === size ? cursorAt(last) : null
  const rest = next && beyond(oldest, last)
  const left = rest
    ? (data()
          .prepare(`SELECT count(*) AS n FROM items JOIN feeds ON feeds.id = items.feed WHERE ${where.sql} AND ${rest.sql}`)
          .get(...where.params, ...rest.params) as { n: number }).n
    : 0
  return { messages: rows.map((row) => summary(row, path)), next: left ? next : null, left }
}

export function search(path: string, text: string, now = new Date(), most = FOUND) {
  const where = inFolder(path, now)
  const found = matchingBy([...clauses(text), ...placeClauses(text)], (token) => term(token, now))
  const rows = (data()
      .prepare(`${ITEMS_WITH_FEED} WHERE ${where.sql} AND ${found.sql} ORDER BY date DESC, uid DESC LIMIT ?`)
      .all(...where.params, ...found.params, most) as ListedRow[])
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
  let row = itemOf(uid)
  if (!row) throw new Error(t('This item is gone.'))
  const articles = Boolean(row.feed_articles)
  let stillFetching = false
  if (articles && row.link && !row.article_checked) {
    const fetched = fetchArticle(row).then(() => true)
    stillFetching = !(await (whole ? fetched : scheduler.within(fetched, ARTICLE_WAIT)))
    row = itemOf(uid) ?? row
  }
  const shown = (articles && row.article) || row.html
  const html = shown && withEmbedsLinked(shown)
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
    ...(stillFetching && { fetching: stillFetching }),
  }
}

const articleFetches: Map<number, Promise<void>> = new Map()

function fetchArticle(row: ListedRow) {
  if (!articleFetches.has(row.uid)) {
    const work = (async () => {
      try {
        const page = await getPage(row.link as string, { own: row.feed_url })
        const article = readArticle(page.body, page.url)
        const more = article && article.text.length > row.text.length * WHOLE_ARTICLE_RATIO && isAbout(article, row) && showsMedia(article, row)
        const now = new Date().toISOString()
        if (more) data().prepare('UPDATE items SET article = ?, text = ?, article_checked = ? WHERE uid = ?').run(article.html, article.text, now, row.uid)
        else data().prepare('UPDATE items SET article_checked = ? WHERE uid = ?').run(now, row.uid)
      } catch (caught) {
        const error = (caught as Failure)
        log.warn('feeds: could not fetch an article', { feed: row.feed, error })
        if (!error.unreachable) data().prepare('UPDATE items SET article_checked = ? WHERE uid = ?').run(new Date().toISOString(), row.uid)
      } finally {
        articleFetches.delete(row.uid)
      }
    })()
    articleFetches.set(row.uid, work)
  }
  return (articleFetches.get(row.uid) as Promise<void>)
}

export function markSeen(uids: (number | string)[], value: boolean, now = new Date()) {
  const update = data().prepare('UPDATE items SET seen = ?, read_at = CASE WHEN ? = 0 THEN NULL WHEN seen = 1 THEN read_at ELSE ? END WHERE uid = ?')
  inTransaction(() => uids.forEach((uid) => update.run(value ? 1 : 0, value ? 1 : 0, now.toISOString(), Number(uid))))
}

export function star(uids: (number | string)[], value: boolean) {
  const update = data().prepare('UPDATE items SET starred = ? WHERE uid = ?')
  inTransaction(() => uids.forEach((uid) => update.run(value ? 1 : 0, Number(uid))))
}

export function move(path: string, items: { uid: number; messageId?: string | null }[], to: To): Moved {
  if (to.role !== 'trash') throw new Error(t('Feed items can only be marked read or deleted.'))
  const update = data().prepare('UPDATE items SET forgotten = 1 WHERE uid = ?')
  inTransaction(() => items.forEach((item) => update.run(Number(item.uid))))
  return { accountId: FEEDS, from: 'trash', to: path, messages: items.map((item) => ({ was: item.uid, uid: item.uid, messageId: item.messageId ?? null })) }
}

export function restore({ messages }: Moved) {
  const update = data().prepare('UPDATE items SET forgotten = 0 WHERE uid = ?')
  inTransaction(() => messages.forEach((m) => update.run(Number(m.was))))
  return messages.map((m) => ({ was: m.was, uid: m.was }))
}

export function unreadUids(path: string) {
  const where = inFolder(path)
  return (data().prepare(`SELECT uid FROM items WHERE ${where.sql} AND seen = 0 ORDER BY uid`).all(...where.params) as Pick<ItemRow, 'uid'>[]).map((r) => r.uid)
}

export function unreadByPlace(now = new Date()) {
  const rows = (data().prepare('SELECT feed, folder, count(*) AS n FROM items JOIN feeds ON feeds.id = items.feed WHERE forgotten = 0 AND seen = 0 GROUP BY feed').all() as { feed: string, folder: string | null, n: number }[])
  const today = inFolder('today', now)
  const todays = (data().prepare(`SELECT count(*) AS n FROM items WHERE ${today.sql} AND seen = 0`).get(...today.params) as { n: number })
  const counts: Record<string, number> & { INBOX: number; today: number } = { INBOX: 0, today: todays.n }
  for (const r of rows) {
    counts.INBOX += r.n
    counts[r.feed] = r.n
    if (r.folder) counts[folderPath(r.folder)] = (counts[folderPath(r.folder)] ?? 0) + r.n
  }
  return counts
}
