// Fetches what an address the user or a site gave holds: decodes the declared charset, reports cache headers, caps the size.
import { shownHost } from './hosts.ts'
import { fetchPublic } from './public-only.ts'
import { refusal } from '../refusal.ts'
import { t } from '../text/words.ts'
import type { Response as UndiciResponse } from 'undici'

const TIMEOUT = 20_000
const LARGEST = 5 * 1024 * 1024
const ICON_LARGEST = 256 * 1024
export const AGENT = 'Dispatch (+https://dispatch.fynnstarke.com)'

/** A response from Node's fetch or from undici's, which `fetchPublic` uses. */
type Answer =Response | UndiciResponse

/**
 * What `get` returns: the body decoded as text, `url` the final address, `moved` that address when every redirect was
 * permanent (301, 308), and `keep` how long the response may be cached in ms (Cache-Control, Expires). When the request
 * carried an etag or last-modified date and the server answered 304, `unchanged` is true. A failure's error has `status`
 * and `wait`, the ms the site asks to be left alone (Retry-After).
 */
export type Fetched = { unchanged?: undefined; body: string; url: string; moved: string | null; keep: number; etag: string | null; lastModified: string | null }

export type Unchanged = { unchanged: true; body?: undefined; url: string; moved: string | null; keep: number; etag?: string | null; lastModified?: string | null }

/**
 * `accept` and `agent` are the request's headers, `largest` the most bytes taken. `own` is the address the user entered,
 * whose machine alone may be inside the user's network, on any port; every other host, and every host without `own`,
 * must be public.
 */
export type Options = { etag?: string | null; lastModified?: string | null; accept?: string; agent?: string; largest?: number; own?: string }

export type Failure = Error & { status?: number; wait?: number; unreachable?: boolean }

/** Without etag or lastModified the result is never `unchanged`. */
export function get(url: string, options?: Omit<Options, 'etag' | 'lastModified'>): Promise<Fetched>
export function get(url: string, options?: Options): Promise<Fetched | Unchanged>
export async function get(url: string, { etag, lastModified, accept = '*/*', agent = AGENT, largest = LARGEST, own }: Options = {}): Promise<Fetched | Unchanged> {
  const headers = { 'user-agent': agent, accept, ...(etag && { 'if-none-match': etag }), ...(lastModified && { 'if-modified-since': lastModified }) }
  const end = await followed(url, 10, (address) =>
    fetchFor(own)(address, { headers, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT) }).catch((error) => {
      if (error.code === 'PRIVATE') throw new Error(t('{host} is inside your own network, which another site may not send Dispatch to.', { host: shownHost(address) }))
      const message = error.name === 'TimeoutError' ? t('{host} took too long to answer.', { host: shownHost(url) }) : t('Couldn’t reach {host}.', { host: shownHost(url) })
      // No response at all; a later attempt may succeed.
      throw Object.assign(new Error(message), { unreachable: true })
    }),
  )
  if (!end) throw new Error(t('{host} sends it on too many times.', { host: shownHost(url) }))
  const { res, address, lasting } = end
  const moved = lasting && address !== url ? address : null
  const keep = keepFor(res)
  if (res.status === 304) return { unchanged: true, url: address, moved, keep, etag, lastModified }
  if (!res.ok) {
    const message = t('{host} answered {status}.', { host: shownHost(url), status: `${res.status}${res.statusText ? ` ${res.statusText}` : ''}` })
    throw refusal(res.status, message, { wait: retryAfter(res) })
  }
  const bytes = await capped(res, largest)
  return { body: decode(bytes, res.headers.get('content-type')), url: address, moved, keep, etag: res.headers.get('etag'), lastModified: res.headers.get('last-modified') }
}

/**
 * The response at the end of the redirects from `url`, fetching each address with `fetchOne` (which mustn't follow
 * them itself), with the address it came from and whether every redirect was permanent; null past `most` redirects.
 */
export async function followed<R extends Answer>(url: string, most: number, fetchOne: (address: string) => Promise<R>) {
  let address = url
  let lasting = true
  for (let hops = 0; ; hops++) {
    const res = await fetchOne(address)
    const location = res.headers.get('location')
    if (![301, 302, 303, 307, 308].includes(res.status) || !location) return { res, address, lasting }
    await res.body?.cancel()
    if (hops === most) return null
    lasting &&= res.status === 301 || res.status === 308
    address = new URL(location, address).href
  }
}

/** How long a response may be cached in ms, from Cache-Control or Expires; 0 when unknown or not cacheable. */
function keepFor(res: Answer) {
  const control = res.headers.get('cache-control') ?? ''
  if (/\b(?:no-cache|no-store)\b/i.test(control)) return 0
  const age = control.match(/\bmax-age\s*=\s*(\d+)/i)
  if (age) return Number(age[1]) * 1000
  const expires = Date.parse(res.headers.get('expires') ?? '')
  return Number.isNaN(expires) ? 0 : Math.max(0, expires - (Date.parse(res.headers.get('date') ?? '') || Date.now()))
}

/** The wait in ms a 429 or 503 response asks for in Retry-After (seconds or a date); 0 when absent. */
function retryAfter(res: Answer) {
  const value = res.headers.get('retry-after')?.trim() ?? ''
  if (/^\d+$/.test(value)) return Number(value) * 1000
  const at = Date.parse(value)
  return Number.isNaN(at) ? 0 : Math.max(0, at - Date.now())
}

async function capped(res: Answer, largest: number) {
  const tooLarge = () => new Error(t('What {host} sends is too large.', { host: shownHost(res.url) }))
  if (Number(res.headers.get('content-length')) > largest) throw tooLarge()
  const chunks = []
  let size = 0
  for await (const chunk of res.body ?? []) {
    size += chunk.length
    if (size > largest) throw tooLarge()
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

// Image types accepted as icons, detected by magic bytes rather than the server's Content-Type. SVG is excluded because it can run script.
const IMAGES: { type: string; is: (b: Buffer) => boolean }[] = [
  { type: 'image/png', is: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { type: 'image/x-icon', is: (b) => b.subarray(0, 4).equals(Buffer.from([0, 0, 1, 0])) },
  { type: 'image/gif', is: (b) => b.subarray(0, 4).toString('latin1') === 'GIF8' },
  { type: 'image/jpeg', is: (b) => b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) },
  { type: 'image/webp', is: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
]

const machineOf = (address: string) => new URL(address).hostname

const fetchFor = (own: string | undefined): (address: string, init: { headers: Record<string, string>; redirect: 'manual'; signal: AbortSignal }) => Promise<Answer> => (address, init) => (own && machineOf(address) === machineOf(own) ? fetch(address, init) : fetchPublic(address, init))

/** Fetches an icon as { type, data }; null when it is not a known image type or is too large. */
export async function getImage(url: string, { own, agent = AGENT }: { own: string; agent?: string }) {
  const res = (await followed(url, 5, (address) => fetchFor(own)(address, { headers: { 'user-agent': agent, accept: 'image/*' }, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT) })))?.res
  if (!res?.ok) return null
  const data = await capped(res, ICON_LARGEST)
  const type = IMAGES.find((image) => image.is(data))?.type
  return type ? { type, data } : null
}

/** Decodes with the charset from Content-Type or the XML declaration, else UTF-8. */
function decode(bytes: Buffer, type?: string | null) {
  // A UTF-16 byte order mark wins: UTF-16 has no ASCII declaration to read.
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
