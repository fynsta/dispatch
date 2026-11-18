import { askGoogle, googlePages, needsAccess } from '../accounts/apis.ts'
import type { Call, Refusal } from '../accounts/apis.ts'
import { EVENT_CHANGED } from '../net/dav.ts'
import { refusal } from '../refusal.ts'
import { attachLine, block, calendarOf, cn, DAY, first, midOf, stamp } from './ical.ts'
import { instantOf, knownZone, wallIn, wallMs } from '../text/zones.ts'
import { components, escapeText, fold } from '../text/contentlines.ts'
import { FROM_GMAIL, GUESTS_MODIFY, NO_ALARM, splitRule, timeLine as zonedLine } from './events.ts'
import { addressesOf } from '../mail/identities.ts'
import { GOOGLE_CALENDAR_SCOPES, GOOGLE_FREE_BUSY_SCOPE, hasScope } from '../accounts/oauth.ts'
import { movedRule } from './recur.ts'
import { hereZone } from '../text/dates.ts'
import { t } from '../text/words.ts'
import type { CalendarAccount, Changes, RemoteCalendar, Synced, Target } from './caldav.ts'
import type { CalendarRow, Resource } from './copy.ts'
import type { Answering, EventDraft, Rsvp, Span, Which } from '../api/calendar.js'
import type { Written } from './sources.ts'
import { phrase } from '../text/i18n.ts'
import { formattedHtml } from '../mail/markdown.ts'

/*
 * Calendars of Google accounts via the Google Calendar API, using the token the account signed in with: the calendars
 * in its list and their events, kept current with sync tokens.
 *
 * Google returns events as JSON but calendars.ts stores iCalendar. A repeating event becomes one resource holding the
 * series plus its changed occurrences, which Google lists separately: the event's `recurrence` lines are already
 * iCalendar, and a moved or cancelled occurrence becomes a VEVENT with a RECURRENCE-ID. A non-repeating event is its
 * own resource. A resource's href is the event's Google ID.
 */

let API = 'https://www.googleapis.com/calendar/v3'
const NO_ACCESS = phrase('Dispatch may not read this account’s calendars yet. Sign in again to allow it.')
const NO_FREE_BUSY = phrase('Dispatch may not see when guests are free yet. Sign in again to allow it.')

/** Google Calendar API JSON, untyped. */
export type Json = any

export type Calendar = Pick<CalendarRow, 'remote'>

export type Draft = Partial<EventDraft>

/** Points the API base URL at a stand-in server (tests and demos). */
export const useApi = (url: string) => (API = url)

/** Google keeps up to five reminders before an event starts. */
export const REMINDERS = 5

/** Whether the account's calendars come from here: a Google account with calendars enabled. */
export const of = (account: CalendarAccount | null | undefined) => account?.kind === 'google' && Boolean(account.calendar?.url)

/** Throws unless the account has granted the calendar scopes, so the UI can offer to sign in again. */
export async function checkAccess(account: CalendarAccount) {
  for (const scope of GOOGLE_CALENDAR_SCOPES) if (!(await hasScope(account, scope))) throw needsAccess('google', NO_ACCESS, 'calendars')
  return API
}

// A burst of writes, such as changing a series from one occurrence on, soon hits Google's limit per user.
const RATE_LIMITED = ['rateLimitExceeded', 'userRateLimitExceeded']
const TRIES = 4

const rateLimited = ({ status, reasons = [] }: Partial<Refusal>) => status === 429 || (status === 403 && reasons.some((r) => RATE_LIMITED.includes(r)))

/** Asks Google Calendar; a request refused for asking too much at once is tried again, a second, two and four later. */
async function google(account: CalendarAccount, path: string, params: Record<string, unknown> = {}, call: Call = {}, tried = 1): Promise<Json> {
  try {
    return await askGoogle(account, `${API}/${path}`, { ...call, params, name: 'Google Calendar', refused: () => needsAccess('google', NO_ACCESS, 'calendars') })
  } catch (error) {
    if (tried < TRIES && rateLimited(error as Refusal)) {
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** tried))
      return google(account, path, params, call, tried + 1)
    }
    throw (error as Refusal).status === 412 ? refusal(412, t(EVENT_CHANGED)) : error
  }
}

