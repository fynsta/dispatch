import { randomUUID } from 'node:crypto'
import * as log from '../log.ts'
import { pool } from '../scheduler.ts'
import { fetched } from '../syncing.ts'
import { shownHost } from '../net/hosts.ts'
import { atTyped } from '../net/http.ts'
import { readFeed } from './rss.ts'
import { feedLinks } from './pages.ts'
import { readOpml, toOpml } from './opml.ts'
import { t } from '../text/words.ts'
import { nextDue } from './fetching.ts'
import { findIcon } from './icons.ts'
import { saveWithNewestUnread } from './items.ts'
import { getFeed } from './web.ts'
import { folderNames, keepFolder } from './folders.ts'
import { data, feedOf, FEEDS, inTransaction, list, type FeedRow } from './store.ts'
import type { Feed, Imported, Offered } from '../api/feeds.js'

const UNREAD_IN_NEW_FEED = 10
const UNREAD_IN_IMPORTED_FEED = 3

export async function subscribe(address: string, { title, unread = UNREAD_IN_NEW_FEED, folder }: { title?: string; unread?: number; folder?: string | null } = {}) {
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
      nextDue(page.keep, feed.ttl),
      feed.ttl ?? null,
    )
    saveWithNewestUnread(id, feed.items, unread)
  })
  log.info('feeds: followed', { feed: id, items: feed.items.length })
  await findIcon(id, feed.icon)
  return (list().find((f) => f.id === id) as Feed)
}

export async function changeAddress(id: string, address: string) {
  if (!feedOf(id)) return
  const { feed, page, url } = await unfollowedFeedAt(address, id)
  inTransaction(() => {
    fetched(data(), FEEDS, id, { set: { url, site_url: feed.siteUrl, etag: page.etag ?? null, last_modified: page.lastModified ?? null, gone: 0, due: nextDue(page.keep, feed.ttl), ttl: feed.ttl ?? null } })
    saveWithNewestUnread(id, feed.items, UNREAD_IN_NEW_FEED)
  })
  log.info('feeds: address changed', { feed: id })
  await findIcon(id, feed.icon)
}

async function unfollowedFeedAt(address: string, except: string | null = null) {
  const [{ feed, fetched: page, address: url }] = await feedsAtAddress(address)
  const known = (data().prepare('SELECT title FROM feeds WHERE url = ? AND id IS NOT ?').get(url, except) as Pick<FeedRow, 'title'> | undefined)
  if (known) throw Object.assign(new Error(t('You already follow {name}.', { name: known.title })), { known: true })
  return { feed, page, url }
}

export const exportOpml = () => toOpml(list(), new Date(), folderNames())

export async function importOpml(text: string): Promise<Imported> {
  const { feeds: listed, folders } = readOpml(text)
  inTransaction(() => folders.forEach(keepFolder))
  const followed = new Set(list().map((f) => f.url))
  const waiting = listed.filter((f) => !followed.has(f.url))
  const result: Imported = { added: 0, known: listed.length - waiting.length, failed: [] }
  const fourAtATime = pool(4)
  const follow = async (next: (typeof waiting)[number]) => {
    try {
      await subscribe(next.url, { title: next.title, unread: UNREAD_IN_IMPORTED_FEED, folder: next.folder })
      result.added++
    } catch (caught) {
      const error = (caught as Error & { known?: boolean })
      if (error.known) result.known++
      else result.failed.push({ url: next.url, title: next.title, error: error.message })
    }
  }
  await Promise.all(waiting.map((next) => fourAtATime(() => follow(next))))
  log.info('feeds: imported', { added: result.added, known: result.known, failed: result.failed.length })
  return result
}

export function unsubscribe(id: string) {
  inTransaction(() => {
    data().prepare('DELETE FROM items WHERE feed = ?').run(id)
    data().prepare('DELETE FROM feeds WHERE id = ?').run(id)
  })
  log.info('feeds: no longer followed', { feed: id })
}

export function setArticles(id: string, on: boolean) {
  data().prepare('UPDATE feeds SET articles = ? WHERE id = ?').run(on ? 1 : 0, id)
}

export function rename(id: string, title: string) {
  const name = String(title ?? '').trim()
  if (!name) throw new Error(t('A feed needs a name.'))
  data().prepare('UPDATE feeds SET title = ? WHERE id = ?').run(name, id)
}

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
  const feeds = tried.filter((found) => found !== null).filter((found, i, all) => all.findIndex((other) => other.fetched.url === found.fetched.url) === i)
  if (!feeds.length) throw new Error(t('There is no feed at {host}.', { host: shownHost(url) }))
  return feeds
}

const feedsAtAddress = (address: string) => atTyped(String(address ?? ''), feedsAt)

export async function discover(address: string): Promise<Offered[]> {
  const followed = new Set(list().map((feed) => feed.url))
  return (await feedsAtAddress(address)).map(({ feed, address: url }) => ({ url, title: feed.title, following: followed.has(url) }))
}
