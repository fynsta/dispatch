import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { createReputation, parseFeed, urlKey } from './reputation.ts'

const stores = [], folders = []
const now = Date.parse('2026-10-25T10:00:00Z')
const row = (url, more = {}) => ({ url, online: 'yes', verified: 'yes', ...more })
const response = (rows, date = now) => new Response(gzipSync(JSON.stringify(rows)), { headers: { 'last-modified': new Date(date).toUTCString(), etag: '"test-feed"' } })
const create = (options = {}) => {
  const file = join(mkdtempSync(join(tmpdir(), 'dispatch-links-')), 'feed.json')
  folders.push(file)
  const store = createReputation({ file, now: () => now, ...options })
  stores.push(store)
  return store
}
afterEach(() => { stores.splice(0).forEach((s) => s.stop()); folders.splice(0).forEach((f) => rmSync(f.replace(/\/feed.json$/, ''), { recursive: true, force: true })) })
describe('local URL reputation', () => {
  it('does not contact a provider until enabled, and never sends a mail URL', async () => {
    const fetcher = vi.fn(() => Promise.resolve(response([row('https://example.com/bad?private=one')])))
    const store = create({ fetcher })
    await store.refresh()
    expect(fetcher).not.toHaveBeenCalled()
    store.start(true)
    await store.refresh()
    expect(fetcher).toHaveBeenCalledOnce()
    expect(fetcher.mock.calls[0][0]).toBe('https://data.phishtank.com/data/online-valid.json.gz')
    expect(store.match({ html: '<a href="https://example.com/bad?private=one#top">Open</a><a href="https://example.com/good">Good</a>' })).toEqual([
      { href: 'https://example.com/bad?private=one#top', url: 'https://example.com/bad?private=one', source: 'PhishTank', checked: now, expires: now + 86400_000 },
    ])
    expect(store.match({ text: 'https://example.com/bad?private=two' })).toEqual([])
  })
  it('rejects malformed feeds', () => {
    expect(parseFeed(JSON.stringify([row('https://e.com/bad'), row('https://e.com/off', { online: 'no' }), row('https://e.com/new', { verified: 'no' })]))).toEqual(['https://e.com/bad'])
    expect(() => parseFeed('{"error":"rate-limited"}')).toThrow()
    expect(() => parseFeed('[{"url":"https://e.com/"}]')).toThrow()
    expect(urlKey('HTTPS://EXAMPLE.COM:443/a?b=c#part')).toBe('https://example.com/a?b=c')
    expect(urlKey('https://example.com@evil.com/')).toBe(null)
    expect(urlKey('file:///etc/passwd')).toBe(null)
  })
  it('expires evidence even when downloads fail', async () => {
    let clock = now
    const fetcher = vi.fn().mockResolvedValueOnce(response([row('https://e.com/bad')])).mockRejectedValue(new Error('secret URL must not leak'))
    const store = create({ now: () => clock, fetcher })
    store.start(true); await store.refresh()
    clock += 12 * 3600_000
    await store.refresh()
    expect(store.state()).toMatchObject({ current: true, error: true })
    expect(store.match({ text: 'https://e.com/bad' })).toHaveLength(1)
    clock += 13 * 3600_000
    expect(store.match({ text: 'https://e.com/bad' })).toEqual([])
    expect(store.state()).toMatchObject({ current: false, count: 0 })
    store.stop()
    expect(store.state().enabled).toBe(false)
  })
  it('checks every address the reader makes a link', async () => {
    const store = create({ fetcher: () => Promise.resolve(response([row('https://e.com/bad')])) })
    store.start(true); await store.refresh()
    expect(store.match({ text: 'See https://e.com/bad.' })).toHaveLength(1)
    expect(store.match({ html: '<p>See https://e.com/bad.</p>' })).toHaveLength(1)
    expect(store.match({ html: '<a href="https://e.com/good">https://e.com/bad</a>' })).toHaveLength(0)
  })
  it('checks the links of image maps and drawings', async () => {
    const store = create({ fetcher: () => Promise.resolve(response([row('https://e.com/bad')])) })
    store.start(true); await store.refresh()
    expect(store.match({ html: '<img usemap="#m" src="cid:button"><map name="m"><area shape="default" href="https://e.com/bad"></map>' })).toHaveLength(1)
    expect(store.match({ html: '<svg><a xlink:href="https://e.com/bad"><text>Open</text></a></svg>' })).toHaveLength(1)
  })
  it('rejects an already stale response', async () => {
    const store = create({ fetcher: () => Promise.resolve(response([row('https://e.com/bad')], now - 2 * 86400_000)) })
    store.start(true); await store.refresh()
    expect(store.state()).toMatchObject({ current: false, error: true })
    expect(store.match({ text: 'https://e.com/bad' })).toEqual([])
  })
  it('unwraps only documented provider redirects, never visiting the destination', async () => {
    const fetcher = vi.fn(() => Promise.resolve(response([row('https://e.com/bad')])))
    const store = create({ fetcher })
    store.start(true); await store.refresh()
    expect(store.match({ html: '<a href="https://nam01.safelinks.protection.outlook.com/?url=https%3A%2F%2Fe.com%2Fbad">Click</a>' })).toHaveLength(1)
    expect(fetcher).toHaveBeenCalledOnce()
  })
  it('finds a listed address anywhere along the redirects', async () => {
    const tracked = 'https://tracking.inflection.io/x/redirect?redirect=https://nginx.org/'
    const store = create({ fetcher: vi.fn(() => Promise.resolve(response([row('https://e.com/bad'), row(tracked)]))) })
    store.start(true); await store.refresh()
    const wrapped = `https://nam01.safelinks.protection.outlook.com/?url=${encodeURIComponent('https://e.com/bad')}`
    expect(store.match({ html: `<a href="https://www.google.com/url?q=${encodeURIComponent(wrapped)}">Click</a>` })).toHaveLength(1)
    expect(store.match({ html: `<a href="${tracked}">Click</a>` })).toHaveLength(1)
  })
  it('follows only the provider CDN redirect', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: 'https://cdn.phishtank.com/datadumps/verified_online.json?signature=example' } })).mockResolvedValueOnce(response([row('https://e.com/bad')]))
    const store = create({ fetcher })
    store.start(true); await store.refresh()
    expect(store.state().current).toBe(true)
    expect(fetcher).toHaveBeenCalledTimes(2)
    const refused = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { location: 'https://evil.test/feed' } }))
    const other = create({ fetcher: refused })
    other.start(true); await other.refresh()
    expect(other.state()).toMatchObject({ current: false, error: true })
    expect(refused).toHaveBeenCalledOnce()
  })
  it('reuses an unchanged CDN snapshot', async () => {
    let clock = now
    const redirect = () => new Response(null, { status: 302, headers: { location: 'https://cdn.phishtank.com/datadumps/verified_online.json.gz' } })
    const fetcher = vi.fn().mockImplementationOnce(async () => redirect()).mockResolvedValueOnce(response([row('https://e.com/bad')]))
      .mockImplementationOnce(async () => redirect()).mockResolvedValueOnce(new Response(null, { status: 304 }))
    const store = create({ fetcher, now: () => clock })
    store.start(true); await store.refresh()
    clock += 12 * 3600_000
    await store.refresh()
    expect(fetcher.mock.calls[3][1].headers['If-None-Match']).toBe('"test-feed"')
    expect(store.match({ text: 'https://e.com/bad' })).toHaveLength(1)
    expect(store.state()).toMatchObject({ error: false, checked: now })
  })
  it('rejects a corrupt compressed response', async () => {
    const fetcher = vi.fn(async () => new Response('not a gzip file', { headers: { 'last-modified': new Date(now).toUTCString() } }))
    const store = create({ fetcher })
    store.start(true); await store.refresh()
    expect(store.state()).toMatchObject({ current: false, error: true })
  })
})
