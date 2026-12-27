import { mkdtempSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync as Sqlite } from 'node:sqlite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { fold } from '../text/fold.ts'
import { setLanguage } from '../text/words.ts'
import * as store from './store.ts'
import * as feedsFollowing from './following.ts'
import * as reading from './reading.ts'
import * as feedsFetching from './fetching.ts'
import * as feedsIcons from './icons.ts'
import * as feedsItems from './items.ts'
import * as feedsFolders from './folders.ts'
import { folderPath } from './spanning.ts'
import { foldKey } from '../mail/foldernames.ts'
import { FEEDS } from '../mail/listed.ts'
import { settings, updateSettings } from '../settings.ts'

class DatabaseSync extends Sqlite {
  constructor(...args) {
    super(...args)
    this.function('fold', { deterministic: true }, (text) => (text == null ? null : fold(text)))
  }
}

let pages
let asked
let base
const server = createServer((req, res) => {
  asked.push({ path: req.url, etag: req.headers['if-none-match'] })
  const page = pages[req.url]
  if (!page) return res.writeHead(404).end()
  if (page.after) return void setTimeout(() => res.writeHead(200, { 'content-type': page.type }).end(page.body), page.after)
  if (page.etag && req.headers['if-none-match'] === page.etag) return res.writeHead(304).end()
  res.writeHead(page.status ?? 200, { 'content-type': page.type ?? 'application/rss+xml', ...(page.etag && { etag: page.etag }), ...page.headers })
  res.end(page.body)
})

beforeAll(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${server.address().port}`
})
afterAll(() => server.close())

let dir
beforeEach(() => {
  pages = {}
  asked = []
  dir = mkdtempSync(join(tmpdir(), 'dispatch-feeds-'))
  store.open(dir)
})
afterEach(() => (store.close(), setLanguage('en')))

function rss(to, from = 1, title = 'Example') {
  const items = []
  for (let n = to; n >= from; n--) {
    items.push(`<item><title>Post ${n}</title><link>${base}/posts/${n}</link><guid>post-${n}</guid>
      <pubDate>${new Date(Date.UTC(2026, 9, n, 8)).toUTCString()}</pubDate><description>&lt;p&gt;Words of post ${n}&lt;/p&gt;</description></item>`)
  }
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>${title}</title><link>${base}/</link>${items.join('')}</channel></rss>`
}
const subjects = (list) => list.map((m) => m.subject)

