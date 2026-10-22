import { XMLParser } from 'fast-xml-parser'
import { getSecret } from './accounts.js'

/*
 * The calendars of password accounts whose host keeps them on a CalDAV server (RFC 4791), as iCloud, Fastmail, Nextcloud
 * and most others do: found from where the account's mail is, or an address the user gives, then from the server's
 * principal and its calendar home (RFC 5397, 6764), and kept up to date by sync-collection (RFC 6578), which says what
 * changed since a token, or else by comparing ETags. Signs in with the account's own username and password.
 */

const TIMEOUT = 30_000
// Events are asked for this many at a time.
const BATCH = 50
const AGENT = 'Dispatch (calendar; +https://dispatch.fynnstarke.com)'
// Where calendars are, for hosts whose mail is elsewhere and that keep no /.well-known/caldav on their own domain.
const KNOWN = [
  { mail: /(^|\.)mail\.me\.com$|(^|\.)icloud\.com$/i, url: 'https://caldav.icloud.com/' },
  { mail: /(^|\.)fastmail\.com$/i, url: 'https://caldav.fastmail.com/dav/' },
  { mail: /(^|\.)mailbox\.org$/i, url: 'https://dav.mailbox.org/caldav/' },
  { mail: /(^|\.)posteo\.de$/i, url: 'https://posteo.de:8443/' },
]

const parser = new XMLParser({
  removeNSPrefix: true,
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: false,
  isArray: (name) => ['response', 'propstat', 'href', 'comp', 'privilege'].includes(name),
})

/** Whether an account's calendars come from here: a password account that has a calendar server. */
export const of = (account) => account?.kind === 'password' && Boolean(account.calendar?.url)

