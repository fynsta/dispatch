import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { variants } from '../fold.ts'
import * as log from '../log.ts'
import { dataDir } from '../platform.ts'
import { lazyStore, openStore } from '../store.ts'
import { dueAgain, failed, fetched, rounds, workingAgain, type Kind } from '../syncing.ts'
import { ago, clauses, day } from '../mail/query.ts'
import { writtenIn } from '../mail/languages.ts'
import { feedLinks, iconLinks, isAbout, readable, readArticle, opmlFolders, readFeed, readOpml, textFromHtml, toOpml } from './rss.ts'
import type { Loop } from '../scheduler.ts'
import { t } from '../words.ts'
import { get, getImage, hostOf } from './fetch.ts'

/*
 * Followed feeds and their items, stored in feeds.db in the app data folder. Unlike the mail cache this is the only copy:
 * an item a feed has dropped cannot be fetched again, nor can the user's read and starred state. So the database is
 * included in backups and migrates in place.
 *
 * Feeds are one more message source (see sources.js) with these folders: all feeds (INBOX), Today, Unread, Starred,
 * each folder of feeds (`folder:<name>`) and each feed (by its ID). A feed folder exists only while a feed is in it.
 * An item stays in its feed and in INBOX, read or not, until it is deleted or forgotten.
 */

export const ID = 'feeds'
const FEEDS: Kind = { area: 'feeds', table: 'feeds', one: 'feed', many: 'feeds' }
const VERSION = 13
// Full-text index and the triggers that keep it in sync with `items`. Indexed text is folded (see fold.ts), like the
// search terms, so ß finds ss and ue finds ü, which the tokenizer's accent folding doesn't.
const ITEM_TEXT = `
  CREATE VIRTUAL TABLE item_text USING fts5 (title, author, text, content = 'items', content_rowid = 'uid', tokenize = 'unicode61 remove_diacritics 2');
  CREATE TRIGGER items_added AFTER INSERT ON items BEGIN
    INSERT INTO item_text (rowid, title, author, text) VALUES (new.uid, fold(new.title), fold(new.author), fold(new.text));
  END;
  CREATE TRIGGER items_removed AFTER DELETE ON items BEGIN
    INSERT INTO item_text (item_text, rowid, title, author, text) VALUES ('delete', old.uid, fold(old.title), fold(old.author), fold(old.text));
  END;
  CREATE TRIGGER items_changed AFTER UPDATE OF title, author, text ON items BEGIN
    INSERT INTO item_text (item_text, rowid, title, author, text) VALUES ('delete', old.uid, fold(old.title), fold(old.author), fold(old.text));
    INSERT INTO item_text (rowid, title, author, text) VALUES (new.uid, fold(new.title), fold(new.author), fold(new.text));
  END;`
const SCHEMA = `
  CREATE TABLE feeds (
    id TEXT PRIMARY KEY, url TEXT NOT NULL UNIQUE, title TEXT NOT NULL, site_url TEXT,
    etag TEXT, last_modified TEXT, checked TEXT, failures INTEGER NOT NULL DEFAULT 0, error TEXT, added TEXT NOT NULL,
    -- The site's icon, as an image of a type that only shows (never SVG), and when it was last looked for.
    icon BLOB, icon_type TEXT, icon_checked TEXT,
    -- The name of the folder it is in, as feed readers group feeds, or null.
    folder TEXT,
    -- Not to be fetched again before then, as its site asks: by Retry-After, Cache-Control, Expires or the feed's <ttl>,
    -- which is kept, in milliseconds, for the answers that say the feed has not changed.
    due TEXT, ttl INTEGER,
    -- Its site said it is gone (410): it is fetched only by hand.
    gone INTEGER NOT NULL DEFAULT 0,
    -- Whether its items show the whole article from the pages they link to, where that is more than the feed sends.
    articles INTEGER NOT NULL DEFAULT 1
  );
  -- The folders of feeds, made in the sidebar or brought by OPML; one stays when its last feed leaves it.
  CREATE TABLE folders (name TEXT PRIMARY KEY COLLATE NOCASE);
  CREATE TABLE items (
    -- Unique across the feeds, so that every view finds an item by it.
    uid INTEGER PRIMARY KEY AUTOINCREMENT,
    feed TEXT NOT NULL,
    -- The item's ID in its feed, by which it is known when the feed lists it again.
    key TEXT NOT NULL,
    title TEXT NOT NULL, author TEXT, date TEXT NOT NULL, link TEXT, html TEXT, text TEXT NOT NULL,
    -- For a post about a page elsewhere, as Daring Fireball's linked ones are, that page; \`link\` is the post's own.
    external TEXT,
    seen INTEGER NOT NULL DEFAULT 0, starred INTEGER NOT NULL DEFAULT 0,
    -- When it was read, which a read item is kept a month from.
    read_at TEXT,
    -- Deleted, or never shown: kept only so that the feed does not bring it again.
    forgotten INTEGER NOT NULL DEFAULT 0,
    -- The whole article from the page it links to, fetched as it is first opened, and when that was tried.
    article TEXT, article_checked TEXT,
    -- How many times the feed corrected it, which tells the window that what it kept of the item is old.
    version INTEGER NOT NULL DEFAULT 0,
    UNIQUE (feed, key)
  );
  CREATE INDEX items_by_date ON items (forgotten, date DESC, uid DESC);
  CREATE INDEX items_by_feed ON items (feed, forgotten, date DESC, uid DESC);
  ${ITEM_TEXT}
`
export type Database = import('node:sqlite').DatabaseSync

