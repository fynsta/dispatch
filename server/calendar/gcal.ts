import { askGoogle, googlePages, ifMatch, needsAccess } from '../accounts/apis.ts'
import type { Call } from '../accounts/apis.ts'
import { staleEvent } from '../net/dav.ts'
import { EVENT_COLORS, hexColor } from '../colors.ts'
import { alarmLines, attachLine, calendarOf, cn, dateValue, first, stamp, wallTime, wallValue } from './ical.ts'
import { clockMs, instantOf, knownZone, wallIn } from '../text/zones.ts'
import { block, components, contentText, escapeText } from '../text/contentlines.ts'
import { CREATED_BY, FROM_GMAIL, GUESTS_MODIFY, movedSeries, NO_ALARM, splitRule, timeLine as zonedLine } from './events.ts'
import { addressesOf } from '../mail/identities.ts'
import { addressKey, bareId, midOf } from '../text/addresses.ts'
import { hasScope } from '../accounts/oauth.ts'
import { GOOGLE_CALENDAR_SCOPES, GOOGLE_FREE_BUSY_SCOPE } from '../accounts/google.ts'
import { movedRule } from './recur.ts'
import { DAY_MS, day, hereZone, startOfDayMs } from '../text/dates.ts'
import { t } from '../text/words.ts'
import type { CalendarAccount, Changes, RemoteCalendar, Synced, Target } from './caldav.ts'
import type { Resource } from './copy.ts'
import type { Answering, EventColor, Rsvp, Span, Which } from '../api/calendar.ts'
import type { Calendar, Draft, Written } from './sources.ts'
import { phrase } from '../text/i18n.ts'
import { formattedHtml } from '../mail/markdown.ts'

const API = 'https://www.googleapis.com/calendar/v3'
const NO_ACCESS = phrase('Sign in again to let Dispatch read this account’s calendars.')
const NO_FREE_BUSY = phrase('Sign in again to let Dispatch see when guests are free.')

type Json = any

export const REMINDERS = 5

export const of = (account: CalendarAccount | null | undefined) => account?.kind === 'google' && Boolean(account.calendar?.url)

export async function checkAccess(account: CalendarAccount) {
  for (const scope of GOOGLE_CALENDAR_SCOPES) if (!(await hasScope(account, scope))) throw needsAccess('google', NO_ACCESS, 'calendars')
  return API
}

const google = (account: CalendarAccount, path: string, params: Record<string, unknown> = {}, call: Call = {}): Promise<Json> =>
  askGoogle(account, `${API}/${path}`, { ...call, params, name: 'Google Calendar', refused: () => needsAccess('google', NO_ACCESS, 'calendars') }).catch((error) => Promise.reject(staleEvent(error)))

const INSTANCE = /_(\d{8}(?:T\d{6}Z)?)$/

const fetchAll = (account: CalendarAccount, path: string, params: Record<string, unknown>) => googlePages((pageToken) => google(account, path, { ...params, pageToken }))

export async function calendars(account: CalendarAccount): Promise<RemoteCalendar[]> {
  const { items } = await fetchAll(account, 'users/me/calendarList', { maxResults: 250 })
  return items
    .filter((c) => !c.deleted)
    .map((c) => ({
      remote: c.id,
      name: c.summaryOverride || c.summary || c.id,
      color: hexColor(c.backgroundColor),
      writable: c.accessRole === 'owner' || c.accessRole === 'writer',
      main: Boolean(c.primary),
    }))
}

export const colors = (): EventColor[] => EVENT_COLORS.map((c) => ({ id: c.google, color: c.color, name: t(c.name) }))

