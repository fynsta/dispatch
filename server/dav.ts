import { XMLParser } from 'fast-xml-parser'
import { getDomain } from 'tldts'
import { t } from './words.ts'
import { notReached } from './reach.ts'
import { escapeHtml as escape } from './mail/markdown.ts'

/*
 * WebDAV client shared by CalDAV (caldav.js) and CardDAV (carddav.js): authenticated requests (basic auth) and
 * multistatus parsing.
 */

const TIMEOUT = 30_000
const AGENT = 'Dispatch (+https://dispatch.fynnstarke.com)'

const parser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  isArray: (name) => ['response', 'propstat', 'href', 'comp', 'privilege'].includes(name),
})

/** A response's props by local element name; each value is the element's text, or its attributes and children. */
export type Props = Record<string, any>

export const hostOf = (url: string | URL) => {
  try {
    return new URL(url).host
  } catch {
    return String(url)
  }
}

/**
 * Whether credentials for `base` may be sent to `url`: the same origin, or another host of the same site (caldav.icloud.com
 * redirects to p12-caldav.icloud.com) over https only. IP addresses never match across hosts.
 */
export function sameSite(base: string | URL, url: string | URL) {
  let baseUrl: URL
  let target: URL
  try {
    baseUrl = new URL(base)
    target = new URL(url)
  } catch {
    return false
  }
  if (baseUrl.origin === target.origin) return true
  if (baseUrl.protocol !== 'https:' || target.protocol !== 'https:') return false
  const site = getDomain(baseUrl.hostname)
  return Boolean(site) && site === getDomain(target.hostname)
}

export type RequestOptions = { method?: string; depth?: number; body?: string; headers?: Record<string, string> }

/**
 * Sends an authenticated request; returns the body text, the final URL and the headers. Error messages use `what`
 * ('calendars', 'contacts'), `whose` password it is and `thing` being changed ('The event').
 */
