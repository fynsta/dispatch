import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { writeWhole } from '../wholeFile.ts'
import { gunzip } from 'node:zlib'
import { promisify } from 'node:util'
import type { ParsedMail } from 'mailparser'
import { parseHtmlFragment, linksIn } from '../text/html.ts'
import { addressesIn, linkableTexts } from '../mail/markdown.ts'
import type { LinkSafety } from '../api/trust.js'
import type { Message } from '../api/mail.js'
import { settings } from '../settings.ts'
import { dataDir } from '../platform.ts'
import * as scheduler from '../scheduler.ts'
import { hopsOf } from './links.ts'
import { followed } from '../net/http.ts'

const HOUR = 3600_000, LIMIT = 100_000_000
const TRANSFER_LIMIT = 10_000_000, unzip = promisify(gunzip)
/** The fetched PhishTank list as cached on disk: fetch time, expiry (both epoch ms) and the listed URLs. */
type Snapshot = { version: 1; updated: number; expires: number; urls: string[]; etag?: string }
// Keeps scheme, path and query so that one bad page never condemns every URL on its host.
export function urlKey(value: string) {
  try {
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null
    url.hash = ''
    return url.href
  } catch { return null }
}

export function parseFeed(text: string) {
  const entries = JSON.parse(text)
  if (!Array.isArray(entries) || entries.length > 250_000) throw new Error('feed-format')
  const urls = new Set<string>()
  for (const row of entries) {
    if (!row || typeof row.url !== 'string' || !['yes', 'no'].includes(row.verified) || !['yes', 'no'].includes(row.online)) throw new Error('feed-format')
    const key = urlKey(row.url)
    if (key && row.verified === 'yes' && row.online === 'yes') urls.add(key)
  }
  return [...urls]
}

const onCdn = (url: URL) => url.protocol === 'https:' && url.hostname === 'cdn.phishtank.com' && !url.port && !url.username && !url.password && url.pathname.startsWith('/datadumps/')

