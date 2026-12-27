import { asMailbox, askGraph, graphPages, graphToken, ifMatch, needsAccess } from '../accounts/apis.ts'
import { categories, outlookColor } from '../mail/categories.ts'
import { staleEvent } from '../net/dav.ts'
import type { Call } from '../accounts/apis.ts'
import { hexColor } from '../colors.ts'
import { betaOf, CALENDAR_SCOPE, eventUid, fromGraph, GRAPH, oneDriveAt, SHARED_CALENDAR_SCOPE, toGraph } from '../accounts/graph.ts'
import { movedSeries, NO_ALARM, timeLine as zonedLine } from './events.ts'
import { addressesOf } from '../mail/identities.ts'
import * as log from '../log.ts'
import { hereZone, nextDay, previousDay } from '../text/dates.ts'
import { AHEAD, MONTH, OUTLOOK_BEHIND } from './span.ts'
import { DomUtils, parseDocument } from 'htmlparser2'
import { isTag, isText } from 'domhandler'
import { notesToMarkdown } from '../text/htmlToMarkdown.ts'
import { formattedHtml, markdownToHtml } from '../mail/markdown.ts'
import { alarmLines, attachLine, calendarOf, cn, stamp, text } from './ical.ts'
import { ianaZone } from './iana.ts'
import { dayIn, knownZone, wallIn } from '../text/zones.ts'
import { contentText, escapeText } from '../text/contentlines.ts'
import { isPersonalMicrosoft } from '../accounts/discover.ts'
import { movedPattern, recurrenceOf, ruleFrom } from './graphRepeats.ts'
import { learnZone } from '../contacts/learnt-zones.ts'
import type { CalendarAccount, Changes, RemoteCalendar, Synced, Target } from './caldav.ts'
import type { Resource } from './copy.ts'
import type { Answering, EventColor, EventFile, Rsvp, Span, Which } from '../api/calendar.ts'
import type { Calendar, Draft, Written } from './sources.ts'
import { joinedNotes, splitNotes, TEAMS_RULE } from './notes.ts'
import { phrase } from '../text/i18n.ts'
import { t } from '../text/words.ts'
import { addressKey } from '../text/addresses.ts'

export const SERIES = 'X-DISPATCH-SERIES'
export const seriesLine = (series: string) => `${SERIES}:${series}\r\n`
export const RULE = 'X-DISPATCH-RRULE'
const APART = 'X-DISPATCH-APART'
const NO_ACCESS = phrase('Sign in again to let Dispatch read this account’s calendars. At work or school, an admin may need to approve it first.')
const NO_SHARED = phrase('To show shared mailboxes’ calendars, sign in again to the account they open through.')
type Json = any

type LinkedFile = EventFile & { id: string }

const refused = (account: CalendarAccount) => (account.via ? needsAccess('microsoft', NO_SHARED, 'shared-calendars', account.via) : needsAccess('microsoft', NO_ACCESS, 'calendars'))

export const REMINDERS = 1

export const of = (account: CalendarAccount | null | undefined) => account?.kind === 'microsoft' && Boolean(account.calendar?.url)

const scopeOf = (account: CalendarAccount) => (account.via ? SHARED_CALENDAR_SCOPE : CALENDAR_SCOPE)

export async function checkAccess(account: CalendarAccount) {
  await graphToken(account, scopeOf(account), () => refused(account))
  return GRAPH
}

const graph = (account: CalendarAccount, url: string, call: Call = {}): Promise<Json> =>
  askGraph(account, url.startsWith('http') ? url : asMailbox(account, url), {
    ...call,
    scope: scopeOf(account),
    refused: () => refused(account),
    headers: { prefer: 'outlook.timezone="UTC", outlook.body-content-type="html", odata.maxpagesize=200', ...call.headers },
  }).catch((error) => Promise.reject(staleEvent(error)))

const fetchAll = (account: CalendarAccount, url: string) => graphPages((next) => graph(account, next), url)

const eventOf = (id: string) => `me/events/${encodeURIComponent(id)}`

export async function calendars(account: CalendarAccount): Promise<RemoteCalendar[]> {
  const { items: found } = await fetchAll(account, 'me/calendars?$top=200')
  return found.map((c) => ({ remote: c.id, name: c.name || 'Calendar', color: hexColor(c.hexColor), writable: c.canEdit !== false, main: Boolean(c.isDefaultCalendar) }))
}

