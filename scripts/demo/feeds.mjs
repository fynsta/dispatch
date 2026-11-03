// The feeds of a demo, for scripts/demo/run.sh: the seed's `feeds` served as RSS on the port given, each with a page per
// item that its link goes to, so that opening an item finds the whole article there, as on a real site.
//
//   node scripts/demo/feeds.mjs <port> <seed.json>
//
// A feed is at /<n>/feed.xml (n from 0, in the seed's order), its site at /<n>/ and its items' pages at /<n>/<i>.
// Items are dated `minutesAgo` before the server started; one with `html` gives its article as HTML, else `text`.
// One `later` is left out of its feed the first time it is fetched, so that it arrives as new, as many items can: a feed
// followed anew leaves only its newest few unread. A number of times in place of true leaves it out that many times
// (feed-arrivals.seed.json).
// One with `corrected` ({ html or text }) says that in its feed from the feed's second fetch on, as a post put right
// after it went out, and its page says what the feed said last (feed-corrections.seed.json).
// One with `linked` ({ title, text or html }) is a post about a page elsewhere, as Daring Fireball's linked ones are:
// that page is at /<n>/<i>/linked on localhost, another site than the feed's, and the feed is Atom, which links both as
// Daring Fireball's does.
// A feed's `also`, the numbers of other feeds, are named on its site's pages beside its own (feed-finder.seed.json).
// One with `page` has that HTML as its page, whole, in place of one made of what the item says (feed-items.seed.json).
// One with `slow` sends its page that many milliseconds late, as Techmeme's large pages come (feed-slow-article.seed.json).
// One with `enclosure` ({ url, type }) sends that episode or video, as a podcast's do; one with `media`
// ({ thumbnail, description }) says no more than Media RSS does, as YouTube's do, and has no page of its own. Their
// addresses may be relative to the server, as /web/<name>, and `html` may say relative ones, which stay so in the feed.
//
// It also stands in for the web that mail loads images from: /web/<name> is a picture named so, and /web/requested lists
// the paths asked for under /web, which run.sh prints at the end, to show which images loaded and which never did. A seed's mail gets
// this address for `{web}` (seed.mjs).
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { crc32, deflateSync } from 'node:zlib'
import { escapeHtml as escape } from '../../server/mail/markdown.ts'

const [port, seedFile] = process.argv.slice(2)
const feeds = seedFile ? (JSON.parse(readFileSync(seedFile, 'utf8')).feeds ?? []) : []
const started = Date.now()
// How many times each feed was fetched before, which lists its `later` items once they have been waited out.
const fetched = new Map()
const listed = (n) => (item) => !item.later || (fetched.get(n) ?? 0) >= Number(item.later)
// The paths under /web asked for, in order.
const requested = []
const base = `http://127.0.0.1:${port}`
const paragraphs = (text = '') => text.split(/\n{2,}/).map((p) => `<p>${escape(p)}</p>`).join('\n')
const articleOf = (item) => item.html ?? paragraphs(item.text)
// What each item's feed said of it last, which its page says too.
const last = new Map()
function said(n, item) {
  const now = item.corrected && fetched.get(n) ? { ...item, html: undefined, text: undefined, ...item.corrected } : item
  last.set(item, now)
  return now
}
const dateOf = (item) => new Date(started - (item.minutesAgo ?? 0) * 60_000)

function rss(feed, n) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel>
  <title>${escape(feed.title)}</title>
  <link>${base}/${n}/</link>
  <description>${escape(feed.description ?? feed.title)}</description>
${feed.items
  .filter(listed(n))
  .map(
    (item) => `  <item>
    <title>${escape(item.title)}</title>
    ${item.media ? '' : `<link>${base}/${n}/${feed.items.indexOf(item)}</link>`}
    <guid isPermaLink="false">${base}/${n}/${feed.items.indexOf(item)}</guid>
    <pubDate>${dateOf(item).toUTCString()}</pubDate>
    ${item.author ? `<author>${escape(item.author)}</author>` : ''}
    ${item.media ? '' : `<description>${escape(item.summary ?? articleOf(said(n, item)))}</description>`}
    ${item.enclosure ? `<enclosure url="${escape(new URL(item.enclosure.url, base).href)}" type="${escape(item.enclosure.type)}" length="1"/>` : ''}
    ${
      item.media
        ? `<media:group><media:thumbnail url="${escape(new URL(item.media.thumbnail, base).href)}"/><media:description>${escape(item.media.description)}</media:description></media:group>`
        : ''
    }
  </item>`,
  )
  .join('\n')}
