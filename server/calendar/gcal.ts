import { needsAccess } from '../accounts/apis.ts'
import { attachLine, block, calendarOf, cn, components, DAY, escapeText, first, fold, instantOf, knownZone, midOf, stamp, wallIn, wallMs } from './ical.ts'
import { FROM_GMAIL, NO_ALARM, splitRule, timeLine as zonedLine } from './events.ts'
import { addressesOf } from '../accounts/identities.ts'
import { accessToken, GOOGLE_CALENDAR_SCOPES, GOOGLE_FREE_BUSY_SCOPE, hasScope } from '../accounts/oauth.ts'
import { movedRule } from './recur.ts'
import { notReached } from '../reach.ts'
import { phrase, t } from '../words.ts'

/*
 * The calendars of Google accounts, through the Google Calendar API with the token the account signed in with: the
 * calendars in its list, and their events, kept up to date by sync tokens, which say what changed since the last time.
 *
 * Google gives events as JSON. calendars.js keeps iCalendar, so each repeating event is written as one resource with the
 * occurrences it changes, which Google lists apart: the event's own `recurrence` lines are iCalendar already, and an
 * occurrence that is moved or cancelled becomes a VEVENT with its RECURRENCE-ID. One that is not repeated is a resource
 * of its own. A resource is named by the ID of its event in Google.
 */

let API = 'https://www.googleapis.com/calendar/v3'
const TIMEOUT = 30_000
const NO_ACCESS = phrase('Dispatch may not read this account’s calendars yet. Sign in again to allow it.')
const NO_FREE_BUSY = phrase('Dispatch may not see when guests are free yet. Sign in again to allow it.')

/**
 * Google Calendar's JSON, as its API gives and takes it.
 */
export type Json = any

export type CalendarAccount = import('./caldav.ts').CalendarAccount

export type Synced = import('./caldav.ts').Synced

export type Changes = import('./caldav.ts').Changes

export type Target = import('./caldav.ts').Target

export type RemoteCalendar = import('./caldav.ts').RemoteCalendar

export type Resource = import('./copy.ts').Resource

export type Calendar = Pick<import('./copy.ts').CalendarRow, 'remote'>

export type Draft = Partial<import('../api/calendar.js').EventDraft>

/** Where the API is asked, for the tests' stand-in. */
export const useApi = (url: string) => (API = url)

/** Whether an account's calendars come from here: a Google account whose calendars are shown. */
export const of = (account: CalendarAccount | null | undefined) => account?.kind === 'google' && Boolean(account.calendar?.url)

/**
 * Throws, for the UI to offer to sign in again, unless the account has allowed Dispatch its calendars.
 */
export async function checkAccess(account: CalendarAccount) {
  for (const scope of GOOGLE_CALENDAR_SCOPES) if (!(await hasScope(account, scope))) throw needsAccess('google', NO_ACCESS, 'calendars')
  return API
}

