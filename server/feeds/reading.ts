import * as log from '../log.ts'
import * as scheduler from '../scheduler.ts'
import type { Failure } from '../net/http.ts'
import { clauses, isAnywhere, KEYS, placeClauses, type Token } from '../query.ts'
import { contains, dated, ftsQuery } from '../mail/cacheQuery.ts'
import { writtenIn } from '../text/languages.ts'
import { iconLinks, withEmbedsLinked } from './pages.ts'
import { isAbout, readArticle, showsMedia } from './article.ts'
import { stripTags } from '../text/html.ts'
import { addDays } from '../text/dates.ts'
import { t } from '../text/words.ts'
import { firstImage, getFeed } from './fetching.ts'
import { folderNames } from './folders.ts'
import { FOLDER, folderPath, SPANNING, spansAll } from './spanning.ts'
import { data, inTransaction, list, type ItemRow, type ListedRow } from './store.ts'
import type { To } from '../mail/outboxActions.ts'
import type { Moved } from '../api/mail.js'
import { FEEDS, listedId } from '../mail/listed.ts'

const PAGE = 50
const FOUND = 200
const ACCEPT_PAGE = 'text/html, application/xhtml+xml;q=0.9, */*;q=0.1'
const ARTICLE_WAIT = 1000
const WHOLE_ARTICLE_RATIO = 1.2

type Where = { sql: string; params: (string | number)[] }

export function folders() {
  const feeds = list()
  const named = folderNames().sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
  return [
    ...SPANNING,
    ...named.map((name) => ({ path: folderPath(name), name, role: 'folder' })),
    ...feeds.map((f) => ({ path: f.id, name: f.title, role: null, parent: f.folder ? folderPath(f.folder) : null, url: f.url, error: f.error, icon: f.icon, articles: f.articles })),
  ]
}

function ofFeeds(path: string): Where {
  if (spansAll(path)) return { sql: 'forgotten = 0', params: [] }
  if (path.startsWith(FOLDER)) return { sql: 'forgotten = 0 AND feed IN (SELECT id FROM feeds WHERE folder = ?)', params: [path.slice(FOLDER.length)] }
  return { sql: 'forgotten = 0 AND feed = ?', params: [path] }
}

function today(now = new Date(), ahead = 0) {
  return addDays(now, ahead).toISOString()
}

function inFolder(path: string): Where {
  if (path === 'today') return { sql: 'forgotten = 0 AND date >= ? AND date < ?', params: [today(), today(new Date(), 1)] }
  if (path === 'starred') return { sql: 'forgotten = 0 AND starred = 1', params: [] }
  if (path === 'unread') return { sql: 'forgotten = 0 AND seen = 0', params: [] }
  return ofFeeds(path)
}

const SELECT = 'SELECT items.*, feeds.title AS feed_title, feeds.url AS feed_url, feeds.articles AS feed_articles FROM items JOIN feeds ON feeds.id = items.feed'

const itemOf = (uid: number | string) => (data().prepare(`${SELECT} WHERE uid = ? AND forgotten = 0`).get(Number(uid)) as ListedRow | undefined)

export function page(path: string, at?: string | number | null, oldest = false) {
  const where = inFolder(path)
  const after: Where = at
    ? { sql: `(date, uid) ${oldest ? '>' : '<'} (?, ?)`, params: [String(at).slice(0, String(at).lastIndexOf(' ')), Number(String(at).slice(String(at).lastIndexOf(' ') + 1))] }
    : { sql: '1', params: [] }
  const order = oldest ? 'date ASC, uid ASC' : 'date DESC, uid DESC'
  const rows = (data()
      .prepare(`${SELECT} WHERE ${where.sql} AND ${after.sql} ORDER BY ${order} LIMIT ?`)
      .all(...where.params, ...after.params, PAGE) as ListedRow[])
  const last = rows[rows.length - 1]
  const next = rows.length === PAGE ? `${last.date} ${last.uid}` : null
  const left = next
    ? (data()
          .prepare(`SELECT count(*) AS n FROM items JOIN feeds ON feeds.id = items.feed WHERE ${where.sql} AND (date, uid) ${oldest ? '>' : '<'} (?, ?)`)
          .get(...where.params, last.date, last.uid) as { n: number }).n
    : 0
  return { messages: rows.map((row) => summary(row, path)), next: left ? next : null, left }
}

export function search(path: string, text: string, now = new Date(), most = FOUND) {
  const where = [ofFeeds(path)]
  for (const group of [...clauses(text), ...placeClauses(text)]) {
    const conditions = group.map((token) => {
      const c = term(token, now)
      return token.negated ? { sql: `NOT (${c.sql})`, params: c.params } : c
    })
    where.push({ sql: conditions.map((c) => `(${c.sql})`).join(' OR '), params: conditions.flatMap((c) => c.params) })
  }
  const rows = (data()
      .prepare(`${SELECT} WHERE ${where.map((w) => `(${w.sql})`).join(' AND ')} ORDER BY date DESC, uid DESC LIMIT ?`)
      .all(...where.flatMap((w) => w.params), most) as ListedRow[])
  return rows.map((row) => summary(row, path))
}