/** The call that changes an event only if its ETag is still `etag`; any call when there is none. */
const ifMatch = (etag: string | null | undefined, call: Call = {}): Call => (etag ? { ...call, headers: { 'if-match': etag } } : call)

/** The original start that ends an occurrence's ID, after its event's ID, as its RECURRENCE-ID gives it: `_20261117T080000Z`, `_20261123`. */
const INSTANCE = /_(\d{8}(?:T\d{6}Z)?)$/

/** All pages of a listing, with the sync token its last page returns. */
const fetchAll = (account: CalendarAccount, path: string, params: Record<string, unknown>) => googlePages((pageToken) => google(account, path, { ...params, pageToken }))

/** The calendars in the account's list as [{ remote, name, color, writable }]. */
export async function calendars(account: CalendarAccount): Promise<RemoteCalendar[]> {
  const { items } = await fetchAll(account, 'users/me/calendarList', { maxResults: 250 })
  return items
    .filter((c) => !c.deleted)
    .map((c) => ({
      remote: c.id,
      name: c.summaryOverride || c.summary || c.id,
      color: c.backgroundColor?.match(/^#[0-9a-f]{6}$/i)?.[0] ?? null,
      writable: c.accessRole === 'owner' || c.accessRole === 'writer',
      main: Boolean(c.primary),
    }))
}

/**
 * Busy times of each of `addresses` from `from` to `to` (ISO instants) as { [address]: [{ start, end }] }. The value is
 * null for anyone whose calendar Google won't show the account, i.e. people outside its organization who don't share theirs.
 */
export async function busy(account: CalendarAccount, addresses: string[], from: string, to: string): Promise<Record<string, Span[] | null>> {
  if (!(await hasScope(account, GOOGLE_FREE_BUSY_SCOPE))) throw needsAccess('google', NO_FREE_BUSY, 'free-busy')
  const { calendars = {} } = await google(account, 'freeBusy', {}, { method: 'POST', body: { timeMin: from, timeMax: to, items: addresses.map((id) => ({ id })) } })
  // Google answers each address in lowercase.
  const spansOf = (found: Json) => (found && !found.errors?.length ? (found.busy ?? []).map(({ start, end }: Json) => ({ start, end })) : null)
  return Object.fromEntries(addresses.map((a) => [a, spansOf(calendars[a.toLowerCase()])]))
}

/**
 * What changed in a calendar since its cursor (a sync token); everything on the first sync or when Google has expired
 * the token (410). `calendar.stored(href)` returns a stored resource, into which a changed occurrence is merged.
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
  // Without a token, cancelled events are omitted, except cancelled occurrences of repeating events.
  const { items, syncToken } = await fetchAll(account, path, { maxResults: 2500, singleEvents: false, ...(token ? { syncToken: token } : { showDeleted: false }) })
  // Google's contact birthdays are skipped; the Birthdays calendar (birthdays.ts) covers them.
  const series = Map.groupBy(
    items.filter((e) => e.eventType !== 'birthday'),
    (e) => e.recurringEventId ?? e.id.replace(INSTANCE, ''),
  )
  if (!token) return { cursor: syncToken, all: ([...series].map(([href, events]) => resourceOf(href, events)).filter(Boolean) as Resource[]) }
  const changed: Resource[] = []
  const removed: string[] = []
  for (const [href, events] of series) {
    const resource = events.some((e) => e.id === href && e.status === 'cancelled') ? null : resourceOf(href, events, calendar.stored?.(href), calendar.etags?.[href])
    if (resource) changed.push(resource)
    else removed.push(href)
  }
  return { cursor: syncToken, changed, removed }
}

/**
 * The resource for event `href`: the stored occurrences overlaid with what Google now returns, with the event's own ETag,
 * else the `etag` stored. Null when nothing is left.
 */
function resourceOf(href: string, events: Json[], stored?: string, etag?: string | null): Resource | null {
  const vevents: Map<string, string[]> = new Map()
  const kept = stored ? (components(stored)[0]?.children ?? []).filter((c) => c.name === 'VEVENT') : []
  for (const old of kept) vevents.set(first(old, 'RECURRENCE-ID')?.value ?? '', block(old))
  // A cancelled occurrence may arrive without its event's UID, which it needs to belong to the series.
  const uid = events.find((e) => e.iCalUID)?.iCalUID ?? (kept[0] && first(kept[0], 'UID')?.value) ?? href
  for (const event of events) {
    // Google lists an occurrence without its original start once it is no longer changed apart, as when its event moved.
    const reverted = event.id !== href && !event.originalStartTime && event.id.match(INSTANCE)?.[1]
    if (reverted) vevents.delete(reverted)
    else vevents.set(event.recurringEventId ? (recurrenceOf(event).split(':').pop() as string) : '', veventOf({ iCalUID: uid, ...event }))
  }
  if (!vevents.size) return null
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Dispatch//Google Calendar//EN', ...[...vevents.values()].flat(), 'END:VCALENDAR']
  return { href, etag: events.find((e) => e.id === href)?.etag ?? etag ?? null, ics: lines.map(fold).join('\r\n') + '\r\n' }
}

// URL prefix of a Gmail search by Message-ID; an event's `source` uses it to link to the mail it came from.
const GMAIL_SOURCE = 'https://mail.google.com/mail/#search/rfc822msgid:'

const PARTSTAT: Record<string, string> = { needsAction: 'NEEDS-ACTION', accepted: 'ACCEPTED', declined: 'DECLINED', tentative: 'TENTATIVE' }

/** A start or end as an iCalendar line: a date, or a wall time in Google's zone so the editor shows that zone. */
function timeLine(field: string, time: Json, repeats: boolean) {
  if (time.date) return `${field};VALUE=DATE:${time.date.replace(/-/g, '')}`
  if (!repeats) return zonedLine(field, time.dateTime, { zone: time.timeZone })
  const wall = time.timeZone && wallIn(time.dateTime, time.timeZone)
  return wall ? `${field};TZID=${time.timeZone}:${wall}` : `${field}:${stamp(new Date(time.dateTime))}`
}

/** The RECURRENCE-ID of a separately listed occurrence: its original start, in UTC or as a date. */
function recurrenceOf({ originalStartTime: time }: Json): string {
  return time.date ? `RECURRENCE-ID;VALUE=DATE:${time.date.replace(/-/g, '')}` : `RECURRENCE-ID:${stamp(new Date(time.dateTime))}`
}

/** A Google event as the lines of a VEVENT. */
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
  // For events created by Gmail, Google gives other apps only a placeholder note pointing to Google Calendar.
  if (event.description && event.eventType !== 'fromGmail') lines.push(`DESCRIPTION:${escapeText(event.description)}`)
  if (event.eventType === 'fromGmail') lines.push(`${FROM_GMAIL}:TRUE`)
  if (event.guestsCanModify) lines.push(`${GUESTS_MODIFY}:TRUE`)
  const source = event.source?.url?.startsWith(GMAIL_SOURCE) && decodeURIComponent(event.source.url.slice(GMAIL_SOURCE.length))
  if (source) lines.push(`URL:${midOf(source)}`)
  if (event.transparency === 'transparent') lines.push('TRANSP:TRANSPARENT')
  if (event.organizer?.email) lines.push(`ORGANIZER${cn(event.organizer.displayName)}:mailto:${event.organizer.email}`)
  for (const a of event.attendees ?? []) if (a.email) lines.push(`ATTENDEE;PARTSTAT=${PARTSTAT[a.responseStatus] ?? 'NEEDS-ACTION'}${cn(a.displayName)}:mailto:${a.email}`)
  const meeting = event.hangoutLink ?? event.conferenceData?.entryPoints?.find((p: Json) => p.entryPointType === 'video')?.uri
  if (meeting) lines.push(`X-GOOGLE-CONFERENCE:${meeting}`)
  for (const a of event.attachments ?? []) if (a.fileUrl) lines.push(attachLine({ name: a.title, url: a.fileUrl, type: a.mimeType }))
  // With useDefault, the calendar's default reminders are left to Dispatch; explicit overrides are the event's own, and an empty list means none.
  const reminders: Json[] | null = event.reminders?.useDefault === false ? (event.reminders.overrides ?? []).filter((r: Json) => r.method === 'popup') : null
  if (reminders && !reminders.length) lines.push(`${NO_ALARM}:TRUE`)
  for (const r of reminders ?? []) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Reminder', `TRIGGER:-PT${r.minutes}M`, 'END:VALARM')
  lines.push('END:VEVENT')
  return lines
}

