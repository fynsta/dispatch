import { calendarOf, cn, first, readEvent, stamp, text, time, tzidOf } from './ical.ts'
import { likeStart } from './events.ts'
import { lastEnd } from './recur.ts'
import { formatPerson } from '../text/addresses.ts'
import { block, contentText, escapeText, line, PRODID, type Component } from '../text/contentlines.ts'
import { t } from '../text/words.ts'
import { phrase } from '../text/i18n.ts'
import { isAnswer } from './answers.ts'
import { textIn } from '../text/mime.ts'
import { isCalendarFile } from '../mail/filekinds.ts'
import type { Person } from '../api/person.ts'

export function readInvite(ics: string) {
  const { calendar, events = [], zones } = calendarOf(ics) ?? {}
  const event = events.find((e) => !first(e, 'RECURRENCE-ID')) ?? events[0]
  const read = event && readEvent(event, zones)
  if (!calendar || !read) return null
  const method = methodOf(calendar)
  // Google puts a guest's comment on the ATTENDEE line.
  const attendeeComment = ['REPLY', 'COUNTER'].includes(method) ? event.lines.find((l) => l.name === 'ATTENDEE' && l.params['X-RESPONSE-COMMENT'])?.params['X-RESPONSE-COMMENT'] : ''
  const comment = text(event, 'COMMENT') || attendeeComment?.trim() || ''
  const occurrence = time(first(event, 'RECURRENCE-ID'), zones)?.at
  return { method, ...read, lastEnds: lastEnd(read, tzidOf(first(event, 'DTSTART'))), ...(comment && { comment }), ...(occurrence && { occurrence }), cancelled: method === 'CANCEL' || read.cancelled }
}

const methodOf = (calendar: Component) => (first(calendar, 'METHOD')?.value ?? 'PUBLISH').toUpperCase()

export function isPublished(ics: string) {
  const { calendar } = calendarOf(ics) ?? {}
  return calendar !== undefined && methodOf(calendar) === 'PUBLISH'
}

const OUTLOOK_UID = /^(040000008200E00074C5B7101A82E008)00000000([0-9A-F]+)$/i

export function occurrenceUid(ics: string) {
  const events = calendarOf(ics)?.events ?? []
  if (events.length !== 1) return null
  const outlook = text(events[0], 'UID').match(OUTLOOK_UID)
  const [, y, m, d] = first(events[0], 'RECURRENCE-ID')?.value.match(/^(\d{4})(\d\d)(\d\d)/) ?? []
  if (!outlook || !y) return null
  const day = [+y >> 8, +y & 255, +m, +d].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()
  return `${outlook[1]}${day}${outlook[2]}`
}

export function replyTo(ics: string, me: Person, answer: string, now = new Date(), key: string | null = null) {
  if (!isAnswer(answer)) throw new Error(t('There is no invitation to answer.'))
  return iTip(ics, 'REPLY', ['DTSTART', 'DTEND', 'DURATION', 'RRULE'], [attendee(me, answer)], now, key)
}

export function counterTo(ics: string, me: Person, answer: string, { start, end, comment = '' }: { start: string; end: string; comment?: string }, now = new Date()) {
  if (!isAnswer(answer)) throw new Error(t('There is no invitation to answer.'))
  const trimmed = comment.trim()
  // The comment goes in twice: Google Calendar reads it from the ATTENDEE line.
  return iTip(ics, 'COUNTER', ['LOCATION'], [`DTSTART:${stamp(new Date(start))}`, `DTEND:${stamp(new Date(end))}`, attendee(me, answer, trimmed), ...(trimmed ? [`COMMENT:${escapeText(trimmed)}`] : [])], now)
}

export function declineCounterTo(ics: string, guest: Person, kept: { start: string; end?: string | null } | null = null, now = new Date()) {
  const times = kept ? [`DTSTART:${stamp(new Date(kept.start))}`, ...(kept.end ? [`DTEND:${stamp(new Date(kept.end))}`] : [])] : []
  return iTip(ics, 'DECLINECOUNTER', [], [...times, `ATTENDEE${cn(guest.name)}:mailto:${guest.address}`], now)
}

const attendee = (me: Person, answer: string, comment = '') =>
  `ATTENDEE;PARTSTAT=${answer.toUpperCase()}${cn(me.name)}${comment ? `;X-RESPONSE-COMMENT="${comment.replace(/["\r\n]+/g, ' ')}"` : ''}:mailto:${me.address}`

