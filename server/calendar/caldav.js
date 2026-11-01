import { getSecret } from '../secrets.js'
import { getDomain } from 'tldts'
import { absolute, escape, hostOf, hrefOf, request as davRequest, responses, sameSite, textOf, xml } from '../dav.js'
import { t } from '../words.js'

/*
 * The calendars of password accounts whose host keeps them on a CalDAV server (RFC 4791), as iCloud, Fastmail, Nextcloud
 * and most others do: found from where the account's mail is, or an address the user gives, then from the server's
 * principal and its calendar home (RFC 5397, 6764), and kept up to date by sync-collection (RFC 6578), which says what
 * changed since a token, or else by comparing ETags. Signs in with the account's own username and password.
 */

// Events are asked for this many at a time.
const BATCH = 50
// Where calendars are, for hosts whose mail is elsewhere and that keep no /.well-known/caldav on their own domain.
const KNOWN = [
  { mail: /(^|\.)mail\.me\.com$|(^|\.)icloud\.com$/i, url: 'https://caldav.icloud.com/' },
  { mail: /(^|\.)fastmail\.com$/i, url: 'https://caldav.fastmail.com/dav/' },
  { mail: /(^|\.)mailbox\.org$/i, url: 'https://dav.mailbox.org/caldav/' },
  { mail: /(^|\.)posteo\.de$/i, url: 'https://posteo.de:8443/' },
]

/** Whether an account's calendars come from here: a password account that has a calendar server. */
export const of = (account) => account?.kind === 'password' && Boolean(account.calendar?.url)

/**
 * A request to the server, signed in as the account; see dav.js. The password goes only to the site of the account's
 * calendars, or while looking for them, of the server `site` names.
 */
const request = (account, url, { site, ...options } = /** @type {import('../dav.js').RequestOptions & { site?: string }} */ ({})) =>
  davRequest({ user: account.username || account.email, password: getSecret(account.id), what: 'calendars', whose: 'the account’s', thing: 'The event', site: site ?? account.calendar?.url }, url, options)

/**
 * The addresses to try for an account's calendar server: the one given, then its host's, then the usual places. The
 * password goes to each, so the website of the address's domain is one only where the mail server is that domain's too: a
 * domain whose mail is kept elsewhere (Fastmail, say) may have a website anywhere.
 */
export function candidates(account, given) {
  if (given) return [/^[a-z]+:\/\//i.test(given) ? given : `https://${given}`]
  const domain = account.email.split('@')[1]
  const mailHost = account.imap?.host
  const hosts = [mailHost, domain].filter(Boolean)
  const known = KNOWN.find((k) => hosts.some((h) => k.mail.test(h)))
  const ownDomain = !mailHost || getDomain(mailHost) === getDomain(domain)
  return [...new Set([...(known ? [known.url] : []), ...(ownDomain ? [`https://${domain}/.well-known/caldav`] : []), ...(mailHost ? [`https://${mailHost}/.well-known/caldav`] : [])])]
}

/** The home of an account's calendars on the server at `url`: from its principal, which the server names. */
async function homeAt(account, url) {
  const ask = (props) => xml(`<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop>${props}</d:prop></d:propfind>`)
  // What the server names stays on its site, which the password is not sent beyond.
  const within = (address) => (sameSite(url, address) ? address : Promise.reject(new Error(t('{host} names a calendar server on another site, so Dispatch did not go there.', { host: hostOf(url) }))))
  const first = await request(account, url, { site: url, depth: 0, body: ask('<d:current-user-principal/><c:calendar-home-set/>') })
  const [here] = responses(first.text)
  const home = hrefOf(here?.props['calendar-home-set'])
  if (home) return within(absolute(home, first.url))
  const principal = hrefOf(here?.props['current-user-principal'])
  if (!principal) throw new Error(t('{host} keeps no calendars for this account.', { host: hostOf(url) }))
  const second = await request(account, absolute(principal, first.url), { site: url, depth: 0, body: ask('<c:calendar-home-set/>') })
  const found = hrefOf(responses(second.text)[0]?.props['calendar-home-set'])
  if (!found) throw new Error(t('{host} keeps no calendars for this account.', { host: hostOf(url) }))
  return within(absolute(found, second.url))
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
      failure ??= new Error(t('{host} has no calendars for this account.', { host: hostOf(url) }))
    } catch (error) {
      // A wrong password says so, wherever it was tried.
      if (error.status === 401) throw error
      failure ??= error
    }
  }
  throw failure ?? new Error(t('There is no calendar server for this account.'))
}