// --- Writing

/** A draft's time in Google's form: a date, or an instant with its zone. */
const timeOf = (at: string, allDay: boolean | undefined, zone: string | null | undefined) => (allDay ? { date: at.slice(0, 10), dateTime: null } : { dateTime: new Date(at).toISOString(), timeZone: zone || undefined, date: null })

/** The Google event fields for the parts a draft (see events.ts) specifies. */
function bodyOf(draft: Draft, account: CalendarAccount) {
  const body: Json = {}
  if (typeof draft.summary === 'string') body.summary = draft.summary.trim()
  if (typeof draft.location === 'string') body.location = draft.location.trim()
  if (typeof draft.description === 'string') body.description = formattedHtml(draft.description) ?? draft.description.trim()
  if (draft.start) {
    const end = draft.end && draft.end > draft.start ? draft.end : draft.start
    body.start = timeOf(draft.start, draft.allDay, draft.timeZone)
    body.end = timeOf(end, draft.allDay, draft.endTimeZone ?? draft.timeZone)
  }
  if (Array.isArray(draft.guests)) {
    body.attendees = draft.guests.filter((g) => g.address && g.address.toLowerCase() !== account.email.toLowerCase()).map((g) => ({ email: g.address, ...(g.name && { displayName: g.name }) }))
  }
  // Google supports only reminders before the start.
  if (Array.isArray(draft.reminders)) body.reminders = { useDefault: false, overrides: draft.reminders.filter((m) => m >= 0).map((minutes) => ({ method: 'popup', minutes })) }
  if (Array.isArray(draft.files)) body.attachments = draft.files.map((f) => ({ fileUrl: f.url, title: f.name, ...(f.type && { mimeType: f.type }) }))
  // Link to the originating mail, like Google Calendar's own source links.
  if (draft.mail) body.source = { title: draft.mail.subject || t('The mail it was made from'), url: `${GMAIL_SOURCE}${encodeURIComponent(draft.mail.messageId.replace(/^<|>$/g, ''))}` }
  if (draft.meeting) body.conferenceData = { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } }
  if ('repeat' in draft) body.recurrence = draft.repeat ? [`RRULE:${draft.repeat}`] : []
  // A repeating event's times need a zone so each occurrence keeps its wall time.
  if (draft.repeat) zonedHere(body)
  return body
}

