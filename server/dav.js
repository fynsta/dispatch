import { XMLParser } from 'fast-xml-parser'
import { getDomain } from 'tldts'
import { t } from './words.js'
import { notReached } from './mail/reach.js'

/*
 * WebDAV as CalDAV (caldav.js) and CardDAV (carddav.js) servers speak it: requests signed in with a username and password,
 * and the multistatus they answer with, read.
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

export const hostOf = (url) => {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/**
 * Whether `url` is where a sign-in for `base` may go: the same origin, or another host of the same site (caldav.icloud.com
 * names p12-caldav.icloud.com), but then over https alone, and never to an address given by number.
 */
export function sameSite(base, url) {
  let a
  let b
  try {
    a = new URL(base)
    b = new URL(url)
  } catch {
    return false
  }
  if (a.origin === b.origin) return true
  if (a.protocol !== 'https:' || b.protocol !== 'https:') return false
  const site = getDomain(a.hostname)
  return Boolean(site) && site === getDomain(b.hostname)
}

/** @typedef {{ method?: string, depth?: number, body?: string, headers?: Record<string, string> }} RequestOptions */

/**
 * A request to the server, signed in as `user` with `password`; its text, the address it came from and its headers. Its
 * errors name what the server keeps (`what`: 'calendars', 'contacts'), whose password it is (`whose`) and what is changed
 * (`thing`: 'The event').
 * @param {{ user: string, password: string, what?: string, whose?: string, thing?: string, site?: string }} signIn
 * @param {string} url
 * @param {RequestOptions} [options]
 */
export async function request({ user, password, what, whose = 'the', thing = 'It', site }, url, { method = 'PROPFIND', depth, body, headers } = {}) {
  // The password goes only where the server it was given for is: a server may name other places (a calendar home, a
  // collection), and those go on only within its own site.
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
    const said =
      whose === 'the account’s'
        ? what === 'contacts'
          ? t('{host} did not accept the account’s password for its contacts.', { host })
          : t('{host} did not accept the account’s password for its calendars.', { host })
        : what === 'contacts'
          ? t('{host} did not accept the password for its contacts.', { host })
          : t('{host} did not accept the password.', { host })
    throw Object.assign(new Error(said), { status: 401 })
  }
  // What changed meanwhile elsewhere no longer has the ETag it was changed from.
  if (res.status === 412) {
    const said = thing === 'The event' ? t('The event was changed elsewhere meanwhile. Try again once it has been fetched.') : t('It was changed elsewhere meanwhile. Try again once it has been fetched.')
    throw Object.assign(new Error(said), { status: 412 })
  }
  if (!res.ok) throw Object.assign(new Error(t('{host} answered {status}.', { host: hostOf(url), status: `${res.status}${res.statusText ? ` ${res.statusText}` : ''}` })), { status: res.status })
  return { url: res.url || url, text: await res.text(), headers: res.headers }
}

/** A multistatus as [{ href, status, props }]: each response's props that came back 200, by their local names. */
export function responses(text, what = 'calendar') {
  const read = parser.parse(text)?.multistatus
  if (!read) throw new Error(what === 'contacts' ? t('The server answered with something that is not a contacts listing.') : t('The server answered with something that is not a calendar listing.'))
  const list = (read.response ?? []).map((r) => {
    const ok = (r.propstat ?? []).filter((p) => /\s200\s/.test(p.status ?? ''))
    return { href: textOf([r.href].flat()[0]), status: r.status ?? null, props: Object.assign({}, ...ok.map((p) => p.prop ?? {})) }
  })
  return Object.assign(list, { syncToken: textOf(read['sync-token']) || null })
}

/** An element's text, also one that came with attributes. */
export const textOf = (value) => String((value && typeof value === 'object' ? value['#text'] : value) ?? '')
export const xml = (body) => `<?xml version="1.0" encoding="utf-8"?>\n${body}`
export const hrefOf = (value) => (typeof value === 'object' ? [value?.href].flat()[0] : value) ?? null
export const absolute = (href, base) => new URL(href, base).href
export { escapeHtml as escape } from './mail/markdown.js'
/** The privileges a response's current-user-privilege-set names, by their local names. */
export const privilegesOf = (props) => (props['current-user-privilege-set']?.privilege ?? []).flatMap((p) => Object.keys(Object(p)))
/** Whether a collection may be written to: when the server names no privileges, it is taken to. */
export const writable = (props) => {
  const privileges = privilegesOf(props)
  return !privileges.length || privileges.some((p) => ['write', 'write-content', 'bind', 'all'].includes(p))
}

/** A collection's name: its own, else the end of its path, which some servers give as its name. */
export function nameOf(props, href, base) {
  const path = decodeURIComponent(new URL(href, base).pathname).replace(/^\/|\/$/g, '')
  const named = textOf(props.displayname).trim()
  return named && named !== path ? named : path.split('/').pop()
}