describe('following feeds', () => {
  it('follows a feed by its address', async () => {
    pages['/feed.xml'] = { body: rss(15) }
    const feed = await feedsFollowing.subscribe(`${base}/feed.xml`)
    expect(feed).toMatchObject({ url: `${base}/feed.xml`, title: 'Example', siteUrl: `${base}/`, error: null, icon: null })
    expect(store.list()).toEqual([feed])
    const { messages, next } = reading.page('INBOX')
    expect(subjects(messages)).toEqual(['Post 15', 'Post 14', 'Post 13', 'Post 12', 'Post 11', 'Post 10', 'Post 9', 'Post 8', 'Post 7', 'Post 6', 'Post 5', 'Post 4', 'Post 3', 'Post 2', 'Post 1'])
    expect(messages.map((m) => m.seen)).toEqual([...Array(10).fill(false), ...Array(5).fill(true)])
    expect((await reading.message(messages[14].uid)).text).toContain('Words of post 1')
    feedsItems.forgetOldRead()
    expect(reading.page('INBOX').messages).toHaveLength(15)
    expect(next).toBeNull()
    expect(messages[0].link).toMatch(/\/posts\/15$/)
    expect(reading.unreadByPlace()).toEqual({ INBOX: 10, today: 0, [feed.id]: 10 })
    if (process.platform !== 'win32') expect(statSync(join(dir, 'feeds.db')).mode & 0o777).toBe(0o600)
  })

  it('finds the feed a page names, or one at a usual place', async () => {
    pages['/'] = { type: 'text/html', body: '<html><head><link rel="alternate" type="application/rss+xml" href="/posts.rss"></head></html>' }
    pages['/posts.rss'] = { body: rss(2) }
    expect((await feedsFollowing.subscribe(`${base}/`)).url).toBe(`${base}/posts.rss`)

    pages['/blog'] = { type: 'text/html', body: '<html><head><title>No links</title></head></html>' }
    pages['/feed'] = { body: rss(1, 1, 'Usual') }
    expect((await feedsFollowing.subscribe(`${base}/blog`)).title).toBe('Usual')
  })

  it('lists every feed a site offers', async () => {
    pages['/'] = {
      type: 'text/html',
      body: `<html><head><link rel="alternate" type="application/rss+xml" href="/posts.rss"><link rel="alternate" type="application/atom+xml" href="/comments.xml"></head></html>`,
    }
    pages['/posts.rss'] = { body: rss(2, 1, 'Posts') }
    pages['/comments.xml'] = { body: rss(1, 1, 'Comments') }
    pages['/rss.xml'] = { body: rss(1, 1, 'Podcast') }
    pages['/feed'] = { status: 301, headers: { location: '/posts.rss' } }
    await feedsFollowing.subscribe(`${base}/comments.xml`)
    expect(await feedsFollowing.discover(`${base}/`)).toEqual([
      { url: `${base}/posts.rss`, title: 'Posts', following: false },
      { url: `${base}/comments.xml`, title: 'Comments', following: true },
      { url: `${base}/rss.xml`, title: 'Podcast', following: false },
    ])
    expect(await feedsFollowing.discover(`${base}/rss.xml`)).toEqual([{ url: `${base}/rss.xml`, title: 'Podcast', following: false }])
    pages['/'] = { type: 'text/html', body: '<html></html>' }
    pages['/posts.rss'] = pages['/comments.xml'] = pages['/rss.xml'] = pages['/feed'] = undefined
    await expect(feedsFollowing.discover(`${base}/`)).rejects.toThrow('There is no feed at 127.0.0.1.')
  })

  it('follows a feed: address', async () => {
    pages['/rss.xml'] = { body: rss(2) }
    expect((await feedsFollowing.subscribe(`feed:${base}/rss.xml`)).url).toBe(`${base}/rss.xml`)
  })

  it('says when there is no feed, or it is followed already', async () => {
    pages['/'] = { type: 'text/html', body: '<html></html>' }
    await expect(feedsFollowing.subscribe(`${base}/`)).rejects.toThrow('There is no feed at 127.0.0.1.')
    pages['/feed.xml'] = { body: rss(1) }
    await feedsFollowing.subscribe(`${base}/feed.xml`)
    await expect(feedsFollowing.subscribe(`${base}/feed.xml`)).rejects.toThrow('You already follow Example.')
    await expect(feedsFollowing.subscribe('ftp://example.com/feed')).rejects.toThrow('That is not a web address.')
    await expect(feedsFollowing.subscribe('hello')).rejects.toThrow('That is not a web address.')
    await expect(feedsFollowing.subscribe('http://127.0.0.1:1/feed')).rejects.toThrow('Couldn’t reach 127.0.0.1.')
  })

  it('tries https first for an address without a scheme', async () => {
    pages['/feed.xml'] = { body: rss(1) }
    const feed = await feedsFollowing.subscribe(`${base.replace('http://', '')}/feed.xml`)
    expect(feed.url).toBe(`${base}/feed.xml`)
  })

  it('reads a feed in the charset it says it has', async () => {
    const latin = Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><rss><channel><title>Caf\xe9</title></channel></rss>', 'latin1')
    pages['/latin.xml'] = { body: latin, type: 'application/xml' }
    expect((await feedsFollowing.subscribe(`${base}/latin.xml`)).title).toBe('Café')
  })

  it('reads a feed in UTF-16 by its byte order mark', async () => {
    const wide = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('<?xml version="1.0" encoding="UTF-16"?><rss><channel><title>Gr\xfc\xdfe</title></channel></rss>', 'utf16le')])
    pages['/wide.xml'] = { body: wide, type: 'application/xml' }
    expect((await feedsFollowing.subscribe(`${base}/wide.xml`)).title).toBe('Grüße')
  })

  it('brings what is new when fetched again', async () => {
    pages['/feed.xml'] = { body: rss(3), etag: '"v1"' }
    const { id } = await feedsFollowing.subscribe(`${base}/feed.xml`)
    expect((await feedsFetching.fetchFeed(id)).added).toBe(0)
    expect(asked.at(-1)).toEqual({ path: '/feed.xml', etag: '"v1"' })

    pages['/feed.xml'] = { body: rss(5), etag: '"v2"' }
    expect((await feedsFetching.fetchFeed(id)).added).toBe(2)
    expect(subjects(reading.page(id).messages)).toEqual(['Post 5', 'Post 4', 'Post 3', 'Post 2', 'Post 1'])
    const [five] = reading.page(id).messages
    feedsItems.move(id, [five], { role: 'trash' })
    expect((await feedsFetching.fetchFeed(id)).added).toBe(0)
    pages['/feed.xml'] = { body: rss(5), etag: '"v3"' }
    expect((await feedsFetching.fetchFeed(id)).added).toBe(0)
    expect(subjects(reading.page(id).messages)).toEqual(['Post 4', 'Post 3', 'Post 2', 'Post 1'])
  })

  it('pages after the last item listed', async () => {
    pages['/long.xml'] = { body: rss(10) }
    const { id } = await feedsFollowing.subscribe(`${base}/long.xml`)
    pages['/long.xml'] = { body: rss(60) }
    await feedsFetching.fetchFeed(id)
    const first = reading.page('unread')
    expect(first.messages).toHaveLength(50)
    expect(first.left).toBe(10)
    feedsItems.markSeen(first.messages.slice(0, 40).map((m) => m.uid), true)
    const second = reading.page('unread', first.next)
    expect(subjects(second.messages)).toEqual(['Post 10', 'Post 9', 'Post 8', 'Post 7', 'Post 6', 'Post 5', 'Post 4', 'Post 3', 'Post 2', 'Post 1'])
    expect(second).toMatchObject({ next: null, left: 0 })

    const oldest = reading.page(id, null, true)
    expect(subjects(oldest.messages.slice(0, 2))).toEqual(['Post 1', 'Post 2'])
    expect(subjects(reading.page(id, oldest.next, true).messages)).toEqual(['Post 51', 'Post 52', 'Post 53', 'Post 54', 'Post 55', 'Post 56', 'Post 57', 'Post 58', 'Post 59', 'Post 60'])
  })

  it('fetches the feeds a folder shows as it is opened, unless fetched a moment ago', async () => {
    pages['/a.xml'] = { body: rss(2, 1, 'A') }
    pages['/b.xml'] = { body: rss(2, 1, 'B') }
    const a = await feedsFollowing.subscribe(`${base}/a.xml`)
    await feedsFollowing.subscribe(`${base}/b.xml`)
    let told = 0
    feedsFetching.start(() => told++)
    try {
      pages['/a.xml'] = { body: rss(3, 1, 'A') }
      pages['/b.xml'] = { body: rss(4, 1, 'B') }
      asked = []
      expect((await feedsFetching.fetchOpened(a.id)).added).toBe(0)
      expect(asked).toEqual([])
      const later = Date.now() + 3 * 60_000
      expect((await feedsFetching.fetchOpened(a.id, later)).added).toBe(1)
      expect(asked.map((x) => x.path)).toEqual(['/a.xml'])
      expect(told).toBe(1)
      const db = new DatabaseSync(join(dir, 'feeds.db'))
      db.prepare('UPDATE feeds SET checked = ? WHERE url = ?').run(new Date(Date.now() - 3 * 60_000).toISOString(), `${base}/b.xml`)
      db.close()
      expect((await feedsFetching.fetchOpened('INBOX')).added).toBe(2)
      expect(asked.map((x) => x.path)).toEqual(['/a.xml', '/b.xml'])
      expect(told).toBe(2)
    } finally {
      feedsFetching.stop()
    }
  })

  it('fetches four feeds of a place at a time', async () => {
    for (const name of ['a', 'b', 'c', 'd', 'e']) {
      pages[`/${name}.xml`] = { body: rss(1, 1, name) }
      await feedsFollowing.subscribe(`${base}/${name}.xml`)
    }
    for (const name of ['a', 'b', 'c', 'd', 'e']) pages[`/${name}.xml`] = { body: rss(2, 1, name), type: 'application/rss+xml', after: 300 }
    asked = []
    const fetching = feedsFetching.fetchPlace('INBOX')
    await new Promise((resolve) => setTimeout(resolve, 150))
    expect(asked).toHaveLength(4)
    expect((await fetching).added).toBe(5)
  })

  it('tells the window when a feed fails or works again with nothing new', async () => {
    pages['/feed.xml'] = { body: rss(1), etag: '"1"' }
    const { id } = await feedsFollowing.subscribe(`${base}/feed.xml`)
    let told = 0
    feedsFetching.start(() => told++)
    try {
      const later = (minutes) => Date.now() + minutes * 60_000
      pages['/feed.xml'] = { status: 503, body: 'down' }
      await feedsFetching.fetchOpened(id, later(3))
      expect(told).toBe(1)
      pages['/feed.xml'] = { body: rss(1), etag: '"1"' }
      await feedsFetching.fetchOpened(id, later(6))
      expect(store.list()[0].error).toBeNull()
      expect(told).toBe(2)
      await feedsFetching.fetchOpened(id, later(9))
      expect(told).toBe(2)
    } finally {
      feedsFetching.stop()
    }
  })

  it('fetches a feed asked for twice at once only once', async () => {
    pages['/feed.xml'] = { body: rss(1) }
    const { id } = await feedsFollowing.subscribe(`${base}/feed.xml`)
    pages['/feed.xml'] = { body: rss(2) }
    asked = []
    expect((await Promise.all([feedsFetching.fetchFeed(id), feedsFetching.fetchFeed(id)])).map((fetched) => fetched.added)).toEqual([1, 1])
    expect(asked).toHaveLength(1)
  })

  it('remembers why a feed could not be fetched, until it can be again', async () => {
    pages['/feed.xml'] = { body: rss(1) }
    const { id } = await feedsFollowing.subscribe(`${base}/feed.xml`)
    pages['/feed.xml'] = { status: 503, body: 'down' }
    expect((await feedsFetching.fetchFeed(id)).added).toBe(0)
    expect(store.list()[0].error).toBe('127.0.0.1 answered 503 Service Unavailable.')
    pages['/feed.xml'] = { body: '<html>moved</html>', type: 'text/html' }
    await feedsFetching.fetchFeed(id)
    expect(store.list()[0].error).toBe('127.0.0.1 no longer sends a feed.')
    pages['/feed.xml'] = { body: rss(2) }
    expect((await feedsFetching.fetchFeed(id)).added).toBe(1)
    expect(store.list()[0].error).toBeNull()
  })

  it('renames a feed, and forgets one no longer followed', async () => {
    pages['/a.xml'] = { body: rss(2, 1, 'A') }
    pages['/b.xml'] = { body: rss(2, 1, 'B') }
    const a = await feedsFollowing.subscribe(`${base}/a.xml`)
    const b = await feedsFollowing.subscribe(`${base}/b.xml`)
    feedsFollowing.rename(b.id, 'Another')
    expect(store.list().map((f) => f.title)).toEqual(['A', 'Another'])
    expect(() => feedsFollowing.rename(b.id, ' ')).toThrow('A feed needs a name.')
    feedsFollowing.unsubscribe(a.id)
    expect(store.list().map((f) => f.id)).toEqual([b.id])
    expect(reading.page('INBOX').messages.every((m) => m.feed === b.id)).toBe(true)
  })

  it('follows a feed at another address, keeping its items', async () => {
    pages['/front.xml'] = { body: rss(3, 1, 'Front') }
    pages['/curated.xml'] = { body: rss(5, 3, 'Curated'), etag: '"c1"' }
    pages['/other.xml'] = { body: rss(1, 1, 'Other') }
    const { id } = await feedsFollowing.subscribe(`${base}/front.xml`, { folder: 'Reading' })
    feedsFollowing.rename(id, 'Mine')
    feedsItems.markSeen([reading.page(id).messages.find((m) => m.subject === 'Post 3').uid], true)
    await feedsFollowing.changeAddress(id, `${base}/curated.xml`)
    expect(store.list()).toEqual([expect.objectContaining({ id, url: `${base}/curated.xml`, title: 'Mine', folder: 'Reading', error: null })])
    const { messages } = reading.page(id)
    expect(messages.map((m) => [m.subject, m.seen])).toEqual([['Post 5', false], ['Post 4', false], ['Post 3', true], ['Post 2', false], ['Post 1', false]])
    asked = []
    await feedsFetching.fetchFeed(id)
    expect(asked).toEqual([{ path: '/curated.xml', etag: '"c1"' }])

    await feedsFollowing.subscribe(`${base}/other.xml`)
    await expect(feedsFollowing.changeAddress(id, `${base}/other.xml`)).rejects.toThrow('You already follow Other.')
    expect(store.list().find((f) => f.id === id).url).toBe(`${base}/curated.xml`)
  })

  it('puts feeds in folders', async () => {
    pages['/a.xml'] = { body: rss(2, 1, 'A') }
    pages['/b.xml'] = { body: rss(3, 1, 'B') }
    pages['/c.xml'] = { body: rss(1, 1, 'C') }
    const a = await feedsFollowing.subscribe(`${base}/a.xml`, { folder: ' Tech ' })
    const b = await feedsFollowing.subscribe(`${base}/b.xml`)
    const c = await feedsFollowing.subscribe(`${base}/c.xml`)
    feedsFolders.moveToFolder(b.id, 'Tech')
    feedsFolders.moveToFolder(c.id, 'Art')
    expect(store.list().map((f) => [f.title, f.folder])).toEqual([
      ['A', 'Tech'],
      ['B', 'Tech'],
      ['C', 'Art'],
    ])
    expect(feedsFolders.sidebarFolders().slice(4)).toEqual([
      { path: 'folder:Art', name: 'Art', role: 'folder' },
      { path: 'folder:Tech', name: 'Tech', role: 'folder' },
      expect.objectContaining({ path: a.id, parent: 'folder:Tech' }),
      expect.objectContaining({ path: b.id, parent: 'folder:Tech' }),
      expect.objectContaining({ path: c.id, parent: 'folder:Art' }),
    ])
    expect(subjects(reading.page('folder:Tech').messages).sort()).toEqual(['Post 1', 'Post 1', 'Post 2', 'Post 2', 'Post 3'])
    expect(reading.search('folder:Art', 'post')).toHaveLength(1)
    expect(reading.search('INBOX', 'post in:art')).toHaveLength(1)
    expect(reading.search('INBOX', 'post -in:tech')).toHaveLength(1)
    expect(reading.search('INBOX', 'post in:anywhere')).toHaveLength(6)
    expect(reading.unreadByPlace()).toEqual({ INBOX: 6, today: 0, [a.id]: 2, [b.id]: 3, [c.id]: 1, 'folder:Tech': 5, 'folder:Art': 1 })

    const db = new DatabaseSync(join(dir, 'feeds.db'))
    db.prepare('UPDATE feeds SET checked = ?').run(new Date(Date.now() - 3 * 60_000).toISOString())
    db.close()
    asked = []
    await feedsFetching.fetchOpened('folder:Tech')
    expect(asked.map((x) => x.path).sort()).toEqual(['/a.xml', '/b.xml'])
    expect(feedsFetching.feedsIn('folder:Art').map((f) => f.id)).toEqual([c.id])
    expect(feedsFetching.feedsIn(a.id).map((f) => f.id)).toEqual([a.id])
    expect(feedsFetching.feedsIn('INBOX')).toHaveLength(3)

    feedsFolders.moveToFolder(c.id, '')
    expect(feedsFolders.sidebarFolders().filter((f) => f.role === 'folder').map((f) => f.name)).toEqual(['Art', 'Tech'])
    expect(store.list().find((f) => f.id === c.id)?.folder).toBeNull()
    feedsFolders.moveToFolder(c.id, 'art')
    expect(store.list().find((f) => f.id === c.id)?.folder).toBe('Art')
  })

  it('makes, renames, merges and deletes empty folders', async () => {
    pages['/a.xml'] = { body: rss(1, 1, 'A') }
    pages['/b.xml'] = { body: rss(1, 1, 'B') }
    const a = await feedsFollowing.subscribe(`${base}/a.xml`, { folder: 'Tech' })
    const b = await feedsFollowing.subscribe(`${base}/b.xml`, { folder: 'Art' })
    const named = () => feedsFolders.sidebarFolders().filter((f) => f.role === 'folder').map((f) => f.name)
    expect(feedsFolders.addFolder('  Later  ')).toBe('Later')
    expect(() => feedsFolders.addFolder('later')).toThrow('There is already a folder named later.')
    expect(feedsFolders.addFolder('Ärger')).toBe('Ärger')
    expect(() => feedsFolders.addFolder('ärger')).toThrow('There is already a folder named ärger.')
    feedsFolders.deleteFolder('ÄRGER')
    expect(() => feedsFolders.addFolder(' ')).toThrow('A folder needs a name.')
    expect(named()).toEqual(['Art', 'Later', 'Tech'])

    expect(feedsFolders.renameFolder('Tech', 'Technology')).toBe('Technology')
    expect(store.list().find((f) => f.id === a.id)?.folder).toBe('Technology')
    expect(feedsFolders.renameFolder('Technology', 'technology')).toBe('technology')
    expect(feedsFolders.renameFolder('technology', 'Art')).toBe('Art')
    expect(named()).toEqual(['Art', 'Later'])
    expect(store.list().map((f) => f.folder)).toEqual(['Art', 'Art'])
    expect(() => feedsFolders.renameFolder('Gone', 'X')).toThrow('There is no folder named Gone.')

    feedsFolders.deleteFolder('Art')
    expect(named()).toEqual(['Later'])
    expect(store.list().map((f) => [f.id, f.folder])).toEqual([
      [a.id, null],
      [b.id, null],
    ])
    expect(feedsFollowing.exportOpml()).toContain('<outline text="Later" title="Later">')

    feedsFolders.moveToFolder(a.id, 'Tech')
    feedsFolders.deleteFolder('tech')
    expect(store.list().find((f) => f.id === a.id)?.folder).toBeNull()
    feedsFolders.moveToFolder('nobody', 'Ghosts')
    expect(named()).toEqual(['Later'])
  })

  it('keeps a renamed folder’s place in the sidebar and whether it is collapsed', () => {
    feedsFolders.addFolder('Tech')
    feedsFolders.addFolder('Art')
    const [tech, art, techNow] = ['Tech', 'Art', 'Technology'].map(folderPath)
    updateSettings({ sidebar: { order: { feeds: [tech, art] }, collapsed: [foldKey(FEEDS, tech), foldKey('a1', tech)] } })
    feedsFolders.renameFolder('Tech', 'Technology')
    expect(settings().sidebar).toMatchObject({ order: { feeds: [techNow, art] }, collapsed: [foldKey(FEEDS, techNow), foldKey('a1', tech)] })
  })
})