function iTip(ics: string, method: string, extraNames: string[], lines: string[], now: Date, key: string | null = null) {
  const { events = [], zones = [] } = calendarOf(ics) ?? {}
  const event = key ? events.find((e) => time(first(e, 'RECURRENCE-ID'), zones)?.at === key) : (events.find((e) => !first(e, 'RECURRENCE-ID')) ?? events[0])
  if (!event) throw new Error(t('There is no invitation to answer.'))
  const kept = event.lines.filter((l) => ['UID', 'RECURRENCE-ID', 'SEQUENCE', 'SUMMARY', 'ORGANIZER', ...extraNames].includes(l.name))
  const used = new Set(kept.map((l) => l.params.TZID).filter(Boolean))
  return itipText(method, zones.filter((z) => used.has(text(z, 'TZID'))), ['BEGIN:VEVENT', ...kept.map((l) => l.raw), `DTSTAMP:${stamp(now)}`, ...lines, 'END:VEVENT'])
}

const itipText = (method: string, zones: Component[], body: string[]) =>
  contentText(['BEGIN:VCALENDAR', PRODID, 'VERSION:2.0', `METHOD:${method}`, ...zones.flatMap(block), ...body, 'END:VCALENDAR'])

const ANSWERS: Record<string, { word: string; text: string }> = {
  accepted: { word: phrase('Accepted'), text: phrase('{name} has accepted this invitation.') },
  tentative: { word: phrase('Tentatively accepted'), text: phrase('{name} has tentatively accepted this invitation.') },
  declined: { word: phrase('Declined'), text: phrase('{name} has declined this invitation.') },
}

const SENT: Record<string, { word: string; text: string }> = {
  REQUEST: { word: phrase('Invitation'), text: phrase('{name} invites you to {what}.') },
  CANCEL: { word: phrase('Canceled'), text: phrase('{name} has called off {what}.') },
  COUNTER: { word: phrase('New time proposed'), text: phrase('{name} proposes another time for {what}.') },
  DECLINECOUNTER: { word: phrase('New time declined'), text: phrase('{name} keeps {what} at its time.') },
}

export function imip({ method, ics, to, summary, name, from, said = '' }: { method: string; ics: string; to: Person[]; summary?: string | null; name: string; from?: string | null; said?: string }) {
  const answered = method === 'REPLY' && ics.match(/PARTSTAT=([A-Z-]+)/)?.[1]
  const { word, text } = answered ? ANSWERS[answered.toLowerCase()] : SENT[method]
  return {
    to: to.map(formatPerson).join(', '),
    subject: `${t(word)}: ${summary || t('Event')}`,
    text: [t(text, { name, what: summary || t('an event') }), said.trim()].filter(Boolean).join('\n\n'),
    icalEvent: { method, content: ics },
    ...(from && { from }),
  }
}

export type Part = { contentType: string; filename?: string; content: Buffer; headers?: Map<string, any> }

export function inviteText(attachments: Part[]) {
  const part = attachments.find((a) => isCalendarFile(a) && !a.filename) ?? attachments.find(isCalendarFile)
  return part ? decoded(part) : null
}

const decoded = (part: Part) => textIn(part.content, part.headers?.get?.('content-type')?.params?.charset)

export const calendarTexts = (attachments: Part[]) => [...new Set(attachments.filter(isCalendarFile).map(decoded))]

export const eventsIn = (attachments: Part[]) => calendarTexts(attachments).flatMap((ics) => readInvite(ics) ?? [])

export function requestFor(ics: string, uid: string, { method = 'REQUEST', key = null }: { method?: string; key?: string | null } = {}) {
  const read = calendarOf(ics)
  const events = (read?.events ?? []).filter((e) => text(e, 'UID') === uid)
  if (!read || !events.length) throw new Error(t('There is no event to invite to.'))
  let body: string[]
  if (method === 'CANCEL') {
    const master = events.find((e) => !first(e, 'RECURRENCE-ID')) ?? events[0]
    const sequence = (Number(text(master, 'SEQUENCE')) || 0) + 1
    const kept = master.lines.filter((l) => ['UID', 'DTSTART', 'DTEND', 'DURATION', 'RRULE', 'SUMMARY', 'ORGANIZER', 'ATTENDEE'].includes(l.name)).map((l) => l.raw)
    const recurrence = key && likeStart('RECURRENCE-ID', master, key)
    body = ['BEGIN:VEVENT', ...kept.filter((l) => !(recurrence && /^RRULE/i.test(l))), ...(recurrence ? [recurrence] : []), `SEQUENCE:${sequence}`, `DTSTAMP:${stamp(new Date())}`, 'STATUS:CANCELLED', 'END:VEVENT']
  } else body = events.flatMap((e) => block({ ...e, lines: e.lines.filter((l) => l.name !== 'DTSTAMP').concat(line(`DTSTAMP:${stamp(new Date())}`)) }))
  return itipText(method, read.zones, body)
}