export type Feed = import('../api/feeds.js').Feed

export type Item = import('./rss.ts').Item

export type FeedRow = { id: string; url: string; title: string; site_url: string | null; etag: string | null; last_modified: string | null; checked: string | null; failures: number; error: string | null; added: string; icon: Uint8Array | null; icon_type: string | null; icon_checked: string | null; folder: string | null; due: string | null; ttl: number | null; gone: number; articles: number }

export type ItemRow = { uid: number; feed: string; key: string; title: string; author: string | null; date: string; link: string | null; html: string | null; text: string; external: string | null; seen: number; starred: number; read_at: string | null; forgotten: number; article: string | null; article_checked: string | null; version: number }

export type ListedRow = ItemRow & { feed_title: string; feed_url: string; feed_articles: number }

export type Where = { sql: string; params: (string | number)[] }

// Migrations from each version to the next, run in order on an older database: [`SQL that makes version 2`, …], or a
// function that gets the database where SQL alone is not enough.
const MIGRATIONS: (string | ((db: Database) => void))[] = [
  // 2: site icons.
  'ALTER TABLE feeds ADD COLUMN icon BLOB; ALTER TABLE feeds ADD COLUMN icon_type TEXT; ALTER TABLE feeds ADD COLUMN icon_checked TEXT;',
  // 3: drop Done in favor of read/unread (done items become read); add whole articles.
  `UPDATE items SET seen = 1 WHERE done = 1;
   DROP INDEX items_by_date; DROP INDEX items_by_feed;
   ALTER TABLE items DROP COLUMN done;
   CREATE INDEX items_by_date ON items (gone, date DESC, uid DESC);
   CREATE INDEX items_by_feed ON items (feed, gone, date DESC, uid DESC);
   ALTER TABLE items ADD COLUMN article TEXT; ALTER TABLE items ADD COLUMN article_checked TEXT;`,
  // 4: drop kept articles that are not the item's (such as the podcasts on a Techmeme page) and restore the feed's text.
  (db) => {
    const forget = db.prepare('UPDATE items SET article = NULL, text = ? WHERE uid = ?')
    for (const row of (db.prepare('SELECT uid, title, html, article FROM items WHERE article IS NOT NULL').all() as (Pick<ItemRow, 'uid' | 'title' | 'html'> & { article: string })[])) {
      const text = textFromHtml(row.html ?? '')
      // The page's title was not stored, so an item whose feed gave only a title is judged by that title.
      if (!isAbout({ title: row.title, text: textFromHtml(row.article) }, { title: row.title, text })) forget.run(text, row.uid)
    }
  },
  // 5: folders of feeds.
  'ALTER TABLE feeds ADD COLUMN folder TEXT;',
  // 6: a folders table, so a folder can exist empty.
  'CREATE TABLE folders (name TEXT PRIMARY KEY COLLATE NOCASE); INSERT OR IGNORE INTO folders SELECT DISTINCT folder FROM feeds WHERE folder IS NOT NULL;',
  // 7: drop kept articles that lack the pictures the feed sent (a page replacing a comic) and restore the feed's text.
  (db) => {
    const forget = db.prepare('UPDATE items SET article = NULL, text = ?, article_checked = NULL WHERE uid = ?')
    for (const row of (db.prepare('SELECT uid, link, html, article FROM items WHERE article IS NOT NULL').all() as (Pick<ItemRow, 'uid' | 'link' | 'html'> & { article: string })[])) {
      if (!showsPictures({ html: row.article }, row)) forget.run(textFromHtml(row.html ?? ''), row.uid)
    }
  },
  // 8: `external`, the page elsewhere a post is about. Clearing etag and last_modified makes each feed be read in full
  // next time, which corrects posts stored with that page as their link or article (see `save`).
  'ALTER TABLE items ADD COLUMN external TEXT; UPDATE feeds SET etag = NULL, last_modified = NULL;',
  // 9: honor sites' fetch hints (due, ttl, gone) and make whole articles a per-feed setting. Items' `gone` column
  // becomes `forgotten`; the rename carries it into the indexes.
  `ALTER TABLE items RENAME COLUMN gone TO forgotten;
   ALTER TABLE feeds ADD COLUMN due TEXT; ALTER TABLE feeds ADD COLUMN ttl INTEGER;
   ALTER TABLE feeds ADD COLUMN gone INTEGER NOT NULL DEFAULT 0; ALTER TABLE feeds ADD COLUMN articles INTEGER NOT NULL DEFAULT 1;`,
  // 10: Substack image addresses had lost their commas, and pages with too little to read (Daring Fireball's linked
  // posts) were stored whole as the article. Re-read every feed in full and refetch those articles when their items open.
  (db) => {
    db.exec('UPDATE feeds SET etag = NULL, last_modified = NULL')
    const forget = db.prepare('UPDATE items SET article = NULL, text = ?, article_checked = NULL WHERE uid = ?')
    for (const row of (db.prepare('SELECT uid, html, article FROM items WHERE article IS NOT NULL').all() as (Pick<ItemRow, 'uid' | 'html'> & { article: string })[])) {
      if (/\ssrcset\s*=/i.test(row.article) || !readable(row.article)) forget.run(textFromHtml(row.html ?? ''), row.uid)
    }
  },
  // 11: `read_at`, from which a read item is kept for a month; items already read count from now.
  (db) => {
    if (!db.prepare('PRAGMA table_info(items)').all().some((c) => c.name === 'read_at')) db.exec('ALTER TABLE items ADD COLUMN read_at TEXT')
    db.exec("UPDATE items SET read_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE seen = 1 AND forgotten = 0")
  },
  // 12: the index holds folded text (ß as ss and the like); rebuild it from the stored items.
  `DROP TRIGGER IF EXISTS items_added; DROP TRIGGER IF EXISTS items_removed; DROP TRIGGER IF EXISTS items_changed; DROP TABLE IF EXISTS item_text;
   ${ITEM_TEXT}
   INSERT INTO item_text (rowid, title, author, text) SELECT uid, fold(title), fold(author), fold(text) FROM items;`,
  // 13: re-read feeds whose stored HTML has a link wrongly inserted into an image srcset after a > in a media query.
  `UPDATE feeds SET etag = NULL, last_modified = NULL WHERE id IN
    (SELECT feed FROM items WHERE html LIKE '%srcset="<a href=%' OR html LIKE '%srcset=''<a href=%');`,
  // 14: how many times a feed corrected an item.
  'ALTER TABLE items ADD COLUMN version INTEGER NOT NULL DEFAULT 0;',
]