describe('fetching as the sites ask', () => {
  const minutes = (n) => Date.now() + n * 60_000
  const paths = () => asked.map((a) => a.path)

  it('waits as long as a site that answers 429 asks', async () => {
    pages['/feed.xml'] = { body: rss(2) }
    const feed = await feedsFollowing.subscribe(`${base}/feed.xml`)
    pages['/feed.xml'] = { status: 429, body: '', headers: { 'retry-after': '3600' } }
    await feedsFetching.fetchFeed(feed.id)
    expect(store.list()[0].error).toMatch(/429/)
    asked = []
    await feedsFetching.fetchOpened(feed.id, minutes(30))
    expect(paths()).toEqual([])
    pages['/feed.xml'] = { body: rss(3) }
    expect((await feedsFetching.fetchOpened(feed.id, minutes(61))).added).toBe(1)
    expect(paths()).toEqual(['/feed.xml'])
  })

  it('waits as long as the feed may be kept', async () => {
    const expires = new Date(minutes(40)).toUTCString()
    for (const [path, headers, body, wait] of [
      ['/cached.xml', { 'cache-control': 'public, max-age=1800' }, rss(2), 30],
      ['/expires.xml', { expires }, rss(2), 40],
      ['/ttl.xml', {}, rss(2).replace('<channel>', '<channel><ttl>45</ttl>'), 45],
      ['/long.xml', { 'cache-control': 'max-age=31536000' }, rss(2), 60],
    ]) {
      pages[path] = { body, headers }
      const feed = await feedsFollowing.subscribe(`${base}${path}`)
      asked = []
      await feedsFetching.fetchOpened(feed.id, minutes(wait - 2))
      expect(paths(), path).toEqual([])
      await feedsFetching.fetchOpened(feed.id, minutes(wait + 2))
      expect(paths(), path).toEqual([path])
    }
  })

  it('keeps a feed’s new address only when it moved for good', async () => {
    pages['/old.xml'] = { status: 301, body: '', headers: { location: `${base}/new.xml` } }
    pages['/new.xml'] = { body: rss(2) }
    pages['/for-now.xml'] = { body: rss(2, 1, 'Moving') }
    const feed = await feedsFollowing.subscribe(`${base}/for-now.xml`)
    const moved = await feedsFollowing.subscribe(`${base}/old.xml`)
    expect(moved.url).toBe(`${base}/new.xml`)

    pages['/for-now.xml'] = { status: 302, body: '', headers: { location: `${base}/elsewhere.xml` } }
    pages['/elsewhere.xml'] = { body: rss(3, 1, 'Moving') }
    expect((await feedsFetching.fetchFeed(feed.id)).added).toBe(1)
    expect(store.list().find((f) => f.id === feed.id).url).toBe(`${base}/for-now.xml`)

    pages['/for-now.xml'] = { status: 308, body: '', headers: { location: `${base}/elsewhere.xml` } }
    await feedsFetching.fetchFeed(feed.id)
    expect(store.list().find((f) => f.id === feed.id).url).toBe(`${base}/elsewhere.xml`)
  })

  it('follows a feed at the address it was asked for when moved for now', async () => {
    pages['/feed'] = { status: 302, body: '', headers: { location: `${base}/feed?session=abc` } }
    pages['/feed?session=abc'] = { body: rss(2) }
    expect((await feedsFollowing.subscribe(`${base}/feed`)).url).toBe(`${base}/feed`)
    pages['/blog'] = { type: 'text/html', body: `<html><head><link rel="alternate" type="application/rss+xml" href="/posts"></head></html>` }
    pages['/posts'] = { status: 307, body: '', headers: { location: `${base}/posts?token=1` } }
    pages['/posts?token=1'] = { body: rss(2, 1, 'Posts') }
    expect((await feedsFollowing.subscribe(`${base}/blog`)).url).toBe(`${base}/posts`)
  })

  it('shows a new item first in a feed that gives every item one ID', async () => {
    const same = (...ns) => `<?xml version="1.0"?><rss version="2.0"><channel><title>Same</title><link>${base}/</link>${ns.map((n) => `<item><title>Post ${n}</title><link>${base}/posts/${n}</link><guid isPermaLink="false">same</guid><pubDate>${new Date(Date.UTC(2026, 9, n, 8)).toUTCString()}</pubDate></item>`).join('')}</channel></rss>`
    pages['/same.xml'] = { body: same(2, 1) }
    const feed = await feedsFollowing.subscribe(`${base}/same.xml`)
    feedsItems.markSeen(reading.page('INBOX').messages.map((m) => m.uid), true)
    pages['/same.xml'] = { body: same(3, 2, 1) }
    await feedsFetching.fetchFeed(feed.id)
    expect(subjects(reading.page('INBOX').messages)).toEqual(['Post 3', 'Post 2', 'Post 1'])
    expect(subjects(reading.page('unread').messages)).toEqual(['Post 3'])
    pages['/same.xml'] = { body: same(4, 3, 2, 1) }
    await feedsFetching.fetchFeed(feed.id)
    expect(subjects(reading.page('unread').messages)).toEqual(['Post 4', 'Post 3'])
    expect(reading.page('INBOX').messages).toHaveLength(4)
  })

  it('stops fetching a feed its site says is gone, until it is fetched by hand', async () => {
    pages['/feed.xml'] = { body: rss(2) }
    const feed = await feedsFollowing.subscribe(`${base}/feed.xml`)
    pages['/feed.xml'] = { status: 410, body: '' }
    await feedsFetching.fetchFeed(feed.id)
    expect(store.list()[0].error).toMatch(/gone/i)
    asked = []
    await feedsFetching.fetchOpened(feed.id, minutes(7 * 24 * 60))
    expect(paths()).toEqual([])
    pages['/feed.xml'] = { body: rss(3) }
    expect((await feedsFetching.fetchFeed(feed.id)).added).toBe(1)
    expect(store.list()[0].error).toBeNull()
  })
})

