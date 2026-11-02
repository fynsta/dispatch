import { block, calendarOf, cn, components, escapeText, first, fold, readEvent, stamp, text, time, wallIn } from './ical.ts'
import { t } from '../words.ts'

/*
 * Calendar invitations as mail carries them (iMIP, RFC 6047): an iCalendar part whose METHOD is REQUEST for an invitation,
 * CANCEL when it is called off, REPLY for a guest's answer, COUNTER for a guest proposing another time, DECLINECOUNTER for
 * the organizer keeping theirs, or PUBLISH for an event to note. Read as far as the reader shows one, and answered with a
 * REPLY that gives the guest's PARTSTAT, which the organizer's calendar takes in.
 */

export type Component = import('./ical.ts').Component

export type Line = import('./ical.ts').Line

export type Person = import('../api/mail.js').Person

const ANSWERS: Record<string, string> = { accepted: 'ACCEPTED', tentative: 'TENTATIVE', declined: 'DECLINED' }

/**
 * The invitation in an iCalendar text, as the reader shows it; null if it holds no event.
 */
export function readInvite(ics: string) {
  const { calendar, events = [], zones } = calendarOf(ics) ?? {}
  // A repeating event comes with its changed occurrences, which name the one they change; the event itself names none.
  const event = events.find((e) => !first(e, 'RECURRENCE-ID')) ?? events[0]
  const read = event && readEvent(event, zones)
  if (!calendar || !read) return null
  const method = (first(calendar, 'METHOD')?.value ?? 'PUBLISH').toUpperCase()
  // What a guest said with their answer or proposal, which Google gives on their line; and the occurrence of a repeating
  // event one names.
  const guestSaid = ['REPLY', 'COUNTER'].includes(method) ? event.lines.find((l) => l.name === 'ATTENDEE' && l.params['X-RESPONSE-COMMENT'])?.params['X-RESPONSE-COMMENT'] : ''
  const comment = text(event, 'COMMENT') || guestSaid?.trim() || ''
  const occurrence = time(first(event, 'RECURRENCE-ID'), zones)?.at
  return { method, ...read, ...(comment && { comment }), ...(occurrence && { occurrence }), cancelled: method === 'CANCEL' || read.cancelled }
}

// Outlook's UID for a meeting, its GlobalObjectId, where the four bytes after the class ID give an occurrence's day.
const OUTLOOK_UID = /^(040000008200E00074C5B7101A82E008)00000000([0-9A-F]+)$/i

/**
 * The UID Exchange keeps an occurrence by that an Outlook invitation changes alone: the meeting's with the occurrence's
 * day in it, where the invitation names the meeting's and the occurrence by its RECURRENCE-ID. Null for other invitations.
 */
export function occurrenceUid(ics: string) {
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
 * It repeats what names the event and its time, and the time zones that time is in; with `key`, of that occurrence alone.
 */
export function replyTo(ics: string, me: Person, answer: string, now = new Date(), key: string | null = null) {
  if (!ANSWERS[answer]) throw new Error(t('There is no invitation to answer.'))
  return iTip(ics, 'REPLY', ['DTSTART', 'DTEND', 'DURATION', 'RRULE'], [attendee(me, answer)], now, key)
}

/**
 * A guest's proposal of another time for an invitation, as an iCalendar COUNTER from `me`, who answers it `answer` meanwhile:
 * `start` and `end` ISO instants, and what they say to the organizer, `comment`.
 */
export function counterTo(ics: string, me: Person, answer: string, { start, end, comment = '' }: { start: string; end: string; comment?: string }, now = new Date()) {
  if (!ANSWERS[answer]) throw new Error(t('There is no invitation to answer.'))
  const said = comment.trim()
  // Said twice: as iCalendar has it, and on the guest's line, where Google Calendar reads it.
  return iTip(ics, 'COUNTER', ['LOCATION'], [`DTSTART:${stamp(new Date(start))}`, `DTEND:${stamp(new Date(end))}`, attendee(me, answer, said), ...(said ? [`COMMENT:${escapeText(said)}`] : [])], now)
}

/**
 * The organizer keeping the time a guest's COUNTER (`ics`) proposed to move from, as an iCalendar DECLINECOUNTER to `guest`;
 * `kept`, the meeting's time ({ start, end } ISO instants), when the organizer's calendar has it.
 */
export function declineCounterTo(ics: string, guest: Person, kept: { start: string; end?: string | null } | null = null, now = new Date()) {
  const times = kept ? [`DTSTART:${stamp(new Date(kept.start))}`, ...(kept.end ? [`DTEND:${stamp(new Date(kept.end))}`] : [])] : []
  return iTip(ics, 'DECLINECOUNTER', [], [...times, `ATTENDEE${cn(guest.name)}:mailto:${guest.address}`], now)
}

const attendee = (me: Person, answer: string, said = '') =>
  `ATTENDEE;PARTSTAT=${ANSWERS[answer]}${cn(me.name)}${said ? `;X-RESPONSE-COMMENT="${said.replace(/["\r\n]+/g, ' ')}"` : ''}:mailto:${me.address}`

