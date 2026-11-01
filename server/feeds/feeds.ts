import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { variants } from '../fold.ts'
import * as log from '../log.ts'
import { dataDir } from '../platform.ts'
import { during } from '../stalls.ts'
import { openStore } from '../store.ts'
import { ago, clauses, day } from '../mail/query.ts'
import { feedLinks, iconLinks, isAbout, readable, readArticle, opmlFolders, readFeed, readOpml, textFromHtml, toOpml } from './rss.ts'
import * as scheduler from '../scheduler.ts'
import { t } from '../words.ts'
import { get, getImage, hostOf } from './fetch.ts'

/*
 * The feeds followed, and what they brought, in feeds.db in the app data folder. Unlike the copy of mail in cache.js this is
 * the only copy there is: an item a feed has dropped cannot be fetched again, nor can what the user did with it. So the
 * database is kept in backups, and a new version of it changes the tables it has rather than starting again.
 *
 * To the rest of Dispatch the feeds are one more source of messages (see sources.js), with folders of their own:
 * all feeds (INBOX), Unread, Starred, each folder of feeds (`folder:` and its name), and each feed (by its ID). A folder is
 * only a name the feeds in it share: it is there while a feed is in it. An item stays in its feed and in INBOX, read or not, until
 * it is deleted or forgotten.
 */

export const ID = 'feeds'
const VERSION = 13
// The full-text index and the triggers that keep it in step with `items`. What goes in is folded (see fold.js), as what is
// looked for is, so ß finds ss and ue finds ü, which the tokenizer's own folding of accents doesn't.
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

export type ItemRow = { uid: number; feed: string; key: string; title: string; author: string | null; date: string; link: string | null; html: string | null; text: string; external: string | null; seen: number; starred: number; read_at: string | null; forgotten: number; article: string | null; article_checked: string | null }

export type ListedRow = ItemRow & { feed_title: string; feed_url: string; feed_articles: number }

export type Where = { sql: string; params: (string | number)[] }