export async function request({ user, password, what, whose = 'the', thing = 'It', site }: { user: string; password: string; what?: string; whose?: string; thing?: string; site?: string }, url: string, { method = 'PROPFIND', depth, body, headers }: RequestOptions = {}) {
  // Servers may point to other hosts (calendar home, collections); the password goes only to the same site.
  if (site && !sameSite(site, url)) throw new Error(t('{host} is not on the same site as the server this sign-in is for, so Dispatch did not send the password there.', { host: hostOf(url) }))
  const res = await fetch(url, {
    method,
    headers: {
      authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`,
      'user-agent': AGENT,
      ...(body && { 'content-type': 'application/xml; charset=utf-8' }),
      ...(depth != null && { depth: String(depth) }),
      ...headers,
    },
    body,
    redirect: 'follow',
    signal: AbortSignal.timeout(TIMEOUT),
  }).catch(notReached(hostOf(url)))
  if (res.status === 401) {
    const host = hostOf(url)
    const message =
      whose === 'the account’s'
        ? what === 'contacts'
          ? t('{host} did not accept the account’s password for its contacts.', { host })
          : t('{host} did not accept the account’s password for its calendars.', { host })
        : what === 'contacts'
          ? t('{host} did not accept the password for its contacts.', { host })
          : t('{host} did not accept the password.', { host })
    throw Object.assign(new Error(message), { status: 401 })
  }
  // Precondition failed: the resource changed elsewhere, so its ETag is stale.
  if (res.status === 412) {
    const message = thing === 'The event' ? t('The event was changed elsewhere meanwhile. Try again once it has been fetched.') : t('It was changed elsewhere meanwhile. Try again once it has been fetched.')
    throw Object.assign(new Error(message), { status: 412 })
  }
  if (!res.ok) throw Object.assign(new Error(t('{host} answered {status}.', { host: hostOf(url), status: `${res.status}${res.statusText ? ` ${res.statusText}` : ''}` })), { status: res.status })
  return { url: res.url || url, text: await res.text(), headers: res.headers }
}

/** Parses a multistatus into [{ href, status, props }]; props holds only the propstats that returned 200. */
export function responses(text: string, what = 'calendar'): { href: string; status: string | null; props: Props }[] & { syncToken: string | null } {
  const read = parser.parse(text)?.multistatus
  if (!read) throw new Error(what === 'contacts' ? t('The server answered with something that is not a contacts listing.') : t('The server answered with something that is not a calendar listing.'))
  const list = (read.response ?? []).map((r: Props) => {
    const ok = (r.propstat ?? []).filter((p: Props) => /\s200\s/.test(p.status ?? ''))
    return { href: textOf([r.href].flat()[0]), status: r.status ?? null, props: Object.assign({}, ...ok.map((p: Props) => p.prop ?? {})) as Props }
  })
  return Object.assign(list, { syncToken: textOf(read['sync-token']) || null })
}

// Maximum truncated sync-collection pages to follow before giving up.
const PAGES = 100
const said = (r: { status: string | null }, code: string) => new RegExp(`\\s${code}\\s`).test(r.status ?? '')

type Listed = ReturnType<typeof responses>[number]

/**
 * What changed in the collection at `remote` since `token`, by sync-collection (RFC 6578); `report(body)` sends the
 * REPORT. Each page's `gone` and `present` responses go to `take` before the next page is requested. Returns the token
 * from the last page. A 507 means the server truncated the changes (§3.6); the rest follow from the token it returned.
 */
export async function syncCollection(
  remote: string,
  token: string | null,
  { what, report, take }: { what: 'calendar' | 'contacts'; report: (body: string) => Promise<{ text: string; url: string }>; take: (page: { gone: Listed[]; present: Listed[]; url: string }) => Promise<void> },
) {
  let cursor = token
  for (let page = 0; ; page++) {
    const { text, url } = await report(xml(`<d:sync-collection xmlns:d="DAV:"><d:sync-token>${escape(cursor ?? '')}</d:sync-token><d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop></d:sync-collection>`))
    const listed = responses(text, what)
    await take({ gone: listed.filter((r) => said(r, '404')), present: listed.filter((r) => !said(r, '404') && !said(r, '507')), url })
    cursor = listed.syncToken
    if (!listed.some((r) => said(r, '507'))) return cursor
    if (!cursor || page + 1 >= PAGES)
      throw new Error(what === 'contacts' ? t('{host} did not give all of the address book’s contacts.', { host: hostOf(remote) }) : t('{host} did not give all of the calendar’s events.', { host: hostOf(remote) }))
  }
}

/**
 * Changes by sync-collection from `cursor` (`bySync(token)`), else by comparing ETags (`byEtags()`). A server without
 * sync-collection answers 400, 403, 405, 501 or similar; 403 and 409 mean the token is no longer valid, which reads the
 * collection whole by sync-collection, and by ETags if that fails too.
 */
export async function syncedOrByEtags<T>(cursor: string | null, bySync: (token: string | null) => Promise<T>, byEtags: () => Promise<T>): Promise<T> {
  if (cursor === 'etags') return byEtags()
  try {
    return await bySync(cursor)
  } catch (error) {
    const { status } = error as { status?: number }
    if (cursor && status && [403, 409].includes(status)) return bySync(null).catch(byEtags)
    if (status && status !== 401) return byEtags()
    throw error
  }
}

/** An element's text, including elements that carry attributes. */
export const textOf = (value: any): string => String((value && typeof value === 'object' ? value['#text'] : value) ?? '')
export const xml = (body: string) => `<?xml version="1.0" encoding="utf-8"?>\n${body}`
export const hrefOf = (value: any): string | null => (typeof value === 'object' ? [value?.href].flat()[0] : value) ?? null
export const absolute = (href: string, base: string | URL) => new URL(href, base).href
export { escape }
/** The privilege names in a response's current-user-privilege-set. */
export const privilegesOf = (props: Props): string[] => (props['current-user-privilege-set']?.privilege ?? []).flatMap((p: unknown) => Object.keys(Object(p)))
/** Whether a collection is writable; true when the server lists no privileges. */
export const writable = (props: Props) => {
  const privileges = privilegesOf(props)
  return !privileges.length || privileges.some((p) => ['write', 'write-content', 'bind', 'all'].includes(p))
}

/** A collection's displayname, falling back to the last path segment (some servers use the path as the name). */
export function nameOf(props: Props, href: string, base: string | URL) {
  const path = decodeURIComponent(new URL(href, base).pathname).replace(/^\/|\/$/g, '')
  const named = textOf(props.displayname).trim()
  return named && named !== path ? named : (path.split('/').pop() as string)
}
