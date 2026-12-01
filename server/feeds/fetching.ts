import * as log from '../log.ts'
import { dueAgain, fetched, fetchInto, leftAlone, rounds } from '../syncing.ts'
import { get, getImage, type Options } from '../net/http.ts'
import { shownHost } from '../net/hosts.ts'
import { readFeed, type Feed as Read, type Item } from './rss.ts'
import { iconLinks } from './pages.ts'
import { pool, type Loop } from '../scheduler.ts'
import { t } from '../text/words.ts'
import { data, feedOf, FEEDS, feedsWhere, inTransaction, itemOf, type FeedRow, type ItemRow } from './store.ts'
import { mayRead } from '../onScreen.ts'
import { DAY_MS } from '../text/dates.ts'

const READER = 'Dispatch (feed reader; +https://dispatch.fynnstarke.com)'
const ACCEPT = 'application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, text/xml;q=0.9, text/html;q=0.5, */*;q=0.1'

const FETCH_EVERY = 15 * 60_000
const LONGEST_CACHE_HONOURED = 60 * 60_000
const OPEN_REFRESH_SKIPPED_WITHIN = 2 * 60_000
const LONGEST = DAY_MS
const ICON_AGAIN = 7 * DAY_MS
const READ_ITEMS_KEPT_FOR = 30 * DAY_MS

const ACCEPT_PAGE = 'text/html, application/xhtml+xml;q=0.9, */*;q=0.1'

export const getFeed = (url: string, options: Options = {}) => get(url, { agent: READER, accept: ACCEPT, ...options })
export const getPage = (url: string, options: Options = {}) => get(url, { agent: READER, accept: ACCEPT_PAGE, ...options })

export function dueAfter(keep: number, ttl: number | null | undefined) {
  const wait = Math.min(Math.max(keep, ttl ?? 0), LONGEST_CACHE_HONOURED)
  return wait > FETCH_EVERY ? new Date(Date.now() + wait).toISOString() : null
}

export function saveFirst(id: string, items: Item[], unread: number) {
  const newest = new Set(byDate(items).slice(0, unread))
  save(id, items, (item) => !newest.has(item))
}

function save(feedId: string, items: Item[], read: (item: Item) => boolean = () => false) {
  const db = data()
  const insert = db.prepare(
    `INSERT INTO items (feed, key, title, author, date, link, external, html, text, seen, read_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (feed, key) DO NOTHING`,
  )
  const change = db.prepare(
    `UPDATE items SET title = :title, author = :author, html = :html, link = :link, external = :external, version = version + 1,
       article = CASE WHEN link IS :link AND html IS :html THEN article END,
       article_checked = CASE WHEN link IS :link AND html IS :html THEN article_checked END,
       text = CASE WHEN link IS :link AND html IS :html AND article IS NOT NULL THEN text ELSE :text END
     WHERE feed = :feed AND key = :key AND forgotten = 0
       AND (title IS NOT :title OR author IS NOT :author OR html IS NOT :html OR link IS NOT :link OR external IS NOT :external)`,
  )
  const now = Date.now()
  const readAt = new Date(now).toISOString()
  const saved = { ...NOTHING }
  const kept = db.prepare('SELECT link FROM items WHERE feed = ? AND key = ?')
  const keyOf = (item: Item) => {
    if (!item.plain || !item.link) return item.key
    const alt = (item.alt as string)
    if (kept.get(feedId, alt)) return alt
    const existing = (kept.get(feedId, item.plain) as Pick<ItemRow, 'link'> | undefined)
    if (!existing) return item.key
    return existing.link === (item.link ?? null) ? item.plain : alt
  }
  byDate(items).reverse().forEach((listed, i) => {
    const item = { ...listed, key: keyOf(listed) }
    const seen = read(listed)
    const date = item.date ?? new Date(now + i).toISOString()
    const external = item.external ?? null
    const { changes } = insert.run(feedId, item.key, item.title, item.author, date, item.link, external, item.html, item.text, seen ? 1 : 0, seen ? readAt : null)
    if (changes && !seen) saved.shown++
    else if (!changes) saved.edited += Number(change.run({ title: item.title, author: item.author, html: item.html, link: item.link, external, text: item.text, feed: feedId, key: item.key }).changes)
  })
  return saved
}

export type Fetched = { shown: number; edited: number; errorsChanged: number }

const NOTHING: Fetched = { shown: 0, edited: 0, errorsChanged: 0 }

const both = (a: Fetched, b: Fetched): Fetched => ({ shown: a.shown + b.shown, edited: a.edited + b.edited, errorsChanged: a.errorsChanged + b.errorsChanged })

const anything = ({ shown, edited, errorsChanged }: Fetched) => shown + edited + errorsChanged > 0

const byDate = (items: Item[]) => items.map((item, i) => ({ item, i })).sort((a, b) => (b.item.date && a.item.date ? b.item.date.localeCompare(a.item.date) : 0) || a.i - b.i).map((entry) => entry.item)

const refreshing: Map<string, Promise<Fetched>> = new Map()

export function refresh(id: string) {
  if (!refreshing.has(id)) refreshing.set(id, fetchFeed(id).finally(() => refreshing.delete(id)))
  return (refreshing.get(id) as Promise<Fetched>)
}

export async function refreshEach(ids: string[]) {
  let fetched = NOTHING
  for (const id of ids) fetched = both(fetched, await refresh(id))
  return fetched
}

