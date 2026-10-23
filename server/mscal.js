import { needsAccess } from './apis.js'
import { CALENDAR_SCOPE } from './graph.js'
import { NO_ALARM } from './events.js'
import { htmlToText } from './format.js'
import { calendarOf, fold, stamp, text, wallIn } from './ical.js'
import { accessToken } from './oauth.js'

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
const DAY = 86_400_000
const BEHIND = 183 * DAY
const AHEAD = 548 * DAY
const AGAIN = 30 * DAY
// The line that names, in an occurrence's iCalendar, the series it is one of.
export const SERIES = 'X-DISPATCH-SERIES'
const NO_ACCESS = 'Dispatch may not read this account’s calendars yet. Sign in again to allow it; at work or school, your organisation’s admin may have to approve it first.'

/** Where Graph is asked, for the tests' stand-in. */
export const useGraph = (url) => (GRAPH = url)

/** Whether an account's calendars come from here: a Microsoft account whose calendars are shown. */
export const of = (account) => account?.kind === 'microsoft' && Boolean(account.calendar?.url)

/** A token for the calendars; Microsoft refuses it, with an AADSTS error, until the account or its admin has consented. */
async function token(account) {
  return accessToken(account, CALENDAR_SCOPE).catch((error) => {
    throw /AADSTS\d+/.test(error.message) ? needsAccess('microsoft', NO_ACCESS, 'calendars') : error
  })
}

/** Throws, for the UI to offer to sign in again, unless Microsoft gives the account a token for its calendars. */
export async function checkAccess(account) {
  await token(account)
  return GRAPH
}