export async function busy(account: CalendarAccount, addresses: string[], from: string, to: string): Promise<Record<string, Span[] | null>> {
  if (!(await hasScope(account, GOOGLE_FREE_BUSY_SCOPE))) throw needsAccess('google', NO_FREE_BUSY, 'free-busy')
  const { calendars = {} } = await google(account, 'freeBusy', {}, { method: 'POST', body: { timeMin: from, timeMax: to, items: addresses.map((id) => ({ id })) } })
  // Google answers each address in lowercase.
  const spansOf = (found: Json) => (found && !found.errors?.length ? (found.busy ?? []).map(({ start, end }: Json) => ({ start, end })) : null)
  return Object.fromEntries(addresses.map((a) => [a, spansOf(calendars[a.toLowerCase()])]))
}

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
  // Without a token Google omits cancelled events, except cancelled occurrences of repeating events.
  const { items, syncToken } = await fetchAll(account, path, { maxResults: 2500, singleEvents: false, ...(token ? { syncToken: token } : { showDeleted: false }) })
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

function resourceOf(href: string, events: Json[], stored?: string, etag?: string | null): Resource | null {
  const vevents: Map<string, string[]> = new Map()
  const kept = stored ? (components(stored)[0]?.children ?? []).filter((c) => c.name === 'VEVENT') : []
  for (const old of kept) vevents.set(first(old, 'RECURRENCE-ID')?.value ?? '', block(old))
  // A cancelled occurrence may arrive without its event's UID.
  const uid = events.find((e) => e.iCalUID)?.iCalUID ?? (kept[0] && first(kept[0], 'UID')?.value) ?? href
  for (const event of events) {
    // Google lists an occurrence without its original start once it is no longer changed apart, as when its event moved.
    const reverted = event.id !== href && !event.originalStartTime && event.id.match(INSTANCE)?.[1]
    if (reverted) vevents.delete(reverted)
    else vevents.set(event.recurringEventId ? (recurrenceOf(event).split(':').pop() as string) : '', veventOf({ iCalUID: uid, ...event }))
  }
  if (!vevents.size) return null
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Dispatch//Google Calendar//EN', ...[...vevents.values()].flat(), 'END:VCALENDAR']
  return { href, etag: events.find((e) => e.id === href)?.etag ?? etag ?? null, ics: contentText(lines) }
}

const GMAIL_SOURCE = 'https://mail.google.com/mail/#search/rfc822msgid:'

const PARTSTAT: Record<string, string> = { needsAction: 'NEEDS-ACTION', accepted: 'ACCEPTED', declined: 'DECLINED', tentative: 'TENTATIVE' }

function timeLine(field: string, time: Json, repeats: boolean) {
  if (time.date) return zonedLine(field, time.date, { allDay: true })
  if (!repeats) return zonedLine(field, time.dateTime, { zone: time.timeZone })
  const wall = time.timeZone && wallIn(time.dateTime, time.timeZone)
  return wall ? `${field};TZID=${time.timeZone}:${wall}` : `${field}:${stamp(new Date(time.dateTime))}`
}

function recurrenceOf({ originalStartTime: time }: Json): string {
  return time.date ? `RECURRENCE-ID;VALUE=DATE:${dateValue(time.date)}` : `RECURRENCE-ID:${stamp(new Date(time.dateTime))}`
}