export function createReputation({ file, fetcher = globalThis.fetch, now = Date.now, key = '' }: { file?: string; fetcher?: typeof fetch; now?: () => number; key?: string } = {}) {
  let enabled = false, timer: scheduler.Loop | null = null, pending: Promise<LinkSafety> | null = null, controller: AbortController | undefined
  let epoch = 0, lastAttempt = 0, error = false, snapshot: Snapshot | null = null, listed = new Set<string>(), changed = () => {}
  const interval = key ? HOUR : 12 * HOUR
  const ttl = key ? 4 * HOUR : 24 * HOUR
  const usable = () => snapshot && snapshot.updated <= now() + 300_000 && snapshot.expires > now()
  const state = (): LinkSafety => ({ enabled, source: 'PhishTank', checked: snapshot?.updated ?? null, expires: snapshot?.expires ?? null,
    current: Boolean(enabled && usable()), error, count: enabled && usable() ? listed.size : 0 })
  function load() {
    if (!file) return
    try {
      if (statSync(file).size > LIMIT) return
      const raw = readFileSync(file, 'utf8')
      if (raw.length > LIMIT) return
      const cached = JSON.parse(raw)
      if (cached.version !== 1 || !Number.isFinite(cached.updated) || !Number.isFinite(cached.expires) || cached.expires > cached.updated + ttl || !Array.isArray(cached.urls) || cached.urls.length > 250_000 || cached.urls.some((u: unknown) => typeof u !== 'string' || urlKey(u) !== u)) return
      snapshot = cached
      listed = new Set(cached.urls)
    } catch {}
  }
  async function refresh() {
    if (!enabled) return state()
    if (pending) return pending
    if (lastAttempt && now() - lastAttempt < interval) return state()
    lastAttempt = now()
    const generation = epoch
    controller = new AbortController()
    const timeout = setTimeout(() => controller?.abort(), 60_000)
    pending = (async () => {
      try {
        const first = `https://data.phishtank.com/data/${key ? `${encodeURIComponent(key)}/` : ''}online-valid.json.gz`
        // PhishTank redirects downloads to its signed CDN. Follow redirects only to that CDN, never to arbitrary hosts.
        const response = (await followed(first, 2, (url) => {
          const cdn = onCdn(new URL(url))
          if (url !== first && !cdn) throw new Error('feed-redirect')
          const headers: Record<string, string> = { 'User-Agent': 'phishtank/dispatch-mail', 'Cache-Control': 'no-cache', ...(snapshot?.etag && cdn && { 'If-None-Match': snapshot.etag }) }
          return fetcher(url, { signal: controller!.signal, redirect: 'manual', headers })
        }))?.res
        if (response?.status === 304 && snapshot) { error = !usable(); return state() }
        if (!response?.ok || !response.body) throw new Error('feed-response')
        const chunks: Buffer[] = [], reader = response.body.getReader()
        const httpDecoded = response.headers.get('content-encoding') === 'gzip'
        let length = 0
        try {
          for (;;) {
            const { value, done } = await reader.read()
            if (done) break
            length += value.byteLength
            if (length > (httpDecoded ? LIMIT : TRANSFER_LIMIT)) throw new Error('feed-size')
            chunks.push(Buffer.from(value))
          }
        } finally { await reader.cancel().catch(() => {}) }
        const compressed = Buffer.concat(chunks)
        // The .gz file is normally served as application/gzip, but fetch may already have undone a gzip Content-Encoding.
        const decoded = compressed[0] === 0x1f && compressed[1] === 0x8b
          ? await unzip(compressed, { maxOutputLength: LIMIT })
          : httpDecoded ? compressed : null
        if (!decoded || decoded.length > LIMIT) throw new Error('feed-compression')
        const urls = parseFeed(decoded.toString('utf8'))
        const dated = response.headers.get('last-modified') ?? response.headers.get('date')
        const updated = Date.parse(dated ?? '')
        if (!Number.isFinite(updated) || updated > now() + 300_000 || updated + ttl <= now()) throw new Error('feed-expired')
        const etag = response.headers.get('etag')
        const next: Snapshot = { version: 1, updated, expires: updated + ttl, urls,
          ...(etag && /^[\x21-\x7e]{1,256}$/.test(etag) && { etag }) }
        if (!enabled || generation !== epoch) return state()
        if (file) writeWhole(file, JSON.stringify(next))
        snapshot = next
        listed = new Set(urls)
        error = false
        changed()
      } catch {
        // Keep URLs and the API key out of logs and UI errors. After a failed update only the unexpired cached list stays in use.
        if (generation === epoch && enabled) error = true
      } finally {
        clearTimeout(timeout)
        pending = null
        if (enabled && generation !== epoch) void refresh()
      }
      return state()
    })()
    return pending
  }
  function stop() {
    enabled = false
    epoch++
    timer?.stop()
    timer = null
    controller?.abort()
  }
  function start(on: boolean, onChange?: () => void) {
    if (onChange) changed = onChange
    if (!on) { const wasOn = enabled; stop(); if (wasOn) changed(); return }
    if (enabled) return
    enabled = true
    lastAttempt = 0
    load()
    changed()
    if (snapshot && usable()) lastAttempt = snapshot.updated
    void refresh()
    timer = scheduler.every(interval, () => void refresh())
  }
  function match(parsed: ParsedMail) {
    if (!enabled || !usable()) return []
    const { html, text } = parsed
    const written = html ? linkableTexts(parseHtmlFragment(html)).flatMap((node) => addressesIn(node.nodeValue!)) : addressesIn(text ?? '')
    return matchUrls(new Set([...(html ? linksIn(html).map((link) => link.href) : []), ...written]))
  }
  function matchUrls(hrefs: Iterable<string>) {
    if (!enabled || !usable()) return []
    const found: NonNullable<Message['unsafeLinks']> = []
    for (const href of hrefs) {
      const url = hopsOf(href).map(urlKey).find((key) => key && listed.has(key))
      if (url) found.push({ href, url, source: 'PhishTank', checked: snapshot!.updated, expires: snapshot!.expires })
    }
    return found
  }
  return { state, start, stop, refresh, match, matchUrls }
}

let current: ReturnType<typeof createReputation> | undefined
export const reputation = () => current ??= createReputation({ file: join(dataDir(), 'phishtank.json'), key: process.env.DISPATCH_PHISHTANK_KEY ?? '' })
const checking = () => settings().linkSafety === true
export const listedLinks = (parsed: ParsedMail) => (checking() ? reputation().match(parsed) : [])
export const listedUrls = (urls: string[]) => (checking() ? reputation().matchUrls(urls) : [])