const BUSY_STATUSES = new Set(['busy', 'tentative', 'oof'])
const SCHEDULES_PER_REQUEST = 20

export async function busy(account: CalendarAccount, addresses: string[], from: string, to: string): Promise<Record<string, Span[] | null>> {
  if (isPersonalMicrosoft(account.email)) return Object.fromEntries(addresses.map((a) => [a, null]))
  const found: Record<string, Span[] | null> = {}
  for (let i = 0; i < addresses.length; i += SCHEDULES_PER_REQUEST) {
    const { value = [] } = await graph(account, 'me/calendar/getSchedule', {
      method: 'POST',
      body: { schedules: addresses.slice(i, i + SCHEDULES_PER_REQUEST), startTime: toGraph(from), endTime: toGraph(to) },
    })
    for (const schedule of value) {
      const zone = ianaZone(schedule.workingHours?.timeZone?.name)
      if (zone && !schedule.error) learnZone(schedule.scheduleId, 'outlook', zone)
      found[addressKey(schedule.scheduleId)] = schedule.error
        ? null
        : (schedule.scheduleItems ?? []).filter((item: Json) => BUSY_STATUSES.has(item.status)).map((item: Json) => ({ start: fromGraph(item.start), end: fromGraph(item.end) }))
    }
  }
  return Object.fromEntries(addresses.map((a) => [a, found[addressKey(a)] ?? null]))
}

export async function changes(account: CalendarAccount, calendar: Synced): Promise<Changes> {
  const cursor = parse(calendar.cursor)
  if (cursor && Date.now() - cursor.from < OUTLOOK_BEHIND + MONTH) {
    try {
      const since = await round(account, cursor.deltaLink, cursor.from)
      return { cursor: since.cursor, changed: since.events, removed: gone(since.items, calendar) }
    } catch (error) {
      const { status, code } = (error as { status?: number, code?: string })
      if (status !== 410 && !/SyncState|resync/i.test(code ?? '')) throw error
    }
  }
  const from = Date.now() - OUTLOOK_BEHIND
  const span = new URLSearchParams({ startDateTime: new Date(from).toISOString(), endDateTime: new Date(from + OUTLOOK_BEHIND + AHEAD).toISOString() })
  const whole = await round(account, `me/calendars/${encodeURIComponent(calendar.remote)}/calendarView/delta?${span}`, from)
  return { cursor: whole.cursor, all: whole.events }
}

const CURSOR_VERSION = 4

const parse = (cursor: string | null): { deltaLink: string; from: number } | null => {
  try {
    const read = JSON.parse((cursor as string))
    return read?.version === CURSOR_VERSION && read.deltaLink ? read : null
  } catch {
    return null
  }
}

type CategoryColors = Map<string, string>

async function categoryColors(account: CalendarAccount): Promise<CategoryColors> {
  try {
    return new Map((await categories(account)).flatMap((c) => {
      const color = outlookColor(c.preset)
      return color ? [[c.name, color]] : []
    }))
  } catch (error) {
    log.warn('mscal: could not read the categories', { account: account.id, error })
    return new Map()
  }
}

export const colors = async (account: CalendarAccount): Promise<EventColor[]> => [...(await categoryColors(account))].map(([name, color]) => ({ id: name, color, name }))

// A meeting its organizer cancelled stays in a guest's calendar until the guest removes it.
const occurs = (event: Json) => !event['@removed'] && event.type !== 'seriesMaster'

async function round(account: CalendarAccount, start: string, from: number) {
  const events: Resource[] = []
  const series: Map<string, Promise<Json>> = new Map()
  const files: Map<string, Promise<LinkedFile[]>> = new Map()
  let asked: Promise<CategoryColors> | undefined
  const { items, deltaLink } = await fetchAll(account, start)
  for (const event of items.filter(occurs)) {
    const filled = await filledIn(account, event, series)
    const byCategory = filled.categories?.length ? await (asked ??= categoryColors(account)) : undefined
    events.push({ href: event.id, etag: event['@odata.etag'] ?? null, ics: icsOf(account, filled, await filesOn(account, filled, files), byCategory) })
  }
  return { items, events, cursor: deltaLink && JSON.stringify({ version: CURSOR_VERSION, deltaLink, from }) }
}