async function fetchFeed(id: string): Promise<Fetched> {
  const feed = feedOf(id)
  if (!feed) return NOTHING
  let saved = NOTHING
  const took: { read?: Read | null } = {}
  await fetchInto(data, FEEDS, id, {
    async changes() {
      const got = await getFeed(feed.url, { etag: feed.etag, lastModified: feed.last_modified, own: feed.url })
      const read = got.unchanged ? null : readFeed(got.body, got.url)
      if (!got.unchanged && !read) throw new Error(t('{host} no longer sends a feed.', { host: shownHost(feed.url) }))
      return { got, read }
    },
    apply({ got, read }) {
      took.read = read
      saved = read ? inTransaction(() => save(id, read.items)) : NOTHING
      const ttl = read ? (read.ttl ?? null) : feed.ttl
      fetched(data(), FEEDS, id, { set: { etag: got.etag ?? null, last_modified: got.lastModified ?? null, gone: 0, due: dueAfter(got.keep, ttl), ttl }, orKept: { site_url: read?.siteUrl ?? null } })
      if (got.moved && !data().prepare('SELECT 1 FROM feeds WHERE url = ?').get(got.moved)) {
        data().prepare('UPDATE feeds SET url = ? WHERE id = ?').run(got.moved, id)
        log.info('feeds: moved', { feed: id })
      }
      if (anything(saved)) log.info('feeds: items', { feed: id, new: saved.shown, edited: saved.edited })
      return anything(saved)
    },
    leaveAlone: { gone: t('{host} says the feed is gone. Fetch it by hand to try again.', { host: shownHost(feed.url) }), longest: LONGEST },
  })
  const iconDue = !feed.icon_checked || Date.parse(feed.icon_checked) + ICON_AGAIN <= Date.now()
  if ('read' in took && iconDue) await findIcon(id, took.read?.icon)
  return { ...saved, errorsChanged: Number(feedOf(id)?.error !== feed.error) }
}

let timer: Loop | null = null
let notify: () => void = (): void => {}

export function start(onChange: () => void) {
  if (timer?.running) return
  notify = onChange
  timer = rounds('feeds', async () => {
    forgetOld()
    if (!mayRead('feeds')) return
    const due = (data().prepare('SELECT id, checked, failures, due, gone FROM feeds').all() as Pick<FeedRow, 'id' | 'checked' | 'failures' | 'due' | 'gone'>[]).filter((feed) => !leftAlone(feed) && dueAgain(feed, FETCH_EVERY, LONGEST))
    if (anything(await refreshEach(due.map((feed) => feed.id)))) onChange()
  }, { firstAfter: 5_000 })
}

export function stop() {
  timer?.stop()
  timer = null
  notify = () => {}
}

export function feedsIn(path: string) {
  const where = feedsWhere(path)
  return data().prepare(`SELECT id, checked, folder, due, gone FROM feeds WHERE ${where.sql}`).all(...where.params) as Pick<FeedRow, 'id' | 'checked' | 'folder' | 'due' | 'gone'>[]
}

export async function refreshIn(path: string) {
  const fetched = await refreshEach(feedsIn(path).map((feed) => feed.id))
  if (anything(fetched)) notify()
  return fetched
}

export async function soon(path: string, now = Date.now()) {
  const toFetch = feedsIn(path).filter((f) => !(f.checked && Date.parse(f.checked) + OPEN_REFRESH_SKIPPED_WITHIN > now) && !leftAlone(f, now))
  const fourAtATime = pool(4)
  const fetched = (await Promise.all(toFetch.map((feed) => fourAtATime(() => refresh(feed.id))))).reduce(both, NOTHING)
  if (anything(fetched)) notify()
  return fetched
}

export function forgetOld(now = Date.now()) {
  data()
    .prepare("UPDATE items SET forgotten = 1, html = NULL, text = '', article = NULL WHERE forgotten = 0 AND seen = 1 AND starred = 0 AND coalesce(read_at, date) < ?")
    .run(new Date(now - READ_ITEMS_KEPT_FOR).toISOString())
}

export function icon(id: string) {
  const row = (data().prepare('SELECT icon, icon_type FROM feeds WHERE id = ?').get(id) as Pick<FeedRow, 'icon' | 'icon_type'> | undefined)
  return row?.icon ? { type: row.icon_type, data: Buffer.from(row.icon) } : null
}

async function firstImage(urls: Iterable<string>, own: string) {
  for (const url of urls) {
    const image = await getImage(url, { own, agent: READER }).catch(() => null)
    if (image) return image
  }
  return null
}

async function iconLinksOf(address: string, own: string) {
  const page = await getPage(address, { own }).catch(() => null)
  return iconLinks(page?.body ?? '', page?.url ?? address)
}

export async function itemIcon(uid: number | string) {
  const row = itemOf(uid)
  const address = row?.external ?? row?.link
  if (!row || !address) return null
  return firstImage(await iconLinksOf(address, row.feed_url), row.feed_url)
}

export async function findIcon(id: string, named?: string | null) {
  const feed = feedOf(id)
  if (!feed) return
  try {
    const links = feed.site_url ? await iconLinksOf(feed.site_url, feed.url) : iconLinks('', feed.url)
    const image = await firstImage(new Set([...(named ? [named] : []), ...links]), feed.url)
    if (image) {
      data().prepare('UPDATE feeds SET icon = ?, icon_type = ?, icon_checked = ? WHERE id = ?').run(image.data, image.type, new Date().toISOString(), id)
      return
    }
  } catch (error) {
    log.warn('feeds: could not look for an icon', { feed: id, error })
  }
  data().prepare('UPDATE feeds SET icon_checked = ? WHERE id = ?').run(new Date().toISOString(), id)
}
