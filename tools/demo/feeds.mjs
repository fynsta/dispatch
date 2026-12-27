import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { crc32, deflateSync } from 'node:zlib'
import { escapeHtml as escape } from '../../server/text/escape.ts'

const [port, seedFile] = process.argv.slice(2)
const feeds = seedFile ? (JSON.parse(readFileSync(seedFile, 'utf8')).feeds ?? []) : []
const started = Date.now()
const fetched = new Map()
const isListed = (n) => (item) => !item.later || (fetched.get(n) ?? 0) >= Number(item.later)
const requested = []
const here = `http://127.0.0.1:${port}`
const siteOf = (feed) => (feed.portless ? 'http://feeds.test' : here)
const paragraphs = (text = '') => text.split(/\n{2,}/).map((p) => `<p>${escape(p)}</p>`).join('\n')
const articleOf = (item) => item.html ?? paragraphs(item.text)
const lastSent = new Map()
function asFeedNowSends(n, item) {
  const now = item.corrected && fetched.get(n) ? { ...item, html: undefined, text: undefined, ...item.corrected } : item
  lastSent.set(item, now)
  return now
}
const dateOf = (item) => new Date(started - (item.minutesAgo ?? 0) * 60_000)

function rss(feed, n) {
  const base = siteOf(feed)
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel>
  <title>${escape(feed.title)}</title>
  <link>${base}/${n}/</link>
  <description>${escape(feed.description ?? feed.title)}</description>
${feed.items
  .filter(isListed(n))
  .map(
    (item) => `  <item>
    <title>${escape(item.title)}</title>
    ${item.media ? '' : `<link>${base}/${n}/${feed.items.indexOf(item)}</link>`}
    <guid isPermaLink="false">${base}/${n}/${feed.items.indexOf(item)}</guid>
    <pubDate>${dateOf(item).toUTCString()}</pubDate>
    ${item.author ? `<author>${escape(item.author)}</author>` : ''}
    ${item.media ? '' : `<description>${escape(item.summary ?? articleOf(asFeedNowSends(n, item)))}</description>`}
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
  const base = siteOf(feed)
  const shown = feed.items.filter(isListed(n))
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
    <content type="html">${escape(item.summary ?? articleOf(asFeedNowSends(n, item)))}</content>
  </entry>`
  })
  .join('\n')}
</feed>
`
}

const page = (title, body, n, base = siteOf(feeds[n])) => `<!doctype html>
<html><head><meta charset="utf-8"><title>${escape(title)}</title>
${[n, ...(feeds[n].also ?? [])].map((m) => `<link rel="alternate" type="application/rss+xml" href="${base}/${m}/feed.xml">`).join('')}<link rel="icon" type="image/png" href="${base}/${n}/icon.png"></head>
<body><header><nav><a href="${base}/${n}/">Home</a></nav></header>
${body}
<footer>© ${escape(feeds[n].title)}</footer></body></html>
`

function picture(name) {
  const hue = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)
  const [width, height] = name.startsWith('banner') ? [560, 180] : [260, 180]
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<rect width="100%" height="100%" fill="hsl(${hue} 45% 42%)"/>
<text x="50%" y="50%" fill="#fff" font-family="Georgia, serif" font-size="26" text-anchor="middle" dominant-baseline="middle">${escape(name.replace(/^banner-|\.\w+$/g, '').replace(/-/g, ' '))}</text>
</svg>`
}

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

const linkedPage = ({ title, ...linked }) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${escape(title)}</title></head><body><main><article><h1>${escape(title)}</h1>\n${articleOf(linked)}</article></main></body></html>`

const itemPage = (item, n) => item.page ?? page(item.title, `<main><article><h1>${escape(item.title)}</h1>\n${articleOf(lastSent.get(item) ?? item)}</article></main>`, n)

function sendFeed(send, feed, n) {
  const linked = feed.items.some((item) => item.linked)
  const body = linked ? atom(feed, n) : rss(feed, n)
  fetched.set(n, (fetched.get(n) ?? 0) + 1)
  send(linked ? 'application/atom+xml' : 'application/rss+xml', body)
}

function sendItem(send, refuse, item, n) {
  if (item.refused > 0) return item.refused--, refuse(503)
  setTimeout(() => send('text/html', itemPage(item, n)), item.slow ?? 0)
}

createServer((req, res) => {
  const send = (type, body) => res.writeHead(200, { 'content-type': `${type}; charset=utf-8` }).end(body)
  const refuse = (status) => res.writeHead(status).end()
  const path = new URL(req.url, here).pathname
  if (path === '/web/requested') return send('application/json', JSON.stringify(requested))
  if (path.startsWith('/web/')) {
    requested.push(path.slice(5))
    return send('image/svg+xml', picture(path.slice(5)))
  }
  const [, n, rest] = path.match(/^\/(\d+)\/(.*)$/) ?? []
  const feed = feeds[Number(n)]
  if (!feed) return refuse(404)
  if (rest === '') return send('text/html', page(feed.title, `<main><h1>${escape(feed.title)}</h1></main>`, n))
  if (rest === 'feed.xml') return sendFeed(send, feed, n)
  if (rest === 'icon.png') return res.writeHead(200, { 'content-type': 'image/png' }).end(icon(n))
  const [, i, linked] = rest.match(/^(\d+)(\/linked)?$/) ?? []
  const item = feed.items[Number(i)]
  if (!item || (linked && !item.linked)) return refuse(404)
  if (linked) return send('text/html', linkedPage(item.linked))
  sendItem(send, refuse, item, n)
}).listen(Number(port), '127.0.0.1', () => console.log(`Feeds on ${port}: ${feeds.length}`))