/** The calendars in the account's calendar home that hold events: [{ remote, name, color, writable }]. */
export const calendars = (account) => collections(account, 'VEVENT')

/**
 * The lists of tasks in the account's calendar home: the collections that say they hold tasks, alone or beside events,
 * as [{ remote, name, color, writable }]. One that names no components is a calendar's, which `calendars` has.
 */
export const taskLists = (account) => collections(account, 'VTODO', { unnamed: false })

/** The collections in the account's calendar home that hold `component`s; with `unnamed`, those that name none too. */
async function collections(account, component, { unnamed = true } = {}) {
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
      return comps ? comps.some((c) => String(c['@_name']).toUpperCase() === component) : unnamed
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
      // An event the server could not give now is fetched again, rather than taken as fetched; one gone since is gone.
      const status = r.status?.match(/\s(\d{3})\s/)?.[1]
      if (status && !status.startsWith('2') && status !== '404') {
        throw new Error(t('{host} could not give one of the calendar’s events: {status}', { host: hostOf(remote), status: r.status.replace(/^HTTP\/[\d.]+\s/, '') }))
      }
      const ics = textOf(r.props['calendar-data'])
      if (ics.includes('BEGIN:VCALENDAR')) found.push({ href: r.href, etag: textOf(r.props.getetag) || null, ics })
    }
  }
  return found
}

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

// Pages of a sync-collection the server cut short, at most, before it counts as failing.
const PAGES = 100

async function bySync(account, remote, token) {
  const fetched = new Map() // href → { href, etag, ics }
  const removed = new Set()
  let cursor = token
  for (let page = 0; ; page++) {
    const body = xml(`<d:sync-collection xmlns:d="DAV:"><d:sync-token>${escape(cursor ?? '')}</d:sync-token><d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop></d:sync-collection>`)
    const { text } = await request(account, remote, { method: 'REPORT', body })
    const listed = responses(text)
    for (const r of listed.filter((r) => /\s404\s/.test(r.status ?? ''))) {
      removed.add(r.href)
      fetched.delete(r.href)
    }
    const present = listed.filter((r) => !/\s(404|507)\s/.test(r.status ?? '') && isEvent(r.href)).map((r) => r.href)
    for (const event of await fetchEvents(account, remote, present)) {
      fetched.set(event.href, event)
      removed.delete(event.href)
    }
    cursor = listed.syncToken
    // A server that cuts the changes short says so with 507 (RFC 6578 §3.6): the rest come from the token it gave.
    if (!listed.some((r) => /\s507\s/.test(r.status ?? ''))) break
    if (!cursor || page + 1 >= PAGES) throw new Error(t('{host} did not give all of the calendar’s events.', { host: hostOf(remote) }))
  }
  return token ? { cursor, changed: [...fetched.values()], removed: [...removed] } : { cursor, all: [...fetched.values()] }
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
export async function put(account, href, ics, { etag, create = !etag } = /** @type {{ etag?: string | null, create?: boolean }} */ ({})) {
  const { headers } = await request(account, href, {
    method: 'PUT',
    body: ics,
    headers: { 'content-type': 'text/calendar; charset=utf-8', ...(etag ? { 'if-match': etag } : create ? { 'if-none-match': '*' } : {}) },
  })
  return { etag: headers.get('etag') }
}

/** Deletes the event at `href`, if it still has the ETag it was read with; one already gone is gone. */
export async function remove(account, href, { etag } = /** @type {{ etag?: string | null }} */ ({})) {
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