/** Gives the body's times without a zone this machine's. */
function zonedHere(body: Json) {
  for (const at of [body.start, body.end]) if (at?.dateTime && !at.timeZone) at.timeZone = hereZone()
  return body
}

const eventsOf = (calendar: Calendar) => `calendars/${encodeURIComponent(calendar.remote)}/events`
// Request params: notify guests of changes, allow creating a Meet link, and keep attachments.
const TELL = { sendUpdates: 'all', conferenceDataVersion: 1, supportsAttachments: true }

/** Google's ID for an occurrence of a repeating event: the event's ID plus the occurrence's original start. */
const instanceId = (href: string, key: string) => `${href}_${key.length === 10 ? key.replace(/-/g, '') : stamp(new Date(key))}`

/** Creates an event from a draft; returns its ID, which is the resource's href. */
export async function create(account: CalendarAccount, calendar: Calendar, draft: Draft): Promise<Written> {
  // Google files a time without a zone in the calendar's, which needn't be where the event was typed.
  const made = await google(account, eventsOf(calendar), TELL, { method: 'POST', body: zonedHere(bodyOf(draft, account)) })
  return { href: made.id, resource: resourceOf(made.id, [made]) ?? undefined }
}

/** Moves event `href`, all of it, into another of the account's calendars, where it keeps its ID; its guests aren't told. */
export async function move(account: CalendarAccount, calendar: Calendar, { href }: Pick<Target, 'href'>, to: Calendar): Promise<void> {
  await google(account, `${eventsOf(calendar)}/${encodeURIComponent(href)}/move`, { destination: to.remote, sendUpdates: 'none' }, { method: 'POST' })
}

const wallText = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, '').slice(0, 15)

/** An instant's wall time in `zone` (a zone from knownZone), read as UTC, in ms. */
const wallAt = (at: number, zone: string) => wallMs((wallIn(at, zone) as string))

