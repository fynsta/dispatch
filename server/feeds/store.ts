import { join } from 'node:path'
import { dataDir } from '../platform.ts'
import { foldSql, lazyStore, openStore } from '../store.ts'
import type { Kind } from '../syncing.ts'
import { isAbout, readable, showsMedia } from './article.ts'
import { stripTags } from '../text/html.ts'
import { t } from '../text/words.ts'
import { ALWAYS, type Condition } from '../mail/cacheQuery.ts'
import { FOLDER, spansAll } from './spanning.ts'
import type { DatabaseSync } from 'node:sqlite'
import type { Feed } from '../api/feeds.js'

export const FEEDS: Kind = { area: 'feeds', table: 'feeds', one: 'feed', many: 'feeds' }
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
export type Database = DatabaseSync

export type FeedRow = { id: string; url: string; title: string; site_url: string | null; etag: string | null; last_modified: string | null; checked: string | null; failures: number; error: string | null; added: string; icon: Uint8Array | null; icon_type: string | null; icon_checked: string | null; folder: string | null; due: string | null; ttl: number | null; gone: number; articles: number }

export type ItemRow = { uid: number; feed: string; key: string; title: string; author: string | null; date: string; link: string | null; html: string | null; text: string; external: string | null; seen: number; starred: number; read_at: string | null; forgotten: number; article: string | null; article_checked: string | null; version: number }

export type ListedRow = ItemRow & { feed_title: string; feed_url: string; feed_articles: number }

const MIGRATIONS: (string | ((db: Database) => void))[] = [
  'ALTER TABLE feeds ADD COLUMN icon BLOB; ALTER TABLE feeds ADD COLUMN icon_type TEXT; ALTER TABLE feeds ADD COLUMN icon_checked TEXT;',
  `UPDATE items SET seen = 1 WHERE done = 1;
   DROP INDEX items_by_date; DROP INDEX items_by_feed;
   ALTER TABLE items DROP COLUMN done;
   CREATE INDEX items_by_date ON items (gone, date DESC, uid DESC);
   CREATE INDEX items_by_feed ON items (feed, gone, date DESC, uid DESC);
   ALTER TABLE items ADD COLUMN article TEXT; ALTER TABLE items ADD COLUMN article_checked TEXT;`,
  (db) => {
    const forget = db.prepare('UPDATE items SET article = NULL, text = ? WHERE uid = ?')
    for (const row of (db.prepare('SELECT uid, title, html, article FROM items WHERE article IS NOT NULL').all() as (Pick<ItemRow, 'uid' | 'title' | 'html'> & { article: string })[])) {
      const text = stripTags(row.html ?? '')
      if (!isAbout({ title: row.title, text: stripTags(row.article) }, { title: row.title, text })) forget.run(text, row.uid)
    }
  },
  'ALTER TABLE feeds ADD COLUMN folder TEXT;',
  'CREATE TABLE folders (name TEXT PRIMARY KEY COLLATE NOCASE); INSERT OR IGNORE INTO folders SELECT DISTINCT folder FROM feeds WHERE folder IS NOT NULL;',
  (db) => {
    const forget = db.prepare('UPDATE items SET article = NULL, text = ?, article_checked = NULL WHERE uid = ?')
    for (const row of (db.prepare('SELECT uid, link, html, article FROM items WHERE article IS NOT NULL').all() as (Pick<ItemRow, 'uid' | 'link' | 'html'> & { article: string })[])) {
      if (!showsMedia({ html: row.article }, row)) forget.run(stripTags(row.html ?? ''), row.uid)
    }
  },
  'ALTER TABLE items ADD COLUMN external TEXT; UPDATE feeds SET etag = NULL, last_modified = NULL;',
  `ALTER TABLE items RENAME COLUMN gone TO forgotten;
   ALTER TABLE feeds ADD COLUMN due TEXT; ALTER TABLE feeds ADD COLUMN ttl INTEGER;
   ALTER TABLE feeds ADD COLUMN gone INTEGER NOT NULL DEFAULT 0; ALTER TABLE feeds ADD COLUMN articles INTEGER NOT NULL DEFAULT 1;`,
  (db) => {
    db.exec('UPDATE feeds SET etag = NULL, last_modified = NULL')
    const forget = db.prepare('UPDATE items SET article = NULL, text = ?, article_checked = NULL WHERE uid = ?')
    for (const row of (db.prepare('SELECT uid, html, article FROM items WHERE article IS NOT NULL').all() as (Pick<ItemRow, 'uid' | 'html'> & { article: string })[])) {
      if (/\ssrcset\s*=/i.test(row.article) || !readable(row.article)) forget.run(stripTags(row.html ?? ''), row.uid)
    }
  },
  (db) => {
    if (!db.prepare('PRAGMA table_info(items)').all().some((c) => c.name === 'read_at')) db.exec('ALTER TABLE items ADD COLUMN read_at TEXT')
    db.exec("UPDATE items SET read_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE seen = 1 AND forgotten = 0")
  },
  `DROP TRIGGER IF EXISTS items_added; DROP TRIGGER IF EXISTS items_removed; DROP TRIGGER IF EXISTS items_changed; DROP TABLE IF EXISTS item_text;
   ${ITEM_TEXT}
   INSERT INTO item_text (rowid, title, author, text) SELECT uid, fold(title), fold(author), fold(text) FROM items;`,
  `UPDATE feeds SET etag = NULL, last_modified = NULL WHERE id IN
    (SELECT feed FROM items WHERE html LIKE '%srcset="<a href=%' OR html LIKE '%srcset=''<a href=%');`,
  'ALTER TABLE items ADD COLUMN version INTEGER NOT NULL DEFAULT 0;',
]
const VERSION = MIGRATIONS.length + 1

const store = lazyStore((dir: string = dataDir()) => {
  const migrations = Object.fromEntries(MIGRATIONS.map((change, i) => [i + 2, change]))
  return openStore(join(dir, 'feeds.db'), { version: VERSION, schema: SCHEMA, migrations, functions: { fold: foldSql }, newer: t('The feeds were saved by a newer Dispatch.') })
})
export const { data, inTransaction } = store
export const { open, close } = store

export const list = (): Feed[] =>
  (data()
      .prepare(
        'SELECT id, url, title, site_url AS siteUrl, checked, error, CASE WHEN icon IS NULL THEN NULL ELSE icon_checked END AS icon, folder, articles FROM feeds ORDER BY title COLLATE NOCASE, added',
      )
      .all() as (Omit<Feed, 'articles'> & { articles: number })[]).map((f) => ({ ...f, articles: Boolean(f.articles) }))

export const feedOf = (id: string) => (data().prepare('SELECT * FROM feeds WHERE id = ?').get(id) as FeedRow | undefined)

export function feedsWhere(path: string): Condition {
  if (spansAll(path)) return ALWAYS
  if (path.startsWith(FOLDER)) return { sql: 'folder = ?', params: [path.slice(FOLDER.length)] }
  return { sql: 'id = ?', params: [path] }
}

export const ITEMS_WITH_FEED = 'SELECT items.*, feeds.title AS feed_title, feeds.url AS feed_url, feeds.articles AS feed_articles FROM items JOIN feeds ON feeds.id = items.feed'

export const itemOf = (uid: number | string) => (data().prepare(`${ITEMS_WITH_FEED} WHERE uid = ? AND forgotten = 0`).get(Number(uid)) as ListedRow | undefined)
