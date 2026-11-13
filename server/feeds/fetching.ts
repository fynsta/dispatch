// Fetching the followed feeds when they are due, and saving what is new or corrected in them, with their sites' icons.
import * as log from '../log.ts'
import { dueAgain, fetched, fetchInto, leftAlone, rounds } from '../syncing.ts'
import { get, getImage, type Options } from '../net/http.ts'
import { shownHost } from '../net/hosts.ts'
import { iconLinks, readFeed, type Feed as Read, type Item } from './rss.ts'
import type { Loop } from '../scheduler.ts'
import { t } from '../text/words.ts'
import { ALL, FOLDER } from './folders.ts'
import { data, feedOf, FEEDS, inTransaction, type FeedRow, type ItemRow } from './store.ts'
import { mayRead } from '../onScreen.ts'

const READER = 'Dispatch (feed reader; +https://dispatch.fynnstarke.com)'
const ACCEPT = 'application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, text/xml;q=0.9, text/html;q=0.5, */*;q=0.1'

// A feed is fetched this often; after each failure the wait doubles, up to LONGEST. A site can ask for longer: the
// feed's cache lifetime (up to KEPT) or, after a 429 or 503, its Retry-After (up to LONGEST).
const EVERY = 15 * 60_000
const KEPT = 60 * 60_000
// Opening a feed refreshes it unless it was fetched within this time.
const RECENT = 2 * 60_000
const LONGEST = 24 * 3600_000
const ICON_AGAIN = 7 * 24 * 3600_000
// Read items are forgotten after this long, unless starred.
const KEEP = 30 * 24 * 3600_000

/** Fetches a feed, or a page a feed names, as a feed reader asks for it. */
export const getFeed = (url: string, options: Options = {}) => get(url, { agent: READER, accept: ACCEPT, ...options })

/** When a feed just fetched is due again, as its site asks by `keep` (its cache lifetime) and its feed's `ttl`; null for the usual round. */
export function dueAfter(keep: number, ttl: number | null | undefined) {
  const wait = Math.min(Math.max(keep, ttl ?? 0), KEPT)
  return wait > EVERY ? new Date(Date.now() + wait).toISOString() : null
}

/** Saves a feed's first items: the newest `unread` unread, older ones read. */
export function saveFirst(id: string, items: Item[], unread: number) {
  const newest = new Set(byDate(items).slice(0, unread))
  save(id, items, (item) => !newest.has(item))
}

/**
 * Saves the listed items not yet stored, those `read` as read now. An already stored item takes the feed's current
 * content (a corrected post) but keeps its date, position and read state. Returns how many new items are unread
 * (`shown`) and how many stored ones changed (`edited`).
 */
function save(feedId: string, items: Item[], read: (item: Item) => boolean = () => false) {
  const db = data()
  const insert = db.prepare(
    `INSERT INTO items (feed, key, title, author, date, link, external, html, text, seen, read_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (feed, key) DO NOTHING`,
  )
  // The fetched article stays while the link and what the feed says are unchanged; a corrected post's page is likely
  // corrected too, and a new link is another page, so either clears the article to be fetched again.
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
  // Items sharing an ID (see `distinct` in rss.ts): the one already stored under the plain ID is the one with that link,
  // wherever it sits now; any other is keyed by its link.
  const kept = db.prepare('SELECT link FROM items WHERE feed = ? AND key = ?')
  const keyOf = (item: Item) => {
    if (!item.plain || !item.link) return item.key
    // `distinct` sets `alt` whenever it sets `plain`.
    const alt = (item.alt as string)
    if (kept.get(feedId, alt)) return alt
    const existing = (kept.get(feedId, item.plain) as Pick<ItemRow, 'link'> | undefined)
    if (!existing) return item.key
    return existing.link === (item.link ?? null) ? item.plain : alt
  }
  // Oldest first, so items with the same date get UIDs, and list in, the feed's order.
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

/** What fetching feeds changed in their lists: how many new items show, and how many stored ones their feeds corrected. */
export type Fetched = { shown: number; edited: number }

const NOTHING: Fetched = { shown: 0, edited: 0 }

const both = (a: Fetched, b: Fetched): Fetched => ({ shown: a.shown + b.shown, edited: a.edited + b.edited })

const anything = ({ shown, edited }: Fetched) => shown + edited > 0

/** Newest first; undated items keep their feed position (feeds list the newest first). */
const byDate = (items: Item[]) => items.map((item, i) => ({ item, i })).sort((a, b) => (b.item.date && a.item.date ? b.item.date.localeCompare(a.item.date) : 0) || a.i - b.i).map((entry) => entry.item)

// Fetches in progress by feed ID, so a feed requested again meanwhile shares that fetch.
const refreshing: Map<string, Promise<Fetched>> = new Map()

/** Fetches a feed again and saves what is new or corrected in it. */
export function refresh(id: string) {
  if (!refreshing.has(id)) refreshing.set(id, fetchFeed(id).finally(() => refreshing.delete(id)))
  return (refreshing.get(id) as Promise<Fetched>)
}

/** Refreshes these feeds one at a time; resolves to what they changed together. */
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
      // A permanently moved feed is followed at its new address, unless that address is already followed.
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
  return saved
}