// A feed is fetched this often; after each failure the wait doubles, up to LONGEST. A site can ask for longer: the
// feed's cache lifetime (up to KEPT) or, after a 429 or 503, its Retry-After (up to LONGEST).
const EVERY = 15 * 60_000
const KEPT = 60 * 60_000
// Opening a feed refreshes it unless it was fetched within this time.
const RECENT = 2 * 60_000
const LONGEST = 24 * 3600_000
// A new feed's newest UNREAD items are unread; older ones show as read.
const UNREAD = 10
// Feeds imported from OPML leave fewer unread, so a hundred of them do not bury the rest.
const UNREAD_IMPORTED = 3
const ICON_AGAIN = 7 * 24 * 3600_000
// Read items are forgotten after this long, unless starred.
const KEEP = 30 * 24 * 3600_000
const PAGE = 50
const FOUND = 200
const ACCEPT_PAGE = 'text/html, application/xhtml+xml;q=0.9, */*;q=0.1'
// How long opening an item waits for its article before showing the feed's own content.
const ARTICLE_WAIT = 1000
// A fetched article at most this much longer than the feed's text adds nothing; the feed sent the whole article.
const LONGER = 1.2

const store = lazyStore((dir: string = dataDir()) => {
  const migrations = Object.fromEntries(MIGRATIONS.map((change, i) => [i + 2, change]))
  return openStore(join(dir, 'feeds.db'), { version: VERSION, schema: SCHEMA, migrations, fold: true, newer: t('The feeds were saved by a newer Dispatch.') })
})
const { data, inTransaction } = store
/** Opens feeds.db in `dir` (default: the app data folder), creating or migrating it as needed. */
export const { open, close } = store