const hostOf = (url) => {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

/** A request to the server, signed in as the account; the multistatus it answers with, read, or its plain response. */
async function request(account, url, { method = 'PROPFIND', depth, body, headers } = {}) {
  const auth = Buffer.from(`${account.username || account.email}:${getSecret(account.id)}`).toString('base64')
  const res = await fetch(url, {
    method,
    headers: {
      authorization: `Basic ${auth}`,
      'user-agent': AGENT,
      ...(body && { 'content-type': 'application/xml; charset=utf-8' }),
      ...(depth != null && { depth: String(depth) }),
      ...headers,
    },
    body,
    redirect: 'follow',
    signal: AbortSignal.timeout(TIMEOUT),
  }).catch((error) => {
    throw new Error(error.name === 'TimeoutError' ? `${hostOf(url)} took too long to answer.` : `Could not reach ${hostOf(url)}.`)
  })
  if (res.status === 401) throw Object.assign(new Error(`${hostOf(url)} did not accept the account’s password for its calendars.`), { status: 401 })
  // An event changed meanwhile elsewhere no longer has the ETag it was changed from.
  if (res.status === 412) throw Object.assign(new Error('The event was changed elsewhere meanwhile. Try again once it has been fetched.'), { status: 412 })
  if (!res.ok) throw Object.assign(new Error(`${hostOf(url)} answered ${res.status}${res.statusText ? ` ${res.statusText}` : ''}.`), { status: res.status })
  return { url: res.url || url, text: await res.text(), headers: res.headers }
}

/** A multistatus as [{ href, status, props, propsStatus }]: each response's props that came back 200, by their local names. */
function responses(xml) {
  const read = parser.parse(xml)?.multistatus
  if (!read) throw new Error('The server answered with something that is not a calendar listing.')
  const list = (read.response ?? []).map((r) => {
    const ok = (r.propstat ?? []).filter((p) => /\s200\s/.test(p.status ?? ''))
    return { href: textOf([r.href].flat()[0]), status: r.status ?? null, props: Object.assign({}, ...ok.map((p) => p.prop ?? {})) }
  })
  return Object.assign(list, { syncToken: textOf(read['sync-token']) || null })
}

/** An element's text, also one that came with attributes. */
const textOf = (value) => String((value && typeof value === 'object' ? value['#text'] : value) ?? '')
const xml = (body) => `<?xml version="1.0" encoding="utf-8"?>\n${body}`
const hrefOf = (value) => (typeof value === 'object' ? [value?.href].flat()[0] : value) ?? null
const absolute = (href, base) => new URL(href, base).href

/** The addresses to try for an account's calendar server: the one given, then its host's, then the usual places. */
export function candidates(account, given) {
  if (given) return [/^[a-z]+:\/\//i.test(given) ? given : `https://${given}`]
  const domain = account.email.split('@')[1]
  const hosts = [account.imap?.host, domain].filter(Boolean)
  const known = KNOWN.find((k) => hosts.some((h) => k.mail.test(h)))
  return [...new Set([...(known ? [known.url] : []), `https://${domain}/.well-known/caldav`, ...(account.imap?.host ? [`https://${account.imap.host}/.well-known/caldav`] : [])])]
}

/** The home of an account's calendars on the server at `url`: from its principal, which the server names. */
async function homeAt(account, url) {
  const ask = (props) => xml(`<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop>${props}</d:prop></d:propfind>`)
  const first = await request(account, url, { depth: 0, body: ask('<d:current-user-principal/><c:calendar-home-set/>') })
  const [here] = responses(first.text)
  const home = hrefOf(here?.props['calendar-home-set'])
  if (home) return absolute(home, first.url)
  const principal = hrefOf(here?.props['current-user-principal'])
  if (!principal) throw new Error(`${hostOf(url)} keeps no calendars for this account.`)
  const second = await request(account, absolute(principal, first.url), { depth: 0, body: ask('<c:calendar-home-set/>') })
  const found = hrefOf(responses(second.text)[0]?.props['calendar-home-set'])
  if (!found) throw new Error(`${hostOf(url)} keeps no calendars for this account.`)
  return absolute(found, second.url)
}

/**
 * Finds the account's calendar server, at `given` or where it usually is, and returns the home of its calendars, which
 * the account keeps as `calendar.url`. Throws what the first address tried answered when none has calendars.
 */
export async function find(account, given) {
  let failure
  for (const url of candidates(account, given)) {
    try {
      const home = await homeAt(account, url)
      if ((await calendars({ ...account, calendar: { url: home } })).length) return home
      failure ??= new Error(`${hostOf(url)} has no calendars for this account.`)
    } catch (error) {
      // A wrong password says so, wherever it was tried.
      if (error.status === 401) throw error
      failure ??= error
    }
  }
  throw failure ?? new Error('There is no calendar server for this account.')
}

/** The calendars in the account's calendar home that hold events: [{ remote, name, color, writable }]. */
export async function calendars(account) {
  const home = account.calendar.url
  const body = xml(`<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/">
    <d:prop><d:resourcetype/><d:displayname/><a:calendar-color/><c:supported-calendar-component-set/><d:current-user-privilege-set/></d:prop>
  </d:propfind>`)
  const { url, text } = await request(account, home, { depth: 1, body })
  return responses(text)
    .filter((r) => r.props.resourcetype && 'calendar' in Object(r.props.resourcetype))
    // A calendar of tasks alone, as iCloud's reminders are, has no events; a server that names no components keeps any.
    .filter((r) => {
      const comps = r.props['supported-calendar-component-set']?.comp
      return !comps || comps.some((c) => String(c['@_name']).toUpperCase() === 'VEVENT')
    })
    .map((r) => {
      const privileges = (r.props['current-user-privilege-set']?.privilege ?? []).flatMap((p) => Object.keys(Object(p)))
      // Without a name of its own, a calendar is named by the end of its path, which some servers give as its name.
      const path = decodeURIComponent(new URL(r.href, url).pathname).replace(/^\/|\/$/g, '')
      const named = textOf(r.props.displayname).trim()
      return {
        remote: absolute(r.href, url),
        name: named && named !== path ? named : path.split('/').pop(),
        color: textOf(r.props['calendar-color']).match(/^#[0-9a-f]{6}/i)?.[0] ?? null,
        writable: !privileges.length || privileges.some((p) => ['write', 'write-content', 'all'].includes(p)),
      }
    })
}

/** The events at `hrefs` in a calendar, in batches: [{ href, etag, ics }]. */
async function fetchEvents(account, remote, hrefs) {
  const found = []
  for (let i = 0; i < hrefs.length; i += BATCH) {
    const batch = hrefs.slice(i, i + BATCH)
    const body = xml(`<c:calendar-multiget xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
      <d:prop><d:getetag/><c:calendar-data/></d:prop>${batch.map((h) => `<d:href>${escape(h)}</d:href>`).join('')}
    </c:calendar-multiget>`)
    const { text } = await request(account, remote, { method: 'REPORT', depth: 1, body })
    for (const r of responses(text)) {
      const ics = textOf(r.props['calendar-data'])
      if (ics.includes('BEGIN:VCALENDAR')) found.push({ href: r.href, etag: textOf(r.props.getetag) || null, ics })
    }
  }
  return found
}

const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const isEvent = (href) => !href.endsWith('/')

/**
 * What changed in a calendar since its cursor: by sync-collection, from its last token (all of it the first time, or when the
 * server has forgotten the token), else by its ETags, against `calendar.etags` ({ [href]: etag }, those kept).
 */
export async function changes(account, calendar) {
  const remote = calendar.remote
  if (calendar.cursor !== 'etags') {
    try {
      return await bySync(account, remote, calendar.cursor)
    } catch (error) {
      // 403 and 409 say the token is no longer valid; a server without sync-collection answers 400, 403, 405, 501 or the like.
      if (calendar.cursor && [403, 409].includes(error.status)) return bySync(account, remote, null).catch(() => byEtags(account, calendar))
      if (error.status && error.status !== 401) return byEtags(account, calendar)
      throw error
    }
  }
  return byEtags(account, calendar)
}

async function bySync(account, remote, token) {
  const body = xml(`<d:sync-collection xmlns:d="DAV:"><d:sync-token>${escape(token ?? '')}</d:sync-token><d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop></d:sync-collection>`)
  const { text } = await request(account, remote, { method: 'REPORT', body })
  const listed = responses(text)
  const removed = listed.filter((r) => /\s404\s/.test(r.status ?? '')).map((r) => r.href)
  const present = listed.filter((r) => !/\s404\s/.test(r.status ?? '') && isEvent(r.href)).map((r) => r.href)
  const fetched = await fetchEvents(account, remote, present)
  return token ? { cursor: listed.syncToken, changed: fetched, removed } : { cursor: listed.syncToken, all: fetched }
}

async function byEtags(account, calendar) {
  const body = xml('<d:propfind xmlns:d="DAV:"><d:prop><d:getetag/></d:prop></d:propfind>')
  const { text } = await request(account, calendar.remote, { depth: 1, body })
  const listed = responses(text).filter((r) => isEvent(r.href) && r.props.getetag)
  const known = calendar.etags ?? {}
  const changed = listed.filter((r) => known[r.href] !== textOf(r.props.getetag)).map((r) => r.href)
  const fetched = await fetchEvents(account, calendar.remote, changed)
  const removed = Object.keys(known).filter((href) => !listed.some((r) => r.href === href))
  return { cursor: 'etags', changed: fetched, removed }
}

// --- Writing

/** Where a new event goes in a calendar: a file named by its UID. */
export const hrefFor = (remote, uid) => new URL(`${encodeURIComponent(uid.replace(/[^\w.@-]/g, '-'))}.ics`, remote.endsWith('/') ? remote : `${remote}/`).href

/**
 * Puts an event's iCalendar at `href`: a new one (`create`) only if nothing is there yet, or one changed only if it still
 * has the ETag it was read with, when it was read with one. Returns the ETag it has now, when the server says.
 */
export async function put(account, href, ics, { etag, create = !etag } = {}) {
  const { headers } = await request(account, href, {
    method: 'PUT',
    body: ics,
    headers: { 'content-type': 'text/calendar; charset=utf-8', ...(etag ? { 'if-match': etag } : create ? { 'if-none-match': '*' } : {}) },
  })
  return { etag: headers.get('etag') }
}

/** Deletes the event at `href`, if it still has the ETag it was read with; one already gone is gone. */
export async function remove(account, href, { etag } = {}) {
  try {
    await request(account, href, { method: 'DELETE', headers: etag ? { 'if-match': etag } : {} })
  } catch (error) {
    if (error.status !== 404) throw error
  }
}

const scheduling = new Map()

/** Whether the server tells guests of events itself (RFC 6638), as its DAV header says; else Dispatch mails them. */
export async function schedules(account, remote) {
  if (!scheduling.has(remote)) {
    const answer = await request(account, remote, { method: 'OPTIONS' }).catch(() => null)
    scheduling.set(remote, /calendar-auto-schedule/i.test(answer?.headers.get('dav') ?? ''))
  }
  return scheduling.get(remote)
}