/**
 * An iTIP message `method` about the event an invitation's iCalendar text holds: what names it and its organizer, the lines
 * `named` of it besides, then `lines`, with the time zones those use. It names the repeating event, or else the one
 * occurrence of it the invitation changes alone; with `key`, the occurrence changed apart that starts then.
 */
function iTip(ics: string, method: string, named: string[], lines: string[], now: Date, key: string | null = null) {
  const calendar = components(ics).find((c) => c.name === 'VCALENDAR')
  const events = calendar?.children.filter((c) => c.name === 'VEVENT') ?? []
  const timeZones = calendar?.children.filter((c) => c.name === 'VTIMEZONE') ?? []
  const event = key ? events.find((e) => time(first(e, 'RECURRENCE-ID'), timeZones)?.at === key) : (events.find((e) => !first(e, 'RECURRENCE-ID')) ?? events[0])
  if (!calendar || !event) throw new Error(t('There is no invitation to answer.'))
  const kept = event.lines.filter((l) => ['UID', 'RECURRENCE-ID', 'SEQUENCE', 'SUMMARY', 'ORGANIZER', ...named].includes(l.name))
  const used = new Set(kept.map((l) => l.params.TZID).filter(Boolean))
  const zones = calendar.children.filter((z) => z.name === 'VTIMEZONE' && used.has(text(z, 'TZID')))
  const all = [
    'BEGIN:VCALENDAR',
    'PRODID:-//Dispatch//Dispatch//EN',
    'VERSION:2.0',
    `METHOD:${method}`,
    ...zones.flatMap(block),
    'BEGIN:VEVENT',
    ...kept.map((l) => l.raw),
    `DTSTAMP:${stamp(now)}`,
    ...lines,
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return all.map(fold).join('\r\n') + '\r\n'
}

/**
 * The words a reply's subject and text use for an answer.
 */
export const ANSWER_WORDS: Record<string, string> = { accepted: 'Accepted', tentative: 'Tentatively accepted', declined: 'Declined' }

const WORDS: Record<string, string> = { REQUEST: 'Invitation', CANCEL: 'Cancelled', COUNTER: 'New time proposed', DECLINECOUNTER: 'New time declined' }

/**
 * An iTIP message as mail carries it (iMIP), to send: `ics` of `method` to `to` ([{ name, address }]) about the event
 * `summary`, from `name`, at the address `from` if not the account's own; its subject and text say what it is, in English
 * as calendars write them, with `said` after.
 */
export function imip({ method, ics, to, summary, name, from, said = '' }: { method: string; ics: string; to: Person[]; summary?: string | null; name: string; from?: string | null; said?: string }) {
  const answered = method === 'REPLY' && ics.match(/PARTSTAT=([A-Z-]+)/)?.[1]
  const word = answered ? ANSWER_WORDS[answered.toLowerCase()] : WORDS[method]
  const what = summary || 'an event'
  const text =
    ({
      REQUEST: `${name} invites you to ${what}.`,
      CANCEL: `${name} has called off ${what}.`,
      COUNTER: `${name} proposes another time for ${what}.`,
      DECLINECOUNTER: `${name} keeps ${what} at its time.`,
    } as Record<string, string>)[method] ?? `${name} has ${word.toLowerCase()} this invitation.`
  return {
    to: to.map((p) => (p.name ? `"${p.name.replace(/"/g, "'")}" <${p.address}>` : p.address)).join(', '),
    subject: `${word}: ${summary || 'Event'}`,
    text: [text, said.trim()].filter(Boolean).join('\n\n'),
    icalEvent: { method, content: ics },
    ...(from && { from }),
  }
}

/**
 * A part of a message as mailparser gives it; its headers' values aren't typed.
 */
export type Part = { contentType: string; filename?: string; content: Buffer; headers?: Map<string, any> }

/**
 * The iCalendar text among a parsed message's parts that is its invitation: the calendar part, else an attached .ics.
 */
export function inviteText(attachments: Part[]) {
  const calendar = (a: Part) => /^text\/calendar$/i.test(a.contentType) || /^application\/ics$/i.test(a.contentType) || /\.ics$/i.test(a.filename ?? '')
  const part = attachments.find((a) => calendar(a) && !a.filename) ?? attachments.find(calendar)
  return part ? decoded(part) : null
}

/**
 * A calendar part's text in the charset its Content-Type names; else UTF-8, or Windows-1252 where the bytes are no UTF-8.
 */
function decoded(part: Part) {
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
export function requestFor(ics: string, uid: string, { method = 'REQUEST', key = null }: { method?: string; key?: string | null } = {}) {
  const calendar = components(ics).find((c) => c.name === 'VCALENDAR')
  const events = (calendar?.children ?? []).filter((c) => c.name === 'VEVENT' && text(c, 'UID') === uid)
  if (!calendar || !events.length) throw new Error(t('There is no event to invite to.'))
  const zones = calendar.children.filter((c) => c.name === 'VTIMEZONE')
  const head = ['BEGIN:VCALENDAR', 'PRODID:-//Dispatch//Dispatch//EN', 'VERSION:2.0', `METHOD:${method}`, ...zones.flatMap(block)]
  let body: string[]
  if (method === 'CANCEL') {
    const master = events.find((e) => !first(e, 'RECURRENCE-ID')) ?? events[0]
    const sequence = (Number(text(master, 'SEQUENCE')) || 0) + 1
    const kept = master.lines.filter((l) => ['UID', 'DTSTART', 'DTEND', 'DURATION', 'RRULE', 'SUMMARY', 'ORGANIZER', 'ATTENDEE'].includes(l.name)).map((l) => l.raw)
    const recurrence = key && occurrenceLine(master, key)
    body = ['BEGIN:VEVENT', ...kept.filter((l) => !(recurrence && /^RRULE/i.test(l))), ...(recurrence ? [recurrence] : []), `SEQUENCE:${sequence}`, `DTSTAMP:${stamp(new Date())}`, 'STATUS:CANCELLED', 'END:VEVENT']
  } else body = events.flatMap((e) => block({ ...e, lines: e.lines.filter((l) => l.name !== 'DTSTAMP').concat(({ raw: `DTSTAMP:${stamp(new Date())}` } as Line)) }))
  return [...head, ...body, 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n'
}

/**
 * A RECURRENCE-ID for the occurrence at `key`, written as the event's DTSTART is.
 */
function occurrenceLine(master: Component, key: string) {
  const start = first(master, 'DTSTART')
  if (key.length === 10) return `RECURRENCE-ID;VALUE=DATE:${key.replace(/-/g, '')}`
  const tzid = start?.params.TZID?.replace(/^\//, '')
  const wall = tzid && wallIn(Date.parse(key), tzid)
  return wall ? `RECURRENCE-ID;TZID=${tzid}:${wall}` : `RECURRENCE-ID:${stamp(new Date(key))}`
}