// The changes from each version to the next, run in order on a database of an older one: [`SQL that makes version 2`, …],
// or a function given the database where SQL alone cannot say it.
const MIGRATIONS: (string | ((db: Database) => void))[] = [
  // 2: the sites' icons.
  'ALTER TABLE feeds ADD COLUMN icon BLOB; ALTER TABLE feeds ADD COLUMN icon_type TEXT; ALTER TABLE feeds ADD COLUMN icon_checked TEXT;',
  // 3: no Done, only read and unread, so what was done is read and back in its feed; and the whole articles.
  `UPDATE items SET seen = 1 WHERE done = 1;
   DROP INDEX items_by_date; DROP INDEX items_by_feed;
   ALTER TABLE items DROP COLUMN done;
   CREATE INDEX items_by_date ON items (gone, date DESC, uid DESC);
   CREATE INDEX items_by_feed ON items (feed, gone, date DESC, uid DESC);
   ALTER TABLE items ADD COLUMN article TEXT; ALTER TABLE items ADD COLUMN article_checked TEXT;`,
  // 4: an article kept that is not the item's, such as the podcasts on a Techmeme page, goes, and the item says what the feed sent.
  (db) => {
    const forget = db.prepare('UPDATE items SET article = NULL, text = ? WHERE uid = ?')
    for (const row of (db.prepare('SELECT uid, title, html, article FROM items WHERE article IS NOT NULL').all() as (Pick<ItemRow, 'uid' | 'title' | 'html'> & { article: string })[])) {
      const text = textFromHtml(row.html ?? '')
      // The page's title is not kept; an item the feed gave only a title is left as it is.
      if (!isAbout({ title: row.title, text: textFromHtml(row.article) }, { title: row.title, text })) forget.run(text, row.uid)
    }
  },
  // 5: folders of feeds.
  'ALTER TABLE feeds ADD COLUMN folder TEXT;',
  // 6: folders of their own, so that one can be made empty and stays so.
  'CREATE TABLE folders (name TEXT PRIMARY KEY COLLATE NOCASE); INSERT OR IGNORE INTO folders SELECT DISTINCT folder FROM feeds WHERE folder IS NOT NULL;',
  // 7: an article kept that lacks the pictures the feed sent, as a page in place of a comic, goes, and the item says what the feed sent.
  (db) => {
    const forget = db.prepare('UPDATE items SET article = NULL, text = ?, article_checked = NULL WHERE uid = ?')
    for (const row of (db.prepare('SELECT uid, link, html, article FROM items WHERE article IS NOT NULL').all() as (Pick<ItemRow, 'uid' | 'link' | 'html'> & { article: string })[])) {
      if (!showsPictures({ html: row.article }, row)) forget.run(textFromHtml(row.html ?? ''), row.uid)
    }
  },
  // 8: the page elsewhere a post is about. Each feed is read whole the next time, so that the posts kept with that
  // page as their own link, and its article in place of what they say, are put right (see `save`).
  'ALTER TABLE items ADD COLUMN external TEXT; UPDATE feeds SET etag = NULL, last_modified = NULL;',
  // 9: fetching as sites ask, and whole articles feed by feed. A feed's site may say it is gone, and an item that was is
  // forgotten, which renaming the column carries into its indexes.
  `ALTER TABLE items RENAME COLUMN gone TO forgotten;
   ALTER TABLE feeds ADD COLUMN due TEXT; ALTER TABLE feeds ADD COLUMN ttl INTEGER;
   ALTER TABLE feeds ADD COLUMN gone INTEGER NOT NULL DEFAULT 0; ALTER TABLE feeds ADD COLUMN articles INTEGER NOT NULL DEFAULT 1;`,
  // 10: Substack's pictures were kept without the commas in their addresses, and a page with too little to read, as
  // Daring Fireball's linked posts are, whole as the article. Each feed is read whole the next time, and those articles
  // are fetched again as their items open.
  (db) => {
    db.exec('UPDATE feeds SET etag = NULL, last_modified = NULL')
    const forget = db.prepare('UPDATE items SET article = NULL, text = ?, article_checked = NULL WHERE uid = ?')
    for (const row of (db.prepare('SELECT uid, html, article FROM items WHERE article IS NOT NULL').all() as (Pick<ItemRow, 'uid' | 'html'> & { article: string })[])) {
      if (/\ssrcset\s*=/i.test(row.article) || !readable(row.article)) forget.run(textFromHtml(row.html ?? ''), row.uid)
    }
  },
  // 11: when an item was read, which a read item is kept a month from; those read already, from now.
  (db) => {
    if (!db.prepare('PRAGMA table_info(items)').all().some((c) => c.name === 'read_at')) db.exec('ALTER TABLE items ADD COLUMN read_at TEXT')
    db.exec("UPDATE items SET read_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE seen = 1 AND forgotten = 0")
  },
  // 12: the index holds folded text, ß as ss and the like: made again from the items kept.
  `DROP TRIGGER IF EXISTS items_added; DROP TRIGGER IF EXISTS items_removed; DROP TRIGGER IF EXISTS items_changed; DROP TABLE IF EXISTS item_text;
   ${ITEM_TEXT}
   INSERT INTO item_text (rowid, title, author, text) SELECT uid, fold(title), fold(author), fold(text) FROM items;`,
  // 13: read feeds again where a link was inserted into an image source after a > in its media query.
  `UPDATE feeds SET etag = NULL, last_modified = NULL WHERE id IN
    (SELECT feed FROM items WHERE html LIKE '%srcset="<a href=%' OR html LIKE '%srcset=''<a href=%');`,
]

// A feed is fetched this often, and after failing it waits twice as long each time, up to a day. A site may ask for longer:
// as long as it says the feed may be kept, up to KEPT, and as long as it asks after answering 429 or 503, up to a day.
const EVERY = 15 * 60_000
const KEPT = 60 * 60_000
// Opening a feed fetches it, unless it was fetched this recently: the list, open, loads again every minute.
const RECENT = 2 * 60_000
const LONGEST = 24 * 3600_000
// A new feed shows this many of its newest items; the older ones it lists are only remembered, so they never come.
const FIRST = 10
// Feeds brought in from another reader's OPML show fewer, so that a hundred of them do not bury the rest.
const FIRST_IMPORTED = 3
// An icon is looked for again after a week.
const ICON_AGAIN = 7 * 24 * 3600_000
// Read items go after this long, unless they are starred.
const KEEP = 30 * 24 * 3600_000
const PAGE = 50
const FOUND = 200
const ACCEPT_PAGE = 'text/html, application/xhtml+xml;q=0.9, */*;q=0.1'
// How long opening an item waits for its article before it shows what the feed sent.
const ARTICLE_WAIT = 1000
// An article no longer than what the feed sent, or not much longer, adds nothing: the feed sent it whole.
const LONGER = 1.2

let db: Database | null = null

/**
 * Opens feeds.db, in `dir` or the app data folder, making it the first time and bringing an older one up to date.
 */