</channel></rss>
`
}

function atom(feed, n) {
  const shown = feed.items.filter(listed(n))
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>${escape(feed.title)}</title>
  <link rel="alternate" type="text/html" href="${base}/${n}/"/>
${shown
  .map((item) => {
    const own = `${base}/${n}/${feed.items.indexOf(item)}`
    const links = item.linked
      ? `<link rel="alternate" type="text/html" href="${own.replace('127.0.0.1', 'localhost')}/linked"/>
    <link rel="related" type="text/html" href="${own}"/>`
      : `<link rel="alternate" type="text/html" href="${own}"/>`
    return `  <entry>
    <title>${escape(item.title)}</title>
    ${links}
    <id>${own}</id>
    <published>${dateOf(item).toISOString()}</published>
    ${item.author ? `<author><name>${escape(item.author)}</name></author>` : ''}
    <content type="html">${escape(item.summary ?? articleOf(said(n, item)))}</content>
  </entry>`
  })
  .join('\n')}
</feed>
`
}

const page = (title, body, n) => `<!doctype html>
<html><head><meta charset="utf-8"><title>${escape(title)}</title>
${[n, ...(feeds[n].also ?? [])].map((m) => `<link rel="alternate" type="application/rss+xml" href="${base}/${m}/feed.xml">`).join('')}<link rel="icon" type="image/png" href="${base}/${n}/icon.png"></head>
<body><header><nav><a href="${base}/${n}/">Home</a></nav></header>
${body}
<footer>© ${escape(feeds[n].title)}</footer></body></html>
`

// A picture for an image of mail, its name on a colour of its own.
function picture(name) {
  const hue = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)
  const [width, height] = name.startsWith('banner') ? [560, 180] : [260, 180]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<rect width="100%" height="100%" fill="hsl(${hue} 45% 42%)"/>
<text x="50%" y="50%" fill="#fff" font-family="Georgia, serif" font-size="26" text-anchor="middle" dominant-baseline="middle">${escape(name.replace(/^banner-|\.\w+$/g, '').replace(/-/g, ' '))}</text>
</svg>`
}

// A site's icon, a PNG (an SVG never shows as a feed's icon): a round dot on a colour of the feed's own, n-th in the seed.
function icon(n) {
  const size = 32
  const hue = (Number(n) * 67 + 20) % 360
  const rgb = [0, 8, 4].map((k) => Math.round(255 * (0.6 + 0.3 * Math.cos(((hue / 60 + k) * Math.PI) / 3))))
  const raw = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (Math.hypot(x - 15.5, y - 15.5) < 15) Buffer.from([...rgb, 255]).copy(raw, y * (size * 4 + 1) + 1 + x * 4)
    }
  }
  const chunk = (type, body) => {
    const named = Buffer.concat([Buffer.from(type), body])
    const frame = Buffer.alloc(4)
    frame.writeUInt32BE(body.length)
    const sum = Buffer.alloc(4)
    sum.writeUInt32BE(crc32(named))
    return Buffer.concat([frame, named, sum])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(size, 0)
  head.writeUInt32BE(size, 4)
  head.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

createServer((req, res) => {
  const path = req.url.split('?')[0]
  if (path === '/web/requested') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(requested))
  if (path.startsWith('/web/')) {
    requested.push(path.slice(5))
    return res.writeHead(200, { 'content-type': 'image/svg+xml' }).end(picture(path.slice(5)))
  }
  const [, n, rest] = req.url.split('?')[0].match(/^\/(\d+)\/(.*)$/) ?? []
  const feed = feeds[Number(n)]
  const send = (type, body) => (res.writeHead(200, { 'content-type': `${type}; charset=utf-8` }), res.end(body))
  if (!feed) return res.writeHead(404).end()
  if (rest === 'feed.xml') {
    const linked = feed.items.some((item) => item.linked)
    const body = linked ? atom(feed, n) : rss(feed, n)
    fetched.set(n, (fetched.get(n) ?? 0) + 1)
    return send(linked ? 'application/atom+xml' : 'application/rss+xml', body)
  }
  const [, i] = rest.match(/^(\d+)\/linked$/) ?? []
  if (i && feed.items[Number(i)]?.linked) {
    const { title, ...linked } = feed.items[Number(i)].linked
    return send('text/html', `<!doctype html><html><head><meta charset="utf-8"><title>${escape(title)}</title></head><body><main><article><h1>${escape(title)}</h1>\n${articleOf(linked)}</article></main></body></html>`)
  }
  if (rest === 'icon.png') return res.writeHead(200, { 'content-type': 'image/png' }).end(icon(n))
  if (rest === '') return send('text/html', page(feed.title, `<main><h1>${escape(feed.title)}</h1></main>`, n))
  const item = feed.items[Number(rest)]
  if (!item) return res.writeHead(404).end()
  const answer = () => send('text/html', item.page ?? page(item.title, `<main><article><h1>${escape(item.title)}</h1>\n${articleOf(last.get(item) ?? item)}</article></main>`, n))
  item.slow ? setTimeout(answer, item.slow) : answer()
}).listen(Number(port), '127.0.0.1', () => console.log(`Feeds on ${port}: ${feeds.length}`))
