import { block, calendarOf, components, first, fold, readEvent, stamp, text } from './ical.js'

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

/**
 * The answer to an invitation from `me` ({ name, address }): accepted, tentative or declined, as an iCalendar REPLY.
 * It repeats what names the event and its time, and the time zones that time is in.
 */
export function replyTo(ics, me, answer, now = new Date()) {
  const calendar = components(ics).find((c) => c.name === 'VCALENDAR')
  const event = calendar?.children.filter((c) => c.name === 'VEVENT').find((e) => !first(e, 'RECURRENCE-ID'))
  if (!event || !ANSWERS[answer]) throw new Error('There is no invitation to answer.')
  const kept = event.lines.filter((l) => ['UID', 'SEQUENCE', 'DTSTART', 'DTEND', 'DURATION', 'RRULE', 'SUMMARY', 'ORGANIZER'].includes(l.name))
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
  return part ? part.content.toString('utf8') : null
}