export function open(dir = dataDir()): Database {
  if (db) return db
  const migrations = Object.fromEntries(MIGRATIONS.map((change, i) => [i + 2, change]))
  db = (openStore(join(dir, 'feeds.db'), { version: VERSION, schema: SCHEMA, migrations, fold: true, newer: t('The feeds were saved by a newer Dispatch.') }) as Database)
  return db
}

export function close() {
  db?.close()
  db = null
}

const data = () => db ?? open()

function inTransaction<T>(work: () => T) {
  const db = data()
  db.exec('BEGIN')
  try {
    const result = work()
    db.exec('COMMIT')
    return result
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

// --- The feeds followed

/**
 * The feeds followed, by title: { id, url, title, siteUrl, checked, error, icon, folder, articles }; `icon` is when the site's
 * icon was saved, which names that version of it, or null without one; `folder` the name of the folder it is in, or null;
 * `articles` whether its items show the whole article from their pages.
 */
export const list = (): Feed[] =>
  (data()
      .prepare(
        'SELECT id, url, title, site_url AS siteUrl, checked, error, CASE WHEN icon IS NULL THEN NULL ELSE icon_checked END AS icon, folder, articles FROM feeds ORDER BY title COLLATE NOCASE, added',
      )
      .all() as (Omit<Feed, 'articles'> & { articles: number })[]).map((f) => ({ ...f, articles: Boolean(f.articles) }))

const feedOf = (id: string) => (data().prepare('SELECT * FROM feeds WHERE id = ?').get(id) as FeedRow | undefined)

/**
 * Follows the feed at `address`: a feed's own address, or a web page that names its feed, or a site with one at a usual place.
 * Its newest items show at once, `first` of them; the ones before are remembered, so they never come. `title` names it in
 * place of the name it gives itself. Returns the feed as `list` shows it.
 */
export async function subscribe(address: string, { title, first = FIRST, folder }: { title?: string; first?: number; folder?: string | null } = {}) {
  const urls = addressesOf(address)
  // Of the addresses tried, the first one's failure says what went wrong.
  let found
  let failure
  for (const url of urls) {
    found = await findFeed(url).catch((error) => ((failure ??= error), null))
    if (found) break
  }
  if (!found) throw failure
  // Followed where it was asked for, or where it moved for good; a redirect for now is not where it lives.
  const { feed, fetched, address: url } = found
  const known = (data().prepare('SELECT title FROM feeds WHERE url = ?').get(url) as Pick<FeedRow, 'title'> | undefined)
  if (known) throw Object.assign(new Error(t('You already follow {name}.', { name: known.title })), { known: true })
  const id = randomUUID()
  const wait = Math.min(Math.max(fetched.keep, feed.ttl ?? 0), KEPT)
  inTransaction(() => {
    data().prepare('INSERT INTO feeds (id, url, title, site_url, etag, last_modified, checked, added, folder, due, ttl) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      id,
      url,
      title || feed.title,
      feed.siteUrl,
      fetched.etag,
      fetched.lastModified,
      new Date().toISOString(),
      new Date().toISOString(),
      keepFolder(folder),
      wait > EVERY ? new Date(Date.now() + wait).toISOString() : null,
      feed.ttl ?? null,
    )
    const newest = new Set(byDate(feed.items).slice(0, first))
    save(id, feed.items, (item) => !newest.has(item))
  })
  log.info('feeds: followed', { feed: id, items: feed.items.length })
  await findIcon(id, feed.icon)
  return (list().find((f) => f.id === id) as Feed)
}

/** The feeds followed, as OPML, which other feed readers import, each folder an outline around its feeds, empty ones too. */
export const exportOpml = () => toOpml(list(), new Date(), folderNames())

const folderNames = () => (data().prepare('SELECT name FROM folders').all() as { name: string }[]).map((f) => f.name)

/**
 * Follows the feeds an OPML file lists, a few at a time, by the names it gives them and in the folders it puts them in;
 * those followed already stay as they are.
 * Returns { added, known, failed: [{ url, title, error }] }.
 */
export async function importOpml(text: string): Promise<import('../api/feeds.js').Imported> {
  const listed = readOpml(text)
  // Its folders come as they are, empty ones too.
  const named = opmlFolders(text)
  inTransaction(() => named.forEach(keepFolder))
  const followed = new Set(list().map((f) => f.url))
  const waiting = listed.filter((f) => !followed.has(f.url))
  const result: import('../api/feeds.js').Imported = { added: 0, known: listed.length - waiting.length, failed: [] }
  const work = async () => {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      try {
        await subscribe(next.url, { title: next.title, first: FIRST_IMPORTED, folder: next.folder })
        result.added++
      } catch (caught) {
        const error = (caught as Error & { known?: boolean })
        // A feed that moved may turn out to be one followed under its new address.
        if (error.known) result.known++
        else result.failed.push({ url: next.url, title: next.title, error: error.message })
      }
    }
  }
  await Promise.all(Array.from({ length: 4 }, work))
  log.info('feeds: imported', { added: result.added, known: result.known, failed: result.failed.length })
  return result
}

/** A feed's site's icon, as { type, data }, or null. */
export function icon(id: string) {
  const row = (data().prepare('SELECT icon, icon_type FROM feeds WHERE id = ?').get(id) as Pick<FeedRow, 'icon' | 'icon_type'> | undefined)
  return row?.icon ? { type: row.icon_type, data: Buffer.from(row.icon) } : null
}

/** The icon of the page an item links to, subject to the same network rules as its feed. */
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
 * Looks for a feed's icon: the one the feed names, else the ones its site's page names, else /favicon.ico; and keeps the
 * first that is an image. Not finding one is no failure: the feed shows the feeds' own icon.
 */
async function findIcon(id: string, named?: string | null) {
  const feed = feedOf(id)
  if (!feed) return
  try {
    const site = feed.site_url ?? feed.url
    // The site is what the feed says it is, so only the feed's own host is let inside the user's network.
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

/** Stops following a feed, and forgets what it brought, starred or not. */
export function unsubscribe(id: string) {
  inTransaction(() => {
    data().prepare('DELETE FROM items WHERE feed = ?').run(id)
    data().prepare('DELETE FROM feeds WHERE id = ?').run(id)
  })
  log.info('feeds: no longer followed', { feed: id })
}

/**
 * Whether a feed's items show the whole article from the pages they link to, where that is more than the feed sends, or
 * only what the feed sends. An article fetched before stays, to show again when it is turned back on.
 */
export function setArticles(id: string, on: boolean) {
  data().prepare('UPDATE feeds SET articles = ? WHERE id = ?').run(on ? 1 : 0, id)
}

export function rename(id: string, title: string) {
  const name = String(title ?? '').trim()
  if (!name) throw new Error(t('A feed needs a name.'))
  data().prepare('UPDATE feeds SET title = ? WHERE id = ?').run(name, id)
}

/** Puts a feed in the folder named `folder`, made if there is none, or in none when it is empty. */
export function moveToFolder(id: string, folder: string | null) {
  inTransaction(() => {
    // A feed that is not there makes no folder.
    if (feedOf(id)) data().prepare('UPDATE feeds SET folder = ? WHERE id = ?').run(keepFolder(folder), id)
  })
}

const folderName = (name: string | null | undefined) => String(name ?? '').replace(/\s+/g, ' ').trim() || null

/** The folder named `name` as it is kept, made if there is none yet, or null for no folder. */
function keepFolder(name: string | null | undefined) {
  const named = folderName(name)
  if (!named) return null
  data().prepare('INSERT OR IGNORE INTO folders (name) VALUES (?)').run(named)
  return (data().prepare('SELECT name FROM folders WHERE name = ?').get(named) as { name: string }).name
}

/** Makes an empty folder of feeds. Returns its name. */
export function addFolder(name: string) {
  const named = folderName(name)
  if (!named) throw new Error(t('A folder needs a name.'))
  if (data().prepare('SELECT 1 FROM folders WHERE name = ?').get(named)) throw new Error(t('There is already a folder named {name}.', { name: named }))
  return inTransaction(() => (keepFolder(named) as string))
}

/** Renames a folder of feeds, its feeds going with it; to the name of another, the two become one. Returns the new name. */
export function renameFolder(from: string, to: string) {
  const named = folderName(to)
  if (!named) throw new Error(t('A folder needs a name.'))
  return inTransaction(() => {
    const was = (data().prepare('SELECT name FROM folders WHERE name = ?').get(from) as { name: string } | undefined)?.name
    if (!was) throw new Error(t('There is no folder named {name}.', { name: from }))
    // Only another letter's case changed: the same folder, by the new spelling.
    if (was.toLowerCase() === named.toLowerCase()) data().prepare('UPDATE folders SET name = ? WHERE name = ?').run(named, was)
    else data().prepare('DELETE FROM folders WHERE name = ?').run(was)
    const now = (keepFolder(named) as string)
    data().prepare('UPDATE feeds SET folder = ? WHERE folder = ?').run(now, was)
    return now
  })
}

/** Deletes a folder of feeds; its feeds stay, in no folder. */
export function deleteFolder(name: string) {
  inTransaction(() => {
    // Folders are named without regard to case, as they are kept: its feeds hold the name it was made with.
    const kept = (data().prepare('SELECT name FROM folders WHERE name = ?').get(name) as { name: string } | undefined)?.name ?? name
    data().prepare('UPDATE feeds SET folder = NULL WHERE folder = ?').run(kept)
    data().prepare('DELETE FROM folders WHERE name = ?').run(kept)
  })
}

/** A web page, or a feed: what was typed; where it says no scheme, with https:// and then http://, which some sites still are. */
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

/** The feed at `url`, or the one a page there names, or else one at a place sites often keep it. */
async function findFeed(url: string) {
  const page = await get(url)
  const feed = readFeed(page.body, page.url)
  if (feed) return { feed, fetched: page, address: page.moved ?? url }
  const named = feedLinks(page.body, page.url).map((f) => f.url)
  const usual = ['/feed', '/rss', '/feed.xml', '/rss.xml', '/atom.xml', '/index.xml'].map((path) => new URL(path, page.url).href)
  for (const candidate of [...named, ...usual.filter((u) => !named.includes(u))]) {
    const fetched = await get(candidate, { own: hostOf(url) }).catch(() => null)
    const found = fetched && readFeed(fetched.body, fetched.url)
    if (found) return { feed: found, fetched, address: fetched.moved ?? candidate }
  }
  throw new Error(t('There is no feed at {host}.', { host: hostOf(url) }))
}

/**
 * Saves the items a feed listed that are not yet kept; `hidden` ones only as known. One kept before takes what the feed
 * says of it now, as a post corrected, staying where it is in the list and read or not as it was. Returns how many new ones show.
 */
function save(feedId: string, items: import('./rss.ts').Item[], hidden: (item: import('./rss.ts').Item) => boolean = () => false) {
  const db = data()
  const insert = db.prepare(
    `INSERT INTO items (feed, key, title, author, date, link, external, html, text, seen, forgotten) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (feed, key) DO NOTHING`,
  )
  // The article fetched from its page stays while the page does; one that links elsewhere now, as a post about a page
  // elsewhere kept before that page was told from its own, has its article looked for again there.
  const change = db.prepare(
    `UPDATE items SET title = :title, author = :author, html = :html, link = :link, external = :external,
       article = CASE WHEN link IS :link THEN article END,
       article_checked = CASE WHEN link IS :link THEN article_checked END,
       text = CASE WHEN link IS :link AND article IS NOT NULL THEN text ELSE :text END
     WHERE feed = :feed AND key = :key AND forgotten = 0
       AND (title IS NOT :title OR author IS NOT :author OR html IS NOT :html OR link IS NOT :link OR external IS NOT :external)`,
  )
  const now = Date.now()
  let shown = 0
  // Items that share an ID (see rss.js `distinct`): the one kept by the ID itself is the one with its link, whatever place
  // it has now; another is known by its link's key.
  const kept = db.prepare('SELECT link FROM items WHERE feed = ? AND key = ?')
  const keyOf = (item: Item) => {
    if (!item.plain || !item.link) return item.key
    // `distinct` gives an item `alt` with `plain`.
    const alt = (item.alt as string)
    if (kept.get(feedId, alt)) return alt
    const had = (kept.get(feedId, item.plain) as Pick<ItemRow, 'link'> | undefined)
    if (!had) return item.key
    return had.link === (item.link ?? null) ? item.plain : alt
  }
  // Oldest first, so that items of the same time are numbered, and listed, in the order the feed has them.
  byDate(items).reverse().forEach((listed, i) => {
    const item = { ...listed, key: keyOf(listed) }
    const hide = hidden(listed)
    const date = item.date ?? new Date(now + i).toISOString()
    const external = item.external ?? null
    const { changes } = insert.run(feedId, item.key, item.title, item.author, date, item.link, external, hide ? null : item.html, hide ? '' : item.text, hide ? 1 : 0, hide ? 1 : 0)
    if (changes && !hide) shown++
    else if (!changes) change.run({ title: item.title, author: item.author, html: item.html, link: item.link, external, text: item.text, feed: feedId, key: item.key })
  })
  return shown
}

/** Newest first; items without a date keep their place in the feed, which lists the newest first. */
const byDate = (items: Item[]) => items.map((item, i) => ({ item, i })).sort((a, b) => (b.item.date && a.item.date ? b.item.date.localeCompare(a.item.date) : 0) || a.i - b.i).map((x) => x.item)

// Feeds being fetched, by ID, so that a feed asked for again while it is fetched waits for that fetch.
const refreshing: Map<string, Promise<number>> = new Map()

/** Fetches a feed again and saves what is new in it; returns how many new items show. */
export function refresh(id: string) {
  if (!refreshing.has(id)) refreshing.set(id, fetchFeed(id).finally(() => refreshing.delete(id)))
  return (refreshing.get(id) as Promise<number>)
}

async function fetchFeed(id: string) {
  const feed = feedOf(id)
  if (!feed) return 0
  const key = `feeds ${id}`
  try {
    const fetched = await get(feed.url, { etag: feed.etag, lastModified: feed.last_modified })
    const read = fetched.unchanged ? null : readFeed(fetched.body, fetched.url)
    if (!fetched.unchanged && !read) throw new Error(t('{host} no longer sends a feed.', { host: hostOf(feed.url) }))
    const shown = read ? inTransaction(() => save(id, read.items)) : 0
    const ttl = read ? (read.ttl ?? null) : feed.ttl
    const wait = Math.min(Math.max(fetched.keep, ttl ?? 0), KEPT)
    const now = Date.now()
    data()
      .prepare(
        'UPDATE feeds SET etag = ?, last_modified = ?, checked = ?, failures = 0, error = NULL, gone = 0, due = ?, ttl = ?, site_url = coalesce(?, site_url) WHERE id = ?',
      )
      .run(fetched.etag ?? null, fetched.lastModified ?? null, new Date(now).toISOString(), wait > EVERY ? new Date(now + wait).toISOString() : null, ttl, read?.siteUrl ?? null, id)
    // A feed moved for good is followed where it is now, unless that is a feed followed already.
    if (fetched.moved && !data().prepare('SELECT 1 FROM feeds WHERE url = ?').get(fetched.moved)) {
      data().prepare('UPDATE feeds SET url = ? WHERE id = ?').run(fetched.moved, id)
      log.info('feeds: moved', { feed: id })
    }
    if (log.recovered(key)) log.info('feeds: working again', { feed: id })
    if (shown) log.info('feeds: new items', { feed: id, count: shown })
    if (!feed.icon_checked || Date.parse(feed.icon_checked) + ICON_AGAIN <= Date.now()) await findIcon(id, read?.icon)
    return shown
  } catch (caught) {
    const error = (caught as import('./fetch.ts').Failure)
    const gone = error.status === 410
    const message = gone ? t('{host} says the feed is gone. Fetch it by hand to try again.', { host: hostOf(feed.url) }) : error.message
    const due = error.wait ? new Date(Date.now() + Math.min(error.wait, LONGEST)).toISOString() : null
    data()
      .prepare('UPDATE feeds SET checked = ?, failures = failures + 1, error = ?, gone = ?, due = ? WHERE id = ?')
      .run(new Date().toISOString(), message, gone ? 1 : 0, due, id)
    log.failing(key, 'feeds: could not fetch', { feed: id, error })
    return 0
  }
}

/** Whether a feed waits as its site asked: gone, or not to be fetched before its `due`. */
const waiting = (feed: Pick<FeedRow, 'gone' | 'due'>, now = Date.now()) => Boolean(feed.gone) || Boolean(feed.due && Date.parse(feed.due) > now)

let timer: ReturnType<typeof scheduler.every> | null = null
let told: () => void = (): void => {}

/** Fetches each feed when it is due, one at a time, and calls `onNew` when any brought something. */
export function start(onNew: () => void) {
  if (timer?.running) return
  told = onNew
  let busy = false
  const round = async () => {
    if (busy) return
    busy = true
    try {
      forgetOld()
      let shown = 0
      for (const feed of (data().prepare('SELECT id, checked, failures, due, gone FROM feeds').all() as Pick<FeedRow, 'id' | 'checked' | 'failures' | 'due' | 'gone'>[])) {
        const wait = Math.min(EVERY * 2 ** feed.failures, LONGEST)
        if (!waiting(feed) && (!feed.checked || Date.parse(feed.checked) + wait <= Date.now())) shown += await refresh(feed.id)
      }
      if (shown) onNew()
    } catch (error) {
      log.warn('feeds: could not check', { error })
    } finally {
      busy = false
    }
  }
  const marked = () => during('feeds', round)
  timer = scheduler.every(60_000, marked)
  setTimeout(marked, 5_000).unref?.()
}

export function stop() {
  timer?.stop()
  timer = null
  told = () => {}
}

/**
 * Fetches the feeds a folder shows as it is opened, as mail syncs a folder then, unless they were fetched in the last
 * two minutes or their sites asked to be left longer: one feed, or all of them, a few at a time. What they bring is told
 * as `start` tells it; the folder shows what is kept meanwhile. Resolves to how many new items show.
 */
export async function soon(path: string, now = Date.now()) {
  const due = (data().prepare('SELECT id, checked, folder, due, gone FROM feeds').all() as Pick<FeedRow, 'id' | 'checked' | 'folder' | 'due' | 'gone'>[]).filter((f) => (ALL.includes(path) || f.id === path || (f.folder && FOLDER + f.folder === path)) && !(f.checked && Date.parse(f.checked) + RECENT > now) && !waiting(f, now))
  let shown = 0
  const work = async () => {
    for (let next = due.shift(); next; next = due.shift()) shown += await refresh(next.id)
  }
  await Promise.all(Array.from({ length: 4 }, work))
  if (shown) told()
  return shown
}

/** Items read longer ago than KEEP go, but for their key, so that their feed does not bring them again. */
export function forgetOld(now = Date.now()) {
  data()
    .prepare("UPDATE items SET forgotten = 1, html = NULL, text = '', article = NULL WHERE forgotten = 0 AND seen = 1 AND starred = 0 AND coalesce(read_at, date) < ?")
    .run(new Date(now - KEEP).toISOString())
}

// --- The feeds as a source of messages (see sources.js)

/**
 * The folders: all feeds as the inbox, what came today, what is unread and what is starred in them, then the folders of
 * feeds by name, and each feed, with the folder it is in as its `parent`.
 */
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

// The folders that show every feed, and how a folder of feeds' path begins.
const ALL = ['INBOX', 'today', 'unread', 'starred']
const FOLDER = 'folder:'

/**
 * The feeds a folder shows, as SQL over `items`: all, those in a folder of feeds, or one.
 */
function ofFeeds(path: string): Where {
  if (ALL.includes(path)) return { sql: 'forgotten = 0', params: [] }
  if (path.startsWith(FOLDER)) return { sql: 'forgotten = 0 AND feed IN (SELECT id FROM feeds WHERE folder = ?)', params: [path.slice(FOLDER.length)] }
  return { sql: 'forgotten = 0 AND feed = ?', params: [path] }
}

/** Since when an item is today's: the start of this day, here; or with `ahead`, of the day that many days on, until when it is. */
function today(now = new Date(), ahead = 0) {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead).toISOString()
}

/**
 * What a folder shows, as SQL over `items`.
 */
function inFolder(path: string): Where {
  // An item dated ahead (a feed's date may be a year off) has not come yet.
  if (path === 'today') return { sql: 'forgotten = 0 AND date >= ? AND date < ?', params: [today(), today(new Date(), 1)] }
  if (path === 'starred') return { sql: 'forgotten = 0 AND starred = 1', params: [] }
  if (path === 'unread') return { sql: 'forgotten = 0 AND seen = 0', params: [] }
  return ofFeeds(path)
}

const SELECT = 'SELECT items.*, feeds.title AS feed_title, feeds.url AS feed_url, feeds.articles AS feed_articles FROM items JOIN feeds ON feeds.id = items.feed'

/** An item not deleted, with its feed's. */
const itemOf = (uid: number | string) => (data().prepare(`${SELECT} WHERE uid = ? AND forgotten = 0`).get(Number(uid)) as ListedRow | undefined)

/**
 * A page of a folder, newest first or `oldest` first, after the item `at` ("date uid"); where the next page starts, and
 * how many items come after this page. Pages go by the last item rather than by how many came before: in Unread, the
 * items read since the last page leave it, and a count of them would skip as many of those left.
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
 * Searches a feed, or with any other folder every item not deleted, for words and the terms of query.js that items have:
 * from: (the feed or the author), subject:, is:unread, is:read, is:starred, before:, after:, older_than: and newer_than:.
 */
export function search(path: string, text: string, now = new Date(), most = FOUND) {
  const where = [ofFeeds(path)]
  for (const group of clauses(text)) {
    const conditions = group.flatMap((token) => {
      const c = term(token, now)
      return c ? [token.negated ? { sql: `NOT (${c.sql})`, params: c.params } : c] : []
    })
    // A term items don't have is left out, and so is an OR with one in it: either would let anything through.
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
      // The index holds folded text, so what is looked for is folded as it was, and again as typed with ae, oe and ue.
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

/**
 * An item as the list shows a message: from its feed, to nobody, in the folder it was listed in.
 */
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
  }
}

/**
 * An item as the reader shows a message, with the page it links to; opening it marks it read, unless `peek`. The first time,
 * the whole article is fetched from that page, and shows in place of what the feed sent when it is more. A page slower than
 * ARTICLE_WAIT leaves what the feed sent `fetching`, to be asked for again `whole`, which waits for the page.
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
  return {
    subject: row.title,
    from: { name: row.author ? `${row.author} (${row.feed_title})` : row.feed_title, address: row.feed_url },
    replyTo: [],
    to: [],
    cc: [],
    date: row.date,
    messageId: `<${row.uid}@${ID}.dispatch.invalid>`,
    references: [],
    html: (articles && row.article) || row.html,
    text: row.text,
    unsubscribe: false,
    attachments: [],
    link: row.link,
    external: row.external,
    ...(fetching && { fetching }),
  }
}

/**
 * Whether the article has the pictures the feed sent for the item: a comic is its picture, and a page that lacks it is not the comic.
 */
function showsPictures(article: { html: string }, row: Pick<ItemRow, 'link' | 'html'>) {
  const absolute = (src: string) => {
    try {
      // Without a link, as URL takes null, nothing is made absolute.
      return new URL(src, (row.link as string)).href
    } catch {
      return src
    }
  }
  const sent = [...(row.html ?? '').matchAll(/<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) => absolute(m[1] ?? m[2]))
  return sent.every((src) => article.html.includes(src))
}

// Articles being fetched, by item, so that opening one while it is fetched ahead waits for that rather than fetching again.
const fetching: Map<number, Promise<void>> = new Map()

/**
 * Fetches the page an item links to and keeps the article on it, when it is more than the feed sent and about the same, with its text for
 * search. A page that cannot be read is not tried again; one that cannot be reached is, the next time the item opens.
 * @param row one with a link
 */
function fetchArticle(row: ListedRow) {
  if (!fetching.has(row.uid)) {
    const work = (async () => {
      try {
        const page = await get((row.link as string), { accept: ACCEPT_PAGE, own: hostOf(row.feed_url) })
        const article = readArticle(page.body, page.url)
        // What a page that is not the item's own has as its article is something else, and the feed's item stays.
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

/**
 * Sets `seen` or `starred` on items; an item read is kept from `now`, unless it was read already.
 */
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
 * Deletes items, the only move there is: an item stays in its feed, read or not, and Starred and Unread are views of them.
 * Returns how to undo it, as mail.move does; their UIDs stay as they are.
 */
export function move(path: string, items: { uid: number; messageId?: string | null }[], to: import('../mail/outbox.ts').To): import('../api/mail.js').Moved {
  if (to.role !== 'trash') throw new Error(t('Feed items can only be marked read or deleted.'))
  const update = data().prepare('UPDATE items SET forgotten = 1 WHERE uid = ?')
  inTransaction(() => items.forEach((item) => update.run(Number(item.uid))))
  return { accountId: ID, from: 'trash', to: path, messages: items.map((item) => ({ was: item.uid, uid: item.uid, messageId: item.messageId ?? null })) }
}

/** Undoes a deletion: the items are back where they were. */
export function restore({ messages }: import('../api/mail.js').Moved) {
  const update = data().prepare('UPDATE items SET forgotten = 0 WHERE uid = ?')
  inTransaction(() => messages.forEach((m) => update.run(Number(m.was))))
  return messages.map((m) => ({ was: m.was, uid: m.was }))
}

/** Marks everything a folder shows read: all feeds, Today, Starred, a folder of feeds or a feed. Returns the items it marked. */
export function markRead(path: string) {
  const where = inFolder(path)
  const uids = (data().prepare(`SELECT uid FROM items WHERE ${where.sql} AND seen = 0`).all(...where.params) as Pick<ItemRow, 'uid'>[]).map((r) => r.uid)
  setFlag(uids, 'seen', true)
  return uids
}

/**
 * How many items are unread, in all feeds (INBOX), in what came today, in each folder of feeds by its path, and in each
 * feed by its ID.
 */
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