/** Graph at `url`, a path or a link it gave, in UTC, so that times come as instants, and with events' notes as plain text. */
async function graph(account, url, { method = 'GET', body } = {}) {
  const response = await fetch(url.startsWith('http') ? url : `${GRAPH}/${url}`, {
    method,
    headers: {
      authorization: `Bearer ${await token(account)}`,
      prefer: 'outlook.timezone="UTC", outlook.body-content-type="text", odata.maxpagesize=200',
      ...(body && { 'content-type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT),
  }).catch((error) => {
    throw new Error(error.name === 'TimeoutError' ? 'Microsoft took too long to answer.' : 'Could not reach Microsoft.')
  })
  const answer = response.status === 202 || response.status === 204 ? {} : await response.json().catch(() => ({}))
  if (response.ok) return answer
  if (method === 'DELETE' && response.status === 404) return {}
  if (response.status === 403 || response.status === 401) throw needsAccess('microsoft', NO_ACCESS, 'calendars')
  throw Object.assign(new Error(answer.error?.message ?? `Microsoft answered ${response.status}.`), { status: response.status, code: answer.error?.code })
}

/** The account's calendars: [{ remote, name, color, writable }]. */
export async function calendars(account) {
  const found = []
  for (let url = 'me/calendars?$top=200'; url; ) {
    const page = await graph(account, url)
    found.push(...(page.value ?? []))
    url = page['@odata.nextLink']
  }
  return found.map((c) => ({ remote: c.id, name: c.name || 'Calendar', color: c.hexColor?.match(/^#[0-9a-f]{6}$/i)?.[0] ?? null, writable: c.canEdit !== false }))
}

/**
 * What changed in a calendar since its cursor, { deltaLink, from }: all of it the first time, when the span has moved on,
 * or when Graph no longer knows the link (410, or a sync state it has lost).
 */
export async function changes(account, calendar) {
  const cursor = parse(calendar.cursor)
  if (cursor && Date.now() - cursor.from < BEHIND + AGAIN) {
    try {
      return await sync(account, cursor.deltaLink, cursor.from, false)
    } catch (error) {
      if (error.status !== 410 && !/SyncState|resync/i.test(error.code ?? '')) throw error
    }
  }
  const from = Date.now() - BEHIND
  const span = new URLSearchParams({ startDateTime: new Date(from).toISOString(), endDateTime: new Date(from + BEHIND + AHEAD).toISOString() })
  return sync(account, `me/calendars/${encodeURIComponent(calendar.remote)}/calendarView/delta?${span}`, from, true)
}

const parse = (cursor) => {
  try {
    const read = JSON.parse(cursor)
    return read?.deltaLink ? read : null
  } catch {
    return null
  }
}

async function sync(account, start, from, everything) {
  const changed = []
  const removed = []
  const series = new Map()
  let deltaLink = null
  for (let url = start; url; ) {
    const page = await graph(account, url)
    for (const event of page.value ?? []) {
      // A meeting its organizer called off stays in a guest's calendar, as Outlook keeps it, until they remove it.
      if (event['@removed']) removed.push(event.id)
      else changed.push({ href: event.id, etag: event['@odata.etag'] ?? null, ics: icsOf(account, await filledIn(account, event, series)) })
    }
    url = page['@odata.nextLink']
    deltaLink = page['@odata.deltaLink'] ?? deltaLink
  }
  const cursor = deltaLink && JSON.stringify({ deltaLink, from })
  return everything ? { cursor, all: changed } : { cursor, changed, removed }
}

// What an occurrence takes from its series: all of it but what is the series' alone, and what the occurrence has itself.
const SERIES_ONLY = new Set(['id', 'type', 'start', 'end', 'recurrence', 'seriesMasterId', 'originalStart', 'originalStartTimeZone', 'originalEndTimeZone', '@odata.etag'])

/**
 * An event as the delta gives it, with what it leaves out of an occurrence of a series: no more than its ID, times, type
 * and series, without a title. A plain occurrence takes the rest from its series, fetched once a sync (`series`); one
 * changed alone, an exception, is fetched itself, as its title or place may be its own. A series gone since keeps it as it came.
 */
async function filledIn(account, event, series) {
  if (!event.seriesMasterId || 'subject' in event) return event
  const read = (id) => graph(account, `me/events/${encodeURIComponent(id)}`).catch((error) => (error.status === 404 ? null : Promise.reject(error)))
  if (event.type === 'exception') return { ...(await read(event.id)), ...event }
  if (!series.has(event.seriesMasterId)) series.set(event.seriesMasterId, read(event.seriesMasterId))
  const master = await series.get(event.seriesMasterId)
  if (!master) return event
  return { ...Object.fromEntries(Object.entries(master).filter(([key]) => !SERIES_ONLY.has(key))), ...event }
}

const escape = (text = '') => text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
const name = (who) => (who?.name ? `;CN="${who.name.replace(/"/g, "'")}"` : '')
const PARTSTAT = { accepted: 'ACCEPTED', tentativelyAccepted: 'TENTATIVE', declined: 'DECLINED', organizer: 'ACCEPTED' }

/** A time as Graph gives it in UTC ("2026-10-22T08:00:00.0000000"), as an iCalendar value: an instant, or a day alone. */
function valueOf(time, allDay) {
  const at = time?.dateTime?.replace(/\.\d+$/, '')
  if (!at) return null
  if (allDay) return { params: ';VALUE=DATE', value: at.slice(0, 10).replace(/-/g, '') }
  return { params: '', value: stamp(new Date(`${at}Z`)) }
}

/** An occurrence from Graph as a calendar of one VEVENT; one of a series names, as its RECURRENCE-ID, when it would have started. */
function icsOf(account, event) {
  const start = valueOf(event.start, event.isAllDay)
  const end = valueOf(event.end, event.isAllDay)
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Dispatch//Microsoft Graph//EN', 'BEGIN:VEVENT', `UID:${event.iCalUId ?? event.id}`, `DTSTAMP:${stamp(new Date(event.lastModifiedDateTime ?? Date.now()))}`]
  if (start) lines.push(`DTSTART${start.params}:${start.value}`)
  if (end) lines.push(`DTEND${end.params}:${end.value}`)
  if (event.type === 'occurrence' || event.type === 'exception') {
    const original = event.originalStart ? { params: event.isAllDay ? ';VALUE=DATE' : '', value: event.isAllDay ? event.originalStart.slice(0, 10).replace(/-/g, '') : stamp(new Date(event.originalStart)) } : start
    if (original) lines.push(`RECURRENCE-ID${original.params}:${original.value}`)
  }
  if (event.subject) lines.push(`SUMMARY:${escape(event.subject)}`)
  const where = event.location?.displayName || (event.locations ?? []).map((l) => l.displayName).filter(Boolean).join('; ')
  if (where) lines.push(`LOCATION:${escape(where)}`)
  const notes = notesOf(event)
  if (notes) lines.push(`DESCRIPTION:${escape(notes)}`)
  if (event.showAs === 'free') lines.push('TRANSP:TRANSPARENT')
  if (event.isCancelled) lines.push('STATUS:CANCELLED')
  if (event.organizer?.emailAddress?.address) lines.push(`ORGANIZER${name(event.organizer.emailAddress)}:mailto:${event.organizer.emailAddress.address}`)
  const me = account.email.toLowerCase()
  for (const a of event.attendees ?? []) {
    const address = a.emailAddress?.address
    if (!address || address.toLowerCase() === me) continue
    lines.push(`ATTENDEE;PARTSTAT=${PARTSTAT[a.status?.response] ?? 'NEEDS-ACTION'}${name(a.emailAddress)}:mailto:${address}`)
  }
  // How the account answered is Graph's own, as its attendee line says it for others.
  if (event.responseStatus?.response && event.responseStatus.response !== 'none' && !event.isOrganizer) {
    lines.push(`ATTENDEE;PARTSTAT=${PARTSTAT[event.responseStatus.response] ?? 'NEEDS-ACTION'}:mailto:${me}`)
  }
  const meeting = event.onlineMeeting?.joinUrl ?? event.onlineMeetingUrl
  if (meeting) lines.push(`URL:${meeting}`)
  // An occurrence names its series, which changes all of them; and whether, and when, it reminds.
  if (event.seriesMasterId) lines.push(`${SERIES}:${event.seriesMasterId}`)
  if (event.isReminderOn === false) lines.push(`${NO_ALARM}:TRUE`)
  else if (Number.isFinite(event.reminderMinutesBeforeStart)) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Reminder', `TRIGGER:-PT${event.reminderMinutesBeforeStart}M`, 'END:VALARM')
  lines.push('END:VEVENT', 'END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}

/**
 * An event's notes, all of them, as text: its body, which Graph gives as text when asked to, or else as HTML. Its
 * bodyPreview has only the first 255 characters, which sent back as the notes would lose the rest, and a meeting's join link.
 */
function notesOf(event) {
  const { content, contentType } = event.body ?? {}
  if (!content) return event.bodyPreview ?? ''
  return (contentType?.toLowerCase() === 'html' ? htmlToText(content) : content).replace(/\r\n?/g, '\n').trim()
}

// --- Writing

const here = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** A draft's time as Graph takes one: a wall time and its zone; a day's midnight here, all day. */
function timeOf(at, allDay, zone) {
  if (allDay) return { dateTime: `${at.slice(0, 10)}T00:00:00`, timeZone: here() }
  const wall = zone && wallIn(Date.parse(at), zone)
  if (!wall) return { dateTime: new Date(at).toISOString().replace(/Z$/, ''), timeZone: 'UTC' }
  return { dateTime: wall.replace(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/, '$1-$2-$3T$4:$5:$6'), timeZone: zone }
}

/** A draft (see events.js) as the fields of a Graph event, those it gives. */
function bodyOf(draft, account) {
  const body = {}
  if (typeof draft.summary === 'string') body.subject = draft.summary.trim()
  if (typeof draft.location === 'string') body.location = { displayName: draft.location.trim() }
  if (typeof draft.description === 'string') body.body = { contentType: 'text', content: draft.description.trim() }
  if (draft.start) {
    body.isAllDay = Boolean(draft.allDay)
    body.start = timeOf(draft.start, draft.allDay, draft.timeZone)
    body.end = timeOf(draft.end && draft.end > draft.start ? draft.end : draft.start, draft.allDay, draft.timeZone)
  }
  if (Array.isArray(draft.guests)) {
    body.attendees = draft.guests
      .filter((g) => g.address && g.address.toLowerCase() !== account.email.toLowerCase())
      .map((g) => ({ emailAddress: { address: g.address, ...(g.name && { name: g.name }) }, type: 'required' }))
  }
  if (typeof draft.reminder === 'number') Object.assign(body, { isReminderOn: true, reminderMinutesBeforeStart: draft.reminder })
  else if (draft.reminder === 'none') body.isReminderOn = false
  if (draft.meeting) body.isOnlineMeeting = true
  return body
}

/** The series an occurrence kept as `ics` is one of, or the event itself. */
const seriesOf = ({ href, ics }) => ics?.match(new RegExp(`^${SERIES}:(.+)$`, 'm'))?.[1].trim() ?? href

/** Makes an event in a calendar from a draft; Graph invites its guests itself. */
export async function create(account, calendar, draft) {
  const made = await graph(account, `me/calendars/${encodeURIComponent(calendar.remote)}/events`, { method: 'POST', body: bodyOf(draft, account) })
  return { href: made.id }
}

/**
 * Changes an occurrence (a resource of its own here), or with `which` 'all' its series, moved by as much as this one is
 * from `was` ({ start, end }).
 */
export async function update(account, calendar, resource, draft, { which = 'all' } = {}) {
  const { href, was, repeats } = resource
  const body = bodyOf(draft, account)
  // Notes as they were stay as Outlook has them, in HTML with a meeting's join block, rather than as their text.
  const event = resource.ics && calendarOf(resource.ics)?.events[0]
  if (body.body && event && body.body.content === text(event, 'DESCRIPTION')) delete body.body
  if (!repeats || which === 'one') return void (await graph(account, `me/events/${encodeURIComponent(href)}`, { method: 'PATCH', body }))
  const series = seriesOf(resource)
  if (draft.start && was) {
    const master = await graph(account, `me/events/${encodeURIComponent(series)}`)
    const by = Date.parse(draft.start) - Date.parse(was.start)
    const length = Date.parse(draft.end ?? draft.start) - Date.parse(draft.start)
    const begins = Date.parse(`${master.start.dateTime.replace(/\.\d+$/, '')}Z`) + by
    body.start = timeOf(new Date(begins).toISOString(), draft.allDay, draft.timeZone)
    body.end = timeOf(new Date(begins + length).toISOString(), draft.allDay, draft.timeZone)
    // The series starts on the day its first occurrence now does, on the clock its start is given in.
    if (master.recurrence?.range) body.recurrence = { ...master.recurrence, range: { ...master.recurrence.range, startDate: body.start.dateTime.slice(0, 10) } }
  }
  await graph(account, `me/events/${encodeURIComponent(series)}`, { method: 'PATCH', body })
}

/** Deletes an occurrence, or its series; Graph tells the guests. */
export async function remove(account, calendar, resource, { which = 'all' } = {}) {
  const id = resource.repeats && which !== 'one' ? seriesOf(resource) : resource.href
  await graph(account, `me/events/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

/** Answers an invitation in the calendar, all of a series: accepted, tentative or declined; Graph tells the organizer. */
export async function respond(account, calendar, resource, answer) {
  const action = { accepted: 'accept', tentative: 'tentativelyAccept', declined: 'decline' }[answer]
  await graph(account, `me/events/${encodeURIComponent(seriesOf(resource))}/${action}`, { method: 'POST', body: { sendResponse: true } })
}
