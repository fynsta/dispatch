import { block, calendarOf, cn, components, escapeText, first, fold, readEvent, stamp, text, time, wallIn } from './ical.ts'
import { t } from '../words.ts'

/*
 * Calendar invitations in mail (iMIP, RFC 6047): an iCalendar part whose METHOD is REQUEST (invitation), CANCEL,
 * REPLY (a guest's answer), COUNTER (a guest proposes another time), DECLINECOUNTER (the organizer keeps the time) or
 * PUBLISH (an event to note). Parses what the reader shows and answers with a REPLY carrying the guest's PARTSTAT,
 * which the organizer's calendar applies.
 */

export type Component = import('./ical.ts').Component

export type Line = import('./ical.ts').Line

export type Person = import('../api/mail.js').Person

const ANSWERS: Record<string, string> = { accepted: 'ACCEPTED', tentative: 'TENTATIVE', declined: 'DECLINED' }

/** Reads the invitation in an iCalendar text as the reader shows it; null when it holds no event. */
export function readInvite(ics: string) {
  const { calendar, events = [], zones } = calendarOf(ics) ?? {}
  // A repeating event arrives with its changed occurrences, which carry a RECURRENCE-ID; the series itself has none.
  const event = events.find((e) => !first(e, 'RECURRENCE-ID')) ?? events[0]
  const read = event && readEvent(event, zones)
  if (!calendar || !read) return null
  const method = (first(calendar, 'METHOD')?.value ?? 'PUBLISH').toUpperCase()
  // A guest's comment on a reply or proposal: Google puts it on the ATTENDEE line as X-RESPONSE-COMMENT.
  const attendeeComment = ['REPLY', 'COUNTER'].includes(method) ? event.lines.find((l) => l.name === 'ATTENDEE' && l.params['X-RESPONSE-COMMENT'])?.params['X-RESPONSE-COMMENT'] : ''
  const comment = text(event, 'COMMENT') || attendeeComment?.trim() || ''
  const occurrence = time(first(event, 'RECURRENCE-ID'), zones)?.at
  return { method, ...read, ...(comment && { comment }), ...(occurrence && { occurrence }), cancelled: method === 'CANCEL' || read.cancelled }
}

// Outlook's UID for a meeting (its GlobalObjectId); for an occurrence, the four bytes after the class ID encode its day.
const OUTLOOK_UID = /^(040000008200E00074C5B7101A82E008)00000000([0-9A-F]+)$/i

/**
 * The UID Exchange stores a single changed occurrence under: the meeting's GlobalObjectId with the occurrence's day
 * encoded in it. Outlook's invitation instead carries the meeting's UID plus a RECURRENCE-ID. Null for other invitations.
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
 * An iCalendar REPLY from `me` accepting, tentatively accepting or declining; repeats the event's identity, time and time
 * zones. With `key`, it answers only the occurrence starting then.
 */
export function replyTo(ics: string, me: Person, answer: string, now = new Date(), key: string | null = null) {
  if (!ANSWERS[answer]) throw new Error(t('There is no invitation to answer.'))
  return iTip(ics, 'REPLY', ['DTSTART', 'DTEND', 'DURATION', 'RRULE'], [attendee(me, answer)], now, key)
}

/**
 * An iCalendar COUNTER from `me` proposing another time (`start`, `end` ISO instants) with an optional `comment`; `answer`
 * is the RSVP `me` gives to the original time meanwhile.
 */
export function counterTo(ics: string, me: Person, answer: string, { start, end, comment = '' }: { start: string; end: string; comment?: string }, now = new Date()) {
  if (!ANSWERS[answer]) throw new Error(t('There is no invitation to answer.'))
  const trimmed = comment.trim()
  // The comment goes in twice: as COMMENT, and on the ATTENDEE line where Google Calendar reads it.
  return iTip(ics, 'COUNTER', ['LOCATION'], [`DTSTART:${stamp(new Date(start))}`, `DTEND:${stamp(new Date(end))}`, attendee(me, answer, trimmed), ...(trimmed ? [`COMMENT:${escapeText(trimmed)}`] : [])], now)
}

/**
 * An iCalendar DECLINECOUNTER to `guest`: the organizer keeps the meeting's time instead of the one the guest's COUNTER
 * (`ics`) proposed. `kept` is the meeting's current { start, end } (ISO instants) when the organizer's calendar has it.
 */
export function declineCounterTo(ics: string, guest: Person, kept: { start: string; end?: string | null } | null = null, now = new Date()) {
  const times = kept ? [`DTSTART:${stamp(new Date(kept.start))}`, ...(kept.end ? [`DTEND:${stamp(new Date(kept.end))}`] : [])] : []
  return iTip(ics, 'DECLINECOUNTER', [], [...times, `ATTENDEE${cn(guest.name)}:mailto:${guest.address}`], now)
}