/**
 * An EXDATE line of Google's `recurrence` rewritten for a series whose start moved: a skipped day moves `days` later,
 * a skipped time moves by `wallShift` ms on its own clock (the series' start moved the same), and a UTC instant moves by
 * the same wall shift in the series' zone. If the series became all-day, the dates are written as dates only; if it
 * stopped being all-day, they take the series' new time of day.
 */
function movedExdate(line: string, { allDay, zone, begins, by, wallShift, days, wasAllDay }: { allDay: boolean; zone: string | null; begins: number; by: number; wallShift: number; days: number; wasAllDay: boolean }) {
  const [, params = '', list] = line.match(/^EXDATE((?:;[^:]*)?):(.*)$/i) ?? []
  if (list == null) return line
  const values = list.split(',').map((v) => v.trim()).filter(Boolean)
  if (allDay !== wasAllDay) {
    // Each skipped day moves `days` later, at the series' new time of day.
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
    // A UTC time moves by the same amount on the series' clock, which may cross a daylight saving change.
    return `${wallText(zone ? instantOf(wallAt(at, zone) + wallShift, zone) : at + by)}Z`
  })
  return `EXDATE${params}:${moved.join(',')}`
}

/**
 * Changes the occurrence `key` of event `href` (see calendars.ts). With `which` 'all', changes the whole event and moves
 * every occurrence by the same shift as this one from `was` ({ start, end }); with 'following', this and later
 * occurrences (see `following`). The event changes only if it still has the resource's ETag; returns its new one, or the
 * event made for 'following'.
 */
export async function update(account: CalendarAccount, calendar: Calendar, resource: Target, draft: Draft, { which = 'all' }: { which?: Which } = {}): Promise<Written | undefined> {
  const { href, key, was, repeats, etag } = resource
  if (repeats && which === 'following') {
    const made = await following(account, calendar, resource, draft)
    if (made) return { made }
  }
  const one = repeats && which === 'one'
  // The repeat rule belongs to the event, not to one occurrence.
  const { repeat: _, ...alone } = draft
  const body = bodyOf(one ? alone : draft, account)
  const master = repeats && !one && ((draft.start && was) || 'repeat' in draft) ? await google(account, `${eventsOf(calendar)}/${encodeURIComponent(href)}`) : null
  // A new rule keeps the event's excluded dates; an event made to repeat gets its times in a zone.
  if (master && draft.repeat) body.recurrence.push(...(master.recurrence ?? []).filter((l: string) => !/^RRULE:/i.test(l)))
  if (!repeats && draft.repeat && !draft.start && was) {
    const allDay = was.start.length === 10
    Object.assign(body, { start: timeOf(was.start, allDay, hereZone()), end: timeOf(was.end, allDay, hereZone()) })
  }
  if (repeats && !one && draft.start && was) {
    // The series' start moves by the same shift, in its own zone.
    const by = Date.parse(draft.start) - Date.parse(was.start)
    const length = Date.parse(draft.end ?? draft.start) - Date.parse(draft.start)
    const from = master.start?.dateTime ?? master.start?.date
    const zone = master.start?.timeZone ?? draft.timeZone
    // Shift by wall-clock difference in the zone, not by elapsed hours, which differ by one across a daylight saving change.
    const clock = !draft.allDay && knownZone(zone)
    const wall = clock ? wallAt(Date.parse(draft.start), zone) - wallAt(Date.parse(was.start), zone) : by
    const begins = new Date(clock ? instantOf(wallAt(Date.parse(from), zone) + wall, zone) : Date.parse(from) + by)
    body.start = draft.allDay ? { date: begins.toISOString().slice(0, 10) } : { dateTime: begins.toISOString(), ...(zone && { timeZone: zone }) }
    body.end = draft.allDay ? { date: new Date(begins.getTime() + Math.max(length, DAY)).toISOString().slice(0, 10) } : { dateTime: new Date(begins.getTime() + length).toISOString(), ...(zone && { timeZone: zone }) }
    // The days the rule picks move by as many days as the start does, measured on the start's own clock.
    const dayOf = (instant: number) => {
      const wall = !draft.allDay && knownZone(zone) && wallIn(instant, zone)
      return Math.floor((wall ? wallMs(wall) : instant) / DAY) * DAY
    }
    const [before, after] = [dayOf(Date.parse(from)), dayOf(begins.getTime())]
    // EXDATEs move with the occurrences, or a skipped occurrence would reappear.
    const timed = { allDay: Boolean(draft.allDay), zone: !draft.allDay && knownZone(zone) ? zone : null, begins: begins.getTime() }
    const wallShift = timed.zone ? wallAt(begins.getTime(), zone) - wallAt(Date.parse(from), zone) : by
    const exdates = (master.recurrence ?? []).some((r: string) => /^EXDATE[;:]/i.test(r))
    if (master.recurrence && (before !== after || (exdates && by !== 0))) {
      const moved: string[] = master.recurrence.map((r: string) =>
        /^RRULE:/i.test(r) ? r.replace(/^RRULE:(.*)$/i, (_, rule: string) =>`RRULE:${before === after ? rule : movedRule(rule, before, after)}`) : /^EXDATE[;:]/i.test(r) ? movedExdate(r, { ...timed, by, wallShift, days: Math.round((after - before) / DAY), wasAllDay: !master.start?.dateTime }) : r,
      )
      // A rule given with the move replaces the old one; the moved excluded dates are kept.
      body.recurrence = !('repeat' in draft) ? moved : draft.repeat ? [`RRULE:${draft.repeat}`, ...moved.filter((l) => !/^RRULE:/i.test(l))] : []
    }
  }
  const path = `${eventsOf(calendar)}/${encodeURIComponent(one ? instanceId(href, key) : href)}`
  if (body.attendees?.length) body.attendees = keepingAnswers(body.attendees, (await google(account, path)).attendees ?? [], account)
  if (one) return void (await google(account, path, TELL, { method: 'PATCH', body }))
  const patched = await google(account, path, TELL, ifMatch(etag, { method: 'PATCH', body }))
  return { etag: patched.etag ?? null }
}

