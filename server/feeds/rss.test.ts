import { describe, expect, it } from 'vitest'
import { readFeed } from './rss.ts'
import { feedLinks, iconLinks } from './pages.ts'
import { readArticle } from './article.ts'
import { readOpml, toOpml } from './opml.ts'
import { stripTags } from '../text/html.ts'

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

const rss = (items) => `<?xml version="1.0"?><rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel><title>T</title><link>https://ex.org/</link>${items}</channel></rss>`
const atom = (entries) => `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>A</title><link href="https://ex.org/"/>${entries}</feed>`

describe('reading feeds', () => {
  it('reads RSS, with the whole post where there is one', () => {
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

  it('reads Atom', () => {
    const feed = readFeed(ATOM, 'https://blog.example.org/atom.xml')
    expect(feed.title).toBe('Atom Blog')
    expect(feed.siteUrl).toBe('https://blog.example.org/')
    const [fish, plain] = feed.items
    expect(fish).toMatchObject({ key: 'tag:blog.example.org,2026:fish', title: 'Fish & chips', author: 'Ben', link: 'https://blog.example.org/fish', html: '<p>Long</p>' })
    expect(plain).toMatchObject({ title: 'Plain <angle>', date: '2026-10-17T12:00:00.000Z', html: 'Line one<br>Line two', text: 'Line one\nLine two' })
  })

  it('tells a post about a page elsewhere from that page', () => {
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

  it('leaves out a link to the post itself that ends it', () => {
    const df = (ending: string, about = 'https://www.theverge.com/review') => `<feed xmlns="http://www.w3.org/2005/Atom"><title>DF</title><link rel="alternate" href="https://daringfireball.net/"/>
      <entry><title>Linked</title><link rel="alternate" href="${about}"/>
      <link rel="related" href="https://daringfireball.net/linked/review"/><id>a</id><content type="html" xml:base="https://daringfireball.net/linked/"><![CDATA[
<p>Jay Peters, The Verge:</p>

<blockquote><p>Words.</p></blockquote>
${ending}]]></content></entry></feed>`
    const star = `<div>
<a  title="Permanent link to ‘Linked’"  href="https://daringfireball.net/linked/review">&nbsp;★&nbsp;</a>
</div>
`
    const [starred] = readFeed(df(star), 'https://daringfireball.net/feeds/main').items
    expect(starred.html?.trim()).toBe('<p>Jay Peters, The Verge:</p>\n\n<blockquote><p>Words.</p></blockquote>')
    expect(starred.text).not.toContain('★')
    // A post about the site's own podcast is the episode's page, and its ★ still the post's.
    const [podcast] = readFeed(df(star, 'https://daringfireball.net/thetalkshow/2026/10/25/ep-456'), 'https://daringfireball.net/feeds/main').items
    expect(podcast.link).toBe('https://daringfireball.net/thetalkshow/2026/10/25/ep-456')
    expect(podcast.text).not.toContain('★')
    const [mentioned] = readFeed(df('<p>As <a href="review">I wrote</a> before.</p>'), 'https://daringfireball.net/feeds/main').items
    expect(mentioned.html).toContain('<a href="https://daringfireball.net/linked/review">I wrote</a>')
  })

  it('keeps a post as its page when it also relates a picture on its own site', () => {
    const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><title>Code</title><link rel="alternate" href="https://code.visualstudio.com/"/>
      <entry><title>Eagerness</title><link href="https://code.visualstudio.com/blogs/2026/10/27/eagerness"/>
        <link rel="related" href="https://code.visualstudio.com/assets/blogs/2026/10/27/eagerness-social.png"/><id>a</id></entry></feed>`
    const [post] = readFeed(atom, 'https://code.visualstudio.com/feed.xml').items
    expect(post.link).toBe('https://code.visualstudio.com/blogs/2026/10/27/eagerness')
    expect(post.external).toBeUndefined()
  })

  it('takes the article a headline links to as the page elsewhere', () => {
    const story = 'https://www.apollo.com/wealth/insights/no-signs-of-ai-payoff'
    const said = `<A HREF="${story}"><IMG SRC="http://www.techmeme.com/261024/i9.jpg"></A>
      <P><A HREF="https://www.techmeme.com/261024/p9#a261024p9" TITLE="Techmeme permalink"><IMG SRC="http://www.techmeme.com/img/pml.png"></A> Torsten Slok / <A HREF="https://www.apollo.com/">Apollo Global Management</A>:<BR>
      <SPAN><B><A HREF="${story}">No &ldquo;financial payoff&rdquo; from AI outside of tech</A></B></SPAN>&nbsp; &mdash;&nbsp; Despite massive investments, none.</P>`
    const techmeme = (title, link = 'https://www.techmeme.com/261024/p9#a261024p9') =>
      `<?xml version="1.0"?><rss version="2.0"><channel><title>Techmeme</title><link>https://www.techmeme.com/</link><item><title>${title}</title><link>${link}</link><description><![CDATA[${said}]]></description></item></channel></rss>`
    // Its title's quotes are straight, the headline's curly.
    const [item] = readFeed(techmeme('No &quot;financial payoff&quot; from AI outside of tech (Torsten Slok/Apollo Global Management)'), 'https://www.techmeme.com/feed.xml').items
    expect(item).toMatchObject({ link: 'https://www.techmeme.com/261024/p9#a261024p9', external: story })
    // A link whose words aren't the title is only a link, and an item that is the article already is about nothing elsewhere.
    expect(readFeed(techmeme('Something else'), 'https://www.techmeme.com/feed.xml').items[0].external).toBeUndefined()
    expect(readFeed(techmeme('No “financial payoff” from AI outside of tech', story), 'https://www.techmeme.com/feed.xml').items[0].external).toBeUndefined()
  })

  it('tells apart items a feed gives the same ID', () => {
    const feed = readFeed(
      rss(`<item><title>A</title><link>https://ex.org/a</link><guid>same</guid></item>
        <item><title>B</title><link>https://ex.org/b</link><guid>same</guid></item>
        <item><title>C</title><guid>same</guid></item>`),
      'https://ex.org/feed',
    )
    const keys = feed.items.map((i) => i.key)
    expect(keys[0]).toBe('same')
    expect(new Set(keys).size).toBe(3)
    // The same each time it is read, so that they are not new again.
    expect(readFeed(rss(`<item><title>B</title><link>https://ex.org/b</link><guid>same</guid></item><item><title>A</title><link>https://ex.org/a</link><guid>same</guid></item>`), 'https://ex.org/feed').items[0].key).toBe('same')
    expect(readFeed(rss(`<item><title>A</title><link>https://ex.org/a</link><guid>same</guid></item><item><title>B</title><link>https://ex.org/b</link><guid>same</guid></item>`), 'https://ex.org/feed').items[1].key).toBe(keys[1])
  })

  it('reads Atom content given as XHTML', () => {
    const [entry] = readFeed(
      atom(`<entry><id>1</id><title>X</title><link href="https://ex.org/x"/>
        <content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Hello <b>there</b> &amp; you</p></div></content></entry>`),
      'https://ex.org/feed',
    ).items
    expect(entry.html).toBe('<p>Hello <b>there</b> &amp; you</p>')
    expect(entry.text).toBe('Hello there & you')
  })

  it('makes the links and pictures in an item absolute', () => {
    const [based] = readFeed(
      atom(`<entry><id>1</id><title>X</title><link href="https://ex.org/2026/x"/>
        <content type="html" xml:base="https://cdn.ex.org/posts/">&lt;img src="pic.png" srcset="pic.png 1x, big.png 2x"&gt; &lt;a href="#fn1"&gt;1&lt;/a&gt;</content></entry>`),
      'https://ex.org/feed',
    ).items
    expect(based.html).toBe('<img src="https://cdn.ex.org/posts/pic.png" srcset="https://cdn.ex.org/posts/pic.png 1x, https://cdn.ex.org/posts/big.png 2x"> <a href="#fn1">1</a>')
    const [plain] = readFeed(rss(`<item><title>A</title><link>https://ex.org/2026/a</link><description>&lt;a href='/about'&gt;Me&lt;/a&gt; &lt;img src="pic.png"&gt; &lt;a href="mailto:me@ex.org"&gt;Mail&lt;/a&gt;</description></item>`), 'https://ex.org/feed').items
    expect(plain.html).toBe(`<a href='https://ex.org/about'>Me</a> <img src="https://ex.org/2026/pic.png"> <a href="mailto:me@ex.org">Mail</a>`)
  })

  // Substack's pictures, as its feeds and pages send them: commas inside each address of a srcset, which only the
  // spaces before the next address separate.
  const substack = (w) => `https://substackcdn.com/image/fetch/$s_!0A8p!,w_${w},c_limit,f_auto/https%3A%2F%2Fs3.amazonaws.com%2Fpic.png`
  const pictures = `<img src="${substack(1456)}" srcset="${substack(424)} 424w, ${substack(848)} 848w,${substack(1456)} 1456w" sizes="auto, 100vw">`

  it('makes the web addresses an item says as text links', () => {
    const note = `<p>Hacker finds AI always listening</p><p>https://www.reddit.com/r/antiai/comments/1xdv3e5/hacker/</p><p>See https://ex.org/a?b=1&amp;c=2. Or <a href="https://ex.org/x">https://ex.org/x</a>, <code>https://ex.org/code</code></p>`
    const [item] = readFeed(rss(`<item><title>A</title><link>https://new.bitecode.dev/notes/a/</link><description>${note.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</description></item>`), 'https://new.bitecode.dev/feed').items
    expect(item.html).toBe(
      '<p>Hacker finds AI always listening</p><p><a href="https://www.reddit.com/r/antiai/comments/1xdv3e5/hacker/">https://www.reddit.com/r/antiai/comments/1xdv3e5/hacker/</a></p>' +
        '<p>See <a href="https://ex.org/a?b=1&amp;c=2">https://ex.org/a?b=1&amp;c=2</a>. Or <a href="https://ex.org/x">https://ex.org/x</a>, <code><a href="https://ex.org/code">https://ex.org/code</a></code></p>',
    )
  })

  it('ends a text address at an escaped > or a closing quote', () => {
    const doctype = '<p>&lt;!DOCTYPE svg PUBLIC “-//W3C//DTD SVG 1.1//EN” “http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd”&gt;</p>'
    const [item] = readFeed(atom(`<entry><id>1</id><title>A</title><link href="https://borretti.example/a"/><content type="html"><![CDATA[${doctype}]]></content></entry>`), 'https://borretti.example/feed').items
    expect(item.html).toBe('<p>&lt;!DOCTYPE svg PUBLIC “-//W3C//DTD SVG 1.1//EN” “<a href="http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd</a>”&gt;</p>')
  })

  it('links a text address with its parentheses, as mail does', () => {
    const wiki = 'https://en.wikipedia.org/wiki/Mercury_(planet)'
    const [item] = readFeed(atom(`<entry><id>1</id><title>A</title><link href="https://ex.org/a"/><content type="html"><![CDATA[<p>(see ${wiki}) and &lt;https://ex.org/b&gt;</p>]]></content></entry>`), 'https://ex.org/feed').items
    expect(item.html).toBe(`<p>(see <a href="${wiki}">${wiki}</a>) and &lt;<a href="https://ex.org/b">https://ex.org/b</a>&gt;</p>`)
  })

  it('keeps picture sources when a media query contains >', () => {
    const picture = `<picture><source media="(resolution >= 2x) and (width >= 700px)" srcset="https://unsung.example/images/large.avif" type="image/avif"><source media='(width > 500px)' srcset="images/a.avif"><img src="images/a.avif" alt=""></picture>`
    const [item] = readFeed(atom(`<entry><id>1</id><title>A</title><link href="https://unsung.example/post"/><content type="html"><![CDATA[${picture}<p>See https://ex.org/page.</p>]]></content></entry>`), 'https://unsung.example/feed').items
    expect(item.html).toBe(`<picture><source media="(resolution >= 2x) and (width >= 700px)" srcset="https://unsung.example/images/large.avif" type="image/avif"><source media='(width > 500px)' srcset="https://unsung.example/images/a.avif"><img src="https://unsung.example/images/a.avif" alt=""></picture><p>See <a href="https://ex.org/page">https://ex.org/page</a>.</p>`)
  })

  it('finds no article on a page with too little to read', () => {
    const post = '<p>It seems like this amazing Easter egg only launched yesterday, to celebrate the original iPod’s 25th anniversary. Exquisitely well done. More like this, please.</p>'
    const page = `<html><body><div id="Box"><p><a href="/"><img src="/logo.png" alt="Daring Fireball"></a></p>
      <div id="Sidebar"><p>By <strong>John Gruber</strong></p><ul>${['Archive', 'The Talk Show', 'Dithering', 'Projects', 'Contact', 'Colophon', 'Feeds / Social', 'Sponsorship'].map((s) => `<li><a href="/${s}">${s}</a></li>`).join('')}</ul>
      <div id="SidebarMartini"><p><a href="https://workos.com/">WorkOS</a>: How SSO works and the fastest way to add it.</p></div></div>
      <div id="Main"><dl><dt><a href="https://music.apple.com/404">Apple Built a Photo-Realistic Functional Original iPod</a></dt><dd>${post}<p>★ <em>Saturday, 24 October 2026</em></p></dd></dl>
      <div id="Footer"><p><a href="/preferences/">Display Preferences</a></p><p>Copyright © 2002–2026 The Daring Fireball Company LLC.</p></div></div></div></body></html>`
    expect(readArticle(page, 'https://daringfireball.net/linked/2026/10/24/apple-music-ipod-404-page')).toBeNull()
  })

  it('keeps the commas inside the addresses of a srcset', () => {
    const [item] = readFeed(rss(`<item><title>A</title><link>https://ex.substack.com/p/a</link><description>${pictures.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</description></item>`), 'https://ex.substack.com/feed').items
    expect(item.html).toBe(pictures)
    const article = readArticle(`<html><body><article><h1>A</h1><p>${'Words about reasoning. '.repeat(40)}</p>${pictures}<p>${'More words. '.repeat(40)}</p></article></body></html>`, 'https://ex.substack.com/p/a')
    expect(article.html).toContain(`srcset="${substack(424)} 424w, ${substack(848)} 848w, ${substack(1456)} 1456w"`)
  })

  // Next.js pages write srcSet, whose case linkedom keeps.
  it('makes a srcSet written in camelCase absolute', () => {
    const page = `<html><body><article><h1>A</h1><p>${'Words about sports. '.repeat(40)}</p><img alt="" srcSet="/_next/image?url=a.png&amp;w=1080 1x" src="/_next/image?url=a.png&amp;w=3840"><p>${'More words. '.repeat(40)}</p></article></body></html>`
    const article = readArticle(page, 'https://velvet.example/post')
    expect(article.html).toContain('srcset="https://velvet.example/_next/image?url=a.png&w=1080 1x"')
  })

  it('keeps links to footnotes within the article', () => {
    const page = `<html><body><article><h1>A</h1><p>${'Words about reasoning. '.repeat(40)}<sup id="fnref:1"><a href="#fn:1" role="doc-noteref">1</a></sup></p><div class="footnotes"><ol><li id="fn:1"><p>A note. <a href="#fnref:1" role="doc-backlink">↩</a></p></li></ol></div></article></body></html>`
    const article = readArticle(page, 'https://radan.dev/articles/pure-refactor-before-the-change')
    expect(article.html).toContain('href="#fn:1"')
    expect(article.html).toContain('href="#fnref:1"')
  })

  it('takes an RSS item’s guid as its page when it has no link, unless it says it is no permalink', () => {
    const items = readFeed(
      rss(`<item><title>A</title><guid>https://ex.org/a</guid></item>
        <item><title>B</title><guid isPermaLink="true">https://ex.org/b</guid></item>
        <item><title>C</title><guid isPermaLink="false">https://ex.org/c</guid></item>
        <item><title>D</title><guid>post-4</guid></item>`),
      'https://ex.org/feed',
    ).items
    expect(items.map((i) => i.link)).toEqual(['https://ex.org/a', 'https://ex.org/b', null, null])
  })

  it('shows a podcast’s episode and a YouTube video', () => {
    const [episode] = readFeed(
      rss(`<item><title>Ep 1</title><guid isPermaLink="false">ep1</guid><itunes:summary>We talk.</itunes:summary>
        <enclosure url="https://ex.org/ep1.mp3" type="audio/mpeg" length="1"/></item>`),
      'https://ex.org/feed',
    ).items
    expect(episode.html).toBe('<p>We talk.</p><audio controls preload="none" src="https://ex.org/ep1.mp3"></audio>')
    expect(episode.text).toBe('We talk.')

    const [video] = readFeed(
      atom(`<entry><id>yt:video:abc</id><title>Vid</title><link rel="alternate" href="https://www.youtube.com/watch?v=abc"/>
        <media:group xmlns:media="http://search.yahoo.com/mrss/"><media:title>Vid</media:title>
        <media:thumbnail url="https://i.ytimg.com/vi/abc/hqdefault.jpg" width="480" height="360"/><media:description>About the video.
More &lt;here&gt;.</media:description></media:group></entry>`),
      'https://ex.org/feed',
    ).items
    expect(video.html).toBe('<p><a href="https://www.youtube.com/watch?v=abc"><img src="https://i.ytimg.com/vi/abc/hqdefault.jpg" alt=""></a></p><p>About the video.<br>More &lt;here&gt;.</p>')
    expect(video.text).toBe('About the video.\nMore <here>.')
  })

  it('reads dates in any time zone’s abbreviation and in other languages', () => {
    const dateOf = (text) => readFeed(rss(`<item><title>A</title><guid>a</guid><pubDate>${text}</pubDate></item>`), 'https://ex.org/feed').items[0].date
    for (const [text, expected] of [
      ['Fri, 23 Oct 2026 16:52:56 CEST', '2026-10-23T14:52:56.000Z'],
      ['Fri, 23 Oct 2026 16:52:56 BST', '2026-10-23T15:52:56.000Z'],
      ['Thu, 30 Apr 2015 08:57:00 MEST', '2015-04-30T06:57:00.000Z'],
      ['Thu, 30 Apr 2015 08:57:00 MET', '2015-04-30T07:57:00.000Z'],
      ['Mon, 26 January 2004 16:31:00 ET', '2004-01-26T21:31:00.000Z'],
      ['Mon, 26 January 2004 16:31:00 PT', '2004-01-27T00:31:00.000Z'],
      ['Wed, 19 Aug 2009 18:28:00 Etc/GMT', '2009-08-19T18:28:00.000Z'],
      ['Fri, 23 Oct 2026 10:00:00 AEDT', '2026-10-22T23:00:00.000Z'],
      ['Fri, 23 Oct 2026 16:52:56 PDT', '2026-10-23T23:52:56.000Z'],
      ['Fr, 23 Okt 2026 16:52:56 +0200', '2026-10-23T14:52:56.000Z'],
      ['Freitag, 23. Oktober 2026 16:52:56 MESZ', '2026-10-23T14:52:56.000Z'],
      ['ven., 23 oct. 2026 16:52:56 +0200', '2026-10-23T14:52:56.000Z'],
      ['Di, 03 Mär 2026 08:00:00 +0100', '2026-03-03T07:00:00.000Z'],
      ['mié, 23 dic 2026 16:52:56 +0100', '2026-12-23T15:52:56.000Z'],
      ['vr, 23 mei 2026 16:52:56 +0200', '2026-05-23T14:52:56.000Z'],
      // A comment after the zone, and offsets as UTC+2 and +01.
      ['Tue, 20 Oct 2026 10:00:00 -0500 (EST)', '2026-10-20T15:00:00.000Z'],
      ['Tue, 20 Oct 2026 10:00:00 UTC+2', '2026-10-20T08:00:00.000Z'],
      ['Tue, 20 Oct 2026 10:00:00 GMT+0530', '2026-10-20T04:30:00.000Z'],
      ['2026-10-20T10:00:00+01', '2026-10-20T09:00:00.000Z'],
      // Without a zone, as UTC, wherever this Mac is.
      ['2004-07-08 23:56:58', '2004-07-08T23:56:58.000Z'],
      ['2004-07-08 23:56:58.0', '2004-07-08T23:56:58.000Z'],
      ['Sun Jan  4 16:29:06 2004', '2004-01-04T16:29:06.000Z'],
      ['Thu, 01 Jan 2004', '2004-01-01T00:00:00.000Z'],
      ['2026-10-23T16:52:56Z', '2026-10-23T16:52:56.000Z'],
      // Read as years no feed was written in.
      ['22013', null],
      ['031231', null],
      ['-0312', null],
      ['soon', null],
    ])
      expect(dateOf(text), text).toBe(expected)
  })

  it('ignores an atom:link written before an RSS item’s link', () => {
    const feed = readFeed(
      '<rss xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>T</title><atom:link rel="self" href="https://ex.org/feed"/><link>https://ex.org/</link><item><atom:link rel="replies" href="https://ex.org/c"/><title>A</title><link>https://ex.org/a</link><guid>a</guid></item></channel></rss>',
      'https://ex.org/feed',
    )
    expect(feed.siteUrl).toBe('https://ex.org/')
    expect(feed.items[0].link).toBe('https://ex.org/a')
  })

  it('takes an Atom entry’s page, not its data copy', () => {
    const [entry] = readFeed(
      atom(`<entry><id>1</id><title>X</title><link rel="alternate" type="application/json" href="https://ex.org/x.json"/><link rel="alternate" type="text/html" href="https://ex.org/x"/></entry>`),
      'https://ex.org/feed',
    ).items
    expect(entry.link).toBe('https://ex.org/x')
  })

  it('leaves out what links carry for tracking', () => {
    const tracked = 'https://ex.org/a?utm_source=rss&amp;utm_medium=feed&amp;id=3&amp;fbclid=x1#top'
    const [item] = readFeed(
      rss(`<item><title>A</title><link>${tracked}</link>
        <description>&lt;a href="https://other.org/b?utm_campaign=y&amp;amp;gclid=z"&gt;B&lt;/a&gt; &lt;a href="https://other.org/c?q=1"&gt;C&lt;/a&gt; &lt;img src="https://cdn.ex.org/p.png?utm_source=rss"&gt;</description></item>`),
      'https://ex.org/feed',
    ).items
    expect(item.link).toBe('https://ex.org/a?id=3#top')
    expect(item.key).toBe('https://ex.org/a?utm_source=rss&utm_medium=feed&id=3&fbclid=x1#top')
    expect(item.html).toBe('<a href="https://other.org/b">B</a> <a href="https://other.org/c?q=1">C</a> <img src="https://cdn.ex.org/p.png?utm_source=rss">')
    const [linked] = readFeed(
      atom(`<entry><id>1</id><title>L</title><link rel="alternate" href="https://else.org/r?utm_source=df"/><link rel="related" href="https://ex.org/l"/></entry>`),
      'https://ex.org/feed',
    ).items
    expect(linked.external).toBe('https://else.org/r')
  })

  it('reads every HTML entity a title or text names', () => {
    const [item] = readFeed(
      rss(`<item><title>Caf&amp;eacute; f&amp;uuml;r &amp;euro;5 &amp;bogus;</title><guid>a</guid>
        <description>&lt;p&gt;&amp;Eacute;t&amp;eacute; &amp;frac12; &amp;hellip;&lt;/p&gt;</description></item>`),
      'https://ex.org/feed',
    ).items
    expect(item.title).toBe('Café für €5 &bogus;')
    expect(item.text).toBe('Été ½ …')
  })

  it('keeps markup a feed writes into an element without escaping it', () => {
    const items = readFeed(
      rss(`<item><title>Using <code>map</code> in JS</title><guid>a</guid><description>Hello <b>world</b> and <i>more</i> text</description></item>
        <item><title>B</title><guid>b</guid><description>a<br>b</description></item>
        <item><title>C</title><guid>c</guid><description><p>One &amp; two</p></description></item>
        <item><title>D</title><guid>d</guid><content:encoded><p>Raw <em>post</em></p></content:encoded></item>
        <item><title>E</title><guid>e</guid><description><![CDATA[<p>In CDATA &amp; as is</p>]]></description></item>`),
      'https://ex.org/feed',
    ).items
    expect(items.map((i) => [i.title, i.html])).toEqual([
      ['Using map in JS', 'Hello <b>world</b> and <i>more</i> text'],
      ['B', 'a<br>b'],
      ['C', '<p>One &amp; two</p>'],
      ['D', '<p>Raw <em>post</em></p>'],
      ['E', '<p>In CDATA &amp; as is</p>'],
    ])
    expect(items[2].text).toBe('One & two')
  })

  it('reads Atom titles given as XHTML', () => {
    const feed = readFeed(
      `<feed xmlns="http://www.w3.org/2005/Atom"><title type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">The <i>Feed</i></div></title>
        <entry><id>1</id><title type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml">Example <b>Atom</b> &amp; more</div></title></entry>
        <entry><id>2</id><title type="text/html" mode="escaped">A &lt;b&gt;bold&lt;/b&gt; title</title></entry>
        <entry><id>3</id><title type="application/xhtml+xml" mode="xml"><div xmlns="http://www.w3.org/1999/xhtml">Old <b>XHTML</b></div></title></entry>
        <entry><id>4</id><title>Naked</title><summary>Example <b>Atom</b></summary></entry></feed>`,
      'https://ex.org/feed',
    )
    expect(feed.title).toBe('The Feed')
    expect(feed.items.map((i) => i.title)).toEqual(['Example Atom & more', 'A bold title', 'Old XHTML', 'Naked'])
    // Markup written into plain text is read as the HTML it is.
    expect(feed.items[3].html).toBe('Example <b>Atom</b>')
  })

  it('reads an episode’s author from iTunes', () => {
    const items = readFeed(
      `<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/"><channel><title>T</title>
        <item><guid>a</guid><title>Ep</title><itunes:author>Pod Person</itunes:author></item>
        <item><guid>b</guid><dc:title>Only in DC</dc:title><dc:description>Said in DC</dc:description><dcterms:issued>2026-10-20T08:00:00Z</dcterms:issued></item>
        <item><guid>c</guid><title>Modified</title><dcterms:modified>2026-10-21T08:00:00Z</dcterms:modified></item></channel></rss>`,
      'https://ex.org/feed',
    ).items
    expect(items.map((i) => [i.title, i.author, i.text, i.date])).toEqual([
      ['Ep', 'Pod Person', '', null],
      ['Only in DC', null, 'Said in DC', '2026-10-20T08:00:00.000Z'],
      ['Modified', null, '', '2026-10-21T08:00:00.000Z'],
    ])
    const [old] = readFeed(
      `<feed version="0.3" xmlns="http://purl.org/atom/ns#"><title>Old</title><entry><id>1</id><title>X</title><issued>2004-01-02T03:04:05Z</issued><modified>2004-01-03T03:04:05Z</modified></entry></feed>`,
      'https://ex.org/feed',
    ).items
    expect(old.date).toBe('2004-01-02T03:04:05.000Z')
  })

  it('reads a feed cut off before its end', () => {
    const whole = rss('<item><title>A</title><guid>a</guid></item><item><title>B</title><guid>b</guid><description>&lt;p&gt;Two&lt;/p&gt;</description></item>')
    expect(readFeed(whole.slice(0, -1), 'https://ex.org/feed').items.map((i) => i.title)).toEqual(['A', 'B'])
    const midway = rss('<item><title>A</title><guid>a</guid></item><item><title>B</title><guid>b</guid></item><item><title>C</title><description>Half of wh').replace('</channel></rss>', '')
    const feed = readFeed(midway, 'https://ex.org/feed')
    expect(feed.title).toBe('T')
    expect(feed.items.map((i) => i.title)).toEqual(['A', 'B'])
    const entries = readFeed('<feed xmlns="http://www.w3.org/2005/Atom"><title>F</title><entry><id>1</id><title>One</title></entry></feed', 'https://ex.org/feed')
    expect(entries.items.map((i) => i.title)).toEqual(['One'])
    expect(readFeed('<rss><channel><title>testing &#8217; entity</title></channel></rss', 'https://ex.org/feed').title).toBe('testing ’ entity')
  })

  it('reads an & a feed leaves bare', () => {
    const [item] = readFeed(rss('<item><title>Fish & chips &c.</title><link>http://ex.org/?a=1&b=2&c</link></item>'), 'https://ex.org/feed').items
    expect(item).toMatchObject({ title: 'Fish & chips &c.', link: 'http://ex.org/?a=1&b=2&c' })
    const atom = readFeed('<feed xmlns="http://www.w3.org/2005/Atom"><title>F</title><link rel="alternate" href="http://domain/?a=1&b=2"/></feed>', 'https://ex.org/feed')
    expect(atom.siteUrl).toBe('http://domain/?a=1&b=2')
  })

  it('reads feeds whose every element has a prefix', () => {
    const rdf = readFeed(
      `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:rss="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
        <rss:channel rdf:about="https://ex.org/"><rss:title>RDF</rss:title><rss:link>https://ex.org/</rss:link></rss:channel>
        <rss:item rdf:about="https://ex.org/1"><rss:title>Item 1</rss:title><rss:link>https://ex.org/1</rss:link><dc:creator>Ann</dc:creator></rss:item></rdf:RDF>`,
      'https://ex.org/feed',
    )
    expect(rdf).toMatchObject({ title: 'RDF', siteUrl: 'https://ex.org/' })
    expect(rdf.items.map((i) => [i.title, i.link, i.author])).toEqual([['Item 1', 'https://ex.org/1', 'Ann']])
    const two = readFeed(
      `<r:rss version="2.0" xmlns:r="http://backend.userland.com/rss2" xmlns:szf="http://schemas.pocketsoap.com/rss/myDescModule/"><r:channel><r:title>Two</r:title>
        <r:item><r:title>Item</r:title><r:guid>g</r:guid><szf:description>wrong description</szf:description><r:description>correct description</r:description></r:item></r:channel></r:rss>`,
      'https://ex.org/feed',
    )
    expect(two.items.map((i) => [i.title, i.text])).toEqual([['Item', 'correct description']])
    const atom = readFeed(`<a:feed xmlns:a="http://www.w3.org/2005/Atom"><a:title>A</a:title><a:entry><a:id>1</a:id><a:title>E</a:title><a:link href="https://ex.org/e"/></a:entry></a:feed>`, 'https://ex.org/feed')
    expect(atom.items.map((i) => [i.title, i.link])).toEqual([['E', 'https://ex.org/e']])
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

  it('knows an item without ID or link by what it says', () => {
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

describe('titles with angle brackets', () => {
  const rss = (title) => `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title><item><title>${title}</title><guid>1</guid></item></channel></rss>`
  const first = (body) => readFeed(body, 'https://example.com/feed').items[0].title

  it('keeps what is no tag', () => {
    expect(first(rss('<![CDATA[Understanding Vec<T> in Rust]]>'))).toBe('Understanding Vec<T> in Rust')
    expect(first(rss('Why 5 &lt; 6 and 7 &gt; 3'))).toBe('Why 5 < 6 and 7 > 3')
    expect(first(rss('Vec&lt;T&gt; and List&lt;String&gt;'))).toBe('Vec<T> and List<String>')
  })

  it('still takes real markup out of a title', () => {
    expect(first(rss('&lt;b&gt;Bold&lt;/b&gt; move'))).toBe('Bold move')
    expect(first(rss('<![CDATA[<em>Hi</em> there<br>friend]]>'))).toBe('Hi there friend')
  })

  it('keeps them in a JSON Feed’s plain title too', () => {
    const feed = JSON.stringify({ version: 'https://jsonfeed.org/version/1.1', title: 'x', items: [{ id: '1', title: 'Using List<String> in Java', content_text: 'a' }] })
    expect(readFeed(feed, 'https://example.com/feed.json').items[0].title).toBe('Using List<String> in Java')
  })
})

describe('a JSON feed with items that are not items', () => {
  it('reads the others', () => {
    const json = JSON.stringify({ version: 'https://jsonfeed.org/version/1.1', items: [null, 1, 'x', { id: 'a', url: 'https://jay.example/a', content_text: 'Hi' }] })
    expect(readFeed(json, 'https://jay.example/feed.json').items.map((i) => i.link)).toEqual(['https://jay.example/a'])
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

  it('finds a page’s icons', () => {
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
  it('lists the feeds of an OPML file, each once', () => {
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
      </body></opml>`
    expect(readOpml(opml).feeds).toEqual([
      { url: 'https://ars.example/feed', title: 'Ars & more', folder: 'Tech' },
      { url: 'https://two.example/rss', title: 'Only a title', folder: 'Tech' },
      // A folder in a folder is the outer one's: Dispatch keeps one level of them.
      { url: 'https://three.example/rss', title: 'Three', folder: 'Tech' },
    ])
    expect(readOpml('<opml><body><outline type="rss" text="Loose" xmlUrl="https://loose.example/rss"/></body></opml>').feeds).toEqual([
      { url: 'https://loose.example/rss', title: 'Loose', folder: null },
    ])
    expect(() => readOpml('<rss></rss>')).toThrow('That is not an OPML file.')
  })

  it('lists a feed: address as the web address it stands for', () => {
    const opml = `<opml><body>
      <outline type="rss" text="Feed scheme" xmlUrl="feed://one.example/rss"/>
      <outline type="rss" text="Feed https" xmlUrl="feed:https://two.example/rss"/>
      <outline type="rss" text="Odd scheme" xmlUrl="ftp://three.example/rss"/>
    </body></opml>`
    expect(readOpml(opml)).toEqual({
      feeds: [
        { url: 'https://one.example/rss', title: 'Feed scheme', folder: null },
        { url: 'https://two.example/rss', title: 'Feed https', folder: null },
        { url: 'ftp://three.example/rss', title: 'Odd scheme', folder: null },
      ],
      folders: [],
    })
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
    expect(readOpml(opml).feeds).toEqual(feeds.map(({ url, title, folder }) => ({ url, title, folder })))
    // An empty folder is an outline with nothing in it.
    expect(toOpml(feeds, new Date(), ['Later', 'News & such']).match(/<outline text="[^"]*" title="[^"]*">/g)).toEqual([
      '<outline text="News &amp; such" title="News &amp; such">',
      '<outline text="Later" title="Later">',
    ])
  })
})

describe('empty elements', () => {
  it('leaves out an empty item or entry and reads the others', () => {
    const rss = '<rss version="2.0"><channel><title>T</title><item><title>a</title><link>https://ex.com/a</link></item><item/></channel></rss>'
    expect(readFeed(rss, 'https://ex.com/feed').items.map((i) => i.title)).toEqual(['a'])
    const atom = '<feed xmlns="http://www.w3.org/2005/Atom"><title>A</title><entry><title>a</title><id>1</id><link href="https://ex.com/a"/></entry><entry/></feed>'
    expect(readFeed(atom, 'https://ex.com/feed').items.map((i) => i.title)).toEqual(['a'])
  })
})

describe('text of HTML', () => {
  it('keeps the words and the breaks between blocks', () => {
    expect(stripTags('<style>p{}</style><p>One&nbsp;two</p><p>Three<br>four &#8212; &hellip;</p><script>x()</script>')).toBe('One two\n\nThree\nfour — …')
    expect(stripTags('<p>A w<b>or</b>d</p><table><tr><td>one</td><td>two</td></tr></table>')).toBe('A word\n\none two')
  })
})