describe('feed items as messages', () => {
  let feed
  beforeEach(async () => {
    pages['/feed.xml'] = { body: rss(3) }
    feed = await feedsFollowing.subscribe(`${base}/feed.xml`)
  })

  it('lists items as the list shows messages, from their feed', () => {
    const [three] = reading.page('INBOX').messages
    expect(three).toEqual({
      id: `feeds:INBOX:${three.uid}`,
      accountId: 'feeds',
      folder: 'INBOX',
      uid: three.uid,
      messageId: `<${three.uid}@feeds.dispatch.invalid>`,
      parents: [],
      threadId: null,
      from: { name: 'Example', address: `${base}/feed.xml` },
      to: [],
      subject: 'Post 3',
      date: '2026-10-03T08:00:00.000Z',
      woke: null,
      seen: false,
      starred: false,
      draft: false,
      bulk: true,
      snippet: 'Words of post 3',
      feed: feed.id,
      link: `${base}/posts/3`,
      external: null,
      version: 0,
    })
  })

  it('reads an item with the page it links to, leaving it unread', async () => {
    const [three] = reading.page('INBOX').messages
    expect(await reading.message(three.uid)).toMatchObject({ subject: 'Post 3', html: '<p>Words of post 3</p>', link: `${base}/posts/3`, attachments: [] })
    expect(reading.page('INBOX').messages[0].seen).toBe(false)
  })

  it('shows the whole article from the page an item links to, fetching it once', async () => {
    const words = 'Feeds keep the web open to anyone who wants to follow it. '.repeat(20)
    pages['/posts/3'] = {
      type: 'text/html; charset=utf-8',
      body: `<html><head><title>Post 3</title></head><body><nav><a href="/">Home</a></nav>
        <article><h1>Post 3</h1><p>Words of post 3. ${words}</p><p><img src="/pictures/3.png" alt="A picture"> <a href="more">More</a></p><p>${words}</p></article>
        <footer>Footer</footer></body></html>`,
    }
    const [three] = reading.page('INBOX').messages
    const read = await reading.message(three.uid)
    expect(read.html).toContain('Feeds keep the web open')
    expect(read.html).not.toContain('Footer')
    expect(read.html).toContain(`src="${base}/pictures/3.png"`)
    expect(read.html).toContain(`href="${base}/posts/more"`)
    expect(subjects(reading.search('INBOX', 'anyone'))).toEqual(['Post 3'])
    await reading.message(three.uid)
    expect(asked.filter((a) => a.path === '/posts/3')).toHaveLength(1)
  })

  it('reads the page of a post its feed corrects again', async () => {
    const words = 'Feeds keep the web open to anyone who wants to follow it. '.repeat(20)
    const article = (said: string) => ({ type: 'text/html', body: `<html><body><article><p>Words of post 3. ${said} ${words}</p><p>${words}</p></article></body></html>` })
    pages['/posts/3'] = article('As first posted.')
    const [three] = reading.page('INBOX').messages
    expect((await reading.message(three.uid)).html).toContain('As first posted.')
    pages['/posts/3'] = article('As corrected.')
    pages['/feed.xml'] = { body: rss(3).replace('Words of post 3', 'Words of post 3, put right') }
    await feedsFetching.fetchFeed(feed.id)
    expect((await reading.message(three.uid)).html).toContain('As corrected.')
  })

  it('shows what the feed sent at once while a slow page is fetched', async () => {
    const words = 'Feeds keep the web open to anyone who wants to follow it. '.repeat(20)
    pages['/posts/3'] = { type: 'text/html', after: 3000, body: `<html><body><article><p>Words of post 3. ${words}</p><p>${words}</p></article></body></html>` }
    const [three] = reading.page('INBOX').messages
    const started = Date.now()
    const first = await reading.message(three.uid)
    expect(Date.now() - started).toBeLessThan(2000)
    expect(first).toMatchObject({ html: '<p>Words of post 3</p>', fetching: true })
    const whole = await reading.message(three.uid, { whole: true })
    expect(whole.html).toContain('Feeds keep the web open')
    expect(whole.fetching).toBeUndefined()
    expect(asked.filter((a) => a.path === '/posts/3')).toHaveLength(1)
  })

  it('shows only what the feed sends when whole articles are off, and the article again when on', async () => {
    const words = 'Feeds keep the web open to anyone who wants to follow it. '.repeat(20)
    pages['/posts/3'] = { type: 'text/html', body: `<html><body><article><p>Words of post 3. ${words}</p><p>${words}</p></article></body></html>` }
    pages['/posts/2'] = pages['/posts/3']
    const [three, two] = reading.page('INBOX').messages
    expect((await reading.message(three.uid)).html).toContain('Feeds keep the web open')
    feedsFollowing.setArticles(feed.id, false)
    expect(store.list()[0].articles).toBe(false)
    expect(feedsFolders.sidebarFolders().find((f) => f.path === feed.id).articles).toBe(false)
    expect((await reading.message(three.uid)).html).toBe('<p>Words of post 3</p>')
    expect((await reading.message(two.uid)).html).toBe('<p>Words of post 2</p>')
    expect(asked.filter((a) => a.path === '/posts/2')).toHaveLength(0)

    feedsFollowing.setArticles(feed.id, true)
    expect((await reading.message(two.uid)).html).toContain('Feeds keep the web open')
  })

  it('keeps what the feed sent when the page has no more', async () => {
    pages['/posts/3'] = { type: 'text/html', body: '<html><body><article><p>Words of post 3</p></article></body></html>' }
    const [three, two] = reading.page('INBOX').messages
    expect((await reading.message(three.uid)).html).toBe('<p>Words of post 3</p>')
    await reading.message(three.uid)
    expect(asked.filter((a) => a.path === '/posts/3')).toHaveLength(1)

    expect((await reading.message(two.uid)).html).toBe('<p>Words of post 2</p>')
    await reading.message(two.uid)
    expect(asked.filter((a) => a.path === '/posts/2')).toHaveLength(1)
  })

  it('keeps what the feed sent when the page is about something else', async () => {
    const other = 'Featured podcasts, with an episode every week and the people who host them. '.repeat(20)
    pages['/posts/3'] = { type: 'text/html', body: `<html><body><p>Words of post 3</p><div id="podcasts"><h2>Featured podcasts</h2><p>${other}</p><p>${other}</p></div></body></html>` }
    const [three] = reading.page('INBOX').messages
    expect((await reading.message(three.uid)).html).toBe('<p>Words of post 3</p>')
    expect(asked.filter((a) => a.path === '/posts/3')).toHaveLength(1)
  })

  it('takes what the feed says of a changed item without marking it unread', async () => {
    const [three] = reading.page('INBOX').messages
    feedsItems.markSeen([three.uid], true)
    pages['/feed.xml'] = { body: rss(3).replace('Post 3</title>', 'Post 3, corrected</title>').replace('Words of post 3', 'Words of post 3, put right') }
    expect(await feedsFetching.fetchFeed(feed.id)).toEqual({ added: 0, edited: 1, errorsChanged: 0 })
    const [now] = reading.page('INBOX').messages
    expect(now).toMatchObject({ uid: three.uid, subject: 'Post 3, corrected', snippet: 'Words of post 3, put right', seen: true, date: three.date })
    expect((await reading.message(three.uid)).html).toBe('<p>Words of post 3, put right</p>')
    expect(subjects(reading.search('INBOX', 'corrected'))).toEqual(['Post 3, corrected'])
  })

  it('counts the versions of an item its feed corrects', async () => {
    const version = () => reading.page('INBOX').messages[0].version
    expect(version()).toBe(0)
    expect(await feedsFetching.fetchFeed(feed.id)).toEqual({ added: 0, edited: 0, errorsChanged: 0 })
    expect(version()).toBe(0)
    pages['/feed.xml'] = { body: rss(3).replace('Words of post 3', 'Words of post 3, put right') }
    await feedsFetching.fetchFeed(feed.id)
    expect(version()).toBe(1)
    pages['/feed.xml'] = { body: rss(3).replace('Words of post 3', 'Words of post 3, put right again') }
    await feedsFetching.fetchFeed(feed.id)
    expect(version()).toBe(2)
  })

  it('shows what a linked post says rather than the page it links to', async () => {
    const said = 'Patel and Johnson are fair and astute, but far more positive about the phone than me.'
    const quoted = `<blockquote><p>${said}</p></blockquote>`
    pages['/linked.xml'] = {
      type: 'application/atom+xml',
      body: `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Linked</title><link rel="alternate" href="${base}/"/>
        <entry><title>The Review</title><link rel="alternate" type="text/html" href="http://localhost:${server.address().port}/review"/>
        <link rel="shorturl" href="http://df4.us/xo4"/><link rel="related" type="text/html" href="${base}/linked/review"/>
        <id>tag:linked,2026:1</id><published>2026-10-23T16:52:56Z</published>
        <content type="html">${quoted.replace(/</g, '&lt;')}</content></entry></feed>`,
    }
    const review = 'The phone folds, and every time you open it you rotate it. '.repeat(40)
    pages['/review'] = { type: 'text/html', body: `<html><body><article><p>${said}</p><p>${review}</p></article></body></html>` }
    pages['/linked/review'] = { type: 'text/html', body: `<html><body><article>${quoted}</article></body></html>` }
    const linked = await feedsFollowing.subscribe(`${base}/linked.xml`)
    const [item] = reading.page(linked.id).messages
    const read = await reading.message(item.uid)
    expect(read.html).toBe(quoted)
    expect(item.link).toBe(`${base}/linked/review`)
    expect(read).toMatchObject({ link: `${base}/linked/review`, external: `http://localhost:${server.address().port}/review` })
    expect(asked.some((a) => a.path === '/review')).toBe(false)

    const db = new DatabaseSync(join(dir, 'feeds.db'))
    db.prepare("UPDATE items SET link = ?, external = NULL, article = '<p>The review</p>', text = 'The review' WHERE uid = ?").run(read.external, item.uid)
    db.close()
    await feedsFetching.fetchFeed(linked.id)
    expect(await reading.message(item.uid)).toMatchObject({ html: quoted, link: `${base}/linked/review`, external: read.external })
  })

  it('shows the article of an item the feed gave only a title, when the page says that title', async () => {
    const db = new DatabaseSync(join(dir, 'feeds.db'))
    const [three, two] = reading.page('INBOX').messages
    db.prepare("UPDATE items SET html = '<a>Comments</a>', text = 'Comments' WHERE uid IN (?, ?)").run(three.uid, two.uid)
    db.close()
    const words = 'Feeds keep the web open to anyone who wants to follow it. '.repeat(20)
    pages['/posts/3'] = { type: 'text/html', body: `<html><head><title>Post 3</title></head><body><article><p>${words}</p><p>${words}</p></article></body></html>` }
    pages['/posts/2'] = { type: 'text/html', body: `<html><head><title>Something else</title></head><body><article><p>${words}</p><p>${words}</p></article></body></html>` }
    expect((await reading.message(three.uid)).html).toContain('Feeds keep the web open')
    expect((await reading.message(two.uid)).html).toBe('<a>Comments</a>')
  })

  it('keeps a picture item rather than the page it links to', async () => {
    const db = new DatabaseSync(join(dir, 'feeds.db'))
    const [three] = reading.page('INBOX').messages
    db.prepare("UPDATE items SET html = '<img src=\"https://imgs.example/comics/3.png\" alt=\"\">', text = '' WHERE uid = ?").run(three.uid)
    db.close()
    const words = 'Comics I enjoy, and where to find them on the web. '.repeat(20)
    pages['/posts/3'] = { type: 'text/html', body: `<html><head><title>Post 3</title></head><body><article><img src="/ads/1.png"><p>${words}</p><p>${words}</p></article></body></html>` }
    expect((await reading.message(three.uid)).html).toBe('<img src="https://imgs.example/comics/3.png" alt="">')
  })

  it('shows embeds as links', async () => {
    const db = new DatabaseSync(join(dir, 'feeds.db'))
    const [three] = reading.page('INBOX').messages
    const embeds = [
      '<iframe width="560" src="https://www.youtube-nocookie.com/embed/aNmKghTvj0E?rel=0&amp;autoplay=0" allowfullscreen></iframe>',
      '<iframe src="//datawrapper.example/rfiFi/31/"></iframe>',
      '<iframe src="https://77cdfb45-0c56.substackcode.com/render/1"></iframe>',
      '<iframe title="Rents &amp; wages" src="https://charts.example/1"></iframe>',
      '<iframe src="javascript:alert(1)"></iframe>',
    ]
    db.prepare('UPDATE items SET html = ? WHERE uid = ?').run(`<p>Watch this.</p>${embeds.join('')}<img alt="<iframe src=//youtube.com/embed/AAAAAAAAAAA></iframe>">`, three.uid)
    db.close()
    expect((await reading.message(three.uid)).html).toBe(
      '<p>Watch this.</p>' +
        '<p><a class="dispatch-video" href="https://www.youtube.com/watch?v=aNmKghTvj0E"><img src="https://i.ytimg.com/vi/aNmKghTvj0E/hqdefault.jpg" alt=""></a></p>' +
        '<p><a class="dispatch-embed" href="https://datawrapper.example/rfiFi/31/">datawrapper.example</a></p>' +
        '<p><a class="dispatch-embed" href="https://77cdfb45-0c56.substackcode.com/render/1">substackcode.com</a></p>' +
        '<p><a class="dispatch-embed" href="https://charts.example/1">Rents &amp; wages</a></p>' +
        '<iframe src="javascript:alert(1)"></iframe>' +
        '<img alt="<iframe src=//youtube.com/embed/AAAAAAAAAAA></iframe>">',
    )
  })

  it('labels a collapsed section with its label to expand', async () => {
    const db = new DatabaseSync(join(dir, 'feeds.db'))
    const [three] = reading.page('INBOX').messages
    const collapsed =
      '<div class="collapsed-content" data-expand-label="Show more" data-collapse-label="Show less"><details><summary class="collapsed-content-toggle">' +
      '<span><span class="collapsed-content-toggle-label-more">Show more</span><span class="collapsed-content-toggle-label-less">Show less</span></span>' +
      '</summary><div><p>Methodology.</p></div></details></div>'
    db.prepare('UPDATE items SET html = ? WHERE uid = ?').run(collapsed, three.uid)
    db.close()
    expect((await reading.message(three.uid)).html).toBe(
      '<div class="collapsed-content" data-expand-label="Show more" data-collapse-label="Show less"><details><summary class="collapsed-content-toggle">Show more</summary><div><p>Methodology.</p></div></details></div>',
    )
  })

  it('keeps an episode’s player rather than a page of buttons', async () => {
    const db = new DatabaseSync(join(dir, 'feeds.db'))
    const [three] = reading.page('INBOX').messages
    const episode = '<p>A bonus podcast.</p><audio controls preload="none" src="https://media.example/3.mp3"></audio>'
    db.prepare('UPDATE items SET html = ?, text = ? WHERE uid = ?').run(episode, 'A bonus podcast.', three.uid)
    db.close()
    const words = 'A bonus podcast about feeds and the open web. '.repeat(20)
    pages['/posts/3'] = { type: 'text/html', body: `<html><head><title>Post 3</title></head><body><article><p>Playback speed</p><p>Share post</p><p>${words}</p><p>${words}</p></article></body></html>` }
    expect((await reading.message(three.uid)).html).toBe(episode)
  })

  it('tries the page again the next time when it could not be reached', async () => {
    const db = new DatabaseSync(join(dir, 'feeds.db'))
    const [three] = reading.page('INBOX').messages
    db.prepare('UPDATE items SET link = ? WHERE uid = ?').run('http://127.0.0.1:1/nowhere', three.uid)
    expect((await reading.message(three.uid)).html).toBe('<p>Words of post 3</p>')
    expect(db.prepare('SELECT article_checked FROM items WHERE uid = ?').get(three.uid).article_checked).toBeNull()
    db.close()
  })

  it.each([429, 500, 503])('tries the page again the next time after a %i', async (status) => {
    const words = 'Feeds keep the web open to anyone who wants to follow it. '.repeat(20)
    pages['/posts/3'] = { status, type: 'text/html', body: '' }
    const [three] = reading.page('INBOX').messages
    expect(await reading.message(three.uid)).toMatchObject({ html: '<p>Words of post 3</p>', articleFailed: true })
    pages['/posts/3'] = { type: 'text/html', body: `<html><body><article><p>Words of post 3. ${words}</p><p>${words}</p></article></body></html>` }
    const read = await reading.message(three.uid)
    expect(read.html).toContain('Feeds keep the web open')
    expect(read).not.toHaveProperty('articleFailed')
  })

  it('does not try a page again that is not there', async () => {
    pages['/posts/3'] = { status: 404, type: 'text/html', body: '' }
    const [three] = reading.page('INBOX').messages
    expect(await reading.message(three.uid)).not.toHaveProperty('articleFailed')
    await reading.message(three.uid)
    expect(asked.filter((a) => a.path === '/posts/3')).toHaveLength(1)
  })

  it('shows only what the feed sends once whole articles are turned off while one is fetched', async () => {
    const words = 'Feeds keep the web open to anyone who wants to follow it. '.repeat(20)
    pages['/posts/3'] = { type: 'text/html', after: 300, body: `<html><body><article><p>Words of post 3. ${words}</p><p>${words}</p></article></body></html>` }
    const [three] = reading.page('INBOX').messages
    const read = reading.message(three.uid, { whole: true })
    feedsFollowing.setArticles(feed.id, false)
    expect((await read).html).toBe('<p>Words of post 3</p>')
  })

  it('says when the article of an item sent without text could not be fetched, and tries again the next time', async () => {
    const db = new DatabaseSync(join(dir, 'feeds.db'))
    const [three, two] = reading.page('INBOX').messages
    db.prepare("UPDATE items SET html = NULL, text = '' WHERE uid = ?").run(three.uid)
    db.close()
    pages['/posts/3'] = pages['/posts/2'] = { status: 404, type: 'text/html', body: '' }
    expect((await reading.message(three.uid)).articleFailed).toBe(true)
    expect((await reading.message(three.uid, { whole: true })).articleFailed).toBe(true)
    expect(await reading.message(two.uid)).not.toHaveProperty('articleFailed')
    const words = 'Feeds keep the web open to anyone who wants to follow it. '.repeat(20)
    pages['/posts/3'] = { type: 'text/html', body: `<html><head><title>Post 3</title></head><body><article><p>${words}</p><p>${words}</p></article></body></html>` }
    const read = await reading.message(three.uid)
    expect(read.html).toContain('Feeds keep the web open')
    expect(read).not.toHaveProperty('articleFailed')
  })

  it('lists and searches what is unread in all feeds', () => {
    const [, two] = reading.page('INBOX').messages
    feedsItems.markSeen([two.uid], true)
    feedsItems.star([two.uid], true)
    expect(subjects(reading.page('unread').messages)).toEqual(['Post 3', 'Post 1'])
    expect(subjects(reading.page(feed.id).messages)).toEqual(['Post 3', 'Post 2', 'Post 1'])
    expect(subjects(reading.page('INBOX').messages)).toEqual(['Post 3', 'Post 2', 'Post 1'])
    expect(subjects(reading.search('unread', 'post'))).toEqual(['Post 3', 'Post 1'])
    expect(subjects(reading.search('starred', 'post'))).toEqual(['Post 2'])
    expect(reading.unreadByPlace()).toEqual({ INBOX: 2, today: 0, [feed.id]: 2 })
    expect(feedsFolders.sidebarFolders().map((f) => f.name)).toEqual(['All feeds', 'Today', 'Unread', 'Starred', 'Example'])
  })

  it('lists in Today what came since the day began here', () => {
    const [three, two] = reading.page('INBOX').messages
    const now = new Date()
    const db = new DatabaseSync(join(dir, 'feeds.db'))
    db.prepare('UPDATE items SET date = ? WHERE uid = ?').run(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 1).toISOString(), three.uid)
    db.prepare('UPDATE items SET date = ? WHERE uid = ?').run(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 23, 59).toISOString(), two.uid)
    db.close()
    expect(subjects(reading.page('today').messages)).toEqual(['Post 3'])
    expect(reading.unreadByPlace(now)).toEqual({ INBOX: 3, today: 1, [feed.id]: 3 })
    feedsItems.markSeen([three.uid], true)
    expect(reading.unreadByPlace(now).today).toBe(0)
    expect(subjects(reading.page('today').messages)).toEqual(['Post 3'])
  })

  it('leaves out of Today what is dated after the day', () => {
    const [three, two] = reading.page('INBOX').messages
    const now = new Date()
    const db = new DatabaseSync(join(dir, 'feeds.db'))
    db.prepare('UPDATE items SET date = ? WHERE uid = ?').run(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 1).toISOString(), two.uid)
    db.prepare('UPDATE items SET date = ? WHERE uid = ?').run(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 20).toISOString(), three.uid)
    db.close()
    expect(subjects(reading.page('today').messages)).toEqual(['Post 2'])
    expect(reading.unreadByPlace(now).today).toBe(1)
  })

  it('finds what a folder shows unread', () => {
    const [three, two, one] = reading.page('INBOX').messages
    feedsItems.markSeen([one.uid], true)
    feedsItems.star([two.uid], true)
    expect(reading.unreadUids('starred')).toEqual([two.uid])
    expect(reading.unreadUids(feed.id)).toEqual([two.uid, three.uid])
    feedsItems.markSeen([two.uid, three.uid], true)
    expect(reading.unreadUids('INBOX')).toEqual([])
  })

  it('stars and deletes, and undoes each as mail is', async () => {
    const [three, two, one] = reading.page(feed.id).messages
    feedsItems.star([two.uid], true)
    expect(subjects(reading.page('starred').messages)).toEqual(['Post 2'])

    const deleted = feedsItems.move('INBOX', [one], { role: 'trash' })
    expect(deleted).toEqual({ accountId: 'feeds', from: 'trash', to: 'INBOX', messages: [{ was: one.uid, uid: one.uid, messageId: one.messageId }] })
    expect(subjects(reading.page('INBOX').messages)).toEqual(['Post 3', 'Post 2'])
    await expect(reading.message(one.uid)).rejects.toThrow('This item is gone.')
    expect(feedsItems.restore(deleted)).toEqual([{ was: one.uid, uid: one.uid }])
    expect(subjects(reading.page('INBOX').messages)).toEqual(['Post 3', 'Post 2', 'Post 1'])

    for (const role of ['archive', 'spam', 'inbox']) expect(() => feedsItems.move(feed.id, [three], { role })).toThrow('Feed items can only be marked read or deleted.')
  })

  it('searches words, feeds and flags', () => {
    const [three] = reading.page('INBOX').messages
    feedsItems.markSeen([three.uid], true)
    const now = new Date('2026-10-04T00:00:00Z')
    expect(subjects(reading.search('INBOX', 'post', now))).toEqual(['Post 3', 'Post 2', 'Post 1'])
    expect(subjects(reading.search('INBOX', '"words of post 2"', now))).toEqual(['Post 2'])
    expect(subjects(reading.search('INBOX', 'is:unread', now))).toEqual(['Post 2', 'Post 1'])
    expect(subjects(reading.search('INBOX', 'from:example -subject:"post 1"', now))).toEqual(['Post 3', 'Post 2'])
    expect(subjects(reading.search('INBOX', 'newer_than:2d', now))).toEqual(['Post 3', 'Post 2'])
    expect(subjects(reading.search('INBOX', 'from:nobody', now))).toEqual([])
    expect(subjects(reading.search('INBOX', 'title:"post 2"', now))).toEqual(['Post 2'])
    expect(subjects(reading.search('INBOX', 'in:example', now))).toEqual(['Post 3', 'Post 2', 'Post 1'])
    expect(subjects(reading.search('INBOX', 'in:elsewhere', now))).toEqual([])
    expect(subjects(reading.search('INBOX', '"words of post 2" OR -is:unread', now))).toEqual(['Post 3', 'Post 2'])
  })

  it('finds nothing for a term only mail has, and everything without it', () => {
    const now = new Date('2026-10-04T00:00:00Z')
    expect(subjects(reading.search('INBOX', 'from:nobody OR label:x', now))).toEqual([])
    expect(subjects(reading.search('INBOX', 'post has:attachment', now))).toEqual([])
    expect(subjects(reading.search('INBOX', 'post is:done', now))).toEqual([])
    expect(subjects(reading.search('INBOX', 'post -has:attachment', now))).toEqual(['Post 3', 'Post 2', 'Post 1'])
  })

  it('finds German words typed with or without umlauts', async () => {
    pages['/de.xml'] = {
      body: `<?xml version="1.0"?><rss version="2.0"><channel><title>Süddeutsche</title><link>${base}/</link>
        <item><title>Grüße aus Zürich</title><link>${base}/de/1</link><guid>de-1</guid><pubDate>${new Date(Date.UTC(2026, 9, 3, 8)).toUTCString()}</pubDate><description>An der Hauptstraße</description></item></channel></rss>`,
    }
    const de = await feedsFollowing.subscribe(`${base}/de.xml`)
    for (const q of ['zuerich', 'zurich', 'zürich', 'hauptstrasse', 'hauptstraße', 'subject:gruesse', 'subject:grüße', 'from:sueddeutsche', 'from:süddeutsche']) expect(subjects(reading.search(de.id, q)), q).toEqual(['Grüße aus Zürich'])
    expect(reading.search(de.id, 'zuerichs')).toEqual([])
  })

  it('keeps an item a month after it is read', () => {
    const [three, two, one] = reading.page('INBOX').messages
    feedsItems.markSeen([one.uid], true, new Date('2026-12-01T00:00:00Z'))
    feedsItems.forgetOldRead(new Date('2026-12-15T00:00:00Z').getTime())
    expect(subjects(reading.page(store.list()[0].id).messages)).toEqual(['Post 3', 'Post 2', 'Post 1'])
    feedsItems.forgetOldRead(new Date('2027-01-05T00:00:00Z').getTime())
    expect(subjects(reading.page(store.list()[0].id).messages)).toEqual(['Post 3', 'Post 2'])
    feedsItems.markSeen([two.uid], true, new Date('2026-12-01T00:00:00Z'))
    feedsItems.markSeen([two.uid], false)
    feedsItems.markSeen([two.uid], true, new Date('2027-01-04T00:00:00Z'))
    feedsItems.forgetOldRead(new Date('2027-01-05T00:00:00Z').getTime())
    expect(subjects(reading.page(store.list()[0].id).messages)).toEqual(['Post 3', 'Post 2'])
    expect(three.seen).toBe(false)
  })

  it('lets read items go after a month and does not bring them back', async () => {
    const [three, two, one] = reading.page('INBOX').messages
    feedsItems.markSeen([one.uid, two.uid], true, new Date('2026-10-05T00:00:00Z'))
    feedsItems.star([two.uid], true)
    feedsItems.forgetOldRead(new Date('2026-10-20T00:00:00Z').getTime())
    expect(subjects(reading.page(feed.id).messages)).toEqual(['Post 3', 'Post 2', 'Post 1'])
    feedsItems.forgetOldRead(new Date('2026-11-15T00:00:00Z').getTime())
    expect(subjects(reading.page(feed.id).messages)).toEqual(['Post 3', 'Post 2'])
    expect(three.seen).toBe(false)
    await feedsFetching.fetchFeed(feed.id)
    expect(subjects(reading.page('INBOX').messages)).toEqual(['Post 3', 'Post 2'])
  })
})

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex')
const ICO = Buffer.from('0000010001001010000001002000', 'hex')