// Graph lists a changed series as its master and the occurrences it still has, and a deleted one as its master alone.
function gone(items: Json[], calendar: Synced): string[] {
  const listed = new Set(items.map((event) => event.id))
  const unlisted = (series: string) => (calendar.storedWith?.(seriesLine(series)) ?? []).filter((href) => !listed.has(href))
  return items.filter((event) => !occurs(event)).flatMap((event) => [event.id, ...unlisted(event.id)])
}

const SERIES_ONLY = new Set(['id', 'type', 'start', 'end', 'recurrence', 'seriesMasterId', 'originalStart', 'originalStartTimeZone', 'originalEndTimeZone', '@odata.etag'])

async function filledIn(account: CalendarAccount, event: Json, series: Map<string, Promise<Json>>): Promise<Json> {
  if (!event.seriesMasterId) return event
  const read = (id: string, query = '') => graph(account, `${eventOf(id)}${query}`).catch((error) => (error.status === 404 ? null : Promise.reject(error)))
  if (!series.has(event.seriesMasterId)) series.set(event.seriesMasterId, read(event.seriesMasterId))
  const master = await series.get(event.seriesMasterId)
  const repeats = master?.recurrence && { seriesRecurrence: master.recurrence }
  if (event.type === 'exception') {
    // Graph leaves originalStart out unless it is asked for.
    const { originalStart } = (await read(event.id, '?$select=originalStart')) ?? {}
    const whole = 'subject' in event ? event : { ...(await read(event.id)), ...event }
    return { ...whole, originalStart, ...repeats }
  }
  if ('subject' in event) return { ...event, ...repeats }
  if (!master) return event
  return { ...Object.fromEntries(Object.entries(master).filter(([key]) => !SERIES_ONLY.has(key))), ...event, ...repeats }
}

const beta = (account: CalendarAccount, path: string) => betaOf(asMailbox(account, path))
const attachmentsOf = (account: CalendarAccount, id: string) => beta(account, `${eventOf(id)}/attachments`)

async function linkedFiles(account: CalendarAccount, id: string): Promise<LinkedFile[]> {
  const { value = [] }: { value?: Json[] } = await graph(account, `${attachmentsOf(account, id)}?$select=id,name`)
  const linked = value.filter((a) => a['@odata.type'] === '#microsoft.graph.referenceAttachment')
  const read: Json[] = await Promise.all(linked.map((a) => graph(account, `${attachmentsOf(account, id)}/${encodeURIComponent(a.id)}`)))
  return read.filter((a) => a.sourceUrl).map((a) => ({ id: a.id, name: a.name, url: a.sourceUrl, type: a.contentType ?? null }))
}

function filesOn(account: CalendarAccount, event: Json, asked: Map<string, Promise<LinkedFile[]>>): LinkedFile[] | Promise<LinkedFile[]> {
  if (!event.hasAttachments) return []
  const id = event.type === 'occurrence' && event.seriesMasterId ? event.seriesMasterId : event.id
  if (!asked.has(id)) asked.set(id, linkedFiles(account, id).catch((error) => (error.status ? [] : Promise.reject(error))))
  return (asked.get(id) as Promise<LinkedFile[]>)
}

async function linkFiles(account: CalendarAccount, id: string, files: EventFile[]) {
  const had = await linkedFiles(account, id)
  for (const old of had.filter((h) => !files.some((f) => f.url === h.url))) await graph(account, `${attachmentsOf(account, id)}/${encodeURIComponent(old.id)}`, { method: 'DELETE' })
  for (const file of files.filter((f) => !had.some((h) => h.url === f.url))) {
    const body = { '@odata.type': '#microsoft.graph.referenceAttachment', name: file.name, sourceUrl: file.url, providerType: oneDriveAt(new URL(file.url).hostname) ?? 'other', permission: 'view', isFolder: false }
    await graph(account, attachmentsOf(account, id), { method: 'POST', body })
  }
}

const PARTSTAT: Record<string, string> = { accepted: 'ACCEPTED', tentativelyAccepted: 'TENTATIVE', declined: 'DECLINED', organizer: 'ACCEPTED' }

