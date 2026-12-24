import { getSecret } from '../secrets.ts'
import { absolute, discover, etagsOf, hrefIn, isResource, multiget, request as davRequest, responses, syncCollection, syncedOrByEtags, textOf, xml, type RequestOptions } from '../net/dav.ts'
import { hexColor } from '../colors.ts'
import { loginOf } from '../accounts/names.ts'
import type { Account } from '../accounts/accounts.ts'
import type { Server } from '../api/accounts.ts'
import type { CalendarRow, OccurrenceKey, Resource } from './copy.ts'

export type CalendarAccount = Omit<Account, 'calendar'> & { username?: string; imap?: Server; calendar?: { url: string } | null }

export type RemoteCalendar = { remote: string; name: string; color: string | null; writable: boolean; main?: boolean }

export type Synced = Omit<CalendarRow, 'gone' | 'due' | 'main'> & { etags?: Record<string, string | null>; stored?: (href: string) => string | undefined; storedWith?: (line: string) => string[] }

export type Changes = { cursor: string | null; all?: Resource[]; changed?: Resource[]; removed?: string[] }

export type Target = OccurrenceKey & { was: { start: string; end: string }; repeats: boolean; ics: string; etag: string | null }

export const of = (account: CalendarAccount | null | undefined) => account?.kind === 'password' && Boolean(account.calendar?.url)

const request = (account: CalendarAccount, url: string, { site, ...options } = ({} as RequestOptions & { site?: string })) =>
  davRequest({ user: loginOf(account), password: getSecret(account.id), what: 'calendars', whose: 'the account’s', thing: 'The event', site: site ?? account.calendar?.url }, url, options)

export const find = (account: CalendarAccount, given?: string) =>
  discover('caldav', {
    email: account.email,
    given,
    host: account.imap?.host,
    ask: (url, options) => request(account, url, options),
    holds: async (home) => (await calendars({ ...account, calendar: { url: home } })).length > 0,
  })

export async function calendars(account: CalendarAccount) {
  const found = await collections(account, 'VEVENT')
  const main = found.find((calendar) => /^(calendar|kalender|home|default|personal|personal calendar)$/i.test(calendar.name))
  return found.map((calendar) => (calendar === main ? { ...calendar, main: true } : calendar))
}

export const taskLists = (account: CalendarAccount) => collections(account, 'VTODO', { unnamed: false })

async function collections(account: CalendarAccount, component: string, { unnamed = true } = {}): Promise<RemoteCalendar[]> {
  const home = (account.calendar as { url: string }).url
  const body = xml(`<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/">
    <d:prop><d:resourcetype/><d:displayname/><a:calendar-color/><c:supported-calendar-component-set/><d:current-user-privilege-set/></d:prop>
  </d:propfind>`)
  const { url, text } = await request(account, home, { depth: 1, body })
  return responses(text)
    .filter((r) => r.props.resourcetype && 'calendar' in Object(r.props.resourcetype))
    .filter((r) => {
      // A task-only collection (iCloud Reminders) has no events; a server that declares no components may hold any kind.
      const comps = r.props['supported-calendar-component-set']?.comp
      return comps ? comps.some((c: Record<string, unknown>) => String(c['@_name']).toUpperCase() === component) : unnamed
    })
    .map((r) => {
      const privileges: string[] = (r.props['current-user-privilege-set']?.privilege ?? []).flatMap((p: unknown) => Object.keys(Object(p)))
      const path = decodeURIComponent(new URL(r.href, url).pathname).replace(/^\/|\/$/g, '')
      // Some servers return the path as the display name.
      const displayName = textOf(r.props.displayname).trim()
      return {
        remote: absolute(r.href, url),
        name: displayName && displayName !== path ? displayName : (path.split('/').pop() as string),
        color: hexColor(textOf(r.props['calendar-color'])),
        writable: !privileges.length || privileges.some((p) => ['write', 'write-content', 'all'].includes(p)),
      }
    })
}

const fetchEvents = async (account: CalendarAccount, remote: string, hrefs: string[]): Promise<Resource[]> =>
  (await multiget((options) => request(account, remote, options), remote, hrefs, 'calendar')).filter((r) => r.data.includes('BEGIN:VCALENDAR')).map(({ href, etag, data }) => ({ href, etag, ics: data }))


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
      for (const event of await fetchEvents(account, remote, present.filter(isResource).map((r) => r.href))) {
        fetched.set(event.href, event)
        removed.delete(event.href)
      }
    },
  })
  return token ? { cursor, changed: [...fetched.values()], removed: [...removed] } : { cursor, all: [...fetched.values()] }
}

async function byEtags(account: CalendarAccount, calendar: Synced): Promise<Changes> {
  const { listed } = await etagsOf((options) => request(account, calendar.remote, options), 'calendar')
  const known = calendar.etags ?? {}
  const changed = listed.filter((r) => !r.etag || known[r.href] !== r.etag).map((r) => r.href)
  const fetched = await fetchEvents(account, calendar.remote, changed)
  const removed = Object.keys(known).filter((href) => !listed.some((r) => r.href === href))
  return { cursor: 'etags', changed: fetched, removed }
}

export const hrefFor = (remote: string, uid: string) => hrefIn(remote, `${encodeURIComponent(uid.replace(/[^\w.@-]/g, '-'))}.ics`)

export async function put(account: CalendarAccount, href: string, ics: string, { etag, create = !etag } = ({} as { etag?: string | null, create?: boolean })): Promise<{ etag: string | null }> {
  const { headers } = await request(account, href, {
    method: 'PUT',
    body: ics,
    headers: { 'content-type': 'text/calendar; charset=utf-8', ...(etag ? { 'if-match': etag } : create ? { 'if-none-match': '*' } : {}) },
  })
  return { etag: headers.get('etag') }
}

export async function remove(account: CalendarAccount, href: string, { etag } = ({} as { etag?: string | null })) {
  await request(account, href, { method: 'DELETE', headers: etag ? { 'if-match': etag } : {} })
}

const scheduling: Map<string, boolean> = new Map()

export async function schedules(account: CalendarAccount, remote: string) {
  if (!scheduling.has(remote)) {
    const answer = await request(account, remote, { method: 'OPTIONS' }).catch(() => null)
    scheduling.set(remote, /calendar-auto-schedule/i.test(answer?.headers.get('dav') ?? ''))
  }
  return Boolean(scheduling.get(remote))
}