// --- The feeds followed

/** The followed feeds by title. `icon` is when the icon was saved (it versions the icon), null without one. */
export const list = (): Feed[] =>
  (data()
      .prepare(
        'SELECT id, url, title, site_url AS siteUrl, checked, error, CASE WHEN icon IS NULL THEN NULL ELSE icon_checked END AS icon, folder, articles FROM feeds ORDER BY title COLLATE NOCASE, added',
      )
      .all() as (Omit<Feed, 'articles'> & { articles: number })[]).map((f) => ({ ...f, articles: Boolean(f.articles) }))

const feedOf = (id: string) => (data().prepare('SELECT * FROM feeds WHERE id = ?').get(id) as FeedRow | undefined)

/**
 * Follows the feed at `address`: a feed URL, a web page that links to its feed, or a site with a feed at a usual path.
 * Every item it lists shows, the newest `unread` unread and older ones read. `title` overrides the feed's own title.
 * Returns the feed as `list` does.
 */
export async function subscribe(address: string, { title, unread = UNREAD, folder }: { title?: string; unread?: number; folder?: string | null } = {}) {
  const { feed, page, url } = await unfollowedFeedAt(address)
  const id = randomUUID()
  inTransaction(() => {
    data().prepare('INSERT INTO feeds (id, url, title, site_url, etag, last_modified, checked, added, folder, due, ttl) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      id,
      url,
      title || feed.title,
      feed.siteUrl,
      page.etag,
      page.lastModified,
      new Date().toISOString(),
      new Date().toISOString(),
      keepFolder(folder),
      dueAfter(page.keep, feed.ttl),
      feed.ttl ?? null,
    )
    saveFirst(id, feed.items, unread)
  })
  log.info('feeds: followed', { feed: id, items: feed.items.length })
  await findIcon(id, feed.icon)
  return (list().find((f) => f.id === id) as Feed)
}

/**
 * Follows a feed at another `address`, as `subscribe` finds it, keeping its name, folder and items; the items new to it
 * show as a new feed's do.
 */
export async function changeAddress(id: string, address: string) {
  if (!feedOf(id)) return
  const { feed, page, url } = await unfollowedFeedAt(address, id)
  inTransaction(() => {
    fetched(data(), FEEDS, id, { set: { url, site_url: feed.siteUrl, etag: page.etag ?? null, last_modified: page.lastModified ?? null, gone: 0, due: dueAfter(page.keep, feed.ttl), ttl: feed.ttl ?? null } })
    saveFirst(id, feed.items, UNREAD)
  })
  log.info('feeds: address changed', { feed: id })
  await findIcon(id, feed.icon)
}

/**
 * The first feed `address` leads to, at the requested address or where it moved permanently (a temporary redirect is
 * not its home); refused when a feed other than `except` is followed there already.
 */
async function unfollowedFeedAt(address: string, except: string | null = null) {
  const [{ feed, fetched: page, address: url }] = await feedsAtAddress(address)
  const known = (data().prepare('SELECT title FROM feeds WHERE url = ? AND id IS NOT ?').get(url, except) as Pick<FeedRow, 'title'> | undefined)
  if (known) throw Object.assign(new Error(t('You already follow {name}.', { name: known.title })), { known: true })
  return { feed, page, url }
}

