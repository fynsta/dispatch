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
 * The calendars of Microsoft accounts, through Microsoft Graph with a token for CALENDAR_SCOPE of their own, so that the
 * sign-in organisations approve for mail asks for no more than it did. An account consents to it in a sign-in that asks
 * for it; in many organisations only an admin may, until when Microsoft refuses the token.
 *
 * Graph lists a calendar's occurrences itself, repeating events worked out, over a span of time, and its delta link then
 * says what changed in that span. calendars.js keeps iCalendar, so each occurrence is a resource of its own, named by its
 * ID in Graph, with the time its series would have it start as its RECURRENCE-ID. The span is half a year back to a year
 * and a half ahead, and moves on, all of it fetched again, once a month has passed.
 */

let GRAPH = 'https://graph.microsoft.com/v1.0'
const TIMEOUT = 30_000
const BEHIND = 183 * DAY
const AHEAD = 548 * DAY
const AGAIN = 30 * DAY
// The lines that name, in an occurrence's iCalendar, the series it is one of, and how that series repeats, as an RRULE.
export const SERIES = 'X-DISPATCH-SERIES'
export const RULE = 'X-DISPATCH-RRULE'
// The line that marks an occurrence changed apart from its series, which Exchange answers apart from it.
const APART = 'X-DISPATCH-APART'
const NO_ACCESS = phrase('Dispatch may not read this account’s calendars yet. Sign in again to allow it; at work or school, your organisation’s admin may have to approve it first.')
const NO_SHARED = phrase('Dispatch may not read shared mailboxes’ calendars yet. Signing in to the account it opens through again allows it.')
/**
 * Microsoft Graph's JSON, as it gives and takes it.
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

export type EventFile = import('../api/calendar.js').EventFile

export type LinkedFile = EventFile & { id: string }

// Whom Dispatch asks to allow a calendar: a shared mailbox's, the account it opens through, for its own permission.
const refused = (account: CalendarAccount) => (account.via ? needsAccess('microsoft', NO_SHARED, 'shared-calendars') : needsAccess('microsoft', NO_ACCESS, 'calendars'))

/** Where Graph is asked, for the tests' stand-in. */
export const useGraph = (url: string) => (GRAPH = url)

/** Whether an account's calendars come from here: a Microsoft account whose calendars are shown. */
export const of = (account: CalendarAccount | null | undefined) => account?.kind === 'microsoft' && Boolean(account.calendar?.url)

/**
 * A token for the calendars; Microsoft refuses it, with an AADSTS error, until the account or its admin has consented. A
 * shared mailbox's comes through the account it was added through, for Calendars.ReadWrite.Shared.
 */
async function token(account: CalendarAccount) {
  return accessToken(account, account.via ? SHARED_CALENDAR_SCOPE : CALENDAR_SCOPE).catch((error) => {
    throw /AADSTS\d+/.test(error.message) ? refused(account) : error
  })
}

/** Graph's path for the account: a shared mailbox's own, `users/<its address>/`, in place of the member's `me/`. */
const pathFor = (account: CalendarAccount, url: string) => (account.via && url.startsWith('me/') ? `users/${encodeURIComponent(account.email).replace('%40', '@')}/${url.slice(3)}` : url)

/**
 * Throws, for the UI to offer to sign in again, unless Microsoft gives the account a token for its calendars.
 */
export async function checkAccess(account: CalendarAccount) {
  await token(account)
  return GRAPH
}

/**
 * Graph at `url`, a path or a link it gave, in UTC, so that times come as instants, and with events' notes as plain text,
 * or with `html` as Outlook keeps them.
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

/**
 * The account's calendars: [{ remote, name, color, writable }].
 */
