import { needsAccess } from './apis.js'
import { CALENDAR_SCOPE } from './graph.js'
import { fold, stamp } from './ical.js'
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

/** Graph at `url`, a path or a link it gave, in UTC, so that times come as instants. */
async function graph(account, url) {
  const response = await fetch(url.startsWith('http') ? url : `${GRAPH}/${url}`, {
    headers: { authorization: `Bearer ${await token(account)}`, prefer: 'outlook.timezone="UTC", odata.maxpagesize=200' },
    signal: AbortSignal.timeout(TIMEOUT),
  }).catch((error) => {
    throw new Error(error.name === 'TimeoutError' ? 'Microsoft took too long to answer.' : 'Could not reach Microsoft.')
  })
  const answer = await response.json().catch(() => ({}))
  if (response.ok) return answer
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
  let deltaLink = null
  for (let url = start; url; ) {
    const page = await graph(account, url)
    for (const event of page.value ?? []) {
      if (event['@removed'] || event.isCancelled) removed.push(event.id)
      else changed.push({ href: event.id, etag: event['@odata.etag'] ?? null, ics: icsOf(account, event) })
    }
    url = page['@odata.nextLink']
    deltaLink = page['@odata.deltaLink'] ?? deltaLink
  }
  const cursor = deltaLink && JSON.stringify({ deltaLink, from })
  return everything ? { cursor, all: changed } : { cursor, changed, removed }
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
  if (event.bodyPreview) lines.push(`DESCRIPTION:${escape(event.bodyPreview)}`)
  if (event.showAs === 'free') lines.push('TRANSP:TRANSPARENT')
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
  lines.push('END:VEVENT', 'END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}
