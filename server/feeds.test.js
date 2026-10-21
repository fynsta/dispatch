import { mkdtempSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import * as feeds from './feeds.js'

// A web server for feeds: each path answers with what `pages` says, and counts how often it was asked and with what.
let pages
let asked
let base
const server = createServer((req, res) => {
  asked.push({ path: req.url, etag: req.headers['if-none-match'] })
  const page = pages[req.url]
  if (!page) return res.writeHead(404).end()
  if (page.etag && req.headers['if-none-match'] === page.etag) return res.writeHead(304).end()
  res.writeHead(page.status ?? 200, { 'content-type': page.type ?? 'application/rss+xml', ...(page.etag && { etag: page.etag }) })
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
  feeds.open(dir)
})
afterEach(() => feeds.close())

/** An RSS feed with items numbered `from` to `to`, the newest first, a day apart. */
function rss(to, from = 1, title = 'Example') {
  const items = []
  for (let n = to; n >= from; n--) {
    items.push(`<item><title>Post ${n}</title><link>https://example.com/${n}</link><guid>post-${n}</guid>
      <pubDate>${new Date(Date.UTC(2026, 9, n, 8)).toUTCString()}</pubDate><description>&lt;p&gt;Words of post ${n}&lt;/p&gt;</description></item>`)
  }
  // The site is the test server, which a feed's icon is looked for on.
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>${title}</title><link>${base}/</link>${items.join('')}</channel></rss>`
}
const subjects = (list) => list.map((m) => m.subject)

describe('following feeds', () => {
  it('follows a feed by its address, showing its newest items, and keeps it in the user’s own file', async () => {
    pages['/feed.xml'] = { body: rss(15) }
    const feed = await feeds.subscribe(`${base}/feed.xml`)
    expect(feed).toMatchObject({ url: `${base}/feed.xml`, title: 'Example', siteUrl: `${base}/`, error: null, icon: null })
    expect(feeds.list()).toEqual([feed])
    // Ten show; the five before are only remembered.
    const { messages, next } = feeds.page('INBOX')
    expect(subjects(messages)).toEqual(['Post 15', 'Post 14', 'Post 13', 'Post 12', 'Post 11', 'Post 10', 'Post 9', 'Post 8', 'Post 7', 'Post 6'])
    expect(next).toBeNull()
    expect(feeds.unread()).toEqual({ INBOX: 10, [feed.id]: 10 })
    expect(statSync(join(dir, 'feeds.db')).mode & 0o777).toBe(0o600)
  })

  it('finds the feed a page names, or one at a usual place', async () => {
    pages['/'] = { type: 'text/html', body: '<html><head><link rel="alternate" type="application/rss+xml" href="/posts.rss"></head></html>' }
    pages['/posts.rss'] = { body: rss(2) }
    expect((await feeds.subscribe(`${base}/`)).url).toBe(`${base}/posts.rss`)

    pages['/blog'] = { type: 'text/html', body: '<html><head><title>No links</title></head></html>' }
    pages['/feed'] = { body: rss(1, 1, 'Usual') }
    expect((await feeds.subscribe(`${base}/blog`)).title).toBe('Usual')
  })

  it('says when there is no feed, or it is followed already', async () => {
    pages['/'] = { type: 'text/html', body: '<html></html>' }
    await expect(feeds.subscribe(`${base}/`)).rejects.toThrow('There is no feed at 127.0.0.1.')
    pages['/feed.xml'] = { body: rss(1) }
    await feeds.subscribe(`${base}/feed.xml`)
    await expect(feeds.subscribe(`${base}/feed.xml`)).rejects.toThrow('You already follow Example.')
    await expect(feeds.subscribe('ftp://example.com/feed')).rejects.toThrow('Feeds come from http and https addresses only.')
    await expect(feeds.subscribe('hello')).rejects.toThrow('That is not a web address.')
    await expect(feeds.subscribe('http://127.0.0.1:1/feed')).rejects.toThrow('Could not reach 127.0.0.1.')
  })

  it('tries https first for an address without a scheme, then http', async () => {
    pages['/feed.xml'] = { body: rss(1) }
    const feed = await feeds.subscribe(`${base.replace('http://', '')}/feed.xml`)
    expect(feed.url).toBe(`${base}/feed.xml`)
  })

  it('reads a feed in the charset it says it has', async () => {
    const latin = Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><rss><channel><title>Caf\xe9</title></channel></rss>', 'latin1')
    pages['/latin.xml'] = { body: latin, type: 'application/xml' }
    expect((await feeds.subscribe(`${base}/latin.xml`)).title).toBe('Café')
  })

  it('brings what is new when fetched again, and asks only whether it changed', async () => {
    pages['/feed.xml'] = { body: rss(3), etag: '"v1"' }
    const { id } = await feeds.subscribe(`${base}/feed.xml`)
    expect(await feeds.refresh(id)).toBe(0)
    expect(asked.at(-1)).toEqual({ path: '/feed.xml', etag: '"v1"' })

    pages['/feed.xml'] = { body: rss(5), etag: '"v2"' }
    expect(await feeds.refresh(id)).toBe(2)
    expect(subjects(feeds.page(id).messages)).toEqual(['Post 5', 'Post 4', 'Post 3', 'Post 2', 'Post 1'])
    // An item the feed lists again is the one kept, whatever was done with it.
    const [five] = feeds.page(id).messages
    feeds.move(id, [five], { role: 'archive' })
    expect(await feeds.refresh(id)).toBe(0)
    pages['/feed.xml'] = { body: rss(5), etag: '"v3"' }
    expect(await feeds.refresh(id)).toBe(0)
    expect(subjects(feeds.page(id).messages)).toEqual(['Post 4', 'Post 3', 'Post 2', 'Post 1'])
  })

  it('remembers why a feed could not be fetched, until it can be again', async () => {
    pages['/feed.xml'] = { body: rss(1) }
    const { id } = await feeds.subscribe(`${base}/feed.xml`)
    pages['/feed.xml'] = { status: 503, body: 'down' }
    expect(await feeds.refresh(id)).toBe(0)
    expect(feeds.list()[0].error).toBe('127.0.0.1 answered 503 Service Unavailable.')
    pages['/feed.xml'] = { body: '<html>moved</html>', type: 'text/html' }
    await feeds.refresh(id)
    expect(feeds.list()[0].error).toBe('127.0.0.1 no longer sends a feed.')
    pages['/feed.xml'] = { body: rss(2) }
    expect(await feeds.refresh(id)).toBe(1)
    expect(feeds.list()[0].error).toBeNull()
  })

  it('renames a feed, and forgets one no longer followed with what it brought', async () => {
    pages['/a.xml'] = { body: rss(2, 1, 'A') }
    pages['/b.xml'] = { body: rss(2, 1, 'B') }
    const a = await feeds.subscribe(`${base}/a.xml`)
    const b = await feeds.subscribe(`${base}/b.xml`)
    feeds.rename(b.id, 'Another')
    expect(feeds.list().map((f) => f.title)).toEqual(['A', 'Another'])
    expect(() => feeds.rename(b.id, ' ')).toThrow('A feed needs a name.')
    feeds.unsubscribe(a.id)
    expect(feeds.list().map((f) => f.id)).toEqual([b.id])
    expect(feeds.page('INBOX').messages.every((m) => m.feed === b.id)).toBe(true)
  })
})

describe('feed items as messages', () => {
  let feed
  beforeEach(async () => {
    pages['/feed.xml'] = { body: rss(3) }
    feed = await feeds.subscribe(`${base}/feed.xml`)
  })

  it('lists items as the list shows messages, from their feed', () => {
    const [three] = feeds.page('INBOX').messages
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
    })
  })

  it('reads an item with the page it links to, which marks it read unless peeked at', () => {
    const [three] = feeds.page('INBOX').messages
    expect(feeds.message(three.uid, { peek: true })).toMatchObject({ subject: 'Post 3', html: '<p>Words of post 3</p>', link: 'https://example.com/3', attachments: [] })
    expect(feeds.page('INBOX').messages[0].seen).toBe(false)
    feeds.message(three.uid)
    expect(feeds.page('INBOX').messages[0].seen).toBe(true)
    expect(feeds.unread()).toEqual({ INBOX: 2, [feed.id]: 2 })
  })

  it('lists what is unread in all feeds, and leaves out what is done', () => {
    const [three, two, one] = feeds.page('INBOX').messages
    feeds.setFlag([two.uid], 'seen', true)
    feeds.move('INBOX', [one], { role: 'archive' })
    expect(subjects(feeds.page('unread').messages)).toEqual(['Post 3'])
    expect(subjects(feeds.search('unread', 'post'))).toEqual(['Post 3', 'Post 2', 'Post 1'])
    // Done from Unread, and back.
    const done = feeds.move('unread', [three], { role: 'archive' })
    expect(feeds.page('unread').messages).toEqual([])
    feeds.restore(done)
    expect(subjects(feeds.page('unread').messages)).toEqual(['Post 3'])
    expect(feeds.folders().map((f) => f.name)).toEqual(['All feeds', 'Unread', 'Starred', 'Example', 'Done'])
  })

  it('stars, marks done and deletes, and undoes each as mail is', () => {
    const [three, two, one] = feeds.page(feed.id).messages
    feeds.setFlag([two.uid], 'starred', true)
    expect(subjects(feeds.page('starred').messages)).toEqual(['Post 2'])

    const done = feeds.move(feed.id, [three], { role: 'archive' })
    expect(done).toEqual({ accountId: 'feeds', from: 'done', to: feed.id, messages: [{ was: three.uid, uid: three.uid, messageId: three.messageId }] })
    expect(subjects(feeds.page('done').messages)).toEqual(['Post 3'])
    expect(subjects(feeds.page(feed.id).messages)).toEqual(['Post 2', 'Post 1'])
    expect(feeds.restore(done)).toEqual([{ was: three.uid, uid: three.uid }])
    expect(subjects(feeds.page(feed.id).messages)).toEqual(['Post 3', 'Post 2', 'Post 1'])

    const deleted = feeds.move('INBOX', [one], { role: 'trash' })
    expect(subjects(feeds.page('INBOX').messages)).toEqual(['Post 3', 'Post 2'])
    expect(() => feeds.message(one.uid)).toThrow('This item is gone.')
    feeds.restore(deleted)
    expect(subjects(feeds.page('INBOX').messages)).toEqual(['Post 3', 'Post 2', 'Post 1'])

    // Done back to the feed, and nowhere else.
    feeds.move(feed.id, [one], { role: 'archive' })
    feeds.move('done', [one], { role: 'inbox' })
    expect(subjects(feeds.page(feed.id).messages)).toEqual(['Post 3', 'Post 2', 'Post 1'])
    expect(() => feeds.move(feed.id, [one], { role: 'spam' })).toThrow('Feed items can only be marked done, moved back or deleted.')
  })

  it('searches words, feeds and flags', () => {
    const [three] = feeds.page('INBOX').messages
    feeds.setFlag([three.uid], 'seen', true)
    const now = new Date('2026-10-04T00:00:00Z')
    expect(subjects(feeds.search('INBOX', 'post', now))).toEqual(['Post 3', 'Post 2', 'Post 1'])
    expect(subjects(feeds.search('INBOX', '"words of post 2"', now))).toEqual(['Post 2'])
    expect(subjects(feeds.search('INBOX', 'is:unread', now))).toEqual(['Post 2', 'Post 1'])
    expect(subjects(feeds.search('INBOX', 'from:example -subject:"post 1"', now))).toEqual(['Post 3', 'Post 2'])
    expect(subjects(feeds.search('INBOX', 'newer_than:2d', now))).toEqual(['Post 3', 'Post 2'])
    expect(subjects(feeds.search('INBOX', 'from:nobody', now))).toEqual([])
  })

  it('lets done and read items go after a month, but never brings them again', async () => {
    const [, , one] = feeds.page('INBOX').messages
    feeds.setFlag([one.uid], 'seen', true)
    feeds.move('INBOX', [one], { role: 'archive' })
    // Post 1 is from 1 October; by 15 November it has been done and read for more than a month.
    feeds.forgetOld(new Date('2026-10-20T00:00:00Z').getTime())
    expect(subjects(feeds.page('done').messages)).toEqual(['Post 1'])
    feeds.forgetOld(new Date('2026-11-15T00:00:00Z').getTime())
    expect(subjects(feeds.page('done').messages)).toEqual([])
    await feeds.refresh(feed.id)
    expect(subjects(feeds.page('INBOX').messages)).toEqual(['Post 3', 'Post 2'])
  })
})

// The smallest PNG, and the start of an ICO file.
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex')
const ICO = Buffer.from('0000010001001010000001002000', 'hex')

describe('icons', () => {
  it('keeps the icon the site’s page names, whatever type the server says it is', async () => {
    pages['/feed.xml'] = { body: rss(1) }
    pages['/'] = { type: 'text/html', body: '<head><link rel="icon" href="/missing.png"><link rel="apple-touch-icon" href="/touch.png"></head>' }
    pages['/touch.png'] = { type: 'application/octet-stream', body: PNG }
    const feed = await feeds.subscribe(`${base}/feed.xml`)
    expect(feed.icon).toEqual(expect.any(String))
    expect(feeds.icon(feed.id)).toEqual({ type: 'image/png', data: PNG })
    expect(feeds.folders().find((f) => f.path === feed.id)?.icon).toBe(feed.icon)
  })

  it('takes the icon the feed names first, and else /favicon.ico', async () => {
    pages['/a.xml'] = { body: `<rss><channel><title>A</title><link>${base}/</link><image><url>${base}/logo.png</url></image></channel></rss>` }
    pages['/logo.png'] = { type: 'image/png', body: PNG }
    pages['/favicon.ico'] = { type: 'image/x-icon', body: ICO }
    expect(feeds.icon((await feeds.subscribe(`${base}/a.xml`)).id)?.type).toBe('image/png')
    pages['/b.xml'] = { body: rss(1, 1, 'B') }
    expect(feeds.icon((await feeds.subscribe(`${base}/b.xml`)).id)?.type).toBe('image/x-icon')
  })

  it('keeps nothing that is not an image it knows, such as SVG, which could run scripts', async () => {
    pages['/feed.xml'] = { body: rss(1) }
    pages['/'] = { type: 'text/html', body: '<head><link rel="icon" href="/icon.svg"></head>' }
    pages['/icon.svg'] = { type: 'image/png', body: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' }
    const feed = await feeds.subscribe(`${base}/feed.xml`)
    expect(feed.icon).toBeNull()
    expect(feeds.icon(feed.id)).toBeNull()
  })
})

describe('OPML', () => {
  it('follows the feeds an OPML file lists, by the names it gives them, showing only their newest few', async () => {
    pages['/a.xml'] = { body: rss(8, 1, 'A') }
    pages['/b.xml'] = { body: rss(2, 1, 'B') }
    const known = await feeds.subscribe(`${base}/b.xml`)
    const opml = `<opml version="2.0"><body><outline text="News">
      <outline type="rss" text="My A" xmlUrl="${base}/a.xml"/>
      <outline type="rss" text="B again" xmlUrl="${base}/b.xml"/>
      <outline type="rss" text="Gone" xmlUrl="${base}/gone.xml"/>
    </outline></body></opml>`
    expect(await feeds.importOpml(opml)).toEqual({ added: 1, known: 1, failed: [{ url: `${base}/gone.xml`, title: 'Gone', error: '127.0.0.1 answered 404 Not Found.' }] })
    const a = feeds.list().find((f) => f.url === `${base}/a.xml`)
    expect(a?.title).toBe('My A')
    expect(subjects(feeds.page(a.id).messages)).toEqual(['Post 8', 'Post 7', 'Post 6'])
    expect(feeds.list().find((f) => f.id === known.id)?.title).toBe('B')
  })

  it('gives the feeds followed as OPML', async () => {
    pages['/feed.xml'] = { body: rss(1) }
    await feeds.subscribe(`${base}/feed.xml`)
    expect(feeds.exportOpml()).toContain(`<outline type="rss" text="Example" title="Example" xmlUrl="${base}/feed.xml" htmlUrl="${base}/"/>`)
  })
})

describe('the database', () => {
  it('brings a database of the first version up to date, keeping what it has', () => {
    feeds.close()
    const file = join(mkdtempSync(join(tmpdir(), 'dispatch-feeds-')), 'feeds.db')
    const old = new DatabaseSync(file)
    old.exec(`CREATE TABLE feeds (id TEXT PRIMARY KEY, url TEXT NOT NULL UNIQUE, title TEXT NOT NULL, site_url TEXT, etag TEXT, last_modified TEXT,
      checked TEXT, failures INTEGER NOT NULL DEFAULT 0, error TEXT, added TEXT NOT NULL);
      INSERT INTO feeds (id, url, title, added) VALUES ('f1', 'https://old.example/feed', 'Old', '2026-10-01T00:00:00Z');
      PRAGMA user_version = 1;`)
    old.close()
    feeds.open(join(file, '..'))
    expect(feeds.list()).toEqual([{ id: 'f1', url: 'https://old.example/feed', title: 'Old', siteUrl: null, checked: null, error: null, icon: null }])
    expect(feeds.icon('f1')).toBeNull()
  })

  it('is not made again by a newer Dispatch’s file, which this one cannot read', () => {
    feeds.close()
    const db = new DatabaseSync(join(dir, 'feeds.db'))
    db.exec('PRAGMA user_version = 99')
    db.close()
    expect(() => feeds.open(dir)).toThrow('The feeds were saved by a newer Dispatch.')
  })
})