function icsOf(account: CalendarAccount, event: Json, files: EventFile[] = [], byCategory: CategoryColors = new Map()) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Dispatch//Microsoft Graph//EN', 'BEGIN:VEVENT', `UID:${eventUid(event) ?? event.id}`, `DTSTAMP:${stamp(new Date(event.lastModifiedDateTime ?? Date.now()))}`]
  const allDay = Boolean(event.isAllDay)
  if (event.start?.dateTime) lines.push(zonedLine('DTSTART', fromGraph(event.start), { allDay, zone: ianaZone(event.originalStartTimeZone) }))
  if (event.end?.dateTime) lines.push(zonedLine('DTEND', fromGraph(event.end), { allDay, zone: ianaZone(event.originalEndTimeZone) }))
  const original = event.originalStart ?? (event.start?.dateTime && fromGraph(event.start))
  if ((event.type === 'occurrence' || event.type === 'exception') && original) lines.push(zonedLine('RECURRENCE-ID', original, { allDay }))
  if (event.subject) lines.push(`SUMMARY:${escapeText(event.subject)}`)
  const where = event.location?.displayName || (event.locations ?? []).map((l: Json) => l.displayName).filter(Boolean).join('; ')
  if (where) lines.push(`LOCATION:${escapeText(where)}`)
  const notes = notesOf(event)
  if (notes) lines.push(`DESCRIPTION:${escapeText(notes)}`)
  if (event.showAs === 'free') lines.push('TRANSP:TRANSPARENT')
  const color = (event.categories ?? []).map((name: string) => byCategory.get(name)).find(Boolean)
  if (color) lines.push(`COLOR:${color}`)
  if (event.isCancelled) lines.push('STATUS:CANCELLED')
  if (event.organizer?.emailAddress?.address) lines.push(`ORGANIZER${cn(event.organizer.emailAddress.name)}:mailto:${event.organizer.emailAddress.address}`)
  const accountAddress = account.email.toLowerCase()
  const ownAddresses = addressesOf(account)
  for (const a of event.attendees ?? []) {
    const address = a.emailAddress?.address
    if (!address || ownAddresses.includes(addressKey(address))) continue
    lines.push(`ATTENDEE;PARTSTAT=${PARTSTAT[a.status?.response] ?? 'NEEDS-ACTION'}${cn(a.emailAddress.name)}:mailto:${address}`)
  }
  if (event.responseStatus?.response && event.responseStatus.response !== 'none' && !event.isOrganizer) {
    lines.push(`ATTENDEE;PARTSTAT=${PARTSTAT[event.responseStatus.response] ?? 'NEEDS-ACTION'}:mailto:${accountAddress}`)
  }
  const meeting = event.onlineMeeting?.joinUrl ?? event.onlineMeetingUrl
  if (meeting) lines.push(`URL:${meeting}`)
  for (const file of files) lines.push(attachLine(file))
  if (event.seriesMasterId) lines.push(`${SERIES}:${event.seriesMasterId}`)
  if (event.type === 'exception') lines.push(`${APART}:TRUE`)
  const rule = event.seriesRecurrence && ruleFrom(event.seriesRecurrence)
  if (rule) lines.push(`${RULE}:${rule}`)
  if (event.isReminderOn === false) lines.push(`${NO_ALARM}:TRUE`)
  else if (Number.isFinite(event.reminderMinutesBeforeStart)) lines.push(...alarmLines(event.reminderMinutesBeforeStart))
  lines.push('END:VEVENT', 'END:VCALENDAR')
  return contentText(lines)
}

function notesOf(event: Json): string {
  const { content, contentType } = event.body ?? {}
  if (!content) return event.bodyPreview ?? ''
  return (contentType?.toLowerCase() === 'html' ? notesToMarkdown(content) : content).replace(/\r\n?/g, '\n').trim()
}

const endedBefore = (recurrence: Json, day: string) => ({ ...recurrence, range: { ...recurrence.range, type: 'endDate', endDate: previousDay(day) } })

const dayOfKey = (at: string, zone: string | null | undefined) => (at.length === 10 ? at : dayIn(at, knownZone(zone) ? (zone as string) : hereZone()))

async function countBefore(account: CalendarAccount, series: string, startDate: string, key: string) {
  const before = key.length === 10 ? `${key}T00:00:00Z` : key
  const span = new URLSearchParams({ startDateTime: `${previousDay(startDate)}T00:00:00Z`, endDateTime: before, $select: 'id,originalStart' })
  const { items } = await fetchAll(account, `${eventOf(series)}/instances?${span}`)
  return items.filter((o: Json) => !o.originalStart || Date.parse(o.originalStart) < Date.parse(before)).length
}

