import { getSecret } from '../secrets.ts'
import { getDomain } from 'tldts'
import { absolute, escape, hostOf, hrefOf, request as davRequest, responses, sameSite, textOf, xml } from '../dav.ts'
import { t } from '../words.ts'

/*
 * Calendars of password accounts on a CalDAV server (RFC 4791), e.g. iCloud, Fastmail, Nextcloud. The server is found
 * from the account's mail host or an address the user gives, then via the principal and calendar home (RFC 5397, 6764).
 * Changes sync with sync-collection (RFC 6578), falling back to comparing ETags. Signs in with the account's own
 * username and password.
 */

// Events fetched per calendar-multiget request.
const BATCH = 50
// CalDAV URLs for hosts whose mail domain has no /.well-known/caldav.
const KNOWN = [
  { mail: /(^|\.)mail\.me\.com$|(^|\.)icloud\.com$/i, url: 'https://caldav.icloud.com/' },
  { mail: /(^|\.)fastmail\.com$/i, url: 'https://caldav.fastmail.com/dav/' },
  { mail: /(^|\.)mailbox\.org$/i, url: 'https://dav.mailbox.org/caldav/' },
  { mail: /(^|\.)posteo\.de$/i, url: 'https://posteo.de:8443/' },
]

/** An account as stored in accounts.json; `calendar.url` is the CalDAV calendar home. */
export type CalendarAccount = Omit<import('../accounts/accounts.ts').Account, 'calendar'> & { username?: string; imap?: import('../api/accounts.js').Server; calendar?: { url: string } | null }

export type RemoteCalendar = { remote: string; name: string; color: string | null; writable: boolean }

export type Synced = import('./copy.ts').CalendarRow & { etags?: Record<string, string | null>; stored?: (href: string) => string | undefined }

export type Changes = { cursor: string | null; all?: Resource[]; changed?: Resource[]; removed?: string[] }

export type Resource = import('./copy.ts').Resource

export type Target = import('./copy.ts').OccurrenceKey & { was: { start: string; end: string }; repeats: boolean; ics: string; etag: string | null }

/** Whether an account's calendars come from here: a password account that has a calendar server. */
export const of = (account: CalendarAccount | null | undefined) => account?.kind === 'password' && Boolean(account.calendar?.url)

/**
 * A request to the server signed in as the account (see dav.ts). The password is sent only to the site of the account's
 * calendar URL or, while discovering it, to the site named by `site`.
 */
const request = (account: CalendarAccount, url: string, { site, ...options } = ({} as import('../dav.ts').RequestOptions & { site?: string })) =>
  davRequest({ user: account.username || account.email, password: getSecret(account.id), what: 'calendars', whose: 'the account’s', thing: 'The event', site: site ?? account.calendar?.url }, url, options)

/**
 * The URLs to try for an account's calendar server: the one given, else the known provider's, the email domain's
 * .well-known/caldav and the mail host's. The password is sent to each, so the domain's website is tried only when the
 * mail server is on that domain too; a domain whose mail is hosted elsewhere (e.g. Fastmail) may have any website.
 */
