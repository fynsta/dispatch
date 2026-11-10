// Following feeds: finding a feed at an address the user gives, or the feeds an OPML file lists, and unfollowing one.
import { randomUUID } from 'node:crypto'
import * as log from '../log.ts'
import { fetched } from '../syncing.ts'
import { shownHost } from '../net/hosts.ts'
import { feedLinks, opmlFolders, readFeed, readOpml, toOpml } from './rss.ts'
import { t } from '../text/words.ts'
import { dueAfter, findIcon, getFeed, saveFirst } from './fetching.ts'
import { folderNames, keepFolder } from './folders.ts'
import { data, feedOf, FEEDS, inTransaction, list, type FeedRow } from './store.ts'
import type { Feed, Imported, Offered } from '../api/feeds.js'

// A new feed's newest UNREAD items are unread; older ones show as read.
const UNREAD = 10
// Feeds imported from OPML leave fewer unread, so a hundred of them do not bury the rest.
const UNREAD_IMPORTED = 3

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

/** The followed feeds as OPML, with each folder (empty ones too) as an outline around its feeds. */
export const exportOpml = () => toOpml(list(), new Date(), folderNames())

/**
 * Follows the feeds an OPML file lists, four at a time, with its titles and folders; feeds already followed are left alone.
 * Returns { added, known, failed: [{ url, title, error }] }.
 */
export async function importOpml(text: string): Promise<Imported> {
  const listed = readOpml(text)
  const folderNamesInFile = opmlFolders(text)
  inTransaction(() => folderNamesInFile.forEach(keepFolder))
  const followed = new Set(list().map((f) => f.url))
  const waiting = listed.filter((f) => !followed.has(f.url))
  const result: Imported = { added: 0, known: listed.length - waiting.length, failed: [] }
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
  const page = await getFeed(url, { own: url })
  const feed = readFeed(page.body, page.url)
  if (feed) return [{ feed, fetched: page, address: page.moved ?? url }]
  const named = feedLinks(page.body, page.url).map((f) => f.url)
  const usual = ['/feed', '/rss', '/feed.xml', '/rss.xml', '/atom.xml', '/index.xml'].map((path) => new URL(path, page.url).href)
  const tried = await Promise.all(
    [...named, ...usual.filter((u) => !named.includes(u))].map(async (candidate) => {
      const fetched = await getFeed(candidate, { own: url }).catch(() => null)
      const found = fetched && readFeed(fetched.body, fetched.url)
      return found ? { feed: found, fetched, address: fetched.moved ?? candidate } : null
    }),
  )
  // A usual path often redirects to a feed the page names, or to another usual path.
  const feeds = tried.filter((found) => found !== null).filter((found, i, all) => all.findIndex((other) => other.fetched.url === found.fetched.url) === i)
  if (!feeds.length) throw new Error(t('There is no feed at {host}.', { host: shownHost(url) }))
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
export async function discover(address: string): Promise<Offered[]> {
  const followed = new Set(list().map((feed) => feed.url))
  return (await feedsAtAddress(address)).map(({ feed, address: url }) => ({ url, title: feed.title, following: followed.has(url) }))
}
