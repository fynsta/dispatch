import { describe, expect, it } from 'vitest'
import { feedLinks, iconLinks, readFeed, readOpml, textFromHtml, toOpml } from './rss.js'

const RSS = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>Example &amp; Co</title>
    <link>https://example.com/</link>
    <atom:link href="https://example.com/feed.xml" rel="self" type="application/rss+xml" />
    <item>
      <title>Second post</title>
      <link>https://example.com/second</link>
      <guid isPermaLink="false">post-2</guid>
      <pubDate>Tue, 20 Oct 2026 08:00:00 +0200</pubDate>
      <dc:creator>Anna Schmidt</dc:creator>
      <description>A summary</description>
      <content:encoded><![CDATA[<p>The <b>whole</b> post &amp; more.</p>]]></content:encoded>
    </item>
    <item>
      <title>First post</title>
      <link>/first</link>
      <pubDate>Mon, 19 Oct 2026 08:00:00 +0200</pubDate>
      <description>&lt;p&gt;Escaped &lt;i&gt;HTML&lt;/i&gt;&lt;/p&gt;</description>
    </item>
  </channel>
</rss>`

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title type="text">Atom Blog</title>
  <link href="https://blog.example.org/atom.xml" rel="self"/>
  <link href="https://blog.example.org/"/>
  <author><name>Ben</name></author>
  <entry>
    <title type="html">Fish &amp;amp; chips</title>
    <link rel="alternate" href="https://blog.example.org/fish"/>
    <id>tag:blog.example.org,2026:fish</id>
    <updated>2026-10-18T12:00:00Z</updated>
    <summary>Short</summary>
    <content type="html">&lt;p&gt;Long&lt;/p&gt;</content>
  </entry>
  <entry>
    <title>Plain &lt;angle&gt;</title>
    <link href="https://blog.example.org/plain"/>
    <id>tag:blog.example.org,2026:plain</id>
    <published>2026-10-17T12:00:00Z</published>
    <content type="text">Line one
Line two</content>
  </entry>
</feed>`

