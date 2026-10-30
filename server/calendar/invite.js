import { block, calendarOf, components, first, fold, readEvent, stamp, text, wallIn } from './ical.js'
import { t } from '../words.js'

/*
 * Calendar invitations as mail carries them (iMIP, RFC 6047): an iCalendar part whose METHOD is REQUEST for an invitation,
 * CANCEL when it is called off, REPLY for a guest's answer, or PUBLISH for an event to note. Read as far as the reader shows
 * one, and answered with a REPLY that gives the guest's PARTSTAT, which the organizer's calendar takes in.
 */

const ANSWERS = { accepted: 'ACCEPTED', tentative: 'TENTATIVE', declined: 'DECLINED' }

/** The invitation in an iCalendar text, as the reader shows it; null if it holds no event. */
export function readInvite(ics) {
  const { calendar, events = [], zones } = calendarOf(ics) ?? {}
  // A repeating event comes with its changed occurrences, which name the one they change; the event itself names none.
  const event = events.find((e) => !first(e, 'RECURRENCE-ID')) ?? events[0]
  const read = event && readEvent(event, zones)
  if (!read) return null
  const method = (first(calendar, 'METHOD')?.value ?? 'PUBLISH').toUpperCase()
  return { method, ...read, cancelled: method === 'CANCEL' || read.cancelled }
}

// Outlook's UID for a meeting, its GlobalObjectId, where the four bytes after the class ID give an occurrence's day.
const OUTLOOK_UID = /^(040000008200E00074C5B7101A82E008)00000000([0-9A-F]+)$/i

/**
 * The UID Exchange keeps an occurrence by that an Outlook invitation changes alone: the meeting's with the occurrence's
 * day in it, where the invitation names the meeting's and the occurrence by its RECURRENCE-ID. Null for other invitations.
 */
export function occurrenceUid(ics) {
  const events = calendarOf(ics)?.events ?? []
  if (events.length !== 1) return null
  const outlook = text(events[0], 'UID').match(OUTLOOK_UID)
  const [, y, m, d] = first(events[0], 'RECURRENCE-ID')?.value.match(/^(\d{4})(\d\d)(\d\d)/) ?? []
  if (!outlook || !y) return null
  const day = [+y >> 8, +y & 255, +m, +d].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()
  return `${outlook[1]}${day}${outlook[2]}`
}

/**
 * The answer to an invitation from `me` ({ name, address }): accepted, tentative or declined, as an iCalendar REPLY.
 * It repeats what names the event and its time, and the time zones that time is in.
 */
export function replyTo(ics, me, answer, now = new Date()) {
  const calendar = components(ics).find((c) => c.name === 'VCALENDAR')
  // The repeating event, or else the one occurrence of it an invitation changes alone, which the answer names.
  const events = calendar?.children.filter((c) => c.name === 'VEVENT') ?? []
  const event = events.find((e) => !first(e, 'RECURRENCE-ID')) ?? events[0]
  if (!event || !ANSWERS[answer]) throw new Error(t('There is no invitation to answer.'))
  const kept = event.lines.filter((l) => ['UID', 'RECURRENCE-ID', 'SEQUENCE', 'DTSTART', 'DTEND', 'DURATION', 'RRULE', 'SUMMARY', 'ORGANIZER'].includes(l.name))
  const used = new Set(kept.map((l) => l.params.TZID).filter(Boolean))
  const zones = calendar.children.filter((z) => z.name === 'VTIMEZONE' && used.has(text(z, 'TZID')))
  const lines = [
    'BEGIN:VCALENDAR',
    'PRODID:-//Dispatch//Dispatch//EN',
    'VERSION:2.0',
    'METHOD:REPLY',
    ...zones.flatMap(block),
    'BEGIN:VEVENT',
    ...kept.map((l) => l.raw),
    `DTSTAMP:${stamp(now)}`,
    `ATTENDEE;PARTSTAT=${ANSWERS[answer]}${me.name ? `;CN="${me.name.replace(/"/g, "'")}"` : ''}:mailto:${me.address}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return lines.map(fold).join('\r\n') + '\r\n'
}