/** Saves a feed's first items: the newest `unread` unread, older ones read. */
function saveFirst(id: string, items: Item[], unread: number) {
  const newest = new Set(byDate(items).slice(0, unread))
  save(id, items, (item) => !newest.has(item))
}

/** When a feed just fetched is due again, as its site asks by `keep` (its cache lifetime) and its feed's `ttl`; null for the usual round. */
function dueAfter(keep: number, ttl: number | null | undefined) {
  const wait = Math.min(Math.max(keep, ttl ?? 0), KEPT)
  return wait > EVERY ? new Date(Date.now() + wait).toISOString() : null
}

/** The followed feeds as OPML, with each folder (empty ones too) as an outline around its feeds. */
export const exportOpml = () => toOpml(list(), new Date(), folderNames())

const folderNames = () => (data().prepare('SELECT name FROM folders').all() as { name: string }[]).map((f) => f.name)

/**
 * Follows the feeds an OPML file lists, four at a time, with its titles and folders; feeds already followed are left alone.
 * Returns { added, known, failed: [{ url, title, error }] }.
 */
export async function importOpml(text: string): Promise<import('../api/feeds.js').Imported> {
  const listed = readOpml(text)
  const folderNamesInFile = opmlFolders(text)
  inTransaction(() => folderNamesInFile.forEach(keepFolder))
  const followed = new Set(list().map((f) => f.url))
  const waiting = listed.filter((f) => !followed.has(f.url))
  const result: import('../api/feeds.js').Imported = { added: 0, known: listed.length - waiting.length, failed: [] }
  const work = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      try {
        await subscribe(next.url, { title: next.title, unread: UNREAD_IMPORTED, folder: next.folder })
        result.added++
      } catch (caught) {
        const error = (caught as Error & { known?: boolean })
        // A feed that moved may already be followed under its new address.
        if (error.known) result.known++
        else result.failed.push({ url: next.url, title: next.title, error: error.message })
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, work))
  log.info('feeds: imported', { added: result.added, known: result.known, failed: result.failed.length })
  return result
}

/** A feed's icon as { type, data }, or null. */
export function icon(id: string) {
  const row = (data().prepare('SELECT icon, icon_type FROM feeds WHERE id = ?').get(id) as Pick<FeedRow, 'icon' | 'icon_type'> | undefined)
  return row?.icon ? { type: row.icon_type, data: Buffer.from(row.icon) } : null
}

/** The icon of the page an item links to, fetched under the same network rules as its feed. */
export async function pageIcon(uid: number | string) {
  const row = itemOf(uid)
  const address = row?.external ?? row?.link
  if (!row || !address) return null
  const own = hostOf(row.feed_url)
  const page = await get(address, { own }).catch(() => null)
  for (const url of iconLinks(page?.body ?? '', page?.url ?? address)) {
    const image = await getImage(url, own).catch(() => null)
    if (image) return image
  }
  return null
}

/**
 * Looks for a feed's icon: the one the feed names, then those its site's page names, then /favicon.ico; keeps the
 * first that is an image. Finding none is not a failure; the UI shows a generic feed icon.
 */
async function findIcon(id: string, named?: string | null) {
  const feed = feedOf(id)
  if (!feed) return
  try {
    const site = feed.site_url ?? feed.url
    // The site URL comes from the feed, so only the feed's own host may be inside the user's network.
    const own = hostOf(feed.url)
    const page = feed.site_url ? await get(feed.site_url, { own }).catch(() => null) : null
    const candidates = [...(named ? [named] : []), ...iconLinks(page?.body ?? '', page?.url ?? site)]
    for (const url of new Set(candidates)) {
      const image = await getImage(url, own).catch(() => null)
      if (!image) continue
      data().prepare('UPDATE feeds SET icon = ?, icon_type = ?, icon_checked = ? WHERE id = ?').run(image.data, image.type, new Date().toISOString(), id)
      return
    }
  } catch (error) {
    log.warn('feeds: could not look for an icon', { feed: id, error })
  }
  data().prepare('UPDATE feeds SET icon_checked = ? WHERE id = ?').run(new Date().toISOString(), id)
}

/** Unfollows a feed and deletes its items, starred or not. */
export function unsubscribe(id: string) {
  inTransaction(() => {
    data().prepare('DELETE FROM items WHERE feed = ?').run(id)
    data().prepare('DELETE FROM feeds WHERE id = ?').run(id)
  })
  log.info('feeds: no longer followed', { feed: id })
}