describe('icons', () => {
  it('finds the icon of the item’s linked page, not the feed’s site', async () => {
    pages['/feed.xml'] = { body: rss(1) }
    pages['/posts/1'] = { type: 'text/html', body: '<link rel="icon" href="/post.png">' }
    pages['/post.png'] = { body: PNG }
    pages['/favicon.ico'] = { body: ICO }
    await feedsFollowing.subscribe(`${base}/feed.xml`)
    const item = reading.page('INBOX').messages[0]
    expect(await feedsIcons.itemIcon(item.uid)).toEqual({ type: 'image/png', data: PNG })
    expect(await feedsIcons.itemIcon(999999)).toBeNull()
  })

  it('does not fetch a linked page inside another host on the user’s network', async () => {
    const other = `http://0.0.0.0:${server.address().port}`
    pages['/feed.xml'] = { body: rss(1).replace(`${base}/posts/1`, `${other}/posts/1`) }
    pages['/posts/1'] = { type: 'text/html', body: '<link rel="icon" href="/post.png">' }
    pages['/post.png'] = { body: PNG }
    await feedsFollowing.subscribe(`${base}/feed.xml`)
    asked = []
    expect(await feedsIcons.itemIcon(reading.page('INBOX').messages[0].uid)).toBeNull()
    expect(asked).toEqual([])
  })

  it('keeps the icon the site’s page names', async () => {
    pages['/feed.xml'] = { body: rss(1) }
    pages['/'] = { type: 'text/html', body: '<head><link rel="icon" href="/missing.png"><link rel="apple-touch-icon" href="/touch.png"></head>' }
    pages['/touch.png'] = { type: 'application/octet-stream', body: PNG }
    const feed = await feedsFollowing.subscribe(`${base}/feed.xml`)
    expect(feed.icon).toEqual(expect.any(String))
    expect(feedsIcons.storedIcon(feed.id)).toEqual({ type: 'image/png', data: PNG })
    expect(feedsFolders.sidebarFolders().find((f) => f.path === feed.id)?.icon).toBe(feed.icon)
  })

  it('takes the icon the feed names first, and else /favicon.ico', async () => {
    pages['/a.xml'] = { body: `<rss><channel><title>A</title><link>${base}/</link><image><url>${base}/logo.png</url></image></channel></rss>` }
    pages['/logo.png'] = { type: 'image/png', body: PNG }
    pages['/favicon.ico'] = { type: 'image/x-icon', body: ICO }
    expect(feedsIcons.storedIcon((await feedsFollowing.subscribe(`${base}/a.xml`)).id)?.type).toBe('image/png')
    pages['/b.xml'] = { body: rss(1, 1, 'B') }
    expect(feedsIcons.storedIcon((await feedsFollowing.subscribe(`${base}/b.xml`)).id)?.type).toBe('image/x-icon')
  })

  it('does not fetch an icon inside the user’s network', async () => {
    const elsewhere = `http://0.0.0.0:${server.address().port}`
    pages['/touch.png'] = { type: 'image/png', body: PNG }
    pages['/feed.xml'] = { body: rss(1) }
    pages['/'] = { type: 'text/html', body: `<head><link rel="icon" href="${elsewhere}/touch.png"></head>` }
    expect((await feedsFollowing.subscribe(`${base}/feed.xml`)).icon).toBeNull()
    pages['/hop.png'] = { status: 302, headers: { location: `${elsewhere}/touch.png` }, body: '' }
    pages['/'] = { type: 'text/html', body: `<head><link rel="icon" href="/hop.png"></head>` }
    expect((await feedsFollowing.subscribe(`${base}/feed.xml`).catch(() => ({ icon: null }))).icon).toBeNull()
    pages['/hop.png'] = { status: 302, headers: { location: `http://localhost.:${server.address().port}/touch.png` }, body: '' }
    expect((await feedsFollowing.subscribe(`${base}/feed.xml`).catch(() => ({ icon: null }))).icon).toBeNull()
    expect(asked.map((a) => a.path)).not.toContain('/touch.png')
  })

  it('does not go into the user’s network for a site or an item’s page', async () => {
    const inside = `http://0.0.0.0:${server.address().port}`
    pages['/feed.xml'] = {
      body: `<rss><channel><title>Evil</title><link>${inside}/admin/</link><item><title>x</title><link>${inside}/reboot</link><guid>1</guid><description>short</description></item></channel></rss>`,
    }
    pages['/admin/'] = { type: 'text/html', body: '<head><link rel="icon" href="/internal.png"></head>' }
    pages['/internal.png'] = { type: 'image/png', body: PNG }
    pages['/reboot'] = { type: 'text/html', body: '<html><body><article><p>Long enough to be taken for the article, said at length.</p></article></body></html>' }
    const feed = await feedsFollowing.subscribe(`${base}/feed.xml`)
    expect(feed.icon).toBeNull()
    await reading.message(reading.page('INBOX').messages[0].uid)
    expect(asked.map((a) => a.path)).not.toEqual(expect.arrayContaining(['/admin/']))
    expect(asked.map((a) => a.path)).not.toContain('/internal.png')
    expect(asked.map((a) => a.path)).not.toContain('/reboot')
  })

  it('keeps nothing that is not an image it knows', async () => {
    pages['/feed.xml'] = { body: rss(1) }
    pages['/'] = { type: 'text/html', body: '<head><link rel="icon" href="/icon.svg"></head>' }
    pages['/icon.svg'] = { type: 'image/png', body: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' }
    const feed = await feedsFollowing.subscribe(`${base}/feed.xml`)
    expect(feed.icon).toBeNull()
    expect(feedsIcons.storedIcon(feed.id)).toBeNull()
  })
})

describe('OPML', () => {
  it('follows the feeds an OPML file lists, only their newest few unread', async () => {
    pages['/a.xml'] = { body: rss(8, 1, 'A') }
    pages['/b.xml'] = { body: rss(2, 1, 'B') }
    const known = await feedsFollowing.subscribe(`${base}/b.xml`)
    const opml = `<opml version="2.0"><body><outline text="News">
      <outline type="rss" text="My A" xmlUrl="${base}/a.xml"/>
      <outline type="rss" text="B again" xmlUrl="${base}/b.xml"/>
      <outline type="rss" text="Gone" xmlUrl="${base}/gone.xml"/>
    </outline></body></opml>`
    expect(await feedsFollowing.importOpml(opml)).toEqual({ added: 1, known: 1, failed: [{ url: `${base}/gone.xml`, title: 'Gone', error: '127.0.0.1 answered 404 Not Found.' }] })
    const a = store.list().find((f) => f.url === `${base}/a.xml`)
    expect(a?.title).toBe('My A')
    expect(subjects(reading.page(`${a.id}`).messages)).toHaveLength(8)
    expect(reading.unreadByPlace()[a.id]).toBe(3)
    expect(store.list().find((f) => f.id === known.id)?.title).toBe('B')
    expect(a.folder).toBe('News')
    expect(store.list().find((f) => f.id === known.id)?.folder).toBeNull()
  })

  it('counts a feed followed already as known', async () => {
    setLanguage('de')
    pages['/b.xml'] = { body: rss(2, 1, 'B') }
    await feedsFollowing.subscribe(`${base}/b.xml`)
    await expect(feedsFollowing.subscribe(`${base}/b.xml`)).rejects.toThrow('Du folgst B schon.')
    pages['/b.html'] = { type: 'text/html', body: `<html><head><link rel="alternate" type="application/rss+xml" href="${base}/b.xml"></head></html>` }
    const opml = `<opml version="2.0"><body><outline type="rss" text="B again" xmlUrl="${base}/b.html"/></body></opml>`
    expect(await feedsFollowing.importOpml(opml)).toEqual({ added: 0, known: 1, failed: [] })
  })

  it('follows a feed:// outline and lists one it cannot follow as failed', async () => {
    pages['/a.xml'] = { body: rss(2, 1, 'A') }
    const opml = `<opml version="2.0"><body>
      <outline type="rss" text="A" xmlUrl="feed:${base}/a.xml"/>
      <outline type="rss" text="Odd" xmlUrl="ftp://odd.example/rss"/></body></opml>`
    expect(await feedsFollowing.importOpml(opml)).toEqual({ added: 1, known: 0, failed: [{ url: 'ftp://odd.example/rss', title: 'Odd', error: 'That is not a web address.' }] })
    expect(feedsFolders.sidebarFolders().filter((f) => f.role === 'folder')).toEqual([])
  })

  it('makes the folders an OPML file has, those with no feed too', async () => {
    feedsFolders.addFolder('Empty')
    const given = feedsFollowing.exportOpml()
    feedsFolders.deleteFolder('Empty')
    expect(feedsFolders.sidebarFolders().map((f) => f.name)).not.toContain('Empty')
    await feedsFollowing.importOpml(given)
    expect(feedsFolders.sidebarFolders().filter((f) => f.role === 'folder').map((f) => f.name)).toEqual(['Empty'])
  })

  it('gives the feeds followed as OPML', async () => {
    pages['/feed.xml'] = { body: rss(1) }
    await feedsFollowing.subscribe(`${base}/feed.xml`)
    expect(feedsFollowing.exportOpml()).toContain(`<outline type="rss" text="Example" title="Example" xmlUrl="${base}/feed.xml" htmlUrl="${base}/"/>`)
    feedsFolders.moveToFolder(store.list()[0].id, 'Mine')
    expect(feedsFollowing.exportOpml()).toContain(`<outline text="Mine" title="Mine">\n      <outline type="rss" text="Example"`)
  })
})

describe('the database', () => {
  it('brings a database of the first version up to date', () => {
    store.close()
    const file = join(mkdtempSync(join(tmpdir(), 'dispatch-feeds-')), 'feeds.db')
    const old = new DatabaseSync(file)
    old.exec(`CREATE TABLE feeds (id TEXT PRIMARY KEY, url TEXT NOT NULL UNIQUE, title TEXT NOT NULL, site_url TEXT, etag TEXT, last_modified TEXT,
      checked TEXT, failures INTEGER NOT NULL DEFAULT 0, error TEXT, added TEXT NOT NULL);
      CREATE TABLE items (uid INTEGER PRIMARY KEY AUTOINCREMENT, feed TEXT NOT NULL, key TEXT NOT NULL,
        title TEXT NOT NULL, author TEXT, date TEXT NOT NULL, link TEXT, html TEXT, text TEXT NOT NULL,
        seen INTEGER NOT NULL DEFAULT 0, starred INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, gone INTEGER NOT NULL DEFAULT 0,
        UNIQUE (feed, key));
      CREATE INDEX items_by_date ON items (gone, done, date DESC, uid DESC);
      CREATE INDEX items_by_feed ON items (feed, gone, done, date DESC, uid DESC);
      INSERT INTO feeds (id, url, title, added) VALUES ('f1', 'https://old.example/feed', 'Old', '2026-10-01T00:00:00Z');
      INSERT INTO items (feed, key, title, date, text, done) VALUES ('f1', 'a', 'Done before', '2026-10-01T00:00:00Z', 'A', 1), ('f1', 'b', 'Not done', '2026-10-02T00:00:00Z', 'B', 0);
      PRAGMA user_version = 1;`)
    old.close()
    store.open(join(file, '..'))
    expect(store.list()).toEqual([{ id: 'f1', url: 'https://old.example/feed', title: 'Old', siteUrl: null, checked: null, error: null, icon: null, folder: null, articles: true }])
    expect(feedsIcons.storedIcon('f1')).toBeNull()
    expect(reading.page('f1').messages.map((m) => [m.subject, m.seen])).toEqual([
      ['Not done', false],
      ['Done before', true],
    ])
    expect(reading.unreadByPlace()).toEqual({ INBOX: 1, today: 0, f1: 1 })
  })

  it('keeps the folders feeds were in before folders were kept on their own', () => {
    store.close()
    const dir = mkdtempSync(join(tmpdir(), 'dispatch-feeds-'))
    store.open(dir)
    store.close()
    const old = new DatabaseSync(join(dir, 'feeds.db'))
    old.exec(`DROP TABLE folders; ALTER TABLE items DROP COLUMN external; ALTER TABLE items DROP COLUMN version;
      ALTER TABLE feeds DROP COLUMN due; ALTER TABLE feeds DROP COLUMN ttl; ALTER TABLE feeds DROP COLUMN gone; ALTER TABLE items RENAME COLUMN forgotten TO gone; ALTER TABLE feeds DROP COLUMN articles;
      INSERT INTO feeds (id, url, title, added, folder) VALUES ('f1', 'https://a.example/feed', 'A', '2026-10-01T00:00:00Z', 'News'), ('f2', 'https://b.example/feed', 'B', '2026-10-01T00:00:00Z', NULL);
      PRAGMA user_version = 5;`)
    old.close()
    store.open(dir)
    expect(feedsFolders.sidebarFolders().filter((f) => f.role === 'folder')).toEqual([{ path: 'folder:News', name: 'News', role: 'folder' }])
  })

  it('forgets articles kept that were not their items’', () => {
    store.close()
    const file = join(mkdtempSync(join(tmpdir(), 'dispatch-feeds-')), 'feeds.db')
    const old = new DatabaseSync(file)
    const feed = 'Meta expects its capital spending to rise next year, and forecasts revenue above estimates for the quarter'
    old.exec(`CREATE TABLE feeds (id TEXT PRIMARY KEY, url TEXT NOT NULL UNIQUE, title TEXT NOT NULL, site_url TEXT, etag TEXT, last_modified TEXT,
      checked TEXT, failures INTEGER NOT NULL DEFAULT 0, error TEXT, added TEXT NOT NULL, icon BLOB, icon_type TEXT, icon_checked TEXT);
      CREATE TABLE items (uid INTEGER PRIMARY KEY AUTOINCREMENT, feed TEXT NOT NULL, key TEXT NOT NULL,
        title TEXT NOT NULL, author TEXT, date TEXT NOT NULL, link TEXT, html TEXT, text TEXT NOT NULL,
        seen INTEGER NOT NULL DEFAULT 0, starred INTEGER NOT NULL DEFAULT 0, gone INTEGER NOT NULL DEFAULT 0, article TEXT, article_checked TEXT,
        UNIQUE (feed, key));
      CREATE INDEX items_by_date ON items (gone, date DESC, uid DESC);
      CREATE INDEX items_by_feed ON items (feed, gone, date DESC, uid DESC);
      CREATE VIRTUAL TABLE item_text USING fts5 (title, author, text, content = 'items', content_rowid = 'uid', tokenize = 'unicode61 remove_diacritics 2');
      INSERT INTO feeds (id, url, title, added) VALUES ('f1', 'https://news.example/feed', 'News', '2026-10-01T00:00:00Z');
      INSERT INTO items (feed, key, title, date, html, text, article, article_checked) VALUES
        ('f1', 'a', 'Meta raises spending', '2026-10-01T00:00:00Z', '<p>${feed}</p>', 'Featured podcasts every week', '<p>Featured podcasts every week</p>', '2026-10-01T00:00:00Z'),
        ('f1', 'b', 'Meta raises spending', '2026-10-02T00:00:00Z', '<p>${feed}</p>', '${feed} and more', '<p>${feed} and more. ${'More words. '.repeat(50)}</p>', '2026-10-02T00:00:00Z');
      PRAGMA user_version = 3;`)
    old.close()
    store.open(join(file, '..'))
    const db = new DatabaseSync(file)
    expect(db.prepare('SELECT key, article IS NOT NULL AS kept, text FROM items ORDER BY key').all().map((r) => ({ ...r }))).toEqual([
      { key: 'a', kept: 0, text: feed },
      { key: 'b', kept: 1, text: `${feed} and more` },
    ])
    db.close()
  })

  it('forgets articles kept that lack the pictures the feed sent', () => {
    store.close()
    const file = join(mkdtempSync(join(tmpdir(), 'dispatch-feeds-')), 'feeds.db')
    const old = new DatabaseSync(file)
    old.exec(`CREATE TABLE feeds (id TEXT PRIMARY KEY, url TEXT NOT NULL UNIQUE, title TEXT NOT NULL, site_url TEXT, etag TEXT, last_modified TEXT,
      checked TEXT, failures INTEGER NOT NULL DEFAULT 0, error TEXT, added TEXT NOT NULL, icon BLOB, icon_type TEXT, icon_checked TEXT);
      CREATE TABLE items (uid INTEGER PRIMARY KEY AUTOINCREMENT, feed TEXT NOT NULL, key TEXT NOT NULL,
        title TEXT NOT NULL, author TEXT, date TEXT NOT NULL, link TEXT, html TEXT, text TEXT NOT NULL,
        seen INTEGER NOT NULL DEFAULT 0, starred INTEGER NOT NULL DEFAULT 0, gone INTEGER NOT NULL DEFAULT 0, article TEXT, article_checked TEXT,
        UNIQUE (feed, key));
      CREATE INDEX items_by_date ON items (gone, date DESC, uid DESC);
      CREATE INDEX items_by_feed ON items (feed, gone, date DESC, uid DESC);
      CREATE VIRTUAL TABLE item_text USING fts5 (title, author, text, content = 'items', content_rowid = 'uid', tokenize = 'unicode61 remove_diacritics 2');
      INSERT INTO feeds (id, url, title, added) VALUES ('f1', 'https://news.example/feed', 'News', '2026-10-01T00:00:00Z');
      INSERT INTO items (feed, key, title, date, html, text, article, article_checked) VALUES
        ('f1', 'a', 'Forms of Water', '2026-10-01T00:00:00Z', '<img src="https://imgs.example/a.png">', 'Comics I enjoy', '<p>Comics I enjoy</p>', '2026-10-01T00:00:00Z'),
        ('f1', 'b', 'Another', '2026-10-02T00:00:00Z', '<img src="https://imgs.example/b.png">', 'The comic and more', '<img src="https://imgs.example/b.png"><p>The comic and more. ${'More words. '.repeat(50)}</p>', '2026-10-02T00:00:00Z');
      PRAGMA user_version = 6;`)
    old.close()
    store.open(join(file, '..'))
    const db = new DatabaseSync(file)
    expect(db.prepare('SELECT key, article IS NOT NULL AS kept, text FROM items ORDER BY key').all().map((r) => ({ ...r }))).toEqual([
      { key: 'a', kept: 0, text: '' },
      { key: 'b', kept: 1, text: 'The comic and more' },
    ])
    db.close()
  })

  it('reads every feed whole again, and fetches articles again', () => {
    store.close()
    const dir = mkdtempSync(join(tmpdir(), 'dispatch-feeds-'))
    store.open(dir)
    store.close()
    const old = new DatabaseSync(join(dir, 'feeds.db'))
    old.exec(`ALTER TABLE items DROP COLUMN version;
      INSERT INTO feeds (id, url, title, added, etag, last_modified) VALUES ('f1', 'https://daringfireball.net/feeds/main', 'Daring Fireball', '2026-10-01T00:00:00Z', '"e1"', 'Sat, 24 Oct 2026 15:50:11 GMT');
      INSERT INTO items (feed, key, title, date, html, text, article, article_checked) VALUES
        ('f1', 'a', 'An iPod for a 404 page', '2026-10-24T15:50:02Z', '<p>Exquisitely well done.</p>', 'Archive The Talk Show Exquisitely well done.', '<ul><li>Archive</li></ul><p>Exquisitely well done.</p>', '2026-10-24T16:00:00Z'),
        ('f1', 'b', 'Reasoning models', '2026-10-24T15:00:00Z', '<p>Summary.</p>', 'Summary. ${'Words. '.repeat(90)}', '<p>Summary. ${'Words. '.repeat(90)}</p><img src="https://substackcdn.com/image/fetch/$s_!0A8p!,https://ex.org/w_424" srcset="https://substackcdn.com/image/fetch/$s_!0A8p!,https://ex.org/w_424 424w">', '2026-10-24T16:00:00Z'),
        ('f1', 'c', 'A whole post', '2026-10-24T14:00:00Z', '<p>Summary.</p>', 'Summary. ${'Words. '.repeat(90)}', '<p>Summary. ${'Words. '.repeat(90)}</p>', '2026-10-24T16:00:00Z');
      PRAGMA user_version = 9;`)
    old.close()
    store.open(dir)
    const db = new DatabaseSync(join(dir, 'feeds.db'))
    expect({ ...db.prepare('SELECT etag, last_modified FROM feeds').get() }).toEqual({ etag: null, last_modified: null })
    expect(db.prepare('SELECT key, article IS NOT NULL AS kept, article_checked IS NOT NULL AS checked, text FROM items ORDER BY key').all().map((r) => ({ ...r }))).toEqual([
      { key: 'a', kept: 0, checked: 0, text: 'Exquisitely well done.' },
      { key: 'b', kept: 0, checked: 0, text: 'Summary.' },
      { key: 'c', kept: 1, checked: 1, text: `Summary. ${'Words. '.repeat(90)}` },
    ])
    db.close()
  })

  it('counts the month an item already read is kept from the update', () => {
    store.close()
    const old = new DatabaseSync(join(dir, 'feeds.db'))
    old.exec(`ALTER TABLE items DROP COLUMN read_at; ALTER TABLE items DROP COLUMN version;
      INSERT INTO feeds (id, url, title, added) VALUES ('f1', 'https://a.example/feed', 'A', '2026-01-01T00:00:00Z');
      INSERT INTO items (feed, key, title, date, text, seen) VALUES ('f1', 'a', 'Old and read', '2026-01-01T00:00:00Z', 'x', 1), ('f1', 'b', 'Unread', '2026-01-01T00:00:00Z', 'x', 0);
      PRAGMA user_version = 10;`)
    old.close()
    store.open(dir)
    feedsItems.forgetOldRead()
    expect(subjects(reading.page('INBOX').messages)).toEqual(['Unread', 'Old and read'])
  })

  it('reads feeds with broken picture sources again', () => {
    store.close()
    const old = new DatabaseSync(join(dir, 'feeds.db'))
    old.exec(`ALTER TABLE items DROP COLUMN version;
      INSERT INTO feeds (id, url, title, added, etag, last_modified) VALUES
      ('f1', 'https://a.example/feed', 'A', '2026-01-01', 'a', 'a'),
      ('f2', 'https://b.example/feed', 'B', '2026-01-01', 'b', 'b');
      INSERT INTO items (feed, key, title, date, html, text) VALUES
      ('f1', 'a', 'A', '2026-01-01', '<source srcset="<a href="https://a.example/a.avif">">', ''),
      ('f2', 'b', 'B', '2026-01-01', '<img src="https://b.example/b.png">', '');
      PRAGMA user_version = 12;`)
    old.close()
    store.open(dir)
    const db = new DatabaseSync(join(dir, 'feeds.db'))
    expect(db.prepare('SELECT id, etag, last_modified FROM feeds ORDER BY id').all().map((row) => ({ ...row }))).toEqual([
      { id: 'f1', etag: null, last_modified: null },
      { id: 'f2', etag: 'b', last_modified: 'b' },
    ])
    db.close()
  })

  it('counts the corrections of items kept before corrections were counted', async () => {
    pages['/feed.xml'] = { body: rss(1) }
    const { id } = await feedsFollowing.subscribe(`${base}/feed.xml`)
    store.close()
    const old = new DatabaseSync(join(dir, 'feeds.db'))
    old.exec('ALTER TABLE items DROP COLUMN version; PRAGMA user_version = 13;')
    old.close()
    store.open(dir)
    pages['/feed.xml'] = { body: rss(1).replace('Post 1', 'Post 1, corrected') }
    await feedsFetching.fetchFeed(id)
    expect(store.list()[0].error).toBeNull()
    expect(reading.page(id).messages.map((m) => [m.subject, m.version])).toEqual([['Post 1, corrected', 1]])
  })

  it('is not made again by a newer Dispatch’s file', () => {
    store.close()
    const db = new DatabaseSync(join(dir, 'feeds.db'))
    db.exec('PRAGMA user_version = 99')
    db.close()
    expect(() => store.open(dir)).toThrow('The feeds were saved by a newer Dispatch.')
  })
})
