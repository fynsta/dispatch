import { variants } from '../fold.ts'
import * as log from '../log.ts'
import * as scheduler from '../scheduler.ts'
import { hostOf, type Failure } from '../http.ts'
import { ago, clauses, day, type Token } from '../mail/query.ts'
import { writtenIn } from '../languages.ts'
import { iconLinks, isAbout, readArticle, showsPictures, textFromHtml } from './rss.ts'
import { t } from '../words.ts'
import { firstImage, getFeed } from './fetching.ts'
import { ALL, FOLDER, folderNames } from './folders.ts'
import { data, ID, inTransaction, list, type ItemRow, type ListedRow } from './store.ts'
import type { To } from '../mail/outbox.ts'
import type { Moved } from '../api/mail.js'

/*
 * The feeds as one more message source (see mail/sources.ts) with these folders: all feeds (INBOX), Today, Unread,
 * Starred, each folder of feeds (`folder:<name>`) and each feed (by its ID). A feed folder exists only while a feed is in
 * it. An item stays in its feed and in INBOX, read or not, until it is deleted or forgotten.
 */

const PAGE = 50
const FOUND = 200
const ACCEPT_PAGE = 'text/html, application/xhtml+xml;q=0.9, */*;q=0.1'
// How long opening an item waits for its article before showing the feed's own content.
const ARTICLE_WAIT = 1000
// A fetched article at most this much longer than the feed's text adds nothing; the feed sent the whole article.
const LONGER = 1.2

type Where = { sql: string; params: (string | number)[] }

/** The folder list: All feeds (inbox), Today, Unread, Starred, then each feed folder by name, then each feed with its folder as `parent`. */
export function folders() {
  const feeds = list()
  const named = folderNames().sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
  return [
    { path: 'INBOX', name: 'All feeds', role: 'inbox' },
    { path: 'today', name: 'Today', role: 'today' },
    { path: 'unread', name: 'Unread', role: 'unread' },
    { path: 'starred', name: 'Starred', role: 'starred' },
    ...named.map((name) => ({ path: FOLDER + name, name, role: 'folder' })),
    ...feeds.map((f) => ({ path: f.id, name: f.title, role: null, parent: f.folder ? FOLDER + f.folder : null, url: f.url, error: f.error, icon: f.icon, articles: f.articles })),
  ]
}

/** SQL over `items` selecting the items of all feeds, of a feed folder or of one feed, by path. */
function ofFeeds(path: string): Where {
  if (ALL.includes(path)) return { sql: 'forgotten = 0', params: [] }
  if (path.startsWith(FOLDER)) return { sql: 'forgotten = 0 AND feed IN (SELECT id FROM feeds WHERE folder = ?)', params: [path.slice(FOLDER.length)] }
  return { sql: 'forgotten = 0 AND feed = ?', params: [path] }
}

/** ISO time of local midnight at the start of today, or `ahead` days later (the end of today for 1). */
function today(now = new Date(), ahead = 0) {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead).toISOString()
}

/** SQL over `items` selecting what the folder at `path` shows. */
function inFolder(path: string): Where {
  // Items dated in the future (feed dates can be a year off) are not today's yet.
  if (path === 'today') return { sql: 'forgotten = 0 AND date >= ? AND date < ?', params: [today(), today(new Date(), 1)] }
  if (path === 'starred') return { sql: 'forgotten = 0 AND starred = 1', params: [] }
  if (path === 'unread') return { sql: 'forgotten = 0 AND seen = 0', params: [] }
  return ofFeeds(path)
}

const SELECT = 'SELECT items.*, feeds.title AS feed_title, feeds.url AS feed_url, feeds.articles AS feed_articles FROM items JOIN feeds ON feeds.id = items.feed'

/** A non-deleted item joined with its feed's columns. */
const itemOf = (uid: number | string) => (data().prepare(`${SELECT} WHERE uid = ? AND forgotten = 0`).get(Number(uid)) as ListedRow | undefined)

/**
 * A page of a folder, newest first or `oldest` first, after the item `at` ("date uid"). Returns the messages, `next` (where
 * the next page starts) and `left` (how many items follow this page). Paging is keyed on the last item, not an offset:
 * in Unread, items read since the previous page leave the list, and an offset would skip that many unseen ones.
 */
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

/**
 * Searches one feed (or, for any other folder path, every non-deleted item) with words and the query terms items support:
 * from: (feed or author), subject:, is:unread, is:read, is:starred, before:, after:, older_than:, newer_than:.
 */