/** The fields of a Google event that a continuing event inherits: its content, but not Google-assigned ones like id. */
function carried(event: Json): Json {
  const kept = ['summary', 'description', 'location', 'source', 'transparency', 'visibility', 'colorId', 'reminders', 'conferenceData', 'attachments', 'guestsCanModify', 'guestsCanInviteOthers', 'guestsCanSeeOtherGuests']
  const body = Object.fromEntries(kept.filter((k) => event[k] !== undefined).map((k) => [k, event[k]]))
  if (event.attendees) body.attendees = event.attendees.map(attendeeOf)
  return body
}

const attendeeOf = ({ email, displayName, optional, responseStatus, resource }: Json): Json => ({ email, displayName, optional, responseStatus, resource })

/**
 * The guests a body lists, each with the answer it had in `before`, and the account's own line: a list sent without
 * them makes Google drop the account and ask everyone again.
 */
function keepingAnswers(attendees: Json[], before: Json[], account: CalendarAccount): Json[] {
  if (!attendees.length) return attendees
  const had = new Map(before.map((a) => [a.email?.toLowerCase(), attendeeOf(a)]))
  const own = had.get(account.email.toLowerCase())
  return [...(own ? [own] : []), ...attendees.map((a) => ({ ...had.get(a.email.toLowerCase()), ...a }))]
}

/**
 * Changes occurrence `key` of a repeating event and all later ones the way Google does: the event's rule ends before it
 * and a new event with the same rule continues from it, modified by `draft`. Returns the new event ({ href }), or false
 * for the first occurrence, where changing all occurrences is equivalent.
 */