/** Sets whether a feed's items show the full article from their linked pages. Fetched articles are kept for when it is turned back on. */
export function setArticles(id: string, on: boolean) {
  data().prepare('UPDATE feeds SET articles = ? WHERE id = ?').run(on ? 1 : 0, id)
}

export function rename(id: string, title: string) {
  const name = String(title ?? '').trim()
  if (!name) throw new Error(t('A feed needs a name.'))
  data().prepare('UPDATE feeds SET title = ? WHERE id = ?').run(name, id)
}

/** Puts a feed in the folder `folder`, creating it if needed; an empty name removes the feed from its folder. */
export function moveToFolder(id: string, folder: string | null) {
  inTransaction(() => {
    // An unknown feed must not create a folder.
    if (feedOf(id)) data().prepare('UPDATE feeds SET folder = ? WHERE id = ?').run(keepFolder(folder), id)
  })
}

const folderName = (name: string | null | undefined) => String(name ?? '').replace(/\s+/g, ' ').trim() || null

/** The stored spelling of folder `name`, creating the folder if needed; null for an empty name. */
function keepFolder(name: string | null | undefined) {
  const named = folderName(name)
  if (!named) return null
  data().prepare('INSERT OR IGNORE INTO folders (name) VALUES (?)').run(named)
  return (data().prepare('SELECT name FROM folders WHERE name = ?').get(named) as { name: string }).name
}

/** Creates an empty folder and returns its name. */
export function addFolder(name: string) {
  const named = folderName(name)
  if (!named) throw new Error(t('A folder needs a name.'))
  if (data().prepare('SELECT 1 FROM folders WHERE name = ?').get(named)) throw new Error(t('There is already a folder named {name}.', { name: named }))
  return inTransaction(() => (keepFolder(named) as string))
}

/** Renames a folder along with its feeds; renaming to an existing folder's name merges the two. Returns the new name. */
export function renameFolder(from: string, to: string) {
  const named = folderName(to)
  if (!named) throw new Error(t('A folder needs a name.'))
  return inTransaction(() => {
    const oldName = (data().prepare('SELECT name FROM folders WHERE name = ?').get(from) as { name: string } | undefined)?.name
    if (!oldName) throw new Error(t('There is no folder named {name}.', { name: from }))
    // Only the letter case changed: same folder, new spelling.
    if (oldName.toLowerCase() === named.toLowerCase()) data().prepare('UPDATE folders SET name = ? WHERE name = ?').run(named, oldName)
    else data().prepare('DELETE FROM folders WHERE name = ?').run(oldName)
    const newName = (keepFolder(named) as string)
    data().prepare('UPDATE feeds SET folder = ? WHERE folder = ?').run(newName, oldName)
    return newName
  })
}

/** Deletes a folder; its feeds stay, in no folder. */
export function deleteFolder(name: string) {
  inTransaction(() => {
    // Folder names are case-insensitive, but feeds hold the spelling the folder was created with.
    const kept = (data().prepare('SELECT name FROM folders WHERE name = ?').get(name) as { name: string } | undefined)?.name ?? name
    data().prepare('UPDATE feeds SET folder = NULL WHERE folder = ?').run(kept)
    data().prepare('DELETE FROM folders WHERE name = ?').run(kept)
  })
}

/** The URLs to try for typed text: a bare host is tried with https:// and then http://, which some sites still use. */
function addressesOf(address: string) {
  const text = String(address ?? '').trim().replace(/^feed:(?=https?:\/\/)/i, '').replace(/^feed:(\/\/)?/i, 'https://')
  const bare = !/^[a-z][a-z\d+.-]*:\/\//i.test(text)
  let urls
  try {
    urls = bare ? [new URL(`https://${text}`), new URL(`http://${text}`)] : [new URL(text)]
  } catch {
    throw new Error(t('That is not a web address.'))
  }
  if (urls.some((url) => url.protocol !== 'http:' && url.protocol !== 'https:')) throw new Error(t('Feeds come from http and https addresses only.'))
  if (bare && !urls[0].hostname.includes('.') && urls[0].hostname !== 'localhost') throw new Error(t('That is not a web address.'))
  return urls.map((url) => url.href)
}