const NOTHING: Where = { sql: '0', params: [] }

function words(raw: string): Where {
  const typed = raw.replace(/^-/, '')
  const match = ftsQuery(typed, !typed.startsWith('"'))
  return match ? { sql: 'uid IN (SELECT rowid FROM item_text WHERE item_text MATCH ?)', params: [match] } : NOTHING
}

function term({ key, value, raw }: Token, now: Date): Where {
  if (!key || !value) return words(raw)
  switch (key) {
    case 'from':
    case 'with':
      return containsAny(['feeds.title', 'author', 'feeds.url'], value)
    case 'in':
      return isAnywhere(value) ? { sql: '1', params: [] } : containsAny(['feeds.title', 'feeds.folder'], value)
    case 'subject':
      return contains('items.title', value)
    case 'is': {
      const flag = { unread: 'seen = 0', read: 'seen = 1', starred: 'starred = 1', flagged: 'starred = 1' }[value.toLowerCase()]
      return flag ? { sql: flag, params: [] } : NOTHING
    }
  }
  return dated({ key, value }, now) ?? (KEYS.has(key) ? NOTHING : words(raw))
}

function containsAny(columns: string[], value: string): Where {
  const each = columns.map((column) => contains(column, value))
  return { sql: `(${each.map((c) => c.sql).join(' OR ')})`, params: each.flatMap((c) => c.params) }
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

export async function message(uid: number | string, { whole = false } = {}) {
  const find = () => itemOf(uid)
  let row = find()
  if (!row) throw new Error(t('This item is gone.'))
  const articles = Boolean(row.feed_articles)
  let fetching = false
  if (articles && row.link && !row.article_checked) {
    const fetched = fetchArticle(row).then(() => true)
    fetching = !(await (whole ? fetched : scheduler.within(fetched, ARTICLE_WAIT)))
    row = find() ?? row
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
    unsubscribe: false,
    attachments: [],
    link: row.link,
    external: row.external,
    ...(fetching && { fetching }),
  }
}

const fetching: Map<number, Promise<void>> = new Map()

function fetchArticle(row: ListedRow) {
  if (!fetching.has(row.uid)) {
    const work = (async () => {
      try {
        const page = await getFeed((row.link as string), { accept: ACCEPT_PAGE, own: row.feed_url })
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
        fetching.delete(row.uid)
      }
    })()
    fetching.set(row.uid, work)
  }
  return (fetching.get(row.uid) as Promise<void>)
}

export async function pageIcon(uid: number | string) {
  const row = itemOf(uid)
  const address = row?.external ?? row?.link
  if (!row || !address) return null
  const page = await getFeed(address, { own: row.feed_url }).catch(() => null)
  return firstImage(iconLinks(page?.body ?? '', page?.url ?? address), row.feed_url)
}

export function setFlag(uids: (number | string)[], flag: string, value: boolean, now = new Date()) {
  const column = ({ seen: 'seen', starred: 'starred' } as Record<string, string | undefined>)[flag]
  if (!column) throw new Error(t('Feeds have no such flag.'))
  const update = data().prepare(
    flag === 'seen' ? `UPDATE items SET seen = ?, read_at = CASE WHEN ? = 0 THEN NULL WHEN seen = 1 THEN read_at ELSE ? END WHERE uid = ?` : `UPDATE items SET ${column} = ? WHERE uid = ?`,
  )
  const set = (uid: number | string) => (flag === 'seen' ? update.run(value ? 1 : 0, value ? 1 : 0, now.toISOString(), Number(uid)) : update.run(value ? 1 : 0, Number(uid)))
  inTransaction(() => uids.forEach(set))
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

export function markRead(path: string) {
  const where = inFolder(path)
  const uids = (data().prepare(`SELECT uid FROM items WHERE ${where.sql} AND seen = 0`).all(...where.params) as Pick<ItemRow, 'uid'>[]).map((r) => r.uid)
  setFlag(uids, 'seen', true)
  return uids
}

export function unread(now = new Date()) {
  const rows = (data().prepare('SELECT feed, folder, count(*) AS n FROM items JOIN feeds ON feeds.id = items.feed WHERE forgotten = 0 AND seen = 0 GROUP BY feed').all() as { feed: string, folder: string | null, n: number }[])
  const todays = (data().prepare('SELECT count(*) AS n FROM items WHERE forgotten = 0 AND seen = 0 AND date >= ? AND date < ?').get(today(now), today(now, 1)) as { n: number })
  const counts: Record<string, number> & { INBOX: number; today: number } = { INBOX: 0, today: todays.n }
  for (const r of rows) {
    counts.INBOX += r.n
    counts[r.feed] = r.n
    if (r.folder) counts[folderPath(r.folder)] = (counts[folderPath(r.folder)] ?? 0) + r.n
  }
  return counts
}