function veventOf(event: Json): string[] {
  const repeats = Boolean(event.recurrence?.length)
  const start = event.start ?? event.originalStartTime
  const lines = ['BEGIN:VEVENT', `UID:${event.iCalUID ?? event.id}`, `DTSTAMP:${stamp(new Date(event.updated ?? Date.now()))}`]
  if (event.created) lines.push(`CREATED:${stamp(new Date(event.created))}`)
  if (event.updated) lines.push(`LAST-MODIFIED:${stamp(new Date(event.updated))}`)
  if (event.recurringEventId) lines.push(recurrenceOf(event))
  if (start) lines.push(timeLine('DTSTART', start, repeats))
  if (event.end) lines.push(timeLine('DTEND', event.end, repeats))
  lines.push(...(event.recurrence ?? []).filter((l: string) => /^(RRULE|EXRULE|EXDATE|RDATE)[;:]/i.test(l)))
  if (event.status) lines.push(`STATUS:${event.status.toUpperCase()}`)
  if (event.summary) lines.push(`SUMMARY:${escapeText(event.summary)}`)
  if (event.location) lines.push(`LOCATION:${escapeText(event.location)}`)
  // For events Gmail created, Google gives other apps only a placeholder note pointing to Google Calendar.
  if (event.description && event.eventType !== 'fromGmail') lines.push(`DESCRIPTION:${escapeText(event.description)}`)
  if (event.eventType === 'fromGmail') lines.push(`${FROM_GMAIL}:TRUE`)
  if (event.guestsCanModify) lines.push(`${GUESTS_MODIFY}:TRUE`)
  const source = event.source?.url?.startsWith(GMAIL_SOURCE) && decodeURIComponent(event.source.url.slice(GMAIL_SOURCE.length))
  if (source) lines.push(`URL:${midOf(source)}`)
  if (event.transparency === 'transparent') lines.push('TRANSP:TRANSPARENT')
  const color = EVENT_COLORS.find((c) => c.google === event.colorId)?.color
  if (color) lines.push(`COLOR:${color}`)
  if (event.organizer?.email) lines.push(`ORGANIZER${cn(event.organizer.displayName)}:mailto:${event.organizer.email}`)
  // Google names a secondary calendar itself as the organizer of its events, and who made one only as its creator.
  if (event.organizer?.self && event.creator?.email) lines.push(`${CREATED_BY}:mailto:${event.creator.email}`)
  for (const a of event.attendees ?? []) if (a.email) lines.push(`ATTENDEE;PARTSTAT=${PARTSTAT[a.responseStatus] ?? 'NEEDS-ACTION'}${cn(a.displayName)}:mailto:${a.email}`)
  const meeting = event.hangoutLink ?? event.conferenceData?.entryPoints?.find((p: Json) => p.entryPointType === 'video')?.uri
  if (meeting) lines.push(`X-GOOGLE-CONFERENCE:${meeting}`)
  for (const a of event.attachments ?? []) if (a.fileUrl) lines.push(attachLine({ name: a.title, url: a.fileUrl, type: a.mimeType }))
  // With useDefault, the calendar's default reminders are left to Dispatch; an empty list of overrides means none.
  const reminders: Json[] | null = event.reminders?.useDefault === false ? (event.reminders.overrides ?? []).filter((r: Json) => r.method === 'popup') : null
  if (reminders && !reminders.length) lines.push(`${NO_ALARM}:TRUE`)
  for (const r of reminders ?? []) lines.push(...alarmLines(r.minutes))
  lines.push('END:VEVENT')
  return lines
}

const timeOf = (at: string, allDay: boolean | undefined, zone: string | null | undefined) => (allDay ? { date: at.slice(0, 10), dateTime: null } : { dateTime: new Date(at).toISOString(), timeZone: zone || undefined, date: null })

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
    body.attendees = draft.guests.filter((g) => g.address && addressKey(g.address) !== addressKey(account.email)).map((g) => ({ email: g.address, ...(g.name && { displayName: g.name }) }))
  }
  // Google supports only reminders before the start.
  if (Array.isArray(draft.reminders)) body.reminders = { useDefault: false, overrides: draft.reminders.filter((m) => m >= 0).map((minutes) => ({ method: 'popup', minutes })) }
  if (Array.isArray(draft.files)) body.attachments = draft.files.map((f) => ({ fileUrl: f.url, title: f.name, ...(f.type && { mimeType: f.type }) }))
  if (draft.free) body.transparency = 'transparent'
  if (draft.mail) body.source = { title: draft.mail.subject || t('The mail it was made from'), url: `${GMAIL_SOURCE}${encodeURIComponent(bareId(draft.mail.messageId))}` }
  if (draft.meeting) body.conferenceData = { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } }
  if ('repeat' in draft) body.recurrence = draft.repeat ? [`RRULE:${draft.repeat}`] : []
  if ('color' in draft) body.colorId = draft.color?.id ?? null
  if (draft.repeat) zonedHere(body)
  return body
}