function carried(master: Json): Json {
  const kept = ['subject', 'body', 'location', 'locations', 'showAs', 'sensitivity', 'importance', 'categories', 'isReminderOn', 'reminderMinutesBeforeStart', 'isOnlineMeeting', 'onlineMeetingProvider', 'responseRequested']
  const body = Object.fromEntries(kept.filter((k) => master[k] !== undefined && master[k] !== null).map((k) => [k, master[k]]))
  if (master.attendees) body.attendees = master.attendees.map(({ emailAddress, type }: Json) => ({ emailAddress, type }))
  return body
}

function timeOf(at: string, allDay: boolean | undefined, zone?: string | null): { dateTime: string; timeZone: string } {
  if (allDay) return { dateTime: `${at.slice(0, 10)}T00:00:00`, timeZone: hereZone() }
  const wall = zone && wallIn(Date.parse(at), zone)
  if (!wall) return toGraph(at)
  return { dateTime: wall.replace(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/, '$1-$2-$3T$4:$5:$6'), timeZone: (zone as string) }
}

function bodyOf(draft: Draft, account: CalendarAccount) {
  const body: Json = {}
  if (typeof draft.summary === 'string') body.subject = draft.summary.trim()
  if (typeof draft.location === 'string') body.location = { displayName: draft.location.trim() }
  if (typeof draft.description === 'string') {
    const html = formattedHtml(draft.description)
    body.body = html ? { contentType: 'html', content: html } : { contentType: 'text', content: draft.description.trim() }
  }
  if (draft.start) {
    body.isAllDay = Boolean(draft.allDay)
    body.start = timeOf(draft.start, draft.allDay, draft.timeZone)
    body.end = timeOf(draft.end && draft.end > draft.start ? draft.end : draft.start, draft.allDay, draft.endTimeZone ?? draft.timeZone)
  }
  if (Array.isArray(draft.guests)) {
    body.attendees = draft.guests
      .filter((g) => g.address && addressKey(g.address) !== addressKey(account.email))
      .map((g) => ({ emailAddress: { address: g.address, ...(g.name && { name: g.name }) }, type: 'required' }))
  }
  // Microsoft stores a single reminder before the start: the one nearest it.
  if (Array.isArray(draft.reminders)) {
    const nearest = draft.reminders.filter((m) => m >= 0).sort((a, b) => a - b)[0]
    Object.assign(body, nearest === undefined ? { isReminderOn: false } : { isReminderOn: true, reminderMinutesBeforeStart: nearest })
  }
  if (draft.free) body.showAs = 'free'
  if (draft.meeting) body.isOnlineMeeting = true
  if ('color' in draft) body.categories = draft.color ? [draft.color.id] : []
  if (draft.repeat && body.start) body.recurrence = recurrenceOf(draft.repeat, body.start.dateTime.slice(0, 10), body.start.timeZone)
  else if (draft.repeat === null) body.recurrence = null
  return body
}

export function apart(ics: string) {
  const event = calendarOf(ics)?.events[0]
  return Boolean(event && text(event, APART))
}

export function markedApart(ics: string) {
  const event = calendarOf(ics)?.events[0]
  return event && text(event, SERIES) && !text(event, APART) ? ics.replace(/END:VEVENT\r\n/, `${APART}:TRUE\r\nEND:VEVENT\r\n`) : ics
}

function seriesOf({ href, ics }: Pick<Target, 'href' | 'ics'>) {
  const event = ics && calendarOf(ics)?.events[0]
  return (event && text(event, SERIES)) || href
}

async function occurrenceOf(account: CalendarAccount, resource: Target): Promise<Pick<Target, 'href' | 'etag'>> {
  const { href, key, repeats } = resource
  if (!repeats || seriesOf(resource) !== href) return resource
  const span = new URLSearchParams({ startDateTime: `${previousDay(key.slice(0, 10))}T00:00:00Z`, endDateTime: `${nextDay(nextDay(key.slice(0, 10)))}T00:00:00Z`, $select: 'id,originalStart' })
  const { items } = await fetchAll(account, `${eventOf(href)}/instances?${span}`)
  const found = items.find(({ originalStart }: Json) => originalStart && (key.length === 10 ? originalStart.slice(0, 10) === key : Date.parse(originalStart) === Date.parse(key)))
  if (!found) throw new Error(t('That event is no longer in the calendar.'))
  return { href: found.id, etag: null }
}