async function google(account: CalendarAccount, path: string, params: Record<string, unknown> = {}, { method = 'GET', body } = ({} as { method?: string, body?: object })): Promise<Json> {
  const url = new URL(`${API}/${path}`)
  for (const [key, value] of Object.entries(params)) if (value != null) url.searchParams.set(key, String(value))
  const response = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${await accessToken(account)}`, ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT),
  }).catch(notReached('Google Calendar'))
  const answer = response.status === 204 ? {} : await response.json().catch(() => ({}))
  if (response.ok) return answer
  // An event deleted twice is gone, as asked.
  if (method === 'DELETE' && response.status === 410) return {}
  const reasons = [...(answer.error?.details ?? []), ...(answer.error?.errors ?? [])].map((d: Json) => d.reason)
  if (reasons.some((r) => r === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' || r === 'insufficientPermissions')) throw needsAccess('google', NO_ACCESS, 'calendars')
  throw Object.assign(new Error(answer.error?.message ?? t('{name} answered {status}.', { name: 'Google Calendar', status: response.status })), { status: response.status })
}

/**
 * Every page of a listing, and the sync token its last page gives.
 */
async function all(account: CalendarAccount, path: string, params: Record<string, unknown>) {
  const items: Json[] = []
  let pageToken: string | undefined
  let syncToken: string | null = null
  do {
    const page = await google(account, path, { ...params, pageToken })
    items.push(...(page.items ?? []))
    pageToken = page.nextPageToken
    syncToken = page.nextSyncToken ?? syncToken
  } while (pageToken)
  return { items, syncToken }
}

/**
 * The calendars in the account's list: [{ remote, name, color, writable }].
 */
export async function calendars(account: CalendarAccount): Promise<RemoteCalendar[]> {
  const { items } = await all(account, 'users/me/calendarList', { maxResults: 250 })
  return items
    .filter((c) => !c.deleted)
    .map((c) => ({
      remote: c.id,
      name: c.summaryOverride || c.summary || c.id,
      color: c.backgroundColor?.match(/^#[0-9a-f]{6}$/i)?.[0] ?? null,
      writable: c.accessRole === 'owner' || c.accessRole === 'writer',
    }))
}

/**
 * When each of `addresses` is busy from `from` to `to` (ISO instants): { [address]: [{ start, end }] }, or null for
 * someone whose calendar Google won't show the account, as anyone's outside its organisation but those who share theirs.
 */
export async function busy(account: CalendarAccount, addresses: string[], from: string, to: string): Promise<Record<string, import('../api/calendar.js').Span[] | null>> {
  if (!(await hasScope(account, GOOGLE_FREE_BUSY_SCOPE))) throw needsAccess('google', NO_FREE_BUSY, 'free-busy')
  const { calendars = {} } = await google(account, 'freeBusy', {}, { method: 'POST', body: { timeMin: from, timeMax: to, items: addresses.map((id) => ({ id })) } })
  return Object.fromEntries(addresses.map((a) => [a, calendars[a] && !calendars[a].errors?.length ? (calendars[a].busy ?? []).map(({ start, end }: Json) => ({ start, end })) : null]))
}

/**
 * What changed in a calendar since its cursor, a sync token: all of it the first time, or when Google has forgotten the
 * token (410). `calendar.stored(href)` gives a resource as it is kept, which a changed occurrence is written into.
 */
export async function changes(account: CalendarAccount, calendar: Synced): Promise<Changes> {
  try {
    return await sync(account, calendar, calendar.cursor)
  } catch (error) {
    if ((error as { status?: number }).status === 410 && calendar.cursor) return sync(account, calendar, null)
    throw error
  }
}

async function sync(account: CalendarAccount, calendar: Synced, token: string | null): Promise<Changes> {
  const path = `calendars/${encodeURIComponent(calendar.remote)}/events`
  // Without a token, what is cancelled is left out, but for the occurrences of repeating events that are.
  const { items, syncToken } = await all(account, path, { maxResults: 2500, singleEvents: false, ...(token ? { syncToken: token } : { showDeleted: false }) })
  // Birthdays Google makes of the contacts' are the Birthdays calendar's (birthdays.ts).
  const series = Map.groupBy(
    items.filter((e) => e.eventType !== 'birthday'),
    (e) => e.recurringEventId ?? e.id,
  )
  if (!token) return { cursor: syncToken, all: ([...series].map(([href, events]) => resourceOf(href, events)).filter(Boolean) as Resource[]) }
  const changed: Resource[] = []
  const removed: string[] = []
  for (const [href, events] of series) {
    const resource = events.some((e) => e.id === href && e.status === 'cancelled') ? null : resourceOf(href, events, calendar.stored?.(href))
    if (resource) changed.push(resource)
    else removed.push(href)
  }
  return { cursor: syncToken, changed, removed }
}

/**
 * A resource of the event `href` and the occurrences of it that change: those kept before, with what Google says now in
 * their place. Null when nothing is left of it.
 */
function resourceOf(href: string, events: Json[], stored?: string): Resource | null {
  const vevents: Map<string, string[]> = new Map()
  const kept = stored ? (components(stored)[0]?.children ?? []).filter((c) => c.name === 'VEVENT') : []
  for (const old of kept) vevents.set(first(old, 'RECURRENCE-ID')?.value ?? '', block(old))
  // A cancelled occurrence may come without its event's UID, which it needs to be one of its occurrences.
  const uid = events.find((e) => e.iCalUID)?.iCalUID ?? (kept[0] && first(kept[0], 'UID')?.value) ?? href
  for (const event of events) {
    const lines = veventOf({ iCalUID: uid, ...event })
    vevents.set(event.recurringEventId ? (recurrenceOf(event).split(':').pop() as string) : '', lines)
  }
  if (!vevents.size) return null
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Dispatch//Google Calendar//EN', ...[...vevents.values()].flat(), 'END:VCALENDAR']
  return { href, etag: events.at(-1)?.etag ?? null, ics: lines.map(fold).join('\r\n') + '\r\n' }
}

// A link to a message in Gmail by its Message-ID, which an event keeps as the mail it came from.
const GMAIL_SOURCE = 'https://mail.google.com/mail/#search/rfc822msgid:'

const PARTSTAT: Record<string, string> = { needsAction: 'NEEDS-ACTION', accepted: 'ACCEPTED', declined: 'DECLINED', tentative: 'TENTATIVE' }

/**
 * A start or end as an iCalendar line: a day, or a wall time in the zone Google gives, so the editor shows that zone.
 */
function timeLine(field: string, time: Json, repeats: boolean) {
  if (time.date) return `${field};VALUE=DATE:${time.date.replace(/-/g, '')}`
  if (!repeats) return zonedLine(field, time.dateTime, { zone: time.timeZone })
  const wall = time.timeZone && wallIn(time.dateTime, time.timeZone)
  return wall ? `${field};TZID=${time.timeZone}:${wall}` : `${field}:${stamp(new Date(time.dateTime))}`
}

/**
 * The RECURRENCE-ID of an occurrence Google lists apart: when its event's rule has it start, in UTC or as a day.
 */
function recurrenceOf({ originalStartTime: time }: Json): string {
  return time.date ? `RECURRENCE-ID;VALUE=DATE:${time.date.replace(/-/g, '')}` : `RECURRENCE-ID:${stamp(new Date(time.dateTime))}`
}

/**
 * A Google event as the lines of a VEVENT.
 */
function veventOf(event: Json): string[] {
  const repeats = Boolean(event.recurrence?.length)
  const start = event.start ?? event.originalStartTime
  const lines = ['BEGIN:VEVENT', `UID:${event.iCalUID ?? event.id}`, `DTSTAMP:${stamp(new Date(event.updated ?? Date.now()))}`]
  if (event.recurringEventId) lines.push(recurrenceOf(event))
  if (start) lines.push(timeLine('DTSTART', start, repeats))
  if (event.end) lines.push(timeLine('DTEND', event.end, repeats))
  lines.push(...(event.recurrence ?? []).filter((l: string) => /^(RRULE|EXRULE|EXDATE|RDATE)[;:]/i.test(l)))
  if (event.status) lines.push(`STATUS:${event.status.toUpperCase()}`)
  if (event.summary) lines.push(`SUMMARY:${escapeText(event.summary)}`)
  if (event.location) lines.push(`LOCATION:${escapeText(event.location)}`)
  // What an event Gmail made says, Google shows other apps only as a note to open Google Calendar.
  if (event.description && event.eventType !== 'fromGmail') lines.push(`DESCRIPTION:${escapeText(event.description)}`)
  if (event.eventType === 'fromGmail') lines.push(`${FROM_GMAIL}:TRUE`)
  const source = event.source?.url?.startsWith(GMAIL_SOURCE) && decodeURIComponent(event.source.url.slice(GMAIL_SOURCE.length))
  if (source) lines.push(`URL:${midOf(source)}`)
  if (event.transparency === 'transparent') lines.push('TRANSP:TRANSPARENT')
  if (event.organizer?.email) lines.push(`ORGANIZER${cn(event.organizer.displayName)}:mailto:${event.organizer.email}`)
  for (const a of event.attendees ?? []) if (a.email) lines.push(`ATTENDEE;PARTSTAT=${PARTSTAT[a.responseStatus] ?? 'NEEDS-ACTION'}${cn(a.displayName)}:mailto:${a.email}`)
  const meeting = event.hangoutLink ?? event.conferenceData?.entryPoints?.find((p: Json) => p.entryPointType === 'video')?.uri
  if (meeting) lines.push(`X-GOOGLE-CONFERENCE:${meeting}`)
  for (const a of event.attachments ?? []) if (a.fileUrl) lines.push(attachLine({ name: a.title, url: a.fileUrl, type: a.mimeType }))
  // The calendar's own reminders are Dispatch's own; those the event sets are its own, and none is none.
  const reminders: Json[] | null = event.reminders?.useDefault === false ? (event.reminders.overrides ?? []).filter((r: Json) => r.method === 'popup') : null
  if (reminders && !reminders.length) lines.push(`${NO_ALARM}:TRUE`)
  for (const r of reminders ?? []) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Reminder', `TRIGGER:-PT${r.minutes}M`, 'END:VALARM')
  lines.push('END:VEVENT')
  return lines
}

// --- Writing

const here = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/**
 * A draft's time as Google has one: a day, or an instant with the zone it was given in.
 */
const timeOf = (at: string, allDay: boolean | undefined, zone: string | null | undefined) => (allDay ? { date: at.slice(0, 10), dateTime: null } : { dateTime: new Date(at).toISOString(), timeZone: zone || undefined, date: null })

/**
 * A draft (see events.js) as the fields of a Google event, those it gives.
 */
function bodyOf(draft: Draft, account: CalendarAccount) {
  const body: Json = {}
  if (typeof draft.summary === 'string') body.summary = draft.summary.trim()
  if (typeof draft.location === 'string') body.location = draft.location.trim()
  if (typeof draft.description === 'string') body.description = draft.description.trim()
  if (draft.start) {
    const end = draft.end && draft.end > draft.start ? draft.end : draft.start
    body.start = timeOf(draft.start, draft.allDay, draft.timeZone)
    body.end = timeOf(end, draft.allDay, draft.endTimeZone ?? draft.timeZone)
  }
  if (Array.isArray(draft.guests)) {
    body.attendees = draft.guests.filter((g) => g.address && g.address.toLowerCase() !== account.email.toLowerCase()).map((g) => ({ email: g.address, ...(g.name && { displayName: g.name }) }))
  }
  // Google reminds only before an event starts.
  if (Array.isArray(draft.reminders)) body.reminders = { useDefault: false, overrides: draft.reminders.filter((m) => m >= 0).map((minutes) => ({ method: 'popup', minutes })) }
  // Google takes Drive's files alone.
  if (Array.isArray(draft.files)) body.attachments = draft.files.filter((f) => DRIVE.test(f.url)).map((f) => ({ fileUrl: f.url, title: f.name, ...(f.type && { mimeType: f.type }) }))
  // The mail it came from, as Google Calendar links to it too.
  if (draft.mail) body.source = { title: draft.mail.subject || t('The mail it was made from'), url: `${GMAIL_SOURCE}${encodeURIComponent(draft.mail.messageId.replace(/^<|>$/g, ''))}` }
  if (draft.meeting) body.conferenceData = { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } }
  if ('repeat' in draft) body.recurrence = draft.repeat ? [`RRULE:${draft.repeat}`] : []
  // Google keeps the times of an event that repeats in a zone, which says when each comes round: this Mac's, unless given.
  if (draft.repeat) for (const at of [body.start, body.end]) if (at?.dateTime && !at.timeZone) at.timeZone = here()
  return body
}

const DRIVE = /^https:\/\/(drive|docs)\.google\.com\//i

const eventsOf = (calendar: Calendar) => `calendars/${encodeURIComponent(calendar.remote)}/events`
// Guests hear of what changes, a Meet link is made when asked for, and an event's files are kept.
const TELL = { sendUpdates: 'all', conferenceDataVersion: 1, supportsAttachments: true }

/** An occurrence of a repeating event by Google's ID for it: the event's, and when its rule has it start. */
const instanceId = (href: string, key: string) => `${href}_${key.length === 10 ? key.replace(/-/g, '') : stamp(new Date(key))}`

/**
 * Makes an event in a calendar from a draft; returns its ID, which names its resource.
 */
export async function create(account: CalendarAccount, calendar: Calendar, draft: Draft): Promise<{ href: string }> {
  const made = await google(account, eventsOf(calendar), TELL, { method: 'POST', body: bodyOf(draft, account) })
  return { href: made.id }
}

const wallText = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').slice(0, 15)

/** An instant's wall time, read as UTC, in ms, in a zone the system knows (see knownZone). */
const wallAt = (at: number, zone: string) => wallMs((wallIn(at, zone) as string))

/**
 * An EXDATE of Google's recurrence for a series moved as `move` says: each day it skips `days` later, each time as far on
 * its own clock (`wallShift`, ms) as the series' start, an instant in UTC as far in the series' zone; a day alone once the
 * series is all day, and a time of day, the series' new one, once it is no longer.
 */
function movedExdate(line: string, { allDay, zone, begins, by, wallShift, days, wasAllDay }: { allDay: boolean; zone: string | null; begins: number; by: number; wallShift: number; days: number; wasAllDay: boolean }) {
  const [, params = '', list] = line.match(/^EXDATE((?:;[^:]*)?):(.*)$/i) ?? []
  if (list == null) return line
  const values = list.split(',').map((v) => v.trim()).filter(Boolean)
  if (allDay !== wasAllDay) {
    // Each day skipped, as many days on, at the time the series now starts at.
    const dayOfValue = (v: string) => {
      const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/)
      if (!m) return null
      const at = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0))
      const wall = m[7] && zone ? wallAt(at, zone) : at
      return Math.floor(wall / DAY) * DAY + days * DAY
    }
    const shifted = (values.map(dayOfValue).filter((d) => d != null) as number[])
    if (allDay) return `EXDATE;VALUE=DATE:${shifted.map((d) => wallText(d).slice(0, 8)).join(',')}`
    const clock = (zone ? wallAt(begins, zone) : begins) % DAY
    return zone ? `EXDATE;TZID=${zone}:${shifted.map((d) => wallText(d + clock)).join(',')}` : `EXDATE:${shifted.map((d) => `${wallText(d + clock)}Z`).join(',')}`
  }
  const moved = values.map((v) => {
    const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/)
    if (!m) return v
    const at = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0))
    if (!m[4]) return wallText(at + days * DAY).slice(0, 8)
    if (!m[7]) return wallText(at + wallShift)
    // A time in UTC moves as far on the series' clock, which may cross a change of summer time.
    return `${wallText(zone ? instantOf(wallAt(at, zone) + wallShift, zone) : at + by)}Z`
  })
  return `EXDATE${params}:${moved.join(',')}`
}

/**
 * Changes the occurrence `key` of the event `href` (see calendars.js); or with `which` 'all' the event and every occurrence,
 * moved by as much as this one is from `was` ({ start, end }); or with 'following', it and those after it (see `following`).
 */
export async function update(account: CalendarAccount, calendar: Calendar, resource: Target, draft: Draft, { which = 'all' }: { which?: import('../api/calendar.js').Which } = {}): Promise<{ made: { href: string } } | undefined> {
  const { href, key, was, repeats } = resource
  if (repeats && which === 'following') {
    const made = await following(account, calendar, resource, draft)
    if (made) return { made }
  }
  const one = repeats && which === 'one'
  // How it repeats is the event's, not an occurrence's.
  const { repeat: _, ...alone } = draft
  const body = bodyOf(one ? alone : draft, account)
  const master = repeats && !one && ((draft.start && was) || 'repeat' in draft) ? await google(account, `${eventsOf(calendar)}/${encodeURIComponent(href)}`) : null
  // A new rule keeps the dates the event leaves out; an event made to repeat has its times given in a zone.
  if (master && draft.repeat) body.recurrence.push(...(master.recurrence ?? []).filter((l: string) => !/^RRULE:/i.test(l)))
  if (!repeats && draft.repeat && !draft.start && was) {
    const allDay = was.start.length === 10
    Object.assign(body, { start: timeOf(was.start, allDay, here()), end: timeOf(was.end, allDay, here()) })
  }
  if (repeats && !one && draft.start && was) {
    // The event's own start moves by as much, in its own zone.
    const by = Date.parse(draft.start) - Date.parse(was.start)
    const length = Date.parse(draft.end ?? draft.start) - Date.parse(draft.start)
    const from = master.start?.dateTime ?? master.start?.date
    const zone = master.start?.timeZone ?? draft.timeZone
    // A time moves by as much on the clock of its zone, not by as many hours as lie between, which a change of summer time
    // in between would make one more or less.
    const clock = !draft.allDay && knownZone(zone)
    const wall = clock ? wallAt(Date.parse(draft.start), zone) - wallAt(Date.parse(was.start), zone) : by
    const begins = new Date(clock ? instantOf(wallAt(Date.parse(from), zone) + wall, zone) : Date.parse(from) + by)
    body.start = draft.allDay ? { date: begins.toISOString().slice(0, 10) } : { dateTime: begins.toISOString(), ...(zone && { timeZone: zone }) }
    body.end = draft.allDay ? { date: new Date(begins.getTime() + Math.max(length, DAY)).toISOString().slice(0, 10) } : { dateTime: new Date(begins.getTime() + length).toISOString(), ...(zone && { timeZone: zone }) }
    // The days its rule picks move by as many days as its start, on the start's own clock.
    const dayOf = (instant: number) => {
      const wall = !draft.allDay && knownZone(zone) && wallIn(instant, zone)
      return Math.floor((wall ? wallMs(wall) : instant) / DAY) * DAY
    }
    const [before, after] = [dayOf(Date.parse(from)), dayOf(begins.getTime())]
    // The occurrences it skips (EXDATE) move as far as each occurrence does, or one skipped would come back.
    const timed = { allDay: Boolean(draft.allDay), zone: !draft.allDay && knownZone(zone) ? zone : null, begins: begins.getTime() }
    const wallShift = timed.zone ? wallAt(begins.getTime(), zone) - wallAt(Date.parse(from), zone) : by
    const exdates = (master.recurrence ?? []).some((r: string) => /^EXDATE[;:]/i.test(r))
    if (master.recurrence && (before !== after || (exdates && by !== 0))) {
      const moved: string[] = master.recurrence.map((r: string) =>
        /^RRULE:/i.test(r) ? r.replace(/^RRULE:(.*)$/i, (_, rule: string) =>`RRULE:${before === after ? rule : movedRule(rule, before, after)}`) : /^EXDATE[;:]/i.test(r) ? movedExdate(r, { ...timed, by, wallShift, days: Math.round((after - before) / DAY), wasAllDay: !master.start?.dateTime }) : r,
      )
      // A rule given with the move is the one it repeats by, keeping the dates it leaves out where they moved to.
      body.recurrence = !('repeat' in draft) ? moved : draft.repeat ? [`RRULE:${draft.repeat}`, ...moved.filter((l) => !/^RRULE:/i.test(l))] : []
    }
  }
  const id = one ? instanceId(href, key) : href
  await google(account, `${eventsOf(calendar)}/${encodeURIComponent(id)}`, TELL, { method: 'PATCH', body })
}

/**
 * What a new event takes of a Google event it carries on from: all it says, but what Google gives it of its own.
 */
function carried(event: Json): Json {
  const kept = ['summary', 'description', 'location', 'source', 'transparency', 'visibility', 'colorId', 'reminders', 'conferenceData', 'attachments', 'guestsCanModify', 'guestsCanInviteOthers', 'guestsCanSeeOtherGuests']
  const body = Object.fromEntries(kept.filter((k) => event[k] !== undefined).map((k) => [k, event[k]]))
  if (event.attendees) body.attendees = event.attendees.map(({ email, displayName, optional, responseStatus, resource }: Json) => ({ email, displayName, optional, responseStatus, resource }))
  return body
}

/**
 * Changes the occurrence `key` of a repeating event and those after it, as Google itself does: the event's rule ends before
 * it, and a new event repeats from it on as the rest did, changed as `draft` says. Returns the new event ({ href }), or
 * false when it is the event's first, where changing all of them is the same.
 */
async function following(account: CalendarAccount, calendar: Calendar, { href, key, was, ics }: Target, draft: Draft) {
  const read = calendarOf(ics)
  const master = read?.events.find((e) => !first(e, 'RECURRENCE-ID'))
  const split = read && master && splitRule(master, read.zones, key)
  if (!split) return false
  const path = `${eventsOf(calendar)}/${encodeURIComponent(href)}`
  const series = await google(account, path)
  const others = (series.recurrence ?? []).filter((l: string) => !/^RRULE:/i.test(l))
  const allDay = draft.allDay ?? was.start.length === 10
  const zone = draft.timeZone ?? series.start?.timeZone ?? here()
  const body = { ...carried(series), ...bodyOf(draft, account) }
  body.start = timeOf(draft.start ?? was.start, allDay, zone)
  body.end = timeOf(draft.end ?? was.end, allDay, zone)
  body.recurrence = draft.repeat === null ? [] : [`RRULE:${draft.repeat ?? split.after}`, ...others]
  // The new event is made before the old one's rule ends, and goes again if it can't, so that a failure loses no occurrence.
  const made = await google(account, eventsOf(calendar), TELL, { method: 'POST', body })
  try {
    await google(account, path, TELL, { method: 'PATCH', body: { recurrence: [`RRULE:${split.before}`, ...others] } })
  } catch (error) {
    if (made?.id) await google(account, `${eventsOf(calendar)}/${encodeURIComponent(made.id)}`, TELL, { method: 'DELETE' }).catch(() => {})
    throw error
  }
  return { href: made.id }
}

/**
 * Deletes the occurrence `key` of the event `href`, or the event, telling its guests but those `untold`. Google mails every
 * guest an event has, so they are taken off it first without a word, and nobody is told when no one else is left.
 */
export async function remove(account: CalendarAccount, calendar: Calendar, { href, key, repeats, ics }: Target, { which = 'all', untold = [] }: { which?: import('../api/calendar.js').Which; untold?: string[] } = {}): Promise<void> {
  if (repeats && which === 'following') {
    // From an occurrence on, the event's rule ends before it.
    const read = calendarOf(ics)
    const master = read?.events.find((e) => !first(e, 'RECURRENCE-ID'))
    const split = read && master && splitRule(master, read.zones, key)
    if (split) {
      const path = `${eventsOf(calendar)}/${encodeURIComponent(href)}`
      const others = ((await google(account, path)).recurrence ?? []).filter((l: string) => !/^RRULE:/i.test(l))
      return void (await google(account, path, TELL, { method: 'PATCH', body: { recurrence: [`RRULE:${split.before}`, ...others] } }))
    }
  }
  const id = repeats && which === 'one' ? instanceId(href, key) : href
  const path = `${eventsOf(calendar)}/${encodeURIComponent(id)}`
  let tell = true
  if (untold.length) {
    const attendees: Json[] = (await google(account, path)).attendees ?? []
    const bounced = (a: Json) => untold.includes(a.email?.toLowerCase())
    if (attendees.some(bounced)) await google(account, path, { sendUpdates: 'none' }, { method: 'PATCH', body: { attendees: attendees.filter((a) => !bounced(a)) } })
    tell = attendees.some((a) => !bounced(a) && !a.self && !a.organizer && !a.resource)
  }
  await google(account, path, { sendUpdates: tell ? 'all' : 'none' }, { method: 'DELETE' })
}

/**
 * Answers an invitation in the calendar as the account: accepted, tentative or declined, with `which` 'one' this occurrence
 * alone; Google tells the organizer if `tell`.
 */
export async function respond(account: CalendarAccount, calendar: Calendar, { href, key, repeats }: Pick<Target, 'href' | 'key' | 'repeats'>, answer: import('../api/calendar.js').Rsvp, { tell = true, which = 'all' }: { tell?: boolean; which?: import('../api/calendar.js').Answering } = {}): Promise<void> {
  const path = `${eventsOf(calendar)}/${encodeURIComponent(repeats && which === 'one' ? instanceId(href, key) : href)}`
  const event = await google(account, path)
  // Invited at another of the account's addresses, Google may not know it for the account's own.
  const mine = addressesOf(account)
  const me = (a: Json) => a.self || mine.includes(a.email?.toLowerCase())
  const status = { accepted: 'accepted', tentative: 'tentative', declined: 'declined' }[answer]
  const attendees: Json[] = (event.attendees ?? []).map((a: Json) => (me(a) ? { ...a, responseStatus: status } : a))
  if (!attendees.some((a) => a.responseStatus === status && me(a))) throw new Error(t('You are not invited to that event.'))
  await google(account, path, { sendUpdates: tell ? 'all' : 'none' }, { method: 'PATCH', body: { attendees } })
}