/** The feed at `url`, else the feeds the page there links to, then those at common paths, each once. */
async function feedsAt(url: string) {
  const page = await get(url)
  const feed = readFeed(page.body, page.url)
  if (feed) return [{ feed, fetched: page, address: page.moved ?? url }]
  const named = feedLinks(page.body, page.url).map((f) => f.url)
  const usual = ['/feed', '/rss', '/feed.xml', '/rss.xml', '/atom.xml', '/index.xml'].map((path) => new URL(path, page.url).href)
  const tried = await Promise.all(
    [...named, ...usual.filter((u) => !named.includes(u))].map(async (candidate) => {
      const fetched = await get(candidate, { own: hostOf(url) }).catch(() => null)
      const found = fetched && readFeed(fetched.body, fetched.url)
      return found ? { feed: found, fetched, address: fetched.moved ?? candidate } : null
    }),
  )
  // A usual path often redirects to a feed the page names, or to another usual path.
  const feeds = tried.filter((found) => found !== null).filter((found, i, all) => all.findIndex((other) => other.fetched.url === found.fetched.url) === i)
  if (!feeds.length) throw new Error(t('There is no feed at {host}.', { host: hostOf(url) }))
  return feeds
}

/** The feeds at the first of `address`'s URLs that has any, as `feedsAt` finds them; the first address's failure if none has. */
async function feedsAtAddress(address: string) {
  let failure
  for (const url of addressesOf(address)) {
    const found = await feedsAt(url).catch((error) => ((failure ??= error), null))
    if (found) return found
  }
  throw failure
}

/** The feeds `address` offers, as `subscribe` would look for them, each with whether it is followed already. */
export async function discover(address: string): Promise<import('../api/feeds.js').Offered[]> {
  const followed = new Set(list().map((feed) => feed.url))
  return (await feedsAtAddress(address)).map(({ feed, address: url }) => ({ url, title: feed.title, following: followed.has(url) }))
}

/**
 * Saves the listed items not yet stored, those `read` as read now. An already stored item takes the feed's current
 * content (a corrected post) but keeps its date, position and read state. Returns how many new items are unread
 * (`shown`) and how many stored ones changed (`edited`).
 */
function save(feedId: string, items: import('./rss.ts').Item[], read: (item: import('./rss.ts').Item) => boolean = () => false) {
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
  try {
    const got = await get(feed.url, { etag: feed.etag, lastModified: feed.last_modified })
    const read = got.unchanged ? null : readFeed(got.body, got.url)
    if (!got.unchanged && !read) throw new Error(t('{host} no longer sends a feed.', { host: hostOf(feed.url) }))
    const saved = read ? inTransaction(() => save(id, read.items)) : NOTHING
    const ttl = read ? (read.ttl ?? null) : feed.ttl
    fetched(data(), FEEDS, id, { set: { etag: got.etag ?? null, last_modified: got.lastModified ?? null, gone: 0, due: dueAfter(got.keep, ttl), ttl }, orKept: { site_url: read?.siteUrl ?? null } })
    // A permanently moved feed is followed at its new address, unless that address is already followed.
    if (got.moved && !data().prepare('SELECT 1 FROM feeds WHERE url = ?').get(got.moved)) {
      data().prepare('UPDATE feeds SET url = ? WHERE id = ?').run(got.moved, id)
      log.info('feeds: moved', { feed: id })
    }
    workingAgain(FEEDS, id)
    if (anything(saved)) log.info('feeds: items', { feed: id, new: saved.shown, edited: saved.edited })
    if (!feed.icon_checked || Date.parse(feed.icon_checked) + ICON_AGAIN <= Date.now()) await findIcon(id, read?.icon)
    return saved
  } catch (caught) {
    const error = (caught as import('./fetch.ts').Failure)
    const gone = error.status === 410
    const message = gone ? t('{host} says the feed is gone. Fetch it by hand to try again.', { host: hostOf(feed.url) }) : error.message
    const dueAt = error.wait ? new Date(Date.now() + Math.min(error.wait, LONGEST)).toISOString() : null
    failed(data(), FEEDS, id, { message, error, set: { gone: gone ? 1 : 0, due: dueAt } })
    return NOTHING
  }
}