describe('reading feeds', () => {
  it('reads RSS, with the whole post where there is one and links made absolute', () => {
    const feed = readFeed(RSS, 'https://example.com/feed.xml')
    expect(feed.title).toBe('Example & Co')
    expect(feed.siteUrl).toBe('https://example.com/')
    expect(feed.items).toEqual([
      {
        key: 'post-2',
        title: 'Second post',
        author: 'Anna Schmidt',
        date: '2026-10-20T06:00:00.000Z',
        link: 'https://example.com/second',
        html: '<p>The <b>whole</b> post &amp; more.</p>',
        text: 'The whole post & more.',
      },
      {
        // Without a guid, its link is what it is known by.
        key: 'https://example.com/first',
        title: 'First post',
        author: null,
        date: '2026-10-19T06:00:00.000Z',
        link: 'https://example.com/first',
        html: '<p>Escaped <i>HTML</i></p>',
        text: 'Escaped HTML',
      },
    ])
  })

  it('reads Atom: HTML as it is, text escaped, and the feed’s author for entries without one', () => {
    const feed = readFeed(ATOM, 'https://blog.example.org/atom.xml')
    expect(feed.title).toBe('Atom Blog')
    expect(feed.siteUrl).toBe('https://blog.example.org/')
    const [fish, plain] = feed.items
    expect(fish).toMatchObject({ key: 'tag:blog.example.org,2026:fish', title: 'Fish & chips', author: 'Ben', link: 'https://blog.example.org/fish', html: '<p>Long</p>' })
    expect(plain).toMatchObject({ title: 'Plain <angle>', date: '2026-10-17T12:00:00.000Z', html: 'Line one<br>Line two', text: 'Line one\nLine two' })
  })

  it('tells a post about a page elsewhere from that page, in Atom as Daring Fireball links them and in JSON Feed', () => {
    const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><title>DF</title><link rel="alternate" href="https://daringfireball.net/"/>
      <entry><title>Linked</title><link rel="alternate" href="https://www.theverge.com/review"/><link rel="shorturl" href="http://df4.us/xo4"/>
        <link rel="related" href="https://daringfireball.net/linked/review"/><id>a</id><content type="html">&lt;p&gt;Hi&lt;/p&gt;</content></entry>
      <entry><title>Related elsewhere</title><link rel="alternate" href="https://daringfireball.net/2026/post"/>
        <link rel="related" href="https://other.example/"/><id>b</id></entry></feed>`
    const [linked, own] = readFeed(atom, 'https://daringfireball.net/feeds/main').items
    expect(linked).toMatchObject({ link: 'https://daringfireball.net/linked/review', external: 'https://www.theverge.com/review' })
    // A related page on another site is only related: the post is its alternate link, about nothing elsewhere.
    expect(own.link).toBe('https://daringfireball.net/2026/post')
    expect(own.external).toBeUndefined()

    const json = JSON.stringify({ version: 'https://jsonfeed.org/version/1.1', items: [{ id: 1, url: 'https://jay.example/1', external_url: 'https://else.example/a', content_text: 'Hi' }] })
    expect(readFeed(json, 'https://jay.example/feed.json').items[0]).toMatchObject({ link: 'https://jay.example/1', external: 'https://else.example/a' })
  })

  it('reads JSON Feed', () => {
    const json = JSON.stringify({
      version: 'https://jsonfeed.org/version/1.1',
      title: 'Jay',
      home_page_url: 'https://jay.example/',
      items: [{ id: 1, url: 'https://jay.example/1', title: 'One', content_text: 'Hi <there>', date_published: '2026-10-01T00:00:00Z', authors: [{ name: 'Jay' }] }],
    })
    expect(readFeed(json, 'https://jay.example/feed.json')).toEqual({
      title: 'Jay',
      siteUrl: 'https://jay.example/',
      icon: null,
      items: [{ key: '1', title: 'One', author: 'Jay', date: '2026-10-01T00:00:00.000Z', link: 'https://jay.example/1', html: 'Hi &lt;there&gt;', text: 'Hi <there>' }],
    })
  })

  it('knows an item without ID or link by what it says, the same each time', () => {
    const rss = '<rss><channel><title>T</title><item><description>Only words</description></item></channel></rss>'
    const [once] = readFeed(rss, 'https://t.example/').items
    const [again] = readFeed(rss, 'https://t.example/').items
    expect(once.key).toMatch(/^[0-9a-f]{32}$/)
    expect(again.key).toBe(once.key)
    expect(once).toMatchObject({ title: 'Only words', date: null, link: null })
  })

  it('names a feed without a title after its site', () => {
    expect(readFeed('<rss><channel><link>https://www.site.example/</link></channel></rss>', 'https://www.site.example/rss').title).toBe('site.example')
  })

  it('says a web page or anything else is no feed', () => {
    expect(readFeed('<!doctype html><html><head><title>Page</title></head></html>', 'https://example.com/')).toBeNull()
    expect(readFeed('{"not": "a feed"}', 'https://example.com/')).toBeNull()
    expect(readFeed('plain text', 'https://example.com/')).toBeNull()
  })

  it('leaves out links that are not on the web', () => {
    const rss = '<rss><channel><title>T</title><item><title>x</title><link>javascript:alert(1)</link></item></channel></rss>'
    expect(readFeed(rss, 'https://t.example/').items[0].link).toBeNull()
  })
})

describe('finding feeds', () => {
  it('finds the feeds a page names in its head, made absolute', () => {
    const html = `<html><head>
      <link rel="stylesheet" href="/style.css">
      <link rel="alternate" type="application/rss+xml" title="Posts &amp; notes" href="/feed.xml">
      <link type='application/atom+xml' rel='alternate' href='https://other.example/atom'>
      <link rel="alternate" type="text/html" hreflang="de" href="/de/">
    </head></html>`
    expect(feedLinks(html, 'https://example.com/blog/')).toEqual([
      { url: 'https://example.com/feed.xml', title: 'Posts & notes' },
      { url: 'https://other.example/atom', title: '' },
    ])
  })
})

describe('icons', () => {
  it('takes the picture a feed names for itself', () => {
    expect(readFeed('<rss><channel><title>T</title><image><url>/logo.png</url></image></channel></rss>', 'https://t.example/feed').icon).toBe('https://t.example/logo.png')
    expect(readFeed('<feed><title>A</title><icon>https://a.example/i.png</icon><logo>https://a.example/wide.png</logo></feed>', 'https://a.example/atom').icon).toBe('https://a.example/i.png')
    expect(readFeed(RSS, 'https://example.com/feed.xml').icon).toBeNull()
  })

  it('finds a page’s icons, the home-screen one and the largest first, then /favicon.ico', () => {
    const html = `<head>
      <link rel="icon" href="/small.png" sizes="16x16">
      <link rel="shortcut icon" href="/icon.ico">
      <link rel="icon" type="image/png" sizes="32x32 64x64" href="/large.png">
      <link rel="apple-touch-icon" href="/touch.png">
      <link rel="stylesheet" href="/s.css">
    </head>`
    expect(iconLinks(html, 'https://e.example/blog/')).toEqual([
      'https://e.example/touch.png',
      'https://e.example/large.png',
      'https://e.example/small.png',
      'https://e.example/icon.ico',
      'https://e.example/favicon.ico',
    ])
    expect(iconLinks('<html></html>', 'https://e.example/')).toEqual(['https://e.example/favicon.ico'])
  })
})

describe('OPML', () => {
  it('lists the feeds of an OPML file, each once, in the folders it puts them in', () => {
    const opml = `<?xml version="1.0"?>
      <opml version="1.0"><head><title>Subscriptions</title></head><body>
        <outline text="Tech" title="Tech">
          <outline type="rss" text="Ars &amp; more" xmlUrl="https://ars.example/feed" htmlUrl="https://ars.example/"/>
          <outline type="rss" title="Only a title" xmlUrl="https://two.example/rss"/>
          <outline text="Deeper">
            <outline type="rss" text="Three" xmlUrl="https://three.example/rss"/>
          </outline>
        </outline>
        <outline type="rss" text="Again" xmlUrl="https://ars.example/feed"/>
        <outline type="rss" text="Not on the web" xmlUrl="file:///etc/feed"/>
      </body></opml>`
    expect(readOpml(opml)).toEqual([
      { url: 'https://ars.example/feed', title: 'Ars & more', folder: 'Tech' },
      { url: 'https://two.example/rss', title: 'Only a title', folder: 'Tech' },
      // A folder in a folder is the outer one's: Dispatch keeps one level of them.
      { url: 'https://three.example/rss', title: 'Three', folder: 'Tech' },
    ])
    expect(readOpml('<opml><body><outline type="rss" text="Loose" xmlUrl="https://loose.example/rss"/></body></opml>')).toEqual([
      { url: 'https://loose.example/rss', title: 'Loose', folder: null },
    ])
    expect(() => readOpml('<rss></rss>')).toThrow('That is not an OPML file.')
  })

  it('writes OPML that reads back as it was', () => {
    const feeds = [
      { url: 'https://a.example/feed?x=1&y=2', title: 'A "quoted" <feed>', siteUrl: 'https://a.example/', folder: 'News & such' },
      { url: 'https://b.example/rss', title: 'B', siteUrl: null, folder: null },
    ]
    const opml = toOpml(feeds, new Date('2026-10-21T12:00:00Z'))
    expect(opml).toContain('<dateCreated>Wed, 21 Oct 2026 12:00:00 GMT</dateCreated>')
    expect(opml).toContain('xmlUrl="https://a.example/feed?x=1&amp;y=2" htmlUrl="https://a.example/"')
    expect(opml).toContain('<outline text="News &amp; such" title="News &amp; such">')
    expect(readOpml(opml)).toEqual(feeds.map(({ url, title, folder }) => ({ url, title, folder })))
    // An empty folder is an outline with nothing in it.
    expect(toOpml(feeds, new Date(), ['Later', 'News & such']).match(/<outline text="[^"]*" title="[^"]*">/g)).toEqual([
      '<outline text="News &amp; such" title="News &amp; such">',
      '<outline text="Later" title="Later">',
    ])
  })
})

describe('text of HTML', () => {
  it('keeps the words and the breaks between blocks, and leaves out scripts and styles', () => {
    expect(textFromHtml('<style>p{}</style><p>One&nbsp;two</p><p>Three<br>four &#8212; &hellip;</p><script>x()</script>')).toBe('One two\nThree\nfour — …')
  })
})
