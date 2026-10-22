import { needsAccess } from './apis.js'
import { block, components, first, fold, stamp, wallIn } from './ical.js'
import { NO_ALARM } from './events.js'
import { accessToken, GOOGLE_CALENDAR_SCOPES, hasScope } from './oauth.js'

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
const NO_ACCESS = 'Dispatch may not read this account’s calendars yet. Sign in again to allow it.'

/** Where the API is asked, for the tests' stand-in. */
export const useApi = (url) => (API = url)

/** Whether an account's calendars come from here: a Google account whose calendars are shown. */
export const of = (account) => account?.kind === 'google' && Boolean(account.calendar?.url)

/** Throws, for the UI to offer to sign in again, unless the account has allowed Dispatch its calendars. */
export async function checkAccess(account) {
  for (const scope of GOOGLE_CALENDAR_SCOPES) if (!(await hasScope(account, scope))) throw needsAccess('google', NO_ACCESS, 'calendars')
  return API
}

async function google(account, path, params = {}, { method = 'GET', body } = {}) {
  const url = new URL(`${API}/${path}`)
  for (const [key, value] of Object.entries(params)) if (value != null) url.searchParams.set(key, String(value))
  const response = await fetch(url, {
    method,
    headers: { authorization: `Bearer ${await accessToken(account)}`, ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT),
  }).catch((error) => {
    throw new Error(error.name === 'TimeoutError' ? 'Google Calendar took too long to answer.' : 'Could not reach Google Calendar.')
  })
  const answer = response.status === 204 ? {} : await response.json().catch(() => ({}))
  if (response.ok) return answer
  // An event deleted twice is gone, as asked.
  if (method === 'DELETE' && response.status === 410) return {}
  const reasons = [...(answer.error?.details ?? []), ...(answer.error?.errors ?? [])].map((d) => d.reason)
  if (reasons.some((r) => r === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' || r === 'insufficientPermissions')) throw needsAccess('google', NO_ACCESS, 'calendars')
  throw Object.assign(new Error(answer.error?.message ?? `Google Calendar answered ${response.status}.`), { status: response.status })
}

/** Every page of a listing, and the sync token its last page gives. */
async function all(account, path, params) {
  const items = []
  let pageToken
  let syncToken = null
  do {
    const page = await google(account, path, { ...params, pageToken })
    items.push(...(page.items ?? []))
    pageToken = page.nextPageToken
    syncToken = page.nextSyncToken ?? syncToken
  } while (pageToken)
  return { items, syncToken }
}

/** The calendars in the account's list: [{ remote, name, color, writable }]. */
export async function calendars(account) {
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
 * What changed in a calendar since its cursor, a sync token: all of it the first time, or when Google has forgotten the
 * token (410). `calendar.stored(href)` gives a resource as it is kept, which a changed occurrence is written into.
 */
export async function changes(account, calendar) {
  try {
    return await sync(account, calendar, calendar.cursor)
  } catch (error) {
    if (error.status === 410 && calendar.cursor) return sync(account, calendar, null)
    throw error
  }
}

async function sync(account, calendar, token) {
  const path = `calendars/${encodeURIComponent(calendar.remote)}/events`
  // Without a token, what is cancelled is left out, but for the occurrences of repeating events that are.
  const { items, syncToken } = await all(account, path, { maxResults: 2500, singleEvents: false, ...(token ? { syncToken: token } : { showDeleted: false }) })
  const series = Map.groupBy(items, (e) => e.recurringEventId ?? e.id)
  if (!token) return { cursor: syncToken, all: [...series].map(([href, events]) => resourceOf(href, events)).filter(Boolean) }
  const changed = []
  const removed = []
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
function resourceOf(href, events, stored) {
  const vevents = new Map()
  for (const old of stored ? (components(stored)[0]?.children ?? []).filter((c) => c.name === 'VEVENT') : []) {
    vevents.set(first(old, 'RECURRENCE-ID')?.value ?? '', block(old))
  }
  for (const event of events) {
    const lines = veventOf(event)
    vevents.set(event.recurringEventId ? recurrenceOf(event).split(':').pop() : '', lines)
  }
  if (!vevents.size) return null
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Dispatch//Google Calendar//EN', ...[...vevents.values()].flat(), 'END:VCALENDAR']
  return { href, etag: events.at(-1)?.etag ?? null, ics: lines.map(fold).join('\r\n') + '\r\n' }
}

const escape = (text = '') => text.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')
const name = (person) => (person.displayName ? `;CN="${person.displayName.replace(/"/g, "'")}"` : '')
const PARTSTAT = { needsAction: 'NEEDS-ACTION', accepted: 'ACCEPTED', declined: 'DECLINED', tentative: 'TENTATIVE' }

/**
 * A start, end or original start as an iCalendar line: a day; or, for an event that repeats, a wall time in its zone, so
 * that its rule keeps the time of day; or else the instant, in UTC.
 */
function timeLine(field, time, repeats) {
  if (time.date) return `${field};VALUE=DATE:${time.date.replace(/-/g, '')}`
  const wall = repeats && time.timeZone && wallIn(time.dateTime, time.timeZone)
  return wall ? `${field};TZID=${time.timeZone}:${wall}` : `${field}:${stamp(new Date(time.dateTime))}`
}

/** The RECURRENCE-ID of an occurrence Google lists apart: when its event's rule has it start, in UTC or as a day. */
const recurrenceOf = (event) => timeLine('RECURRENCE-ID', event.originalStartTime, false)

/** A Google event as the lines of a VEVENT. */
function veventOf(event) {
  const repeats = Boolean(event.recurrence?.length)
  const start = event.start ?? event.originalStartTime
  const lines = ['BEGIN:VEVENT', `UID:${event.iCalUID ?? event.id}`, `DTSTAMP:${stamp(new Date(event.updated ?? Date.now()))}`]
  if (event.recurringEventId) lines.push(recurrenceOf(event))
  if (start) lines.push(timeLine('DTSTART', start, repeats))
  if (event.end) lines.push(timeLine('DTEND', event.end, repeats))
  lines.push(...(event.recurrence ?? []).filter((l) => /^(RRULE|EXRULE|EXDATE|RDATE)[;:]/i.test(l)))
  if (event.status) lines.push(`STATUS:${event.status.toUpperCase()}`)
  if (event.summary) lines.push(`SUMMARY:${escape(event.summary)}`)
  if (event.location) lines.push(`LOCATION:${escape(event.location)}`)
  if (event.description) lines.push(`DESCRIPTION:${escape(event.description)}`)
  if (event.transparency === 'transparent') lines.push('TRANSP:TRANSPARENT')
  if (event.organizer?.email) lines.push(`ORGANIZER${name(event.organizer)}:mailto:${event.organizer.email}`)
  for (const a of event.attendees ?? []) if (a.email) lines.push(`ATTENDEE;PARTSTAT=${PARTSTAT[a.responseStatus] ?? 'NEEDS-ACTION'}${name(a)}:mailto:${a.email}`)
  const meeting = event.hangoutLink ?? event.conferenceData?.entryPoints?.find((p) => p.entryPointType === 'video')?.uri
  if (meeting) lines.push(`X-GOOGLE-CONFERENCE:${meeting}`)
  // The calendar's own reminders are Dispatch's ten minutes; those the event sets are its own, and none is none.
  const reminders = event.reminders?.useDefault === false ? (event.reminders.overrides ?? []).filter((r) => r.method === 'popup') : null
  if (reminders && !reminders.length) lines.push(`${NO_ALARM}:TRUE`)
  for (const r of reminders ?? []) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Reminder', `TRIGGER:-PT${r.minutes}M`, 'END:VALARM')
  lines.push('END:VEVENT')
  return lines
}

// --- Writing

/** A draft's time as Google has one: a day, or an instant with the zone it was given in. */
const timeOf = (at, allDay, zone) => (allDay ? { date: at.slice(0, 10), dateTime: null } : { dateTime: new Date(at).toISOString(), timeZone: zone || undefined, date: null })

/** A draft (see events.js) as the fields of a Google event, those it gives. */
function bodyOf(draft, account) {
  const body = {}
  if (typeof draft.summary === 'string') body.summary = draft.summary.trim()
  if (typeof draft.location === 'string') body.location = draft.location.trim()
  if (typeof draft.description === 'string') body.description = draft.description.trim()
  if (draft.start) {
    const end = draft.end && draft.end > draft.start ? draft.end : draft.start
    body.start = timeOf(draft.start, draft.allDay, draft.timeZone)
    body.end = timeOf(end, draft.allDay, draft.timeZone)
  }
  if (Array.isArray(draft.guests)) {
    body.attendees = draft.guests.filter((g) => g.address && g.address.toLowerCase() !== account.email.toLowerCase()).map((g) => ({ email: g.address, ...(g.name && { displayName: g.name }) }))
  }
  if ('reminder' in draft) {
    body.reminders = typeof draft.reminder === 'number' ? { useDefault: false, overrides: [{ method: 'popup', minutes: draft.reminder }] } : draft.reminder === 'none' ? { useDefault: false, overrides: [] } : { useDefault: true }
  }
  if (draft.meeting) body.conferenceData = { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } }
  return body
}

const eventsOf = (calendar) => `calendars/${encodeURIComponent(calendar.remote)}/events`
// Guests hear of what changes, and a Meet link is made when asked for.
const TELL = { sendUpdates: 'all', conferenceDataVersion: 1 }

/** An occurrence of a repeating event by Google's ID for it: the event's, and when its rule has it start. */
const instanceId = (href, key) => `${href}_${key.length === 10 ? key.replace(/-/g, '') : stamp(new Date(key))}`

/** Makes an event in a calendar from a draft; returns its ID, which names its resource. */
export async function create(account, calendar, draft) {
  const made = await google(account, eventsOf(calendar), TELL, { method: 'POST', body: bodyOf(draft, account) })
  return { href: made.id }
}

/**
 * Changes the occurrence `key` of the event `href` (see calendars.js), or with `which` 'all' the event and every occurrence,
 * moved by as much as this one is from `was` ({ start, end }).
 */
export async function update(account, calendar, { href, key, was, repeats }, draft, { which = 'all' } = {}) {
  const one = repeats && which === 'one'
  const body = bodyOf(draft, account)
  if (repeats && !one && draft.start && was) {
    // The event's own start moves by as much, in its own zone.
    const master = await google(account, `${eventsOf(calendar)}/${encodeURIComponent(href)}`)
    const by = Date.parse(draft.start) - Date.parse(was.start)
    const length = Date.parse(draft.end ?? draft.start) - Date.parse(draft.start)
    const from = master.start?.dateTime ?? master.start?.date
    const begins = new Date(Date.parse(from) + by)
    const zone = master.start?.timeZone ?? draft.timeZone
    body.start = draft.allDay ? { date: begins.toISOString().slice(0, 10) } : { dateTime: begins.toISOString(), ...(zone && { timeZone: zone }) }
    body.end = draft.allDay ? { date: new Date(begins.getTime() + Math.max(length, 86_400_000)).toISOString().slice(0, 10) } : { dateTime: new Date(begins.getTime() + length).toISOString(), ...(zone && { timeZone: zone }) }
  }
  const id = one ? instanceId(href, key) : href
  await google(account, `${eventsOf(calendar)}/${encodeURIComponent(id)}`, TELL, { method: 'PATCH', body })
}

/**
 * Deletes the occurrence `key` of the event `href`, or the event, telling its guests but those `untold`. Google mails every
 * guest an event has, so they are taken off it first without a word, and nobody is told when no one else is left.
 */
export async function remove(account, calendar, { href, key, repeats }, { which = 'all', untold = [] } = {}) {
  const id = repeats && which === 'one' ? instanceId(href, key) : href
  const path = `${eventsOf(calendar)}/${encodeURIComponent(id)}`
  let tell = true
  if (untold.length) {
    const attendees = (await google(account, path)).attendees ?? []
    const bounced = (a) => untold.includes(a.email?.toLowerCase())
    if (attendees.some(bounced)) await google(account, path, { sendUpdates: 'none' }, { method: 'PATCH', body: { attendees: attendees.filter((a) => !bounced(a)) } })
    tell = attendees.some((a) => !bounced(a) && !a.self && !a.organizer && !a.resource)
  }
  await google(account, path, { sendUpdates: tell ? 'all' : 'none' }, { method: 'DELETE' })
}

/** Answers an invitation in the calendar as the account: accepted, tentative or declined; Google tells the organizer. */
export async function respond(account, calendar, { href }, answer) {
  const path = `${eventsOf(calendar)}/${encodeURIComponent(href)}`
  const event = await google(account, path)
  const me = account.email.toLowerCase()
  const status = { accepted: 'accepted', tentative: 'tentative', declined: 'declined' }[answer]
  const attendees = (event.attendees ?? []).map((a) => (a.self || a.email?.toLowerCase() === me ? { ...a, responseStatus: status } : a))
  if (!attendees.some((a) => a.responseStatus === status && (a.self || a.email?.toLowerCase() === me))) throw new Error('You are not invited to that event.')
  await google(account, path, { sendUpdates: 'all' }, { method: 'PATCH', body: { attendees } })
}