export async function create(account: CalendarAccount, calendar: Calendar, draft: Draft): Promise<Written> {
  const made = await graph(account, `me/calendars/${encodeURIComponent(calendar.remote)}/events`, { method: 'POST', body: bodyOf({ ...draft, timeZone: draft.timeZone || hereZone() }, account) })
  if (draft.files?.length) await linkFiles(account, made.id, draft.files).catch((error) => log.warn('mscal: could not link files to an event made', { error: error.message }))
  const resource = made.type === 'singleInstance' ? { href: made.id, etag: made['@odata.etag'] ?? null, ics: icsOf(account, made, [], draft.color ? await categoryColors(account) : undefined) } : undefined
  return { href: made.id, resource }
}


function meetingBlock(html: string) {
  const document = parseDocument(html, { withStartIndices: true, withEndIndices: true })
  const body = DomUtils.findOne((e) => e.name === 'body', document.children) ?? document
  const [mark] = DomUtils.find((node) => (isText(node) && TEAMS_RULE.test(node.data)) || (isTag(node) && /meetup-join/i.test(node.attribs.href ?? '')), body.children, true, 1)
  if (!mark) return null
  let start = mark
  for (let up = start.parent; up && up !== body && !DomUtils.textContent(up.children.slice(0, up.children.indexOf(start))).trim(); up = up.parent) start = up as typeof start
  const from = start.startIndex! + (isText(start) ? start.data.search(TEAMS_RULE) : 0)
  return html.slice(from, body.children.at(-1)!.endIndex! + 1)
}

async function meetingNotes(account: CalendarAccount, id: string, notes: string) {
  const event = await graph(account, `${eventOf(id)}?$select=body,isOnlineMeeting`)
  const block = event.isOnlineMeeting && event.body?.contentType?.toLowerCase() === 'html' && meetingBlock(event.body.content ?? '')
  if (!block) return null
  const written = joinedNotes({ ...splitNotes(notes), block: null })
  return { contentType: 'html', content: `<html><body>${written ? markdownToHtml(written) : ''}${block}</body></html>` }
}

export async function update(account: CalendarAccount, calendar: Calendar, resource: Target, draft: Draft, { which = 'all' }: { which?: Which } = {}): Promise<Written | undefined> {
  const { was, repeats } = resource
  if (repeats && which === 'following') {
    const made = await following(account, calendar, resource, draft)
    if (made) return { made }
  }
  const body = bodyOf(draft, account)
  const event = resource.ics && calendarOf(resource.ics)?.events[0]
  if (body.body && event && draft.description === text(event, 'DESCRIPTION')) delete body.body
  const one = !repeats || which === 'one' ? await occurrenceOf(account, resource) : null
  const target = one?.href ?? seriesOf(resource)
  if (body.body) body.body = (await meetingNotes(account, target, draft.description as string)) ?? body.body
  if (repeats && which === 'one') delete body.recurrence
  if (!repeats && draft.repeat && !body.start && was) body.recurrence = recurrenceOf(draft.repeat, dayOfKey(was.start, draft.timeZone), draft.timeZone ?? hereZone())
  if (Array.isArray(draft.files)) await linkFiles(account, target, draft.files)
  if (one) return { etag: (await graph(account, eventOf(one.href), ifMatch(one.etag, { method: 'PATCH', body })))['@odata.etag'] ?? null }
  const master = (draft.start && was) || 'repeat' in draft ? await graph(account, eventOf(target)) : null
  const range = master?.recurrence?.range
  if (draft.start && was) {
    const length = Date.parse(draft.end ?? draft.start) - Date.parse(draft.start)
    const zone = !draft.allDay && [draft.timeZone, range?.recurrenceTimeZone, master.originalStartTimeZone].find(knownZone)
    const { begins } = movedSeries(Date.parse(fromGraph(master.start)), Date.parse(was.start), Date.parse(draft.start), zone)
    body.start = timeOf(new Date(begins).toISOString(), draft.allDay, draft.timeZone)
    body.end = timeOf(new Date(begins + length).toISOString(), draft.allDay, draft.timeZone)
    const startDate = body.start.dateTime.slice(0, 10)
    if (range && !draft.repeat && draft.repeat !== null) body.recurrence = { pattern: movedPattern(master.recurrence.pattern, range.startDate, startDate), range: { ...range, startDate } }
    if (draft.repeat) body.recurrence = recurrenceOf(draft.repeat, startDate, body.start.timeZone)
  } else if (draft.repeat && range) body.recurrence = recurrenceOf(draft.repeat, range.startDate, range.recurrenceTimeZone || master.originalStartTimeZone)
  await graph(account, eventOf(target), { method: 'PATCH', body })
}