function zonedHere(body: Json) {
  for (const at of [body.start, body.end]) if (at?.dateTime && !at.timeZone) at.timeZone = hereZone()
  return body
}

const eventsOf = (calendar: Calendar) => `calendars/${encodeURIComponent(calendar.remote)}/events`
const eventOf = (calendar: Calendar, id: string) => `${eventsOf(calendar)}/${encodeURIComponent(id)}`
const NOTIFY_GUESTS = { sendUpdates: 'all', conferenceDataVersion: 1, supportsAttachments: true }

const instanceId = (href: string, key: string) => `${href}_${key.length === 10 ? dateValue(key) : stamp(new Date(key))}`

const isRule = (line: string) => /^RRULE:/i.test(line)
const besidesRule = (recurrence: string[] = []) => recurrence.filter((l) => !isRule(l))

function splitAt(ics: string, key: string) {
  const read = calendarOf(ics)
  const master = read?.events.find((e) => !first(e, 'RECURRENCE-ID'))
  return (read && master && splitRule(master, read.zones, key)) || null
}

const endBefore = (account: CalendarAccount, path: string, split: { before: string }, others: string[], etag: string | null | undefined) =>
  google(account, path, NOTIFY_GUESTS, ifMatch(etag, { method: 'PATCH', body: { recurrence: [`RRULE:${split.before}`, ...others] } }))

export async function create(account: CalendarAccount, calendar: Calendar, draft: Draft): Promise<Written> {
  // Google files a time without a zone in the calendar's, which needn't be where the event was typed.
  const made = await google(account, eventsOf(calendar), NOTIFY_GUESTS, { method: 'POST', body: zonedHere(bodyOf(draft, account)) })
  return { href: made.id, resource: resourceOf(made.id, [made]) ?? undefined }
}

export async function move(account: CalendarAccount, calendar: Calendar, { href }: Pick<Target, 'href'>, to: Calendar): Promise<void> {
  await google(account, `${eventOf(calendar, href)}/move`,{ destination: to.remote, sendUpdates: 'none' }, { method: 'POST' })
}

function exdateOf(value: string) {
  const read = wallTime({ name: 'EXDATE', params: {}, value })
  return read && { at: read.wall, timed: !read.allDay, utc: value.endsWith('Z') }
}

function movedExdate(line: string, { allDay, zone, begins, by, wallShift, days, wasAllDay }: { allDay: boolean; zone: string | null; begins: number; by: number; wallShift: number; days: number; wasAllDay: boolean }) {
  const [, params = '', list] = line.match(/^EXDATE((?:;[^:]*)?):(.*)$/i) ?? []
  if (list == null) return line
  const values = list.split(',').map((v) => v.trim()).filter(Boolean)
  if (allDay !== wasAllDay) {
    const shifted = values.map(exdateOf).filter((read) => read != null).map(({ at, utc }) => startOfDayMs(utc && zone ? clockMs(at, zone) : at) + days * DAY_MS)
    if (allDay) return `EXDATE;VALUE=DATE:${shifted.map(dateValue).join(',')}`
    const clock = (zone ? clockMs(begins, zone) : begins) % DAY_MS
    return zone ? `EXDATE;TZID=${zone}:${shifted.map((d) => wallValue(d + clock)).join(',')}` : `EXDATE:${shifted.map((d) => `${wallValue(d + clock)}Z`).join(',')}`
  }
  const moved = values.map((v) => {
    const read = exdateOf(v)
    if (!read) return v
    if (!read.timed) return dateValue(read.at + days * DAY_MS)
    if (!read.utc) return wallValue(read.at + wallShift)
    return `${wallValue(zone ? instantOf(clockMs(read.at, zone) + wallShift, zone) : read.at + by)}Z`
  })
  return `EXDATE${params}:${moved.join(',')}`
}