const attendee = (me: Person, answer: string, comment = '') =>
  `ATTENDEE;PARTSTAT=${ANSWERS[answer]}${cn(me.name)}${comment ? `;X-RESPONSE-COMMENT="${comment.replace(/["\r\n]+/g, ' ')}"` : ''}:mailto:${me.address}`

/**
 * Builds an iTIP message with `method` about the event in an invitation's iCalendar text: the lines identifying the
 * event and organizer plus those named in `extraNames`, then `lines`, with the VTIMEZONEs they use. It refers to the
 * series, or to the single changed occurrence when the invitation is only that; with `key`, to the separately changed
 * occurrence starting then.
 */
function iTip(ics: string, method: string, extraNames: string[], lines: string[], now: Date, key: string | null = null) {
  const calendar = components(ics).find((c) => c.name === 'VCALENDAR')
  const events = calendar?.children.filter((c) => c.name === 'VEVENT') ?? []
  const timeZones = calendar?.children.filter((c) => c.name === 'VTIMEZONE') ?? []
  const event = key ? events.find((e) => time(first(e, 'RECURRENCE-ID'), timeZones)?.at === key) : (events.find((e) => !first(e, 'RECURRENCE-ID')) ?? events[0])
  if (!calendar || !event) throw new Error(t('There is no invitation to answer.'))
  const kept = event.lines.filter((l) => ['UID', 'RECURRENCE-ID', 'SEQUENCE', 'SUMMARY', 'ORGANIZER', ...extraNames].includes(l.name))
  const used = new Set(kept.map((l) => l.params.TZID).filter(Boolean))
  const zones = calendar.children.filter((z) => z.name === 'VTIMEZONE' && used.has(text(z, 'TZID')))
  const message = [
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
  return message.map(fold).join('\r\n') + '\r\n'
}

/** The words a reply's subject and text use for each answer. */
export const ANSWER_WORDS: Record<string, string> = { accepted: 'Accepted', tentative: 'Tentatively accepted', declined: 'Declined' }

const WORDS: Record<string, string> = { REQUEST: 'Invitation', CANCEL: 'Cancelled', COUNTER: 'New time proposed', DECLINECOUNTER: 'New time declined' }

/**
 * The mail (iMIP) to send for an iTIP message: `ics` with `method` to `to` ([{ name, address }]) about the event
 * `summary`, sent as `name`, from `from` if not the account's own address. Subject and text are in English, followed by
 * `said`.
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

/** A message part as mailparser returns it; header values are untyped. */
export type Part = { contentType: string; filename?: string; content: Buffer; headers?: Map<string, any> }

const isCalendar = (a: Part) => /^text\/calendar$/i.test(a.contentType) || /^application\/ics$/i.test(a.contentType) || /\.ics$/i.test(a.filename ?? '')

/** The invitation's iCalendar text from a parsed message's parts: the calendar part, else an attached .ics. */
export function inviteText(attachments: Part[]) {
  const part = attachments.find((a) => isCalendar(a) && !a.filename) ?? attachments.find(isCalendar)
  return part ? decoded(part) : null
}

/** Every event a message's calendar parts and attached .ics files carry, as `readInvite` reads them. */
export const eventsIn = (attachments: Part[]) =>
  attachments.filter(isCalendar).flatMap((a) => readInvite(decoded(a)) ?? [])

/** Decodes a calendar part with the Content-Type charset; else UTF-8, falling back to Windows-1252 for invalid UTF-8. */
function decoded(part: Part) {
  const charset = part.headers?.get?.('content-type')?.params?.charset
  try {
    if (charset) return new TextDecoder(String(charset)).decode(part.content)
  } catch {
    // An unknown charset is treated as none.
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(part.content)
  } catch {
    return new TextDecoder('windows-1252').decode(part.content)
  }
}

/**
 * The iMIP mail body for an event the user organizes: METHOD:REQUEST with the event as it is now, or CANCEL. `key`
 * identifies a single occurrence of a repeating event to cancel on its own.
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

/** A RECURRENCE-ID line for the occurrence at `key`, in the same form (date, zoned or UTC) as the event's DTSTART. */
function occurrenceLine(master: Component, key: string) {
  const start = first(master, 'DTSTART')
  if (key.length === 10) return `RECURRENCE-ID;VALUE=DATE:${key.replace(/-/g, '')}`
  const tzid = start?.params.TZID?.replace(/^\//, '')
  const wall = tzid && wallIn(Date.parse(key), tzid)
  return wall ? `RECURRENCE-ID;TZID=${tzid}:${wall}` : `RECURRENCE-ID:${stamp(new Date(key))}`
}
