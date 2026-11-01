// Fetching feeds, pages and icons over HTTP: in the charset they say, as their cache headers allow, and never too large.
import { fetchPublic } from '../public-only.ts'
import { t } from '../words.ts'

const TIMEOUT = 20_000
const LARGEST = 5 * 1024 * 1024
// An icon may be this large.
const ICON_LARGEST = 256 * 1024
const AGENT = 'Dispatch (feed reader; +https://dispatch.fynnstarke.com)'
const ACCEPT = 'application/rss+xml, application/atom+xml, application/feed+json, application/xml;q=0.9, text/xml;q=0.9, text/html;q=0.5, */*;q=0.1'

/** An answer from Node's fetch, or from undici's, which `fetchPublic` asks with.
 */
export type Answer = Response | import('undici').Response

/**
 * Fetches a feed or page, as text in the charset it says it has; with what was last fetched, `unchanged` when it has not
 * changed. `url` is where it answered; `moved` that address too when every redirect on the way said it moved for good
 * (301, 308), and `keep` how long it may be kept, as Cache-Control or Expires say. Failing, the error has the `status`,
 * and `wait`, how long the site asks to be left before it is asked again (Retry-After).
 */
export type Fetched = { unchanged?: undefined; body: string; url: string; moved: string | null; keep: number; etag: string | null; lastModified: string | null }

export type Unchanged = { unchanged: true; body?: undefined; url: string; moved: string | null; keep: number; etag?: string | null; lastModified?: string | null }

export type Options = { etag?: string | null; lastModified?: string | null; accept?: string; own?: string }

export type Failure = Error & { status?: number; wait?: number; unreachable?: boolean }
/** Asked without what was last fetched, it never answers unchanged. */
export function get(url: string, options?: Omit<Options, 'etag' | 'lastModified'>): Promise<Fetched>
export function get(url: string, options?: Options): Promise<Fetched | Unchanged>
export async function get(url: string, { etag, lastModified, accept = ACCEPT, own = hostOf(url) }: Options = {}): Promise<Fetched | Unchanged> {
  let address = url
  let res
  let lasting = true
  for (let hops = 0; ; hops++) {
    res = await fetchFor(own)(address, {
      headers: { 'user-agent': AGENT, accept, ...(etag && { 'if-none-match': etag }), ...(lastModified && { 'if-modified-since': lastModified }) },
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT),
    }).catch((error) => {
      if (error.code === 'PRIVATE') throw new Error(t('{host} is inside your own network, which a feed may not send Dispatch to.', { host: hostOf(address) }))
      const message = error.name === 'TimeoutError' ? t('{host} took too long to answer.', { host: hostOf(url) }) : t('Could not reach {host}.', { host: hostOf(url) })
      // Not an answer, which a later try may get.
      throw Object.assign(new Error(message), { unreachable: true })
    })
    const location = res.headers.get('location')
    if (![301, 302, 303, 307, 308].includes(res.status) || !location) break
    await res.body?.cancel()
    if (hops === 10) throw new Error(t('{host} sends it on too many times.', { host: hostOf(url) }))
    lasting &&= res.status === 301 || res.status === 308
    address = new URL(location, address).href
  }
  const moved = lasting && address !== url ? address : null
  const keep = keepFor(res)
  if (res.status === 304) return { unchanged: true, url: address, moved, keep, etag, lastModified }
  if (!res.ok) {
    const message = t('{host} answered {status}.', { host: hostOf(url), status: `${res.status}${res.statusText ? ` ${res.statusText}` : ''}` })
    throw Object.assign(new Error(message), { status: res.status, wait: retryAfter(res) })
  }
  const bytes = await capped(res)
  return { body: decode(bytes, res.headers.get('content-type')), url: address, moved, keep, etag: res.headers.get('etag'), lastModified: res.headers.get('last-modified') }
}

/**
 * How long an answer may be kept, as its Cache-Control or Expires say, or 0.
 */
export function keepFor(res: Answer) {
  const control = res.headers.get('cache-control') ?? ''
  if (/\b(?:no-cache|no-store)\b/i.test(control)) return 0
  const age = control.match(/\bmax-age\s*=\s*(\d+)/i)
  if (age) return Number(age[1]) * 1000
  const expires = Date.parse(res.headers.get('expires') ?? '')
  return Number.isNaN(expires) ? 0 : Math.max(0, expires - (Date.parse(res.headers.get('date') ?? '') || Date.now()))
}

/**
 * How long a site that answered 429 or 503 asks to be left, by Retry-After in seconds or as a date, or 0.
 */
export function retryAfter(res: Answer) {
  const value = res.headers.get('retry-after')?.trim() ?? ''
  if (/^\d+$/.test(value)) return Number(value) * 1000
  const at = Date.parse(value)
  return Number.isNaN(at) ? 0 : Math.max(0, at - Date.now())
}

export async function capped(res: Answer, largest: number = LARGEST) {
  if (Number(res.headers.get('content-length')) > largest) throw new Error(t('The feed is too large.'))
  const chunks = []
  let size = 0
  for await (const chunk of res.body ?? []) {
    size += chunk.length
    if (size > largest) throw new Error(t('The feed is too large.'))
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

// Images an icon may be, known by how their files begin, whatever type the server says they are: none of them runs anything.
export const IMAGES: { type: string; is: (b: Buffer) => boolean }[] = [
  { type: 'image/png', is: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { type: 'image/x-icon', is: (b) => b.subarray(0, 4).equals(Buffer.from([0, 0, 1, 0])) },
  { type: 'image/gif', is: (b) => b.subarray(0, 4).toString('latin1') === 'GIF8' },
  { type: 'image/jpeg', is: (b) => b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) },
  { type: 'image/webp', is: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
]

/**
 * How Dispatch may fetch what a feed names (its site, an item's page, a redirect): inside the user's network only on
 * `own`, the host the user gave, which is the only address here that is theirs; elsewhere only on the internet.
 */
const fetchFor = (own: string): (address: string, init: { headers: Record<string, string>; redirect: 'manual'; signal: AbortSignal }) => Promise<Answer> => (address, init) => (hostOf(address) === own ? fetch(address, init) : fetchPublic(address, init))

/**
 * An image small enough for an icon, as { type, data }, or null for anything else.
 */
export async function getImage(url: string, own: string) {
  let address = url
  let res
  for (let hops = 0; ; hops++) {
    res = await fetchFor(own)(address, { headers: { 'user-agent': AGENT, accept: 'image/*' }, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT) })
    const location = res.headers.get('location')
    if (![301, 302, 303, 307, 308].includes(res.status) || !location) break
    await res.body?.cancel()
    if (hops === 5) return null
    address = new URL(location, address).href
  }
  if (!res.ok) return null
  const data = await capped(res, ICON_LARGEST)
  const type = IMAGES.find((image) => image.is(data))?.type
  return type ? { type, data } : null
}

/**
 * Text in the charset its Content-Type names, or its XML declaration, else UTF-8.
 */
export function decode(bytes: Buffer, type?: string | null) {
  // A byte order mark says it, whatever else does: UTF-16 has no ASCII declaration to read.
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  const head = bytes.subarray(0, 200).toString('latin1')
  const charset = type?.match(/charset\s*=\s*"?([\w-]+)/i)?.[1] ?? head.match(/^<\?xml[^>]*encoding\s*=\s*["']([\w-]+)/i)?.[1] ?? 'utf-8'
  try {
    return new TextDecoder(charset).decode(bytes)
  } catch {
    return new TextDecoder().decode(bytes)
  }
}

/**
 * A site's name as feeds show it: its host, without www.
 */
export function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}