let timer: Loop | null = null
let notify: () => void = (): void => {}

/** Fetches each feed when it is due, one at a time, and calls `onChange` when any brought new items or corrected some. */
export function start(onChange: () => void) {
  if (timer?.running) return
  notify = onChange
  timer = rounds('feeds', async () => {
    forgetOld()
    if (!mayRead('feeds')) return
    const due = (data().prepare('SELECT id, checked, failures, due, gone FROM feeds').all() as Pick<FeedRow, 'id' | 'checked' | 'failures' | 'due' | 'gone'>[]).filter((feed) => !leftAlone(feed) && dueAgain(feed, EVERY, LONGEST))
    if (anything(await refreshEach(due.map((feed) => feed.id)))) onChange()
  }, { firstAfter: 5_000 })
}

export function stop() {
  timer?.stop()
  timer = null
  notify = () => {}
}

/** The feeds the feeds folder `path` shows: every feed, the feed itself, or those in the folder. */
export const feedsIn = (path: string) =>
  (data().prepare('SELECT id, checked, folder, due, gone FROM feeds').all() as Pick<FeedRow, 'id' | 'checked' | 'folder' | 'due' | 'gone'>[]).filter((f) => ALL.includes(path) || f.id === path || (f.folder && FOLDER + f.folder === path))

/**
 * Refreshes the feeds a folder shows when it is opened (one feed or several, four at a time), skipping feeds fetched
 * within RECENT or whose sites asked to be left alone. New and corrected items are reported through the `start` callback;
 * the folder shows the stored items meanwhile.
 */
export async function soon(path: string, now = Date.now()) {
  const toFetch = feedsIn(path).filter((f) => !(f.checked && Date.parse(f.checked) + RECENT > now) && !leftAlone(f, now))
  const work = async () => {
    let fetched = NOTHING
    for (let next = toFetch.shift(); next; next = toFetch.shift()) fetched = both(fetched, await refresh(next.id))
    return fetched
  }
  const fetched = (await Promise.all(Array.from({ length: 4 }, work))).reduce(both)
  if (anything(fetched)) notify()
  return fetched
}

/** Forgets items read longer ago than KEEP, keeping only their key so the feed does not bring them back. */
export function forgetOld(now = Date.now()) {
  data()
    .prepare("UPDATE items SET forgotten = 1, html = NULL, text = '', article = NULL WHERE forgotten = 0 AND seen = 1 AND starred = 0 AND coalesce(read_at, date) < ?")
    .run(new Date(now - KEEP).toISOString())
}

/** A feed's icon as { type, data }, or null. */
export function icon(id: string) {
  const row = (data().prepare('SELECT icon, icon_type FROM feeds WHERE id = ?').get(id) as Pick<FeedRow, 'icon' | 'icon_type'> | undefined)
  return row?.icon ? { type: row.icon_type, data: Buffer.from(row.icon) } : null
}

/** The first of `urls` that is an image, fetched as a feed reader under the rules for `own`'s network. */
export async function firstImage(urls: Iterable<string>, own: string) {
  for (const url of urls) {
    const image = await getImage(url, { own, agent: READER }).catch(() => null)
    if (image) return image
  }
  return null
}

/**
 * Looks for a feed's icon: the one the feed names, then those its site's page names, then /favicon.ico; keeps the
 * first that is an image. Finding none is not a failure; the UI shows a generic feed icon.
 */
export async function findIcon(id: string, named?: string | null) {
  const feed = feedOf(id)
  if (!feed) return
  try {
    const site = feed.site_url ?? feed.url
    // The site URL comes from the feed, so only the feed's own host may be inside the user's network.
    const page = feed.site_url ? await getFeed(feed.site_url, { own: feed.url }).catch(() => null) : null
    const image = await firstImage(new Set([...(named ? [named] : []), ...iconLinks(page?.body ?? '', page?.url ?? site)]), feed.url)
    if (image) {
      data().prepare('UPDATE feeds SET icon = ?, icon_type = ?, icon_checked = ? WHERE id = ?').run(image.data, image.type, new Date().toISOString(), id)
      return
    }
  } catch (error) {
    log.warn('feeds: could not look for an icon', { feed: id, error })
  }
  data().prepare('UPDATE feeds SET icon_checked = ? WHERE id = ?').run(new Date().toISOString(), id)
}
