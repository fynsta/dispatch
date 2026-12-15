import * as log from '../log.ts'
import { dueAgain, fetched, fetchInto, leftAlone, rounds } from '../syncing.ts'
import { shownHost } from '../net/hosts.ts'
import { readFeed } from './rss.ts'
import { pool, type Loop } from '../scheduler.ts'
import { t } from '../text/words.ts'
import { data, feedOf, FEEDS, feedsWhere, inTransaction, type FeedRow } from './store.ts'
import { mayRead } from '../onScreen.ts'
import { DAY_MS, HOUR_MS, MINUTE_MS, SECOND_MS } from '../text/dates.ts'
import { getFeed } from './web.ts'
import { forgetOldRead, NOTHING_SAVED, saveItems, type Saved } from './items.ts'
import { findIcon, iconDue } from './icons.ts'

const FETCH_EVERY = 15 * MINUTE_MS
const LONGEST_CACHE_HONOURED = HOUR_MS
const FETCHED_JUST_NOW = 2 * MINUTE_MS
const LONGEST = DAY_MS
const AT_ONCE = 4

export function nextDue(keep: number, ttl: number | null | undefined) {
  const wait = Math.min(Math.max(keep, ttl ?? 0), LONGEST_CACHE_HONOURED)
  return wait > FETCH_EVERY ? new Date(Date.now() + wait).toISOString() : null
}

export type Fetched = Saved & { errorsChanged: number }

const NOTHING: Fetched = { ...NOTHING_SAVED, errorsChanged: 0 }

const both = (a: Fetched, b: Fetched): Fetched => ({ added: a.added + b.added, edited: a.edited + b.edited, errorsChanged: a.errorsChanged + b.errorsChanged })

const savedAny = ({ added, edited }: Saved) => added + edited > 0

const anything = (fetched: Fetched) => savedAny(fetched) || fetched.errorsChanged > 0

const underway: Map<string, Promise<Fetched>> = new Map()

export function fetchFeed(id: string) {
  if (!underway.has(id)) underway.set(id, fetchAndSave(id).finally(() => underway.delete(id)))
  return (underway.get(id) as Promise<Fetched>)
}

async function fetchEach(ids: string[]) {
  const atOnce = pool(AT_ONCE)
  return (await Promise.all(ids.map((id) => atOnce(() => fetchFeed(id))))).reduce(both, NOTHING)
}

async function changesOf(feed: FeedRow) {
  const got = await getFeed(feed.url, { etag: feed.etag, lastModified: feed.last_modified, own: feed.url })
  const read = got.unchanged ? null : readFeed(got.body, got.url)
  if (!got.unchanged && !read) throw new Error(t('{host} no longer sends a feed.', { host: shownHost(feed.url) }))
  return { got, read }
}

type Changes = Awaited<ReturnType<typeof changesOf>>

function keepChanges(feed: FeedRow, { got, read }: Changes) {
  const saved = read ? inTransaction(() => saveItems(feed.id, read.items)) : NOTHING_SAVED
  const ttl = read ? (read.ttl ?? null) : feed.ttl
  fetched(data(), FEEDS, feed.id, { set: { etag: got.etag ?? null, last_modified: got.lastModified ?? null, gone: 0, due: nextDue(got.keep, ttl), ttl }, orKept: { site_url: read?.siteUrl ?? null } })
  if (got.moved) followMove(feed.id, got.moved)
  if (savedAny(saved)) log.info('feeds: items', { feed: feed.id, new: saved.added, edited: saved.edited })
  return saved
}

function followMove(id: string, url: string) {
  if (data().prepare('SELECT 1 FROM feeds WHERE url = ?').get(url)) return
  data().prepare('UPDATE feeds SET url = ? WHERE id = ?').run(url, id)
  log.info('feeds: moved', { feed: id })
}

async function fetchAndSave(id: string): Promise<Fetched> {
  const feed = feedOf(id)
  if (!feed) return NOTHING
  let saved = NOTHING_SAVED
  let answered = undefined as Changes | undefined
  await fetchInto(data, FEEDS, id, {
    changes: () => changesOf(feed),
    apply(changes) {
      answered = changes
      saved = keepChanges(feed, changes)
      return savedAny(saved)
    },
    site: { goneMessage: t('The feed is gone from {host}. Fetch it by hand to try again.', { host: shownHost(feed.url) }), longestWait: LONGEST },
  })
  if (answered && iconDue(feed)) await findIcon(id, answered.read?.icon)
  return { ...saved, errorsChanged: Number(feedOf(id)?.error !== feed.error) }
}

let loop: Loop | null = null
let tellWindow: () => void = (): void => {}

async function told(fetching: Promise<Fetched>) {
  const fetched = await fetching
  if (anything(fetched)) tellWindow()
  return fetched
}

const dueFeeds = () =>
  (data().prepare('SELECT id, checked, failures, due, gone FROM feeds').all() as Pick<FeedRow, 'id' | 'checked' | 'failures' | 'due' | 'gone'>[])
    .filter((feed) => !leftAlone(feed) && dueAgain(feed, FETCH_EVERY, LONGEST))
    .map((feed) => feed.id)

export function start(onChange: () => void) {
  if (loop?.running) return
  tellWindow = onChange
  loop = rounds('feeds', async () => {
    forgetOldRead()
    if (mayRead('feeds')) await told(fetchEach(dueFeeds()))
  }, { firstAfter: 5 * SECOND_MS })
}

export function stop() {
  loop?.stop()
  loop = null
  tellWindow = () => {}
}

export function feedsIn(path: string) {
  const where = feedsWhere(path)
  return data().prepare(`SELECT id, checked, folder, due, gone FROM feeds WHERE ${where.sql}`).all(...where.params) as Pick<FeedRow, 'id' | 'checked' | 'folder' | 'due' | 'gone'>[]
}

export const fetchPlace = (path: string) => told(fetchEach(feedsIn(path).map((feed) => feed.id)))

const fetchedJustNow = (feed: Pick<FeedRow, 'checked'>, now: number) => Boolean(feed.checked && Date.parse(feed.checked) + FETCHED_JUST_NOW > now)

export function fetchOpened(path: string, now = Date.now()) {
  const stale = feedsIn(path).filter((feed) => !fetchedJustNow(feed, now) && !leftAlone(feed, now))
  return told(fetchEach(stale.map((feed) => feed.id)))
}