export async function update(account: CalendarAccount, calendar: Calendar, resource: Target, draft: Draft, { which = 'all' }: { which?: Which } = {}): Promise<Written | undefined> {
  const { href, key, was, repeats, etag } = resource
  if (repeats && which === 'following') {
    const made = await following(account, calendar, resource, draft)
    if (made) return { made }
  }
  const one = repeats && which === 'one'
  const { repeat: _, ...alone } = draft
  const body = bodyOf(one ? alone : draft, account)
  const master = repeats && !one && ((draft.start && was) || 'repeat' in draft) ? await google(account, eventOf(calendar, href)) : null
  if (master && draft.repeat) body.recurrence.push(...besidesRule(master.recurrence))
  if (!repeats && draft.repeat && !draft.start && was) {
    const allDay = was.start.length === 10
    Object.assign(body, { start: timeOf(was.start, allDay, hereZone()), end: timeOf(was.end, allDay, hereZone()) })
  }
  if (repeats && !one && draft.start && was) {
    const by = Date.parse(draft.start) - Date.parse(was.start)
    const length = Date.parse(draft.end ?? draft.start) - Date.parse(draft.start)
    const from = master.start?.dateTime ?? master.start?.date
    const zone = master.start?.timeZone ?? draft.timeZone
    const clock = !draft.allDay && knownZone(zone) ? (zone as string) : null
    const begins = new Date(movedSeries(Date.parse(from), Date.parse(was.start), Date.parse(draft.start), clock).begins)
    body.start = draft.allDay ? { date: day(begins) } : { dateTime: begins.toISOString(), ...(zone && { timeZone: zone }) }
    body.end = draft.allDay ? { date: day(begins.getTime() + Math.max(length, DAY_MS)) } : { dateTime: new Date(begins.getTime() + length).toISOString(), ...(zone && { timeZone: zone }) }
    const dayOf = (instant: number) => startOfDayMs(clock ? clockMs(instant, clock) : instant)
    const [before, after] = [dayOf(Date.parse(from)), dayOf(begins.getTime())]
    const timed = { allDay: Boolean(draft.allDay), zone: clock, begins: begins.getTime() }
    const wallShift = clock ? clockMs(begins.getTime(), clock) - clockMs(Date.parse(from), clock) : by
    const exdates = (master.recurrence ?? []).some((r: string) => /^EXDATE[;:]/i.test(r))
    if (master.recurrence && (before !== after || (exdates && by !== 0))) {
      const moved: string[] = master.recurrence.map((r: string) =>
        isRule(r) ? r.replace(/^RRULE:(.*)$/i, (_, rule: string) =>`RRULE:${before === after ? rule : movedRule(rule, before, after)}`) : /^EXDATE[;:]/i.test(r) ? movedExdate(r, { ...timed, by, wallShift, days: Math.round((after - before) / DAY_MS), wasAllDay: !master.start?.dateTime }) : r,
      )
      body.recurrence = !('repeat' in draft) ? moved : draft.repeat ? [`RRULE:${draft.repeat}`, ...besidesRule(moved)] : []
    }
  }
  const path = eventOf(calendar, one ? instanceId(href, key) : href)
  if (body.attendees?.length) body.attendees = keepingAnswers(body.attendees, (await google(account, path)).attendees ?? [], account)
  if (one) return void (await google(account, path, NOTIFY_GUESTS, { method: 'PATCH', body }))
  const patched = await google(account, path, NOTIFY_GUESTS, ifMatch(etag, { method: 'PATCH', body }))
  return { etag: patched.etag ?? null }
}

function carried(event: Json): Json {
  const kept = ['summary', 'description', 'location', 'source', 'transparency', 'visibility', 'colorId', 'reminders', 'conferenceData', 'attachments', 'guestsCanModify', 'guestsCanInviteOthers', 'guestsCanSeeOtherGuests']
  const body = Object.fromEntries(kept.filter((k) => event[k] !== undefined).map((k) => [k, event[k]]))
  if (event.attendees) body.attendees = event.attendees.map(attendeeOf)
  return body
}

const attendeeOf = ({ email, displayName, optional, responseStatus, resource }: Json): Json => ({ email, displayName, optional, responseStatus, resource })