export function search(path: string, text: string, now = new Date(), most = FOUND) {
  const where = [ofFeeds(path)]
  for (const group of clauses(text)) {
    const conditions = group.flatMap((token) => {
      const c = term(token, now)
      return c ? [token.negated ? { sql: `NOT (${c.sql})`, params: c.params } : c] : []
    })
    // Unsupported terms are skipped, and so is an OR group containing one: either would match everything.
    if (conditions.length === group.length) where.push({ sql: conditions.map((c) => `(${c.sql})`).join(' OR '), params: conditions.flatMap((c) => c.params) })
  }
  const rows = (data()
      .prepare(`${SELECT} WHERE ${where.map((w) => `(${w.sql})`).join(' AND ')} ORDER BY date DESC, uid DESC LIMIT ?`)
      .all(...where.flatMap((w) => w.params), most) as ListedRow[])
  return rows.map((row) => summary(row, path))
}

const like = (value: string) => `%${value.replace(/[\\%_]/g, (c) => `\\${c}`)}%`

function term({ key, value, raw }: Token, now: Date): Where | null {
  if (!value) return null
  switch (key) {
    case null: {
      // The index holds folded text, so the query is folded too, plus the ae/oe/ue spelling of umlauts.
      const lists = variants(value).map((v) => v.match(/[\p{L}\p{N}]+/gu) ?? [])
      if (!lists[0].length) return null
      const prefix = !raw.replace(/^-/, '').startsWith('"')
      const match = lists.map((list) => `(${prefix ? list.map((w) => `"${w}"*`).join(' ') : `"${list.join(' ')}"`})`).join(' OR ')
      return { sql: 'uid IN (SELECT rowid FROM item_text WHERE item_text MATCH ?)', params: [match] }
    }
    case 'from': {
      const likes = variants(value).map(like)
      return { sql: `(${['feeds.title', 'author', 'feeds.url'].flatMap((c) => likes.map(() => `fold(${c}) LIKE ? ESCAPE '\\'`)).join(' OR ')})`, params: ['feeds.title', 'author', 'feeds.url'].flatMap(() => likes) }
    }
    case 'subject': {
      const likes = variants(value).map(like)
      return { sql: `(${likes.map(() => "fold(items.title) LIKE ? ESCAPE '\\'").join(' OR ')})`, params: likes }
    }
    case 'is': {
      const flag = { unread: 'seen = 0', read: 'seen = 1', starred: 'starred = 1', flagged: 'starred = 1' }[value.toLowerCase()]
      return flag ? { sql: flag, params: [] } : null
    }
    case 'before':
    case 'after':
    case 'since': {
      const date = day(value)
      return date && { sql: key === 'before' ? 'date < ?' : 'date >= ?', params: [date.toISOString()] }
    }
    case 'older_than':
    case 'newer_than': {
      const date = ago(value, now)
      return date && { sql: key === 'older_than' ? 'date < ?' : 'date >= ?', params: [date.toISOString()] }
    }
    default:
      return null
  }
}