async function following(account: CalendarAccount, calendar: Calendar, resource: Target, draft: Draft) {
  const { key, was } = resource
  const series = seriesOf(resource)
  const master = await graph(account, eventOf(series))
  const { pattern, range } = master.recurrence ?? {}
  const zone = range?.recurrenceTimeZone || master.originalStartTimeZone
  if (!range) return false
  const from = dayOfKey(key, zone)
  if (from <= range.startDate) return false
  const left = range.type === 'numbered' ? range.numberOfOccurrences - (await countBefore(account, series, range.startDate, key)) : null
  const allDay = draft.allDay ?? was.start.length === 10
  const body: Json = { ...carried(master), ...bodyOf(draft, account), isAllDay: allDay }
  const given = knownZone(draft.timeZone) ? draft.timeZone : knownZone(zone) ? zone : hereZone()
  body.start = timeOf(draft.start ?? was.start, allDay, given)
  body.end = timeOf(draft.end ?? was.end, allDay, given)
  const startDate = body.start.dateTime.slice(0, 10)
  if (draft.repeat) body.recurrence = recurrenceOf(draft.repeat, startDate, body.start.timeZone)
  else if (draft.repeat !== null) body.recurrence = { pattern: movedPattern(pattern, from, startDate), range: { ...range, startDate, ...(left != null && { numberOfOccurrences: Math.max(1, left) }) } }
  else delete body.recurrence
  const made = await graph(account, `me/calendars/${encodeURIComponent(calendar.remote)}/events`, { method: 'POST', body })
  try {
    const files = draft.files ?? (master.hasAttachments ? await linkedFiles(account, series) : [])
    if (files.length) await linkFiles(account, made.id, files)
    await graph(account, eventOf(series), { method: 'PATCH', body: { recurrence: endedBefore(master.recurrence, from) } })
  } catch (error) {
    if (made?.id) await graph(account, eventOf(made.id), { method: 'DELETE' }).catch(() => {})
    throw error
  }
  return { href: made.id }
}

export async function remove(account: CalendarAccount, calendar: Calendar, resource: Target, { which = 'all' }: { which?: Which } = {}): Promise<void> {
  if (resource.repeats && which === 'following') {
    const series = seriesOf(resource)
    const { recurrence } = await graph(account, eventOf(series))
    const from = recurrence?.range && dayOfKey(resource.key, recurrence.range.recurrenceTimeZone)
    if (from && from > recurrence.range.startDate) return void (await graph(account, eventOf(series), { method: 'PATCH', body: { recurrence: endedBefore(recurrence, from) } }))
  }
  if (resource.repeats && which !== 'one') return void (await graph(account, eventOf(seriesOf(resource)), { method: 'DELETE' }))
  const { href, etag } = await occurrenceOf(account, resource)
  await graph(account, eventOf(href), ifMatch(etag, { method: 'DELETE' }))
}

export async function respond(account: CalendarAccount, calendar: Calendar, resource: Target, answer: Rsvp, { tell = true, proposal = null, which = 'all' }: { tell?: boolean; proposal?: { start: string; end: string; comment?: string } | null; which?: Answering } = {}): Promise<void> {
  if (proposal) {
    const event = eventOf(resource.href)
    const proposedNewTime = { start: timeOf(proposal.start, false), end: timeOf(proposal.end, false) }
    const body = { sendResponse: true, proposedNewTime, ...(proposal.comment && { comment: proposal.comment }) }
    return void (await graph(account, `${event}/${answer === 'declined' ? 'decline' : 'tentativelyAccept'}`, { method: 'POST', body }))
  }
  const action = { accepted: 'accept', tentative: 'tentativelyAccept', declined: 'decline' }[answer]
  const event = eventOf(which === 'one' ? resource.href : seriesOf(resource))
  const { responseRequested } = tell ? await graph(account, event) : { responseRequested: false }
  await graph(account, `${event}/${action}`, { method: 'POST', body: { sendResponse: responseRequested !== false } })
}
