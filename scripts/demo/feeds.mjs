// The feeds of a demo, for scripts/demo/run.sh: the seed's `feeds` served as RSS on the port given, each with a page per
// item that its link goes to, so that opening an item finds the whole article there, as on a real site.
//
//   node scripts/demo/feeds.mjs <port> <seed.json>
//
// A feed is at /<n>/feed.xml (n from 0, in the seed's order), its site at /<n>/ and its items' pages at /<n>/<i>.
// Items are dated `minutesAgo` before the server started; one with `html` gives its article as HTML, else `text`.
// One `later` is left out of its feed the first time it is fetched, so that it arrives as new, as many items can: a feed
// followed anew shows only its newest few.
//
// It also stands in for the web that mail loads images from: /web/<name> is a picture named so, and /web/requested lists
// the paths asked for under /web, which run.sh prints at the end, to show which images loaded and which never did. A seed's mail gets
// this address for `{web}` (seed.mjs).
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'

const [port, seedFile] = process.argv.slice(2)
const feeds = seedFile ? (JSON.parse(readFileSync(seedFile, 'utf8')).feeds ?? []) : []
const started = Date.now()
// The feeds fetched before, which list their `later` items now.
const fetched = new Set()
// The paths under /web asked for, in order.
const requested = []
const base = `http://127.0.0.1:${port}`

const escape = (text = '') => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const paragraphs = (text = '') => text.split(/\n{2,}/).map((p) => `<p>${escape(p)}</p>`).join('\n')
const articleOf = (item) => item.html ?? paragraphs(item.text)
const dateOf = (item) => new Date(started - (item.minutesAgo ?? 0) * 60_000)

function rss(feed, n) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>${escape(feed.title)}</title>
  <link>${base}/${n}/</link>
  <description>${escape(feed.description ?? feed.title)}</description>
${feed.items
  .filter((item) => !item.later || fetched.has(n))
  .map(
    (item) => `  <item>
    <title>${escape(item.title)}</title>
    <link>${base}/${n}/${feed.items.indexOf(item)}</link>
    <guid>${base}/${n}/${feed.items.indexOf(item)}</guid>
    <pubDate>${dateOf(item).toUTCString()}</pubDate>
    ${item.author ? `<author>${escape(item.author)}</author>` : ''}
    <description>${escape(item.summary ?? articleOf(item))}</description>
  </item>`,
  )
  .join('\n')}
</channel></rss>
`
}

const page = (title, body, n) => `<!doctype html>
<html><head><meta charset="utf-8"><title>${escape(title)}</title>
<link rel="alternate" type="application/rss+xml" href="${base}/${n}/feed.xml"></head>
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
    const body = rss(feed, n)
    fetched.add(n)
    return send('application/rss+xml', body)
  }
  if (rest === '') return send('text/html', page(feed.title, `<main><h1>${escape(feed.title)}</h1></main>`, n))
  const item = feed.items[Number(rest)]
  if (!item) return res.writeHead(404).end()
  send('text/html', page(item.title, `<main><article><h1>${escape(item.title)}</h1>\n${articleOf(item)}</article></main>`, n))
}).listen(Number(port), '127.0.0.1', () => console.log(`Feeds on ${port}: ${feeds.length}`))