/** The words a reply's subject and text use for an answer. */
export const ANSWER_WORDS = { accepted: 'Accepted', tentative: 'Tentatively accepted', declined: 'Declined' }

/** The iCalendar text among a parsed message's parts that is its invitation: the calendar part, else an attached .ics. */
export function inviteText(attachments) {
  const calendar = (a) => /^text\/calendar$/i.test(a.contentType) || /^application\/ics$/i.test(a.contentType) || /\.ics$/i.test(a.filename ?? '')
  const part = attachments.find((a) => calendar(a) && !a.filename) ?? attachments.find(calendar)
  return part ? decoded(part) : null
}

/** A calendar part's text in the charset its Content-Type names; else UTF-8, or Windows-1252 where the bytes are no UTF-8. */
function decoded(part) {
  const named = part.headers?.get?.('content-type')?.params?.charset
  try {
    if (named) return new TextDecoder(String(named)).decode(part.content)
  } catch {
    // A charset it does not know is read as none is.
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(part.content)
  } catch {
    return new TextDecoder('windows-1252').decode(part.content)
  }
}

/**
 * An invitation to an event of one's own in a resource, as iMIP mails it to its guests: METHOD:REQUEST with the event as it
 * is now, or CANCEL when it is called off; `key` names one occurrence of a repeating event, cancelled alone.
 */
export function requestFor(ics, uid, { method = 'REQUEST', key = null } = {}) {
  const calendar = components(ics).find((c) => c.name === 'VCALENDAR')
  const events = (calendar?.children ?? []).filter((c) => c.name === 'VEVENT' && text(c, 'UID') === uid)
  if (!events.length) throw new Error(t('There is no event to invite to.'))
  const zones = calendar.children.filter((c) => c.name === 'VTIMEZONE')
  const head = ['BEGIN:VCALENDAR', 'PRODID:-//Dispatch//Dispatch//EN', 'VERSION:2.0', `METHOD:${method}`, ...zones.flatMap(block)]
  let body
  if (method === 'CANCEL') {
    const master = events.find((e) => !first(e, 'RECURRENCE-ID')) ?? events[0]
    const sequence = (Number(text(master, 'SEQUENCE')) || 0) + 1
    const kept = master.lines.filter((l) => ['UID', 'DTSTART', 'DTEND', 'DURATION', 'RRULE', 'SUMMARY', 'ORGANIZER', 'ATTENDEE'].includes(l.name)).map((l) => l.raw)
    const recurrence = key && occurrenceLine(master, key)
    body = ['BEGIN:VEVENT', ...kept.filter((l) => !(recurrence && /^RRULE/i.test(l))), ...(recurrence ? [recurrence] : []), `SEQUENCE:${sequence}`, `DTSTAMP:${stamp(new Date())}`, 'STATUS:CANCELLED', 'END:VEVENT']
  } else body = events.flatMap((e) => block({ ...e, lines: e.lines.filter((l) => l.name !== 'DTSTAMP').concat({ raw: `DTSTAMP:${stamp(new Date())}` }) }))
  return [...head, ...body, 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n'
}

/** A RECURRENCE-ID for the occurrence at `key`, written as the event's DTSTART is. */
function occurrenceLine(master, key) {
  const start = first(master, 'DTSTART')
  if (key.length === 10) return `RECURRENCE-ID;VALUE=DATE:${key.replace(/-/g, '')}`
  const tzid = start?.params.TZID?.replace(/^\//, '')
  const wall = tzid && wallIn(Date.parse(key), tzid)
  return wall ? `RECURRENCE-ID;TZID=${tzid}:${wall}` : `RECURRENCE-ID:${stamp(new Date(key))}`
}