export async function calendars(account: CalendarAccount): Promise<RemoteCalendar[]> {
  const found: Json[] = []
  for (let url = 'me/calendars?$top=200'; url; ) {
    const page = await graph(account, url)
    found.push(...(page.value ?? []))
    url = page['@odata.nextLink']
  }
  return found.map((c) => ({ remote: c.id, name: c.name || 'Calendar', color: c.hexColor?.match(/^#[0-9a-f]{6}$/i)?.[0] ?? null, writable: c.canEdit !== false }))
}

// What Outlook counts as taking up someone's time; 'free' and 'workingElsewhere' don't.
const TAKEN = new Set(['busy', 'tentative', 'oof'])
const SCHEDULES = 20

/**
 * When each of `addresses` is busy from `from` to `to` (ISO instants): { [address]: [{ start, end }] }, or null for
 * someone whose calendar Exchange won't show, as anyone's outside the organisation. A personal account sees no one's.
 * The zone each one's working hours are in is kept, for where they are (zones.js).
 */
export async function busy(account: CalendarAccount, addresses: string[], from: string, to: string): Promise<Record<string, import('../api/calendar.js').Span[] | null>> {
  if (isPersonalMicrosoft(account.email)) return Object.fromEntries(addresses.map((a) => [a, null]))
  const found: Record<string, import('../api/calendar.js').Span[] | null> = {}
  for (let i = 0; i < addresses.length; i += SCHEDULES) {
    const { value = [] } = await graph(account, 'me/calendar/getSchedule', {
      method: 'POST',
      body: { schedules: addresses.slice(i, i + SCHEDULES), startTime: toGraph(from), endTime: toGraph(to) },
    })
    for (const s of value) {
      // The zone their working hours are in, which their mailbox is set to: where they are, as Exchange knows it.
      const zone = ianaZone(s.workingHours?.timeZone?.name)
      if (zone && !s.error) learnZone(s.scheduleId, 'outlook', zone)
      found[s.scheduleId.toLowerCase()] = s.error
        ? null
        : (s.scheduleItems ?? []).filter((item: Json) => TAKEN.has(item.status)).map((item: Json) => ({ start: fromGraph(item.start), end: fromGraph(item.end) }))
    }
  }
  return Object.fromEntries(addresses.map((a) => [a, found[a.toLowerCase()] ?? null]))
}

/**
 * What changed in a calendar since its cursor, { deltaLink, from }: all of it the first time, when the span has moved on,
 * or when Graph no longer knows the link (410, or a sync state it has lost).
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
      // A meeting its organizer called off stays in a guest's calendar, as Outlook keeps it, until they remove it.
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

// What an occurrence takes from its series: all of it but what is the series' alone, and what the occurrence has itself.
const SERIES_ONLY = new Set(['id', 'type', 'start', 'end', 'recurrence', 'seriesMasterId', 'originalStart', 'originalStartTimeZone', 'originalEndTimeZone', '@odata.etag'])

/**
 * An event as the delta gives it, with what it leaves out of an occurrence of a series: no more than its ID, times, type
 * and series, without a title. A plain occurrence takes the rest from its series, fetched once a sync (`series`); one
 * changed alone, an exception, is fetched itself, as its title or place may be its own. A series gone since keeps it as it
 * came. Each takes how its series repeats, as `seriesRecurrence`.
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
// Outlook links an event to files on OneDrive or SharePoint as reference attachments, whose address only Graph's beta
// gives, and takes.

const beta = (account: CalendarAccount, path: string) => `${GRAPH.replace(/\/v1\.0$/, '')}/beta/${pathFor(account, path)}`
const attachmentsOf = (account: CalendarAccount, id: string) => beta(account, `me/events/${encodeURIComponent(id)}/attachments`)

/**
 * The files an event `id` links to: [{ id, name, url, type }]. Files held in it, as mail holds them, are not among them.
 */
async function linkedFiles(account: CalendarAccount, id: string): Promise<LinkedFile[]> {
  const { value = [] }: { value?: Json[] } = await graph(account, `${attachmentsOf(account, id)}?$select=id,name`)
  const linked = value.filter((a) => a['@odata.type'] === '#microsoft.graph.referenceAttachment')
  const read: Json[] = await Promise.all(linked.map((a) => graph(account, `${attachmentsOf(account, id)}/${encodeURIComponent(a.id)}`)))
  return read.filter((a) => a.sourceUrl).map((a) => ({ id: a.id, name: a.name, url: a.sourceUrl, type: a.contentType ?? null }))
}

/**
 * The files an event links to, asked once a sync for each event (`asked`): a plain occurrence's are its series'. None
 * where Graph won't say, which needn't keep the rest of the calendar from coming.
 */
function filesOn(account: CalendarAccount, event: Json, asked: Map<string, Promise<LinkedFile[]>>): LinkedFile[] | Promise<LinkedFile[]> {
  if (!event.hasAttachments) return []
  const id = event.type === 'occurrence' && event.seriesMasterId ? event.seriesMasterId : event.id
  if (!asked.has(id)) asked.set(id, linkedFiles(account, id).catch((error) => (error.status ? [] : Promise.reject(error))))
  return (asked.get(id) as Promise<LinkedFile[]>)
}

/** What a link's file is kept on, as Graph names it. */
const providerOf = (url: string) => {
  const host = new URL(url).hostname
  return host.endsWith('.sharepoint.com') ? 'oneDriveBusiness' : host === '1drv.ms' || host.endsWith('onedrive.live.com') ? 'oneDriveConsumer' : 'other'
}

/**
 * Has the event `id` link to `files` ({ name, url }) and no others.
 */
async function linkFiles(account: CalendarAccount, id: string, files: EventFile[]) {
  const had = await linkedFiles(account, id)
  for (const old of had.filter((h) => !files.some((f) => f.url === h.url))) await graph(account, `${attachmentsOf(account, id)}/${encodeURIComponent(old.id)}`, { method: 'DELETE' })
  for (const file of files.filter((f) => !had.some((h) => h.url === f.url))) {
    const body = { '@odata.type': '#microsoft.graph.referenceAttachment', name: file.name, sourceUrl: file.url, providerType: providerOf(file.url), permission: 'view', isFolder: false }
    await graph(account, attachmentsOf(account, id), { method: 'POST', body })
  }
}

const PARTSTAT: Record<string, string> = { accepted: 'ACCEPTED', tentativelyAccepted: 'TENTATIVE', declined: 'DECLINED', organizer: 'ACCEPTED' }

/** A time as Graph gives it in UTC, asked for so ({ dateTime: "2026-10-22T08:00:00.0000000" }), as an ISO instant. */
const fromGraph = (time: { dateTime: string }) => new Date(`${time.dateTime.replace(/\.\d+$/, '')}Z`).toISOString()
/** An instant (ISO) as Graph takes one in UTC. */
const toGraph = (at: string | number) => ({ dateTime: new Date(at).toISOString().replace(/Z$/, ''), timeZone: 'UTC' })

/**
 * A time as Graph gives it in UTC, as an iCalendar value: an instant, or a day alone.
 */
function valueOf(time: Json, allDay: boolean) {
  if (!time?.dateTime) return null
  const at = fromGraph(time)
  if (allDay) return { params: ';VALUE=DATE', value: at.slice(0, 10).replace(/-/g, '') }
  return { params: '', value: stamp(new Date(at)) }
}


/**
 * An occurrence from Graph as a calendar of one VEVENT; one of a series names, as its RECURRENCE-ID, when it would have started.
 */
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
  const me = account.email.toLowerCase()
  const mine = addressesOf(account)
  for (const a of event.attendees ?? []) {
    const address = a.emailAddress?.address
    if (!address || mine.includes(address.toLowerCase())) continue
    lines.push(`ATTENDEE;PARTSTAT=${PARTSTAT[a.status?.response] ?? 'NEEDS-ACTION'}${cn(a.emailAddress.name)}:mailto:${address}`)
  }
  // How the account answered is Graph's own, as its attendee line says it for others.
  if (event.responseStatus?.response && event.responseStatus.response !== 'none' && !event.isOrganizer) {
    lines.push(`ATTENDEE;PARTSTAT=${PARTSTAT[event.responseStatus.response] ?? 'NEEDS-ACTION'}:mailto:${me}`)
  }
  const meeting = event.onlineMeeting?.joinUrl ?? event.onlineMeetingUrl
  if (meeting) lines.push(`URL:${meeting}`)
  for (const file of files) lines.push(attachLine(file))
  // An occurrence names its series, which changes all of them; and whether, and when, it reminds.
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
 * An event's notes, all of them, as text: its body, which Graph gives as text when asked to, or else as HTML. Its
 * bodyPreview has only the first 255 characters, which sent back as the notes would lose the rest, and a meeting's join link.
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
 * A rule (see events.js) as Graph's recurrence, for a series whose first occurrence is on `startDate` (YYYY-MM-DD) on the
 * clock in `zone`: its pattern and its range, which ends on a day, after a number of times, or never.
 */
export function recurrenceOf(rule: string, startDate: string, zone: string | null | undefined): Json {
  const parts = ruleParts(rule)
  const interval = Number(parts.INTERVAL ?? 1)
  const byDay = ((parts.BYDAY ?? '').split(',').map((d) => d.match(/^([+-]?\d)?(SU|MO|TU|WE|TH|FR|SA)$/)).filter(Boolean) as RegExpMatchArray[])
  const daysOfWeek = byDay.length ? byDay.map(([, , d]) => WEEKDAYS[CODES.indexOf(d)]) : [WEEKDAYS[weekdayOf(startDate)]]
  // The last day of the month, which Graph has no day number for, is the last of any day of the week.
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

/**
 * Graph's recurrence as a rule (see events.js), without what its first day says already; null for none.
 */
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
  // The first day of the week only tells which weeks count, as every other week does.
  const first = CODES[WEEKDAYS.indexOf(String(pattern.firstDayOfWeek ?? '').toLowerCase())]
  if (pattern.type === 'weekly' && pattern.interval > 1 && first) parts.push(`WKST=${first}`)
  if (range?.type === 'numbered') parts.push(`COUNT=${range.numberOfOccurrences}`)
  if (range?.type === 'endDate' && range.endDate) parts.push(`UNTIL=${range.endDate.replace(/-/g, '')}`)
  return parts.join(';')
}

/** A pattern for a series moved from the day `from` to `to`: the days it picks move by as many days (movedPattern). */
const moved = (pattern: Json, from: string, to: string) => movedPattern(pattern, Date.parse(from), Date.parse(to))

const dayBefore = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) - DAY).toISOString().slice(0, 10)

/** When an instant is, as a wall time (YYYYMMDDTHHMMSS), in a zone the system knows (see knownZone). */
const wallOf = (at: number, zone: string) => (wallIn(at, zone) as string)

/** The day an occurrence of a series would start on, by its key (see recur.js), on the clock in the series' zone. */
const dayOfKey = (key: string, zone: string | null | undefined) => (key.length === 10 ? key : dateOf(wallOf(Date.parse(key), knownZone(zone) ? (zone as string) : here())))

/**
 * How many times a series happens before the occurrence `key`, as a range that counts them does.
 */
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

/**
 * What a new series takes of the one it carries on from: all it says, but what Graph gives it of its own.
 */
function carried(master: Json): Json {
  const kept = ['subject', 'body', 'location', 'locations', 'showAs', 'sensitivity', 'importance', 'categories', 'isReminderOn', 'reminderMinutesBeforeStart', 'isOnlineMeeting', 'onlineMeetingProvider', 'responseRequested']
  const body = Object.fromEntries(kept.filter((k) => master[k] !== undefined && master[k] !== null).map((k) => [k, master[k]]))
  if (master.attendees) body.attendees = master.attendees.map(({ emailAddress, type }: Json) => ({ emailAddress, type }))
  return body
}

// --- Writing

const here = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/**
 * A draft's time as Graph takes one: a wall time and its zone; a day's midnight here, all day.
 */
function timeOf(at: string, allDay: boolean | undefined, zone?: string | null): { dateTime: string; timeZone: string } {
  if (allDay) return { dateTime: `${at.slice(0, 10)}T00:00:00`, timeZone: here() }
  const wall = zone && wallIn(Date.parse(at), zone)
  if (!wall) return toGraph(at)
  return { dateTime: wall.replace(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/, '$1-$2-$3T$4:$5:$6'), timeZone: (zone as string) }
}

/**
 * A draft (see events.js) as the fields of a Graph event, those it gives.
 */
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
  // Microsoft keeps one reminder, before it starts: the one nearest the start.
  if (Array.isArray(draft.reminders)) {
    const nearest = draft.reminders.filter((m) => m >= 0).sort((a, b) => a - b)[0]
    Object.assign(body, nearest === undefined ? { isReminderOn: false } : { isReminderOn: true, reminderMinutesBeforeStart: nearest })
  }
  if (draft.meeting) body.isOnlineMeeting = true
  // A series starts on the day its first occurrence is on, on the clock its times are given in.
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
 * A Graph recurrence pattern for a series whose first occurrence moves from the day `from` to the day `to` (UTC midnights):
 * its days of the week, day of the month, week of the month and month move with it, as an RRULE's do (see movedRule).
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
  const out = { ...pattern }
  if (pattern.daysOfWeek && pattern.type !== 'daily') out.daysOfWeek = moved.byDay.map((b) => DAYS[b.weekday])
  if (relative && moved.byDay[0]?.nth) out.index = Object.keys(INDEX).find((k) => INDEX[k] === moved.byDay[0].nth) ?? 'last'
  if (/^absolute/.test(pattern.type) && pattern.dayOfMonth) out.dayOfMonth = moved.byMonthDay[0]
  if (/Yearly$/.test(pattern.type) && pattern.month) out.month = moved.byMonth[0] + 1
  if (pattern.firstDayOfWeek) out.firstDayOfWeek = DAYS[moved.wkst]
  return out
}

/** Whether an occurrence kept as `ics` was changed apart from its series, such as moved: Exchange answers it alone. */
export function apart(ics: string) {
  const event = calendarOf(ics)?.events[0]
  return Boolean(event && text(event, APART))
}

/** The series an occurrence kept as `ics` is one of, or the event itself. */
function seriesOf({ href, ics }: Pick<Target, 'href' | 'ics'>) {
  const event = ics && calendarOf(ics)?.events[0]
  return (event && text(event, SERIES)) || href
}

/**
 * Makes an event in a calendar from a draft; Graph invites its guests itself.
 */
export async function create(account: CalendarAccount, calendar: Calendar, draft: Draft): Promise<{ href: string }> {
  const made = await graph(account, `me/calendars/${encodeURIComponent(calendar.remote)}/events`, { method: 'POST', body: bodyOf(draft, account) })
  // Made, it stays made, or doing it again would make it twice: its files may be added in Outlook.
  if (draft.files?.length) await linkFiles(account, made.id, draft.files).catch((error) => log.warn('mscal: could not link files to an event made', { error: error.message }))
  return { href: made.id }
}

/** The day an instant or a day (YYYY-MM-DD) is on, on the clock in `zone`. */
const dayIn = (at: string, zone: string | undefined) => (at.length === 10 ? at : dateOf(wallOf(Date.parse(at), knownZone(zone) ? (zone as string) : here())))

const VOID = new Set(['br', 'hr', 'img', 'meta', 'link', 'input', 'col', 'wbr', 'area', 'base', 'source'])

/**
 * The block Teams puts in an online meeting's notes in HTML, to join it, which Outlook must be given back as it was or the
 * meeting stops working: from the outermost element it begins, at its line or its join link, to the end. Null if there is none.
 */
function meetingBlock(html: string) {
  const body = html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html
  const at = Math.min(...([/_{10,}/.exec(body)?.index, body.search(/meetup-join/i)].filter((i) => i != null && i >= 0) as number[]))
  if (!Number.isFinite(at)) return null
  // The elements it is in, outermost first; those that hold nothing to read before it begin with it.
  const open: number[] = []
  for (const tag of body.matchAll(/<(\/?)([a-z][\w:-]*)[^>]*>/gi)) {
    if (tag.index > at) break
    if (tag[1]) open.pop()
    else if (tag.index + tag[0].length > at || !(VOID.has(tag[2].toLowerCase()) || tag[0].endsWith('/>'))) open.push(tag.index)
  }
  const start = open.find((i) => !htmlToText(body.slice(i, at).replace(/<[^>]*$/, '')).trim())
  return start === undefined ? null : body.slice(start)
}

/**
 * New notes for an online meeting `id`, as HTML that keeps its join block (meetingBlock), less the text of the block
 * where they end with it as they were shown (`was`). Null when it has no block.
 */
async function meetingNotes(account: CalendarAccount, id: string, notes: string, was: string) {
  const event = await graph(account, `me/events/${encodeURIComponent(id)}?$select=body,isOnlineMeeting`, { html: true })
  const block = event.isOnlineMeeting && event.body?.contentType?.toLowerCase() === 'html' && meetingBlock(event.body.content ?? '')
  if (!block) return null
  const shown = was?.match(/^_{10,}[\s\S]*/m)?.[0].trim()
  const own = shown && notes.endsWith(shown) ? notes.slice(0, -shown.length).trim() : notes
  const text = own ? `<div>${escapeHtml(own).replace(/\n/g, '<br>')}</div>` : ''
  return { contentType: 'html', content: `<html><body>${text}${block}</body></html>` }
}

/**
 * Changes an occurrence (a resource of its own here); or with `which` 'all' its series, moved by as much as this one is
 * from `was` ({ start, end }); or with 'following', it and those after it (see `following`).
 */
export async function update(account: CalendarAccount, calendar: Calendar, resource: Target, draft: Draft, { which = 'all' }: { which?: import('../api/calendar.js').Which } = {}): Promise<{ made: { href: string } } | undefined> {
  const { href, was, repeats } = resource
  if (repeats && which === 'following') {
    const made = await following(account, calendar, resource, draft)
    if (made) return { made }
  }
  const body = bodyOf(draft, account)
  // Notes as they were stay as Outlook has them, in HTML with a meeting's join block, rather than as their text.
  const event = resource.ics && calendarOf(resource.ics)?.events[0]
  if (body.body && event && body.body.content === text(event, 'DESCRIPTION')) delete body.body
  // Changed, an online meeting's keep the block to join it.
  const target = !repeats || which === 'one' ? href : seriesOf(resource)
  if (body.body) body.body = (await meetingNotes(account, target, body.body.content, event ? text(event, 'DESCRIPTION') : '')) ?? body.body
  // How it repeats is the series', not an occurrence's; an event made to repeat does from its own day.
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
    // A time moves by as much on the clock of its zone, not by as many hours as lie between, which a change of summer time
    // in between would make one more or less.
    const zone: string | false | undefined = !draft.allDay && [draft.timeZone, range?.recurrenceTimeZone, master.originalStartTimeZone].find(knownZone)
    const wall = zone ? wallMs(wallOf(Date.parse(draft.start), zone)) - wallMs(wallOf(Date.parse(was.start), zone)) : by
    const begins = zone ? instantOf(wallMs(wallOf(from, zone)) + wall, zone) : from + by
    body.start = timeOf(new Date(begins).toISOString(), draft.allDay, draft.timeZone)
    body.end = timeOf(new Date(begins + length).toISOString(), draft.allDay, draft.timeZone)
    // The series starts on the day its first occurrence now does, on the clock its start is given in, and the days its
    // pattern picks move by as many days.
    const startDate = body.start.dateTime.slice(0, 10)
    if (range && !draft.repeat && draft.repeat !== null) body.recurrence = { pattern: moved(master.recurrence.pattern, range.startDate, startDate), range: { ...range, startDate } }
    if (draft.repeat) body.recurrence = recurrenceOf(draft.repeat, startDate, body.start.timeZone)
  } else if (draft.repeat && range) body.recurrence = recurrenceOf(draft.repeat, range.startDate, range.recurrenceTimeZone || master.originalStartTimeZone)
  await graph(account, `me/events/${encodeURIComponent(series)}`, { method: 'PATCH', body })
}

/**
 * Changes an occurrence of a series and those after it, as Outlook does: the series ends the day before, and a new one
 * repeats from it on as the rest did, changed as `draft` says. Returns the new series ({ href }), or false when it is the
 * series' first, where changing all of them is the same.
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
  else if (draft.repeat !== null) body.recurrence = { pattern: moved(pattern, from, startDate), range: { ...range, startDate, ...(left != null && { numberOfOccurrences: Math.max(1, left) }) } }
  else delete body.recurrence
  // The new series is made before the old one ends, and goes again if it can't, so that a failure loses no occurrence.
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

/**
 * Deletes an occurrence, or its series, or with `which` 'following' it and those after it; Graph tells the guests.
 */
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
 * Answers an invitation in the calendar: all of a series, or with `which` 'one' this occurrence alone, which Exchange then
 * keeps apart from the series (see `apart`); telling the organizer if they requested responses and `tell`.
 * With a `proposal` of another time ({ start, end, comment }), Exchange keeps it with the meeting for the organizer, for
 * this occurrence alone; it goes with a Maybe or a No, as in Outlook.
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