/** Whether the site asked for the feed to be left alone: it is gone, or its `due` time is still ahead. */
const waiting = (feed: Pick<FeedRow, 'gone' | 'due'>, now = Date.now()) => Boolean(feed.gone) || Boolean(feed.due && Date.parse(feed.due) > now)

let timer: Loop | null = null
let notify: () => void = (): void => {}

/** Fetches each feed when it is due, one at a time, and calls `onChange` when any brought new items or corrected some. */
export function start(onChange: () => void) {
  if (timer?.running) return
  notify = onChange
  timer = rounds('feeds', async () => {
    forgetOld()
    const due = (data().prepare('SELECT id, checked, failures, due, gone FROM feeds').all() as Pick<FeedRow, 'id' | 'checked' | 'failures' | 'due' | 'gone'>[]).filter((feed) => !waiting(feed) && dueAgain(feed, EVERY, LONGEST))
    if (anything(await refreshEach(due.map((feed) => feed.id)))) onChange()
  }, { firstAfter: 5_000 })
}

export function stop() {
  timer?.stop()
  timer = null
  notify = () => {}
}

/**
 * Refreshes the feeds a folder shows when it is opened (one feed or several, four at a time), skipping feeds fetched
 * within RECENT or whose sites asked to be left alone. New and corrected items are reported through the `start` callback;
 * the folder shows the stored items meanwhile.
 */
export async function soon(path: string, now = Date.now()) {
  const toFetch = (data().prepare('SELECT id, checked, folder, due, gone FROM feeds').all() as Pick<FeedRow, 'id' | 'checked' | 'folder' | 'due' | 'gone'>[]).filter((f) => (ALL.includes(path) || f.id === path || (f.folder && FOLDER + f.folder === path)) && !(f.checked && Date.parse(f.checked) + RECENT > now) && !waiting(f, now))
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

// --- The feeds as a source of messages (see sources.js)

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

// Paths of the folders that span every feed, and the prefix of a feed folder's path.
const ALL = ['INBOX', 'today', 'unread', 'starred']
const FOLDER = 'folder:'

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

function term({ key, value, raw }: import('../mail/query.ts').Token, now: Date): Where | null {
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
    fetching = !(await (whole ? fetched : Promise.race([fetched, new Promise((resolve) => setTimeout(resolve, ARTICLE_WAIT, false))])))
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

/** Whether the article contains every image the feed sent for the item; a comic is its picture, so a page without it is not the comic. */
function showsPictures(article: { html: string }, row: Pick<ItemRow, 'link' | 'html'>) {
  const absolute = (src: string) => {
    try {
      // With a null link, URL throws for a relative src and the src is kept as is.
      return new URL(src, (row.link as string)).href
    } catch {
      return src
    }
  }
  const sent = [...(row.html ?? '').matchAll(/<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) => absolute(m[1] ?? m[2]))
  return sent.every((src) => article.html.includes(src))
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
        const page = await get((row.link as string), { accept: ACCEPT_PAGE, own: hostOf(row.feed_url) })
        const article = readArticle(page.body, page.url)
        // An article from a page that is not the item's own is something else; keep the feed's content.
        const more = article && article.text.length > row.text.length * LONGER && isAbout(article, row) && showsPictures(article, row)
        const now = new Date().toISOString()
        if (more) data().prepare('UPDATE items SET article = ?, text = ?, article_checked = ? WHERE uid = ?').run(article.html, article.text, now, row.uid)
        else data().prepare('UPDATE items SET article_checked = ? WHERE uid = ?').run(now, row.uid)
      } catch (caught) {
        const error = (caught as import('./fetch.ts').Failure)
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
export function move(path: string, items: { uid: number; messageId?: string | null }[], to: import('../mail/outbox.ts').To): import('../api/mail.js').Moved {
  if (to.role !== 'trash') throw new Error(t('Feed items can only be marked read or deleted.'))
  const update = data().prepare('UPDATE items SET forgotten = 1 WHERE uid = ?')
  inTransaction(() => items.forEach((item) => update.run(Number(item.uid))))
  return { accountId: ID, from: 'trash', to: path, messages: items.map((item) => ({ was: item.uid, uid: item.uid, messageId: item.messageId ?? null })) }
}

/** Undoes `move`. */
export function restore({ messages }: import('../api/mail.js').Moved) {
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