async function following(account: CalendarAccount, calendar: Calendar, { href, key, was, ics, etag }: Target, draft: Draft) {
  const read = calendarOf(ics)
  const master = read?.events.find((e) => !first(e, 'RECURRENCE-ID'))
  const split = read && master && splitRule(master, read.zones, key)
  if (!split) return false
  const path = `${eventsOf(calendar)}/${encodeURIComponent(href)}`
  const series = await google(account, path)
  const others = (series.recurrence ?? []).filter((l: string) => !/^RRULE:/i.test(l))
  const allDay = draft.allDay ?? was.start.length === 10
  const zone = draft.timeZone ?? series.start?.timeZone ?? hereZone()
  const body = { ...carried(series), ...bodyOf(draft, account) }
  if (draft.guests) body.attendees = keepingAnswers(body.attendees, series.attendees ?? [], account)
  body.start = timeOf(draft.start ?? was.start, allDay, zone)
  body.end = timeOf(draft.end ?? was.end, allDay, zone)
  body.recurrence = draft.repeat === null ? [] : [`RRULE:${draft.repeat ?? split.after}`, ...others]
  // Create the new event before ending the old rule, and delete it if that fails, so a failure never loses an occurrence.
  const made = await google(account, eventsOf(calendar), TELL, { method: 'POST', body })
  try {
    await google(account, path, TELL, ifMatch(etag, { method: 'PATCH', body: { recurrence: [`RRULE:${split.before}`, ...others] } }))
  } catch (error) {
    if (made?.id) await google(account, `${eventsOf(calendar)}/${encodeURIComponent(made.id)}`, TELL, { method: 'DELETE' }).catch(() => {})
    throw error
  }
  return { href: made.id }
}

/**
 * Deletes occurrence `key` of event `href`, or the whole event, notifying its guests except those in `untold`. Google
 * mails every guest, so `untold` guests are first removed from the event silently, and nobody is notified when no one
 * else is left.
 */
export async function remove(account: CalendarAccount, calendar: Calendar, { href, key, repeats, ics, etag }: Target, { which = 'all', untold = [] }: { which?: Which; untold?: string[] } = {}): Promise<void> {
  if (repeats && which === 'following') {
    // "This and following": end the event's rule before the occurrence.
    const read = calendarOf(ics)
    const master = read?.events.find((e) => !first(e, 'RECURRENCE-ID'))
    const split = read && master && splitRule(master, read.zones, key)
    if (split) {
      const path = `${eventsOf(calendar)}/${encodeURIComponent(href)}`
      const others = ((await google(account, path)).recurrence ?? []).filter((l: string) => !/^RRULE:/i.test(l))
      return void (await google(account, path, TELL, ifMatch(etag, { method: 'PATCH', body: { recurrence: [`RRULE:${split.before}`, ...others] } })))
    }
  }
  const one = repeats && which === 'one'
  const path = `${eventsOf(calendar)}/${encodeURIComponent(one ? instanceId(href, key) : href)}`
  let expected = one ? null : etag
  let tell = true
  if (untold.length) {
    const attendees: Json[] = (await google(account, path)).attendees ?? []
    const bounced = (a: Json) => untold.includes(a.email?.toLowerCase())
    if (attendees.some(bounced)) expected = (await google(account, path, { sendUpdates: 'none' }, ifMatch(expected, { method: 'PATCH', body: { attendees: attendees.filter((a) => !bounced(a)) } }))).etag
    tell = attendees.some((a) => !bounced(a) && !a.self && !a.organizer && !a.resource)
  }
  await google(account, path, { sendUpdates: tell ? 'all' : 'none' }, ifMatch(expected, { method: 'DELETE' }))
}

/**
 * Answers an invitation as the account (accepted, tentative or declined), for this occurrence only when `which` is
 * 'one'; Google notifies the organizer if `tell`.
 */
export async function respond(account: CalendarAccount, calendar: Calendar, { href, key, repeats }: Pick<Target, 'href' | 'key' | 'repeats'>, answer: Rsvp, { tell = true, which = 'all' }: { tell?: boolean; which?: Answering } = {}): Promise<void> {
  const path = `${eventsOf(calendar)}/${encodeURIComponent(repeats && which === 'one' ? instanceId(href, key) : href)}`
  const event = await google(account, path)
  // When invited at another of the account's addresses, Google may not flag the attendee as `self`.
  const ownAddresses = addressesOf(account)
  const isOwn = (a: Json) => a.self || ownAddresses.includes(a.email?.toLowerCase())
  const status = { accepted: 'accepted', tentative: 'tentative', declined: 'declined' }[answer]
  const attendees: Json[] = (event.attendees ?? []).map((a: Json) => (isOwn(a) ? { ...a, responseStatus: status } : a))
  if (!attendees.some((a) => a.responseStatus === status && isOwn(a))) throw new Error(t('You are not invited to that event.'))
  await google(account, path, { sendUpdates: tell ? 'all' : 'none' }, ifMatch(event.etag, { method: 'PATCH', body: { attendees } }))
}
