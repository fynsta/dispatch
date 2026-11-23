import { getSecret } from '../secrets.ts'
import { absolute, discover, request as davRequest, responses, syncCollection, syncedOrByEtags, textOf, xml, type RequestOptions } from '../net/dav.ts'
import { hostOf } from '../net/hosts.ts'
import { hexColor } from '../colors.ts'
import { t } from '../text/words.ts'
import { loginOf } from '../accounts/names.ts'
import type { Account } from '../accounts/accounts.ts'
import type { Server } from '../api/accounts.js'
import type { CalendarRow, OccurrenceKey, Resource } from './copy.ts'
import { escapeHtml as escape } from '../text/escape.ts'

/*
 * Calendars of password accounts on a CalDAV server (RFC 4791), e.g. iCloud, Fastmail, Nextcloud. The server is found
 * from the account's mail host or an address the user gives, then via the principal and calendar home (RFC 5397, 6764).
 * Changes sync with sync-collection (RFC 6578), falling back to comparing ETags. Signs in with the account's own
 * username and password.
 */

// Events fetched per calendar-multiget request.
const BATCH = 50

/** An account as stored in accounts.json; `calendar.url` is the CalDAV calendar home. */
export type CalendarAccount = Omit<Account, 'calendar'> & { username?: string; imap?: Server; calendar?: { url: string } | null }

/** `main`: the account's default calendar. */
export type RemoteCalendar = { remote: string; name: string; color: string | null; writable: boolean; main?: boolean }

export type Synced = Omit<CalendarRow, 'gone' | 'due' | 'main'> & { etags?: Record<string, string | null>; stored?: (href: string) => string | undefined }

export type Changes = { cursor: string | null; all?: Resource[]; changed?: Resource[]; removed?: string[] }

export type Target = OccurrenceKey & { was: { start: string; end: string }; repeats: boolean; ics: string; etag: string | null }

/** Whether an account's calendars come from here: a password account that has a calendar server. */
export const of = (account: CalendarAccount | null | undefined) => account?.kind === 'password' && Boolean(account.calendar?.url)

/**
 * A request to the server signed in as the account (see dav.ts). The password is sent only to the site of the account's
 * calendar URL or, while discovering it, to the site named by `site`.
 */
const request = (account: CalendarAccount, url: string, { site, ...options } = ({} as RequestOptions & { site?: string })) =>
  davRequest({ user: loginOf(account), password: getSecret(account.id), what: 'calendars', whose: 'the account’s', thing: 'The event', site: site ?? account.calendar?.url }, url, options)

/** Finds the account's calendar server at `given` or the usual places (see `discover`) and returns its calendar home, which the account stores as `calendar.url`. */
export const find = (account: CalendarAccount, given?: string) =>
  discover('caldav', {
    email: account.email,
    given,
    host: account.imap?.host,
    ask: (url, options) => request(account, url, options),
    holds: async (home) => (await calendars({ ...account, calendar: { url: home } })).length > 0,
  })

/** The event calendars in the account's calendar home; CalDAV marks no default, so the first named as servers name theirs is `main`. */
export async function calendars(account: CalendarAccount) {
  const found = await collections(account, 'VEVENT')
  const main = found.find((calendar) => /^(calendar|kalender|home|default|personal|personal calendar)$/i.test(calendar.name))
  return found.map((calendar) => (calendar === main ? { ...calendar, main: true } : calendar))
}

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
        color: hexColor(textOf(r.props['calendar-color'])),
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
export const changes = (account: CalendarAccount, calendar: Synced): Promise<Changes> =>
  syncedOrByEtags(
    calendar.cursor,
    (token) => bySync(account, calendar.remote, token),
    () => byEtags(account, calendar),
  )

async function bySync(account: CalendarAccount, remote: string, token: string | null): Promise<Changes> {
  const fetched: Map<string, Resource> = new Map()
  const removed: Set<string> = new Set()
  const cursor = await syncCollection(remote, token, {
    what: 'calendar',
    report: (body) => request(account, remote, { method: 'REPORT', body }),
    async take({ gone, present }) {
      for (const r of gone) {
        removed.add(r.href)
        fetched.delete(r.href)
      }
      for (const event of await fetchEvents(account, remote, present.map((r) => r.href).filter(isEvent))) {
        fetched.set(event.href, event)
        removed.delete(event.href)
      }
    },
  })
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
  await request(account, href, { method: 'DELETE', headers: etag ? { 'if-match': etag } : {} })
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
