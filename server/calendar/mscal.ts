import { needsAccess } from '../accounts/apis.ts'
import { CALENDAR_SCOPE, SHARED_CALENDAR_SCOPE } from '../accounts/graph.ts'
import { NO_ALARM, timeLine as zonedLine } from './events.ts'
import { addressesOf } from '../accounts/identities.ts'
import * as log from '../log.ts'
import { htmlToText } from '../mail/format.ts'
import { escapeHtml } from '../mail/markdown.ts'
import { attachLine, calendarOf, cn, DAY, escapeText, fold, ianaZone, instantOf, knownZone, stamp, text, wallIn, wallMs } from './ical.ts'
import { accessToken } from '../accounts/oauth.ts'
import { isPersonalMicrosoft } from '../accounts/discover.ts'
import { movedRule, parseRule } from './recur.ts'
import { ruleParts } from './rrule.ts'
import { notReached } from '../reach.ts'
import { phrase, t } from '../words.ts'
import { learnZone } from '../contacts/learnt-zones.ts'

/*
 * Calendars of Microsoft accounts through Microsoft Graph, with a separate token for CALENDAR_SCOPE so the mail sign-in
 * that organizations approve doesn't ask for more. An account consents to it in a sign-in that requests it; in many
 * organizations only an admin may consent, and until then Microsoft refuses the token.
 *
 * Graph expands a calendar's repeating events into occurrences over a time span, and its delta link reports changes in
 * that span. calendars.ts stores iCalendar, so each occurrence is its own resource, named by its Graph ID, with the time
 * its series would start it as RECURRENCE-ID. The span runs from six months back to eighteen months ahead and moves
 * forward (with a full re-fetch) once a month has passed.
 */

let GRAPH = 'https://graph.microsoft.com/v1.0'
const TIMEOUT = 30_000
const BEHIND = 183 * DAY
const AHEAD = 548 * DAY
const AGAIN = 30 * DAY
// Properties in an occurrence's iCalendar naming its series, and the series' RRULE.
export const SERIES = 'X-DISPATCH-SERIES'
export const RULE = 'X-DISPATCH-RRULE'
// The line that marks an occurrence changed apart from its series, which Exchange answers apart from it.
const APART = 'X-DISPATCH-APART'
const NO_ACCESS = phrase('Dispatch may not read this account’s calendars yet. Sign in again to allow it; at work or school, your organisation’s admin may have to approve it first.')
const NO_SHARED = phrase('Dispatch may not read shared mailboxes’ calendars yet. Signing in to the account it opens through again allows it.')
/** Microsoft Graph API JSON, untyped. */
export type Json = any

export type CalendarAccount = import('./caldav.ts').CalendarAccount

export type Synced = import('./caldav.ts').Synced

export type Changes = import('./caldav.ts').Changes

export type Target = import('./caldav.ts').Target

export type RemoteCalendar = import('./caldav.ts').RemoteCalendar

export type Resource = import('./copy.ts').Resource

export type Calendar = Pick<import('./copy.ts').CalendarRow, 'remote'>

export type Draft = Partial<import('../api/calendar.js').EventDraft>

export type EventFile = import('../api/calendar.js').EventFile

export type LinkedFile = EventFile & { id: string }

// The access error to raise: for a shared mailbox, the account it is opened through must grant the shared-calendar permission.
const refused = (account: CalendarAccount) => (account.via ? needsAccess('microsoft', NO_SHARED, 'shared-calendars') : needsAccess('microsoft', NO_ACCESS, 'calendars'))

/** Points the Graph base URL at a stand-in server (tests and demos). */
export const useGraph = (url: string) => (GRAPH = url)

/** Whether the account's calendars come from here: a Microsoft account with calendars enabled. */
export const of = (account: CalendarAccount | null | undefined) => account?.kind === 'microsoft' && Boolean(account.calendar?.url)

/**
 * An access token for the calendars; Microsoft refuses it with an AADSTS error until the account or its admin has
 * consented. A shared mailbox's token comes through the account it was added through, with Calendars.ReadWrite.Shared.
 */
async function token(account: CalendarAccount) {
  return accessToken(account, account.via ? SHARED_CALENDAR_SCOPE : CALENDAR_SCOPE).catch((error) => {
    throw /AADSTS\d+/.test(error.message) ? refused(account) : error
  })
}

/** The Graph path for the account: a shared mailbox uses `users/<its address>/` instead of `me/`. */
const pathFor = (account: CalendarAccount, url: string) => (account.via && url.startsWith('me/') ? `users/${encodeURIComponent(account.email).replace('%40', '@')}/${url.slice(3)}` : url)

/** Throws unless Microsoft gives the account a calendar token, so the UI can offer to sign in again. */
export async function checkAccess(account: CalendarAccount) {
  await token(account)
  return GRAPH
}

/**
 * A Graph request to `url` (a path or a link Graph returned). Asks for UTC so times come as instants, and for event
 * notes as plain text, or as HTML (as Outlook stores them) with `html`.
 */