function keepingAnswers(attendees: Json[], before: Json[], account: CalendarAccount): Json[] {
  if (!attendees.length) return attendees
  const had = new Map(before.map((a) => [addressKey(a.email), attendeeOf(a)]))
  const own = had.get(addressKey(account.email))
  return [...(own ? [own] : []), ...attendees.map((a) => ({ ...had.get(addressKey(a.email)), ...a }))]
}

async function following(account: CalendarAccount, calendar: Calendar, { href, key, was, ics, etag }: Target, draft: Draft) {
  const split = splitAt(ics, key)
  if (!split) return false
  const path = eventOf(calendar, href)
  const series = await google(account, path)
  const others = besidesRule(series.recurrence)
  const allDay = draft.allDay ?? was.start.length === 10
  const zone = draft.timeZone ?? series.start?.timeZone ?? hereZone()
  const body = { ...carried(series), ...bodyOf(draft, account) }
  if (draft.guests) body.attendees = keepingAnswers(body.attendees, series.attendees ?? [], account)
  body.start = timeOf(draft.start ?? was.start, allDay, zone)
  body.end = timeOf(draft.end ?? was.end, allDay, zone)
  body.recurrence = draft.repeat === null ? [] : [`RRULE:${draft.repeat ?? split.after}`, ...others]
  const made = await google(account, eventsOf(calendar), NOTIFY_GUESTS, { method: 'POST', body })
  try {
    await endBefore(account, path, split, others, etag)
  } catch (error) {
    if (made?.id) await google(account, eventOf(calendar, made.id), NOTIFY_GUESTS, { method: 'DELETE' }).catch(() => {})
    throw error
  }
  return { href: made.id }
}

export async function remove(account: CalendarAccount, calendar: Calendar, { href, key, repeats, ics, etag }: Target, { which = 'all', untold = [] }: { which?: Which; untold?: string[] } = {}): Promise<void> {
  const split = repeats && which === 'following' && splitAt(ics, key)
  if (split) {
    const path = eventOf(calendar, href)
    return void (await endBefore(account, path, split, besidesRule((await google(account, path)).recurrence), etag))
  }
  const one = repeats && which === 'one'
  const path = eventOf(calendar, one ? instanceId(href, key) : href)
  let expected = one ? null : etag
  let tell = true
  if (untold.length) {
    const attendees: Json[] = (await google(account, path)).attendees ?? []
    const bounced = (a: Json) => untold.includes(addressKey(a.email))
    if (attendees.some(bounced)) expected = (await google(account, path, { sendUpdates: 'none' }, ifMatch(expected, { method: 'PATCH', body: { attendees: attendees.filter((a) => !bounced(a)) } }))).etag
    tell = attendees.some((a) => !bounced(a) && !a.self && !a.organizer && !a.resource)
  }
  await google(account, path, { sendUpdates: tell ? 'all' : 'none' }, ifMatch(expected, { method: 'DELETE' }))
}

export async function respond(account: CalendarAccount, calendar: Calendar, { href, key, repeats }: Pick<Target, 'href' | 'key' | 'repeats'>, answer: Rsvp, { tell = true, which = 'all' }: { tell?: boolean; which?: Answering } = {}): Promise<void> {
  const path = eventOf(calendar, repeats && which === 'one' ? instanceId(href, key) : href)
  const event = await google(account, path)
  // When invited at another of the account's addresses, Google may not flag the attendee as `self`.
  const ownAddresses = addressesOf(account)
  const isOwn = (a: Json) => a.self || ownAddresses.includes(addressKey(a.email))
  const attendees: Json[] = (event.attendees ?? []).map((a: Json) => (isOwn(a) ? { ...a, responseStatus: answer } : a))
  if (!attendees.some((a) => a.responseStatus === answer && isOwn(a))) throw new Error(t('You are not invited to that event.'))
  await google(account, path, { sendUpdates: tell ? 'all' : 'none' }, ifMatch(event.etag, { method: 'PATCH', body: { attendees } }))
}