export function candidates(account: CalendarAccount, given?: string) {
  if (given) return [/^[a-z]+:\/\//i.test(given) ? given : `https://${given}`]
  const domain = account.email.split('@')[1]
  const mailHost = account.imap?.host
  const hosts = ([mailHost, domain].filter(Boolean) as string[])
  const known = KNOWN.find((k) => hosts.some((h) => k.mail.test(h)))
  const ownDomain = !mailHost || getDomain(mailHost) === getDomain(domain)
  return [...new Set([...(known ? [known.url] : []), ...(ownDomain ? [`https://${domain}/.well-known/caldav`] : []), ...(mailHost ? [`https://${mailHost}/.well-known/caldav`] : [])])]
}

/** The calendar home of the account on the server at `url`, found directly or via its current-user-principal. */
async function homeAt(account: CalendarAccount, url: string): Promise<string> {
  const ask = (props: string) => xml(`<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop>${props}</d:prop></d:propfind>`)
  // Addresses the server returns must stay on its site, so the password is never sent elsewhere.
  const within = (address: string) => (sameSite(url, address) ? address : Promise.reject(new Error(t('{host} names a calendar server on another site, so Dispatch did not go there.', { host: hostOf(url) }))))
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
 * Finds the account's calendar server at `given` or the usual places and returns its calendar home, which the account
 * stores as `calendar.url`. When no address works, throws the first failure.
 */
export async function find(account: CalendarAccount, given?: string) {
  let failure: unknown
  for (const url of candidates(account, given)) {
    try {
      const home = await homeAt(account, url)
      if ((await calendars({ ...account, calendar: { url: home } })).length) return home
      failure ??= new Error(t('{host} has no calendars for this account.', { host: hostOf(url) }))
    } catch (error) {
      // A wrong password fails the same way at every address, so stop.
      if ((error as { status?: number }).status === 401) throw error
      failure ??= error
    }
  }
  throw failure ?? new Error(t('There is no calendar server for this account.'))
}

/** The event calendars in the account's calendar home. */
export const calendars = (account: CalendarAccount) => collections(account, 'VEVENT')

/**
 * The task lists in the account's calendar home: collections that declare VTODO support, alone or beside events.
 * A collection that declares no components is treated as an event calendar (see `calendars`).
 */
export const taskLists = (account: CalendarAccount) => collections(account, 'VTODO', { unnamed: false })

/** The collections in the calendar home that support `component`; with `unnamed`, also those declaring no components. */
async function collections(account: CalendarAccount, component: string, { unnamed = true } = {}): Promise<RemoteCalendar[]> {
  const home = (account.calendar as { url: string }).url
  const body = xml(`<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/">
    <d:prop><d:resourcetype/><d:displayname/><a:calendar-color/><c:supported-calendar-component-set/><d:current-user-privilege-set/></d:prop>
  </d:propfind>`)
  const { url, text } = await request(account, home, { depth: 1, body })
  return responses(text)
    .filter((r) => r.props.resourcetype && 'calendar' in Object(r.props.resourcetype))
    // A task-only collection (iCloud Reminders) has no events; a server that declares no components may hold any kind.
    .filter((r) => {
      const comps = r.props['supported-calendar-component-set']?.comp
      return comps ? comps.some((c: Record<string, unknown>) => String(c['@_name']).toUpperCase() === component) : unnamed
    })
    .map((r) => {
      const privileges: string[] = (r.props['current-user-privilege-set']?.privilege ?? []).flatMap((p: unknown) => Object.keys(Object(p)))
      // Without a display name, use the last path segment; some servers also return the full path as the display name.
      const path = decodeURIComponent(new URL(r.href, url).pathname).replace(/^\/|\/$/g, '')
      const displayName = textOf(r.props.displayname).trim()
      return {
        remote: absolute(r.href, url),
        name: displayName && displayName !== path ? displayName : (path.split('/').pop() as string),
        color: textOf(r.props['calendar-color']).match(/^#[0-9a-f]{6}/i)?.[0] ?? null,
        writable: !privileges.length || privileges.some((p) => ['write', 'write-content', 'all'].includes(p)),
      }
    })
}

/** Fetches the events at `hrefs` in batches as [{ href, etag, ics }]. */
async function fetchEvents(account: CalendarAccount, remote: string, hrefs: string[]) {
  const found: Resource[] = []
  for (let i = 0; i < hrefs.length; i += BATCH) {
    const batch = hrefs.slice(i, i + BATCH)
    const body = xml(`<c:calendar-multiget xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
      <d:prop><d:getetag/><c:calendar-data/></d:prop>${batch.map((h) => `<d:href>${escape(h)}</d:href>`).join('')}
    </c:calendar-multiget>`)
    const { text } = await request(account, remote, { method: 'REPORT', depth: 1, body })
    for (const r of responses(text)) {
      // An event the server can't return now must fail the fetch so it is retried; a 404 means it was deleted since.
      const status = r.status?.match(/\s(\d{3})\s/)?.[1]
      if (status && !status.startsWith('2') && status !== '404') {
        throw new Error(t('{host} could not give one of the calendar’s events: {status}', { host: hostOf(remote), status: (r.status ?? '').replace(/^HTTP\/[\d.]+\s/, '') }))
      }
      const ics = textOf(r.props['calendar-data'])
      if (ics.includes('BEGIN:VCALENDAR')) found.push({ href: r.href, etag: textOf(r.props.getetag) || null, ics })
    }
  }
  return found
}

const isEvent = (href: string) => !href.endsWith('/')

/**
 * What changed in a calendar since its cursor. Uses sync-collection from the last token (a full fetch the first time or
 * when the server has forgotten the token), else compares ETags against `calendar.etags` ({ [href]: etag }).
 */
export async function changes(account: CalendarAccount, calendar: Synced): Promise<Changes> {
  const remote = calendar.remote
  if (calendar.cursor !== 'etags') {
    try {
      return await bySync(account, remote, calendar.cursor)
    } catch (error) {
      const { status } = (error as { status?: number })
      // 403 and 409 mean the token is no longer valid; a server without sync-collection answers 400, 403, 405, 501 or similar.
      if (calendar.cursor && status && [403, 409].includes(status)) return bySync(account, remote, null).catch(() => byEtags(account, calendar))
      if (status && status !== 401) return byEtags(account, calendar)
      throw error
    }
  }
  return byEtags(account, calendar)
}

// Maximum truncated sync-collection pages to follow before giving up.
const PAGES = 100

async function bySync(account: CalendarAccount, remote: string, token: string | null): Promise<Changes> {
  const fetched: Map<string, Resource> = new Map()
  const removed: Set<string> = new Set()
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
    // A 507 means the server truncated the changes (RFC 6578 §3.6); the rest follow from the token it returned.
    if (!listed.some((r) => /\s507\s/.test(r.status ?? ''))) break
    if (!cursor || page + 1 >= PAGES) throw new Error(t('{host} did not give all of the calendar’s events.', { host: hostOf(remote) }))
  }
  return token ? { cursor, changed: [...fetched.values()], removed: [...removed] } : { cursor, all: [...fetched.values()] }
}

async function byEtags(account: CalendarAccount, calendar: Synced): Promise<Changes> {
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

/** The URL of a new event: a file named after its UID in the calendar. */
export const hrefFor = (remote: string, uid: string) => new URL(`${encodeURIComponent(uid.replace(/[^\w.@-]/g, '-'))}.ics`, remote.endsWith('/') ? remote : `${remote}/`).href

/**
 * PUTs an event's iCalendar at `href`. With `create`, fails if the resource already exists (If-None-Match); with `etag`,
 * fails if it changed since (If-Match). Returns the new ETag when the server sends one.
 */
export async function put(account: CalendarAccount, href: string, ics: string, { etag, create = !etag } = ({} as { etag?: string | null, create?: boolean })): Promise<{ etag: string | null }> {
  const { headers } = await request(account, href, {
    method: 'PUT',
    body: ics,
    headers: { 'content-type': 'text/calendar; charset=utf-8', ...(etag ? { 'if-match': etag } : create ? { 'if-none-match': '*' } : {}) },
  })
  return { etag: headers.get('etag') }
}

/** Deletes the event at `href`, only if it still has `etag`; an already-deleted event is not an error. */
export async function remove(account: CalendarAccount, href: string, { etag } = ({} as { etag?: string | null })) {
  try {
    await request(account, href, { method: 'DELETE', headers: etag ? { 'if-match': etag } : {} })
  } catch (error) {
    if ((error as { status?: number }).status !== 404) throw error
  }
}

const scheduling: Map<string, boolean> = new Map()

/** Whether the server notifies guests itself (RFC 6638, from its DAV header); if not, Dispatch mails them. */
export async function schedules(account: CalendarAccount, remote: string) {
  if (!scheduling.has(remote)) {
    const answer = await request(account, remote, { method: 'OPTIONS' }).catch(() => null)
    scheduling.set(remote, /calendar-auto-schedule/i.test(answer?.headers.get('dav') ?? ''))
  }
  return Boolean(scheduling.get(remote))
}