/** An item as a message list entry: sent by its feed, to nobody, in the folder it was listed in. */
function summary(row: ListedRow, path: string) {
  return {
    id: `${ID}:${path}:${row.uid}`,
    accountId: ID,
    folder: path,
    uid: row.uid,
    messageId: `<${row.uid}@${ID}.dispatch.invalid>`,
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

/**
 * An item as the reader shows a message. Opening marks it read unless `peek`. On first open the full article is fetched
 * from the linked page and replaces the feed's content when it is longer. If the page takes longer than ARTICLE_WAIT, the
 * feed's content is returned with `fetching` set; a later call with `whole` waits for the page.
 */
export async function message(uid: number | string, { peek = false, whole = false } = {}) {
  const find = () => itemOf(uid)
  let row = find()
  if (!row) throw new Error(t('This item is gone.'))
  const articles = Boolean(row.feed_articles)
  let fetching = false
  if (articles && row.link && !row.article_checked) {
    const fetched = fetchArticle(row).then(() => true)
    fetching = !(await (whole ? fetched : Promise.race([fetched, new Promise<boolean>((resolve) => scheduler.after(ARTICLE_WAIT, () => resolve(false)))])))
    row = find() ?? row
  }
  if (!peek && !row.seen) data().prepare('UPDATE items SET seen = 1, read_at = ? WHERE uid = ?').run(new Date().toISOString(), row.uid)
  const html = (articles && row.article) || row.html
  const language = writtenIn(html ? textFromHtml(html) : (row.text ?? ''))
  return {
    subject: row.title,
    from: { name: row.author ? `${row.author} (${row.feed_title})` : row.feed_title, address: row.feed_url },
    replyTo: [],
    to: [],
    cc: [],
    date: row.date,
    messageId: `<${row.uid}@${ID}.dispatch.invalid>`,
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

// Article fetches in progress by item UID, so opening an item meanwhile shares that fetch.
const fetching: Map<number, Promise<void>> = new Map()

/**
 * Fetches the page an item links to and stores its article (and the article's text, for search) when it is longer than
 * the feed's content and is about the same item. A page that cannot be read is not retried; an unreachable one is
 * retried the next time the item opens. `row` must have a link.
 */
function fetchArticle(row: ListedRow) {
  if (!fetching.has(row.uid)) {
    const work = (async () => {
      try {
        const page = await getFeed((row.link as string), { accept: ACCEPT_PAGE, own: hostOf(row.feed_url) })
        const article = readArticle(page.body, page.url)
        // An article from a page that is not the item's own is something else; keep the feed's content.
        const more = article && article.text.length > row.text.length * LONGER && isAbout(article, row) && showsPictures(article, row)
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

/** The icon of the page an item links to, fetched under the same network rules as its feed. */
export async function pageIcon(uid: number | string) {
  const row = itemOf(uid)
  const address = row?.external ?? row?.link
  if (!row || !address) return null
  const own = hostOf(row.feed_url)
  const page = await getFeed(address, { own }).catch(() => null)
  return firstImage(iconLinks(page?.body ?? '', page?.url ?? address), own)
}

/** Sets `seen` or `starred` on items. Marking an item read starts its KEEP period at `now`, unless it was already read. */
export function setFlag(uids: (number | string)[], flag: string, value: boolean, now = new Date()) {
  const column = ({ seen: 'seen', starred: 'starred' } as Record<string, string | undefined>)[flag]
  if (!column) throw new Error(t('Feeds have no such flag.'))
  const update = data().prepare(
    flag === 'seen' ? `UPDATE items SET seen = ?, read_at = CASE WHEN ? = 0 THEN NULL WHEN seen = 1 THEN read_at ELSE ? END WHERE uid = ?` : `UPDATE items SET ${column} = ? WHERE uid = ?`,
  )
  const set = (uid: number | string) => (flag === 'seen' ? update.run(value ? 1 : 0, value ? 1 : 0, now.toISOString(), Number(uid)) : update.run(value ? 1 : 0, Number(uid)))
  inTransaction(() => uids.forEach(set))
}

/**
 * Deletes items; the only move feeds support, since Starred and Unread are views and not folders. Returns the undo data
 * in the shape of `mail.move`; item UIDs do not change.
 */
export function move(path: string, items: { uid: number; messageId?: string | null }[], to: To): Moved {
  if (to.role !== 'trash') throw new Error(t('Feed items can only be marked read or deleted.'))
  const update = data().prepare('UPDATE items SET forgotten = 1 WHERE uid = ?')
  inTransaction(() => items.forEach((item) => update.run(Number(item.uid))))
  return { accountId: ID, from: 'trash', to: path, messages: items.map((item) => ({ was: item.uid, uid: item.uid, messageId: item.messageId ?? null })) }
}

/** Undoes `move`. */
export function restore({ messages }: Moved) {
  const update = data().prepare('UPDATE items SET forgotten = 0 WHERE uid = ?')
  inTransaction(() => messages.forEach((m) => update.run(Number(m.was))))
  return messages.map((m) => ({ was: m.was, uid: m.was }))
}

/** Marks everything the folder at `path` shows as read. Returns the UIDs it marked. */
export function markRead(path: string) {
  const where = inFolder(path)
  const uids = (data().prepare(`SELECT uid FROM items WHERE ${where.sql} AND seen = 0`).all(...where.params) as Pick<ItemRow, 'uid'>[]).map((r) => r.uid)
  setFlag(uids, 'seen', true)
  return uids
}

/** Unread counts by folder path: INBOX (all feeds), today, each feed folder, and each feed by ID. */
export function unread(now = new Date()) {
  const rows = (data().prepare('SELECT feed, folder, count(*) AS n FROM items JOIN feeds ON feeds.id = items.feed WHERE forgotten = 0 AND seen = 0 GROUP BY feed').all() as { feed: string, folder: string | null, n: number }[])
  const todays = (data().prepare('SELECT count(*) AS n FROM items WHERE forgotten = 0 AND seen = 0 AND date >= ? AND date < ?').get(today(now), today(now, 1)) as { n: number })
  const counts: Record<string, number> & { INBOX: number; today: number } = { INBOX: 0, today: todays.n }
  for (const r of rows) {
    counts.INBOX += r.n
    counts[r.feed] = r.n
    if (r.folder) counts[FOLDER + r.folder] = (counts[FOLDER + r.folder] ?? 0) + r.n
  }
  return counts
}