async function graph(account: CalendarAccount, url: string, { method = 'GET', body, html = false } = ({} as { method?: string, body?: object, html?: boolean })): Promise<Json> {
  const response = await fetch(url.startsWith('http') ? url : `${GRAPH}/${pathFor(account, url)}`, {
    method,
    headers: {
      authorization: `Bearer ${await token(account)}`,
      prefer: `outlook.timezone="UTC", outlook.body-content-type="${html ? 'html' : 'text'}", odata.maxpagesize=200`,
      ...(body && { 'content-type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT),
  }).catch(notReached('Microsoft'))
  const answer = response.status === 202 || response.status === 204 ? {} : await response.json().catch(() => ({}))
  if (response.ok) return answer
  if (method === 'DELETE' && response.status === 404) return {}
  if (response.status === 403 || response.status === 401) throw refused(account)
  throw Object.assign(new Error(answer.error?.message ?? t('{name} answered {status}.', { name: 'Microsoft', status: response.status })), { status: response.status, code: answer.error?.code })
}

/** The account's calendars as [{ remote, name, color, writable }]. */
export async function calendars(account: CalendarAccount): Promise<RemoteCalendar[]> {
  const found: Json[] = []
  for (let url = 'me/calendars?$top=200'; url; ) {
    const page = await graph(account, url)
    found.push(...(page.value ?? []))
    url = page['@odata.nextLink']
  }
  return found.map((c) => ({ remote: c.id, name: c.name || 'Calendar', color: c.hexColor?.match(/^#[0-9a-f]{6}$/i)?.[0] ?? null, writable: c.canEdit !== false }))
}

// Free/busy statuses that count as busy; 'free' and 'workingElsewhere' don't.
const TAKEN = new Set(['busy', 'tentative', 'oof'])
// Schedules requested per getSchedule call.
const SCHEDULES = 20

/**
 * Busy times of each of `addresses` from `from` to `to` (ISO instants) as { [address]: [{ start, end }] }; null for
 * anyone whose calendar Exchange won't show, such as people outside the organization. A personal account sees no one's.
 * Each person's working-hours zone is remembered as a hint of where they are (zones.ts).
 */
export async function busy(account: CalendarAccount, addresses: string[], from: string, to: string): Promise<Record<string, import('../api/calendar.js').Span[] | null>> {
  if (isPersonalMicrosoft(account.email)) return Object.fromEntries(addresses.map((a) => [a, null]))
  const found: Record<string, import('../api/calendar.js').Span[] | null> = {}
  for (let i = 0; i < addresses.length; i += SCHEDULES) {
    const { value = [] } = await graph(account, 'me/calendar/getSchedule', {
      method: 'POST',
      body: { schedules: addresses.slice(i, i + SCHEDULES), startTime: toGraph(from), endTime: toGraph(to) },
    })
    for (const schedule of value) {
      // The zone of their working hours (their mailbox setting) is where they likely are.
      const zone = ianaZone(schedule.workingHours?.timeZone?.name)
      if (zone && !schedule.error) learnZone(schedule.scheduleId, 'outlook', zone)
      found[schedule.scheduleId.toLowerCase()] = schedule.error
        ? null
        : (schedule.scheduleItems ?? []).filter((item: Json) => TAKEN.has(item.status)).map((item: Json) => ({ start: fromGraph(item.start), end: fromGraph(item.end) }))
    }
  }
  return Object.fromEntries(addresses.map((a) => [a, found[a.toLowerCase()] ?? null]))
}

/**
 * What changed in a calendar since its cursor ({ deltaLink, from }); a full fetch the first time, when the span has moved
 * on, or when Graph no longer knows the link (410, or a lost sync state).
 */
export async function changes(account: CalendarAccount, calendar: Synced): Promise<Changes> {
  const cursor = parse(calendar.cursor)
  if (cursor && Date.now() - cursor.from < BEHIND + AGAIN) {
    try {
      return await sync(account, cursor.deltaLink, cursor.from, false)
    } catch (error) {
      const { status, code } = (error as { status?: number, code?: string })
      if (status !== 410 && !/SyncState|resync/i.test(code ?? '')) throw error
    }
  }
  const from = Date.now() - BEHIND
  const span = new URLSearchParams({ startDateTime: new Date(from).toISOString(), endDateTime: new Date(from + BEHIND + AHEAD).toISOString() })
  return sync(account, `me/calendars/${encodeURIComponent(calendar.remote)}/calendarView/delta?${span}`, from, true)
}

const parse = (cursor: string | null): { version: 2; deltaLink: string; from: number } | null => {
  try {
    const read = JSON.parse((cursor as string))
    return read?.version === 2 && read.deltaLink ? read : null
  } catch {
    return null
  }
}

async function sync(account: CalendarAccount, start: string, from: number, everything: boolean): Promise<Changes> {
  const changed: Resource[] = []
  const removed: string[] = []
  const series: Map<string, Promise<Json>> = new Map()
  const files: Map<string, Promise<LinkedFile[]>> = new Map()
  let deltaLink: string | null = null
  for (let url: string | undefined = start; url; ) {
    const page = await graph(account, url)
    for (const event of page.value ?? []) {
      // A meeting its organizer cancelled stays in a guest's calendar (marked cancelled) until the guest removes it.
      if (event['@removed'] || event.type === 'seriesMaster') removed.push(event.id)
      else {
        const filled = await filledIn(account, event, series)
        changed.push({ href: event.id, etag: event['@odata.etag'] ?? null, ics: icsOf(account, filled, await filesOn(account, filled, files)) })
      }
    }
    url = page['@odata.nextLink']
    deltaLink = page['@odata.deltaLink'] ?? deltaLink
  }
  const cursor = deltaLink && JSON.stringify({ version: 2, deltaLink, from })
  return everything ? { cursor, all: changed } : { cursor, changed, removed }
}

// Series fields an occurrence must not inherit; it takes every other field from its series unless it has its own.
const SERIES_ONLY = new Set(['id', 'type', 'start', 'end', 'recurrence', 'seriesMasterId', 'originalStart', 'originalStartTimeZone', 'originalEndTimeZone', '@odata.etag'])

/**
 * Completes an event from the delta, which for an occurrence of a series gives only its ID, times, type and series, with
 * no title. A plain occurrence takes the rest from its series, fetched once per sync (`series`); an exception (an
 * occurrence changed on its own) is fetched itself, as its title or place may differ. If the series is gone, the event
 * is kept as received. Each gets the series' recurrence as `seriesRecurrence`.
 */
async function filledIn(account: CalendarAccount, event: Json, series: Map<string, Promise<Json>>): Promise<Json> {
  if (!event.seriesMasterId) return event
  const read = (id: string) => graph(account, `me/events/${encodeURIComponent(id)}`).catch((error) => (error.status === 404 ? null : Promise.reject(error)))
  if (!series.has(event.seriesMasterId)) series.set(event.seriesMasterId, read(event.seriesMasterId))
  const master = await series.get(event.seriesMasterId)
  const repeats = master?.recurrence && { seriesRecurrence: master.recurrence }
  if ('subject' in event) return { ...event, ...repeats }
  if (event.type === 'exception') return { ...(await read(event.id)), ...event, ...repeats }
  if (!master) return event
  return { ...Object.fromEntries(Object.entries(master).filter(([key]) => !SERIES_ONLY.has(key))), ...event, ...repeats }
}

// --- Files
//
// Outlook links an event to OneDrive or SharePoint files as reference attachments; only Graph's beta API returns and
// accepts their addresses.

const beta = (account: CalendarAccount, path: string) => `${GRAPH.replace(/\/v1\.0$/, '')}/beta/${pathFor(account, path)}`
const attachmentsOf = (account: CalendarAccount, id: string) => beta(account, `me/events/${encodeURIComponent(id)}/attachments`)

/** The files event `id` links to as [{ id, name, url, type }]; files embedded in the event, as in mail, are not included. */
async function linkedFiles(account: CalendarAccount, id: string): Promise<LinkedFile[]> {
  const { value = [] }: { value?: Json[] } = await graph(account, `${attachmentsOf(account, id)}?$select=id,name`)
  const linked = value.filter((a) => a['@odata.type'] === '#microsoft.graph.referenceAttachment')
  const read: Json[] = await Promise.all(linked.map((a) => graph(account, `${attachmentsOf(account, id)}/${encodeURIComponent(a.id)}`)))
  return read.filter((a) => a.sourceUrl).map((a) => ({ id: a.id, name: a.name, url: a.sourceUrl, type: a.contentType ?? null }))
}

/**
 * The files an event links to, requested once per sync per event (cached in `asked`); a plain occurrence's are its
 * series'. Returns none when Graph refuses, so one event can't block the rest of the calendar.
 */
function filesOn(account: CalendarAccount, event: Json, asked: Map<string, Promise<LinkedFile[]>>): LinkedFile[] | Promise<LinkedFile[]> {
  if (!event.hasAttachments) return []
  const id = event.type === 'occurrence' && event.seriesMasterId ? event.seriesMasterId : event.id
  if (!asked.has(id)) asked.set(id, linkedFiles(account, id).catch((error) => (error.status ? [] : Promise.reject(error))))
  return (asked.get(id) as Promise<LinkedFile[]>)
}

/** Graph's providerType for the service hosting a linked file. */
const providerOf = (url: string) => {
  const host = new URL(url).hostname
  return host.endsWith('.sharepoint.com') ? 'oneDriveBusiness' : host === '1drv.ms' || host.endsWith('onedrive.live.com') ? 'oneDriveConsumer' : 'other'
}

/** Makes event `id` link to exactly `files` ({ name, url }): removes other links and adds missing ones. */
async function linkFiles(account: CalendarAccount, id: string, files: EventFile[]) {
  const had = await linkedFiles(account, id)
  for (const old of had.filter((h) => !files.some((f) => f.url === h.url))) await graph(account, `${attachmentsOf(account, id)}/${encodeURIComponent(old.id)}`, { method: 'DELETE' })
  for (const file of files.filter((f) => !had.some((h) => h.url === f.url))) {
    const body = { '@odata.type': '#microsoft.graph.referenceAttachment', name: file.name, sourceUrl: file.url, providerType: providerOf(file.url), permission: 'view', isFolder: false }
    await graph(account, attachmentsOf(account, id), { method: 'POST', body })
  }
}

const PARTSTAT: Record<string, string> = { accepted: 'ACCEPTED', tentativelyAccepted: 'TENTATIVE', declined: 'DECLINED', organizer: 'ACCEPTED' }

/** A Graph UTC time ({ dateTime: "2026-10-22T08:00:00.0000000" }, as requested) as an ISO instant. */
const fromGraph = (time: { dateTime: string }) => new Date(`${time.dateTime.replace(/\.\d+$/, '')}Z`).toISOString()
/** An ISO instant or ms as a Graph UTC time. */
const toGraph = (at: string | number) => ({ dateTime: new Date(at).toISOString().replace(/Z$/, ''), timeZone: 'UTC' })

/** A Graph UTC time as an iCalendar value: a UTC instant, or a date for all-day events. */
function valueOf(time: Json, allDay: boolean) {
  if (!time?.dateTime) return null
  const at = fromGraph(time)
  if (allDay) return { params: ';VALUE=DATE', value: at.slice(0, 10).replace(/-/g, '') }
  return { params: '', value: stamp(new Date(at)) }
}


/** A Graph occurrence as a VCALENDAR with one VEVENT; an occurrence of a series gets a RECURRENCE-ID with the time its series would start it. */
function icsOf(account: CalendarAccount, event: Json, files: EventFile[] = []) {
  const start = valueOf(event.start, event.isAllDay)
  const end = valueOf(event.end, event.isAllDay)
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Dispatch//Microsoft Graph//EN', 'BEGIN:VEVENT', `UID:${event.iCalUId ?? event.id}`, `DTSTAMP:${stamp(new Date(event.lastModifiedDateTime ?? Date.now()))}`]
  const zoned = (name: string, time: Json, zone: string) => zonedLine(name, fromGraph(time), { zone: ianaZone(zone) })
  if (start) lines.push(event.isAllDay ? `DTSTART${start.params}:${start.value}` : zoned('DTSTART', event.start, event.originalStartTimeZone))
  if (end) lines.push(event.isAllDay ? `DTEND${end.params}:${end.value}` : zoned('DTEND', event.end, event.originalEndTimeZone))
  if (event.type === 'occurrence' || event.type === 'exception') {
    const original = event.originalStart ? { params: event.isAllDay ? ';VALUE=DATE' : '', value: event.isAllDay ? event.originalStart.slice(0, 10).replace(/-/g, '') : stamp(new Date(event.originalStart)) } : start
    if (original) lines.push(`RECURRENCE-ID${original.params}:${original.value}`)
  }
  if (event.subject) lines.push(`SUMMARY:${escapeText(event.subject)}`)
  const where = event.location?.displayName || (event.locations ?? []).map((l: Json) => l.displayName).filter(Boolean).join('; ')
  if (where) lines.push(`LOCATION:${escapeText(where)}`)
  const notes = notesOf(event)
  if (notes) lines.push(`DESCRIPTION:${escapeText(notes)}`)
  if (event.showAs === 'free') lines.push('TRANSP:TRANSPARENT')
  if (event.isCancelled) lines.push('STATUS:CANCELLED')
  if (event.organizer?.emailAddress?.address) lines.push(`ORGANIZER${cn(event.organizer.emailAddress.name)}:mailto:${event.organizer.emailAddress.address}`)
  const accountAddress = account.email.toLowerCase()
  const ownAddresses = addressesOf(account)
  for (const a of event.attendees ?? []) {
    const address = a.emailAddress?.address
    if (!address || ownAddresses.includes(address.toLowerCase())) continue
    lines.push(`ATTENDEE;PARTSTAT=${PARTSTAT[a.status?.response] ?? 'NEEDS-ACTION'}${cn(a.emailAddress.name)}:mailto:${address}`)
  }
  // The account's own answer comes from `responseStatus` and is written as an ATTENDEE line for the account.
  if (event.responseStatus?.response && event.responseStatus.response !== 'none' && !event.isOrganizer) {
    lines.push(`ATTENDEE;PARTSTAT=${PARTSTAT[event.responseStatus.response] ?? 'NEEDS-ACTION'}:mailto:${accountAddress}`)
  }
  const meeting = event.onlineMeeting?.joinUrl ?? event.onlineMeetingUrl
  if (meeting) lines.push(`URL:${meeting}`)
  for (const file of files) lines.push(attachLine(file))
  // An occurrence names its series (to change all occurrences) and carries its reminder setting.
  if (event.seriesMasterId) lines.push(`${SERIES}:${event.seriesMasterId}`)
  if (event.type === 'exception') lines.push(`${APART}:TRUE`)
  const rule = event.seriesRecurrence && ruleFrom(event.seriesRecurrence)
  if (rule) lines.push(`${RULE}:${rule}`)
  if (event.isReminderOn === false) lines.push(`${NO_ALARM}:TRUE`)
  else if (Number.isFinite(event.reminderMinutesBeforeStart)) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Reminder', `TRIGGER:-PT${event.reminderMinutesBeforeStart}M`, 'END:VALARM')
  lines.push('END:VEVENT', 'END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}

/**
 * The event's full notes as text: its body (text as requested, else HTML converted). bodyPreview is not used when a body
 * exists, since it holds only the first 255 characters and sending it back as the notes would lose the rest and a
 * meeting's join link.
 */
function notesOf(event: Json): string {
  const { content, contentType } = event.body ?? {}
  if (!content) return event.bodyPreview ?? ''
  return (contentType?.toLowerCase() === 'html' ? htmlToText(content) : content).replace(/\r\n?/g, '\n').trim()
}

// --- Repeating

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
const INDEXES: Record<string, string> = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth', '-1': 'last' }
const dateOf = (digits: string) => `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay()

/**
 * An RRULE (see events.ts) as a Graph recurrence for a series whose first occurrence is on `startDate` (YYYY-MM-DD) in
 * `zone`: a pattern plus a range that ends on a date, after a count, or never.
 */
export function recurrenceOf(rule: string, startDate: string, zone: string | null | undefined): Json {
  const parts = ruleParts(rule)
  const interval = Number(parts.INTERVAL ?? 1)
  const byDay = ((parts.BYDAY ?? '').split(',').map((d) => d.match(/^([+-]?\d)?(SU|MO|TU|WE|TH|FR|SA)$/)).filter(Boolean) as RegExpMatchArray[])
  const daysOfWeek = byDay.length ? byDay.map(([, , d]) => WEEKDAYS[CODES.indexOf(d)]) : [WEEKDAYS[weekdayOf(startDate)]]
  // Graph has no day number for the last day of the month; it is the "last" of any weekday.
  const lastDay = !byDay.length && parts.BYMONTHDAY === '-1'
  const index = lastDay ? 'last' : INDEXES[byDay[0]?.[1] ?? parts.BYSETPOS ?? '']
  if (lastDay) daysOfWeek.splice(0, daysOfWeek.length, ...WEEKDAYS)
  const dayOfMonth = Number(parts.BYMONTHDAY ?? startDate.slice(8, 10))
  const month = Number(parts.BYMONTH ?? startDate.slice(5, 7))
  const pattern = {
    DAILY: byDay.length ? { type: 'weekly', interval, daysOfWeek } : { type: 'daily', interval },
    WEEKLY: { type: 'weekly', interval, daysOfWeek, firstDayOfWeek: WEEKDAYS[Math.max(0, CODES.indexOf(parts.WKST ?? 'MO'))] },
    MONTHLY: index && (byDay.length || lastDay) ? { type: 'relativeMonthly', interval, daysOfWeek, index } : { type: 'absoluteMonthly', interval, dayOfMonth },
    YEARLY: index && (byDay.length || lastDay) ? { type: 'relativeYearly', interval, daysOfWeek, index, month } : { type: 'absoluteYearly', interval, dayOfMonth, month },
  }[parts.FREQ]
  const timeZone = knownZone(zone) ? { recurrenceTimeZone: zone } : {}
  if (parts.COUNT) return { pattern, range: { type: 'numbered', startDate, numberOfOccurrences: Number(parts.COUNT), ...timeZone } }
  if (!parts.UNTIL) return { pattern, range: { type: 'noEnd', startDate, ...timeZone } }
  const utc = parts.UNTIL.endsWith('Z') && Date.parse(`${dateOf(parts.UNTIL)}T${parts.UNTIL.slice(9, 11)}:${parts.UNTIL.slice(11, 13)}:${parts.UNTIL.slice(13, 15)}Z`)
  return { pattern, range: { type: 'endDate', startDate, endDate: dateOf((utc && knownZone(zone) && wallIn(utc, (zone as string))) || parts.UNTIL), ...timeZone } }
}

/** A Graph recurrence as an RRULE (see events.ts), omitting parts the first day already implies; null when there is none. */
export function ruleFrom({ pattern, range }: Json = ({} as Json)): string | null {
  if (!pattern) return null
  const start = range?.startDate
  const days: string[] = (pattern.daysOfWeek ?? []).map((d: string) => CODES[WEEKDAYS.indexOf(d)]).filter(Boolean)
  const nth = ({ first: 1, second: 2, third: 3, fourth: 4, last: -1 } as Record<string, number>)[pattern.index] ?? 1
  const onStart = days.length === 1 && start && CODES[weekdayOf(start)] === days[0]
  const relative = days.length > 1 ? [`BYDAY=${days.join(',')}`, `BYSETPOS=${nth}`] : [`BYDAY=${nth}${days[0]}`]
  const day = start && Number(start.slice(8, 10)) === pattern.dayOfMonth ? [] : [`BYMONTHDAY=${pattern.dayOfMonth}`]
  const month = start && Number(start.slice(5, 7)) === pattern.month ? [] : [`BYMONTH=${pattern.month}`]
  const parts = ({
    daily: ['FREQ=DAILY'],
    weekly: ['FREQ=WEEKLY', ...(onStart ? [] : [`BYDAY=${days.join(',')}`])],
    absoluteMonthly: ['FREQ=MONTHLY', ...day],
    relativeMonthly: ['FREQ=MONTHLY', ...relative],
    absoluteYearly: ['FREQ=YEARLY', ...month, ...day],
    relativeYearly: ['FREQ=YEARLY', `BYMONTH=${pattern.month}`, ...relative],
  } as Record<string, string[]>)[pattern.type]
  if (!parts) return null
  if (pattern.interval > 1) parts.splice(1, 0, `INTERVAL=${pattern.interval}`)
  // The first day of the week matters only for deciding which weeks count, as with every other week.
  const weekStart = CODES[WEEKDAYS.indexOf(String(pattern.firstDayOfWeek ?? '').toLowerCase())]
  if (pattern.type === 'weekly' && pattern.interval > 1 && weekStart) parts.push(`WKST=${weekStart}`)
  if (range?.type === 'numbered') parts.push(`COUNT=${range.numberOfOccurrences}`)
  if (range?.type === 'endDate' && range.endDate) parts.push(`UNTIL=${range.endDate.replace(/-/g, '')}`)
  return parts.join(';')
}

/** A pattern for a series moved from day `from` to day `to` (YYYY-MM-DD): the days it picks move with it (see movedPattern). */
const shiftPattern = (pattern: Json, from: string, to: string) => movedPattern(pattern, Date.parse(from), Date.parse(to))

const dayBefore = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) - DAY).toISOString().slice(0, 10)

/** An instant's YYYYMMDDTHHMMSS wall time in a zone known to the runtime (see knownZone). */
const wallOf = (at: number, zone: string) => (wallIn(at, zone) as string)

/** The day (YYYY-MM-DD) an occurrence of a series would start on, from its key (see recur.ts), in the series' zone. */
const dayOfKey = (key: string, zone: string | null | undefined) => (key.length === 10 ? key : dateOf(wallOf(Date.parse(key), knownZone(zone) ? (zone as string) : here())))

/** How many occurrences a series has before occurrence `key`, counted as a numbered range counts them. */
async function countBefore(account: CalendarAccount, series: string, startDate: string, key: string) {
  const before = key.length === 10 ? `${key}T00:00:00Z` : key
  const span = new URLSearchParams({ startDateTime: `${dayBefore(startDate)}T00:00:00Z`, endDateTime: before, $select: 'id,originalStart' })
  let count = 0
  for (let url: string | undefined = `me/events/${encodeURIComponent(series)}/instances?${span}`; url; ) {
    const page = await graph(account, url)
    count += (page.value ?? []).filter((o: Json) => !o.originalStart || Date.parse(o.originalStart) < Date.parse(before)).length
    url = page['@odata.nextLink']
  }
  return count
}

/** The fields of a series that a continuing series inherits: its content, but not Graph-assigned ones like id. */
function carried(master: Json): Json {
  const kept = ['subject', 'body', 'location', 'locations', 'showAs', 'sensitivity', 'importance', 'categories', 'isReminderOn', 'reminderMinutesBeforeStart', 'isOnlineMeeting', 'onlineMeetingProvider', 'responseRequested']
  const body = Object.fromEntries(kept.filter((k) => master[k] !== undefined && master[k] !== null).map((k) => [k, master[k]]))
  if (master.attendees) body.attendees = master.attendees.map(({ emailAddress, type }: Json) => ({ emailAddress, type }))
  return body
}

// --- Writing

const here = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** A draft's time in Graph's form: a wall time with its zone, or local midnight for all-day events. */
function timeOf(at: string, allDay: boolean | undefined, zone?: string | null): { dateTime: string; timeZone: string } {
  if (allDay) return { dateTime: `${at.slice(0, 10)}T00:00:00`, timeZone: here() }
  const wall = zone && wallIn(Date.parse(at), zone)
  if (!wall) return toGraph(at)
  return { dateTime: wall.replace(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/, '$1-$2-$3T$4:$5:$6'), timeZone: (zone as string) }
}

/** The Graph event fields for the parts a draft (see events.ts) specifies. */
function bodyOf(draft: Draft, account: CalendarAccount) {
  const body: Json = {}
  if (typeof draft.summary === 'string') body.subject = draft.summary.trim()
  if (typeof draft.location === 'string') body.location = { displayName: draft.location.trim() }
  if (typeof draft.description === 'string') body.body = { contentType: 'text', content: draft.description.trim() }
  if (draft.start) {
    body.isAllDay = Boolean(draft.allDay)
    body.start = timeOf(draft.start, draft.allDay, draft.timeZone)
    body.end = timeOf(draft.end && draft.end > draft.start ? draft.end : draft.start, draft.allDay, draft.endTimeZone ?? draft.timeZone)
  }
  if (Array.isArray(draft.guests)) {
    body.attendees = draft.guests
      .filter((g) => g.address && g.address.toLowerCase() !== account.email.toLowerCase())
      .map((g) => ({ emailAddress: { address: g.address, ...(g.name && { name: g.name }) }, type: 'required' }))
  }
  // Microsoft stores a single reminder before the start: the one nearest it.
  if (Array.isArray(draft.reminders)) {
    const nearest = draft.reminders.filter((m) => m >= 0).sort((a, b) => a - b)[0]
    Object.assign(body, nearest === undefined ? { isReminderOn: false } : { isReminderOn: true, reminderMinutesBeforeStart: nearest })
  }
  if (draft.meeting) body.isOnlineMeeting = true
  // A series starts on the date of its first occurrence in the zone its times are given in.
  if (draft.repeat && body.start) body.recurrence = recurrenceOf(draft.repeat, body.start.dateTime.slice(0, 10), body.start.timeZone)
  else if (draft.repeat === null) body.recurrence = null
  return body
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const ICAL_DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
const icalDay = (d: string | undefined) => ICAL_DAYS[DAYS.indexOf((d?.toLowerCase() as string))]
const INDEX: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, last: -1 }
const FREQS: Record<string, string> = { daily: 'DAILY', weekly: 'WEEKLY', absoluteMonthly: 'MONTHLY', relativeMonthly: 'MONTHLY', absoluteYearly: 'YEARLY', relativeYearly: 'YEARLY' }

/**
 * Moves a Graph recurrence pattern for a series whose first occurrence shifts from day `from` to day `to` (UTC
 * midnights): its weekdays, day of month, week of month and month shift with it, as an RRULE's do (see movedRule).
 */
function movedPattern(pattern: Json, from: number, to: number): Json {
  const relative = /^relative/.test(pattern.type)
  const byDay = (pattern.daysOfWeek ?? []).filter(icalDay).map((d: string) => `${relative ? (INDEX[pattern.index] ?? 1) : ''}${icalDay(d)}`)
  const rule = [
    `FREQ=${FREQS[pattern.type] ?? 'DAILY'}`,
    `INTERVAL=${pattern.interval || 1}`,
    ...(pattern.type !== 'daily' && byDay.length ? [`BYDAY=${byDay.join(',')}`] : []),
    ...(/^absolute/.test(pattern.type) && pattern.dayOfMonth ? [`BYMONTHDAY=${pattern.dayOfMonth}`] : []),
    ...(/Yearly$/.test(pattern.type) && pattern.month ? [`BYMONTH=${pattern.month}`] : []),
    ...(icalDay(pattern.firstDayOfWeek) ? [`WKST=${icalDay(pattern.firstDayOfWeek)}`] : []),
  ].join(';')
  const moved = parseRule(movedRule(rule, from, to))
  const result = { ...pattern }
  if (pattern.daysOfWeek && pattern.type !== 'daily') result.daysOfWeek = moved.byDay.map((b) => DAYS[b.weekday])
  if (relative && moved.byDay[0]?.nth) result.index = Object.keys(INDEX).find((k) => INDEX[k] === moved.byDay[0].nth) ?? 'last'
  if (/^absolute/.test(pattern.type) && pattern.dayOfMonth) result.dayOfMonth = moved.byMonthDay[0]
  if (/Yearly$/.test(pattern.type) && pattern.month) result.month = moved.byMonth[0] + 1
  if (pattern.firstDayOfWeek) result.firstDayOfWeek = DAYS[moved.wkst]
  return result
}

/** Whether the stored occurrence `ics` was changed separately from its series (e.g. moved); Exchange answers it on its own. */
export function apart(ics: string) {
  const event = calendarOf(ics)?.events[0]
  return Boolean(event && text(event, APART))
}

/** The ID of the series the stored occurrence `ics` belongs to, or its own href if it isn't part of one. */
function seriesOf({ href, ics }: Pick<Target, 'href' | 'ics'>) {
  const event = ics && calendarOf(ics)?.events[0]
  return (event && text(event, SERIES)) || href
}

/** Creates an event from a draft; Graph invites the guests itself. */
export async function create(account: CalendarAccount, calendar: Calendar, draft: Draft): Promise<{ href: string }> {
  const made = await graph(account, `me/calendars/${encodeURIComponent(calendar.remote)}/events`, { method: 'POST', body: bodyOf(draft, account) })
  // Don't fail (and retry) after the event exists, or it would be created twice; files can still be added in Outlook.
  if (draft.files?.length) await linkFiles(account, made.id, draft.files).catch((error) => log.warn('mscal: could not link files to an event made', { error: error.message }))
  return { href: made.id }
}

/** The YYYY-MM-DD day of an instant (or of a date, unchanged) in `zone`. */
const dayIn = (at: string, zone: string | undefined) => (at.length === 10 ? at : dateOf(wallOf(Date.parse(at), knownZone(zone) ? (zone as string) : here())))

const VOID = new Set(['br', 'hr', 'img', 'meta', 'link', 'input', 'col', 'wbr', 'area', 'base', 'source'])

/**
 * The HTML block Teams adds to an online meeting's notes for joining it. Outlook must get it back unchanged or the
 * meeting stops working. It runs from the outermost element that starts at its separator line or join link, to the end.
 * Null when there is none.
 */
function meetingBlock(html: string) {
  const body = html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html
  const joinAt = Math.min(...([/_{10,}/.exec(body)?.index, body.search(/meetup-join/i)].filter((i) => i != null && i >= 0) as number[]))
  if (!Number.isFinite(joinAt)) return null
  // The elements enclosing it, outermost first; those with no readable text before it are part of the block.
  const open: number[] = []
  for (const tag of body.matchAll(/<(\/?)([a-z][\w:-]*)[^>]*>/gi)) {
    if (tag.index > joinAt) break
    if (tag[1]) open.pop()
    else if (tag.index + tag[0].length > joinAt || !(VOID.has(tag[2].toLowerCase()) || tag[0].endsWith('/>'))) open.push(tag.index)
  }
  const start = open.find((i) => !htmlToText(body.slice(i, joinAt).replace(/<[^>]*$/, '')).trim())
  return start === undefined ? null : body.slice(start)
}

/**
 * New notes for online meeting `id` as HTML that keeps its join block (see meetingBlock). When `notes` end with the
 * block's text as it was shown (`was`), that text is removed first. Null when the event has no block.
 */
async function meetingNotes(account: CalendarAccount, id: string, notes: string, was: string) {
  const event = await graph(account, `me/events/${encodeURIComponent(id)}?$select=body,isOnlineMeeting`, { html: true })
  const block = event.isOnlineMeeting && event.body?.contentType?.toLowerCase() === 'html' && meetingBlock(event.body.content ?? '')
  if (!block) return null
  const shown = was?.match(/^_{10,}[\s\S]*/m)?.[0].trim()
  const userNotes = shown && notes.endsWith(shown) ? notes.slice(0, -shown.length).trim() : notes
  const userHtml = userNotes ? `<div>${escapeHtml(userNotes).replace(/\n/g, '<br>')}</div>` : ''
  return { contentType: 'html', content: `<html><body>${userHtml}${block}</body></html>` }
}

/**
 * Changes an occurrence (its own resource here). With `which` 'all', changes its series and moves it by the same shift
 * as this occurrence from `was` ({ start, end }); with 'following', this and later occurrences (see `following`).
 */
export async function update(account: CalendarAccount, calendar: Calendar, resource: Target, draft: Draft, { which = 'all' }: { which?: import('../api/calendar.js').Which } = {}): Promise<{ made: { href: string } } | undefined> {
  const { href, was, repeats } = resource
  if (repeats && which === 'following') {
    const made = await following(account, calendar, resource, draft)
    if (made) return { made }
  }
  const body = bodyOf(draft, account)
  // Unchanged notes are left as Outlook has them (HTML with a meeting's join block) instead of being overwritten with their text.
  const event = resource.ics && calendarOf(resource.ics)?.events[0]
  if (body.body && event && body.body.content === text(event, 'DESCRIPTION')) delete body.body
  // Changed notes of an online meeting keep the join block.
  const target = !repeats || which === 'one' ? href : seriesOf(resource)
  if (body.body) body.body = (await meetingNotes(account, target, body.body.content, event ? text(event, 'DESCRIPTION') : '')) ?? body.body
  // The recurrence belongs to the series, not to one occurrence; an event made to repeat starts repeating on its own day.
  if (repeats && which === 'one') delete body.recurrence
  if (!repeats && draft.repeat && !body.start && was) body.recurrence = recurrenceOf(draft.repeat, dayIn(was.start, draft.timeZone), draft.timeZone ?? here())
  if (Array.isArray(draft.files)) await linkFiles(account, target, draft.files)
  if (!repeats || which === 'one') return void (await graph(account, `me/events/${encodeURIComponent(href)}`, { method: 'PATCH', body }))
  const series = seriesOf(resource)
  const master = (draft.start && was) || 'repeat' in draft ? await graph(account, `me/events/${encodeURIComponent(series)}`) : null
  const range = master?.recurrence?.range
  if (draft.start && was) {
    const by = Date.parse(draft.start) - Date.parse(was.start)
    const length = Date.parse(draft.end ?? draft.start) - Date.parse(draft.start)
    const from = Date.parse(fromGraph(master.start))
    // Shift by wall-clock difference in the zone, not by elapsed hours, which differ by one across a daylight saving change.
    const zone: string | false | undefined = !draft.allDay && [draft.timeZone, range?.recurrenceTimeZone, master.originalStartTimeZone].find(knownZone)
    const wall = zone ? wallMs(wallOf(Date.parse(draft.start), zone)) - wallMs(wallOf(Date.parse(was.start), zone)) : by
    const begins = zone ? instantOf(wallMs(wallOf(from, zone)) + wall, zone) : from + by
    body.start = timeOf(new Date(begins).toISOString(), draft.allDay, draft.timeZone)
    body.end = timeOf(new Date(begins + length).toISOString(), draft.allDay, draft.timeZone)
    // The series starts on the date of its first occurrence's new start (in the start's zone), and the days its pattern
    // picks move by as many days.
    const startDate = body.start.dateTime.slice(0, 10)
    if (range && !draft.repeat && draft.repeat !== null) body.recurrence = { pattern: shiftPattern(master.recurrence.pattern, range.startDate, startDate), range: { ...range, startDate } }
    if (draft.repeat) body.recurrence = recurrenceOf(draft.repeat, startDate, body.start.timeZone)
  } else if (draft.repeat && range) body.recurrence = recurrenceOf(draft.repeat, range.startDate, range.recurrenceTimeZone || master.originalStartTimeZone)
  await graph(account, `me/events/${encodeURIComponent(series)}`, { method: 'PATCH', body })
}

/**
 * Changes an occurrence of a series and all later ones the way Outlook does: the series ends the day before, and a new
 * series with the same pattern continues from it, modified by `draft`. Returns the new series ({ href }), or false for
 * the series' first occurrence, where changing all occurrences is equivalent.
 */
async function following(account: CalendarAccount, calendar: Calendar, resource: Target, draft: Draft) {
  const { key, was } = resource
  const series = seriesOf(resource)
  const master = await graph(account, `me/events/${encodeURIComponent(series)}`)
  const { pattern, range } = master.recurrence ?? {}
  const zone = range?.recurrenceTimeZone || master.originalStartTimeZone
  if (!range) return false
  const from = dayOfKey(key, zone)
  if (from <= range.startDate) return false
  const left = range.type === 'numbered' ? range.numberOfOccurrences - (await countBefore(account, series, range.startDate, key)) : null
  const allDay = draft.allDay ?? was.start.length === 10
  const body: Json = { ...carried(master), ...bodyOf(draft, account), isAllDay: allDay }
  const given = knownZone(draft.timeZone) ? draft.timeZone : knownZone(zone) ? zone : here()
  body.start = timeOf(draft.start ?? was.start, allDay, given)
  body.end = timeOf(draft.end ?? was.end, allDay, given)
  const startDate = body.start.dateTime.slice(0, 10)
  if (draft.repeat) body.recurrence = recurrenceOf(draft.repeat, startDate, body.start.timeZone)
  else if (draft.repeat !== null) body.recurrence = { pattern: shiftPattern(pattern, from, startDate), range: { ...range, startDate, ...(left != null && { numberOfOccurrences: Math.max(1, left) }) } }
  else delete body.recurrence
  // Create the new series before ending the old one, and delete it if that fails, so a failure never loses an occurrence.
  const made = await graph(account, `me/calendars/${encodeURIComponent(calendar.remote)}/events`, { method: 'POST', body })
  try {
    const files = draft.files ?? (master.hasAttachments ? await linkedFiles(account, series) : [])
    if (files.length) await linkFiles(account, made.id, files)
    await graph(account, `me/events/${encodeURIComponent(series)}`, { method: 'PATCH', body: { recurrence: { pattern, range: { ...range, type: 'endDate', endDate: dayBefore(from) } } } })
  } catch (error) {
    if (made?.id) await graph(account, `me/events/${encodeURIComponent(made.id)}`, { method: 'DELETE' }).catch(() => {})
    throw error
  }
  return { href: made.id }
}

/** Deletes an occurrence or its series, or with `which` 'following' this and later occurrences; Graph notifies the guests. */
export async function remove(account: CalendarAccount, calendar: Calendar, resource: Target, { which = 'all' }: { which?: import('../api/calendar.js').Which } = {}): Promise<void> {
  if (resource.repeats && which === 'following') {
    const series = seriesOf(resource)
    const { recurrence } = await graph(account, `me/events/${encodeURIComponent(series)}`)
    const from = recurrence?.range && dayOfKey(resource.key, recurrence.range.recurrenceTimeZone)
    if (from && from > recurrence.range.startDate) {
      const range = { ...recurrence.range, type: 'endDate', endDate: dayBefore(from) }
      return void (await graph(account, `me/events/${encodeURIComponent(series)}`, { method: 'PATCH', body: { recurrence: { ...recurrence, range } } }))
    }
  }
  const id = resource.repeats && which !== 'one' ? seriesOf(resource) : resource.href
  await graph(account, `me/events/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

/**
 * Answers an invitation for a whole series, or with `which` 'one' for this occurrence only, which Exchange then keeps
 * separate from the series (see `apart`). Notifies the organizer if they requested responses and `tell` is set. A
 * `proposal` of another time ({ start, end, comment }) is stored by Exchange with the meeting for the organizer, for
 * this occurrence only; it goes along with a Maybe or a No, as in Outlook.
 */
export async function respond(account: CalendarAccount, calendar: Calendar, resource: Target, answer: import('../api/calendar.js').Rsvp, { tell = true, proposal = null, which = 'all' }: { tell?: boolean; proposal?: { start: string; end: string; comment?: string } | null; which?: import('../api/calendar.js').Answering } = {}): Promise<void> {
  if (proposal) {
    const event = `me/events/${encodeURIComponent(resource.href)}`
    const proposedNewTime = { start: timeOf(proposal.start, false), end: timeOf(proposal.end, false) }
    const body = { sendResponse: true, proposedNewTime, ...(proposal.comment && { comment: proposal.comment }) }
    return void (await graph(account, `${event}/${answer === 'declined' ? 'decline' : 'tentativelyAccept'}`, { method: 'POST', body }))
  }
  const action = { accepted: 'accept', tentative: 'tentativelyAccept', declined: 'decline' }[answer]
  const event = `me/events/${encodeURIComponent(which === 'one' ? resource.href : seriesOf(resource))}`
  const { responseRequested } = tell ? await graph(account, event) : { responseRequested: false }
  await graph(account, `${event}/${action}`, { method: 'POST', body: { sendResponse: responseRequested !== false } })
}
