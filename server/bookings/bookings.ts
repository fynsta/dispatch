import { foldedWords } from '../text/fold.ts'
import { DAY_MS } from '../text/dates.ts'
import { BEFORE, datesIn, timesOn } from '../text/maildates.ts'
import { linesOf } from './text.ts'
import { languagesOf, wordsFor } from '../text/languages.ts'
import { first, itemsOf, type Item } from '../text/markup.ts'
import type { BookedEvent } from '../api/mail.js'
import type { Occurrence } from '../api/calendar.js'

/*
 * Helpers shared by every kind of booking. Times are the local clock where the booking happens ('2026-11-14T19:30').
 */

export const AFTER = 400 * DAY_MS

// Gmail adds a booking to the calendar shortly after its mail arrives.
export const GMAIL_ADDS = 10 * 60_000

export type Mail = { html?: string | false | null; text?: string | null; subject?: string | null; date?: Date | string | null; sender?: string | null }

export type BookingEvent = Occurrence & { fromGmail: boolean }
export type EventsFor<B> = (from: number, to: number, booked: B[]) => { name: string; event: BookingEvent }[]

export const sentOf = (date: Mail['date']) => (date ? new Date(date) : new Date())

/** `fill` adds what the text says to a markup booking; without it, the text of a mail with markup is not read. */
export type Reader<F, B> = {
  type: string
  marked: (item: Item) => F
  fromText?: (lines: readonly string[], languages: string[], sent: Date, mail: Mail) => F | F[] | null
  clean: (found: F, fromText: boolean) => B | null
  fill?: (marked: F, read: F[]) => F
}

/** Mail with markup is read from the markup; without it, from the text. A waitlisted subject books nothing. */
export function bookingsIn<F, B>(mail: Mail, reader: Reader<F, B>): { booked: B[]; cancelled: B[] } {
  const { html, text, subject } = mail
  const items = html && new RegExp(reader.type, 'i').test(html) ? itemsOf(html, reader.type) : []
  const lines = linesOf(html, text)
  const languages = languagesOf({ html, text: lines.join('\n'), subject })
  const read = () => [reader.fromText?.(lines, languages, sentOf(mail.date), mail) ?? []].flat() as F[]
  const checked = (found: F[], fromText: boolean) => found.map((f) => reader.clean(f, fromText)).filter((b) => b !== null)
  if (!items.length) {
    if (wordsFor('waitlisted', languages).test(String(subject ?? ''))) return { booked: [], cancelled: [] }
    const told = checked(read(), true)
    return callsOff([], subject, languages) ? { booked: [], cancelled: told } : { booked: told, cancelled: [] }
  }
  const { fill } = reader
  const told = fill ? read() : []
  const of = (marked: Item[]) => checked(marked.map(reader.marked).map((m) => (fill ? fill(m, told) : m)), false)
  return { booked: of(items.filter((item) => !calledOff(item))), cancelled: of(items.filter(calledOff)) }
}

export const withCancelled = <B>({ booked, cancelled }: { booked: B[]; cancelled: B[] }) => [...booked, ...cancelled.map((b) => ({ ...b, cancelled: true as const }))]

const overlaid = (primary: object | undefined, fallback: object | undefined) => ({ ...fallback, ...Object.fromEntries(Object.entries(primary ?? {}).filter(([, v]) => v)) })

/** A journey or flight as `primary` gives it, with what it leaves empty, its stops' too, taken from `fallback`. */
export const completedBy = <F extends { from?: object; to?: object }>(primary: F, fallback: F): F => ({ ...overlaid(primary, fallback), from: overlaid(primary.from, fallback.from), to: overlaid(primary.to, fallback.to) }) as F

export const A_PHONE = /^\+?[\d\s().\-/]{6,24}$/
export const A_REFERENCE = /^[A-Z0-9][A-Z0-9./\-]{3,23}$/i

/** The value on one line, or '' when it is too long to be a name or number. */
export const short = (value: unknown, longest = 120) => {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  return text && text.length <= longest ? text : ''
}

/** The value is on the label's line or alone on the next. `like` skips earlier labels with the same words, as Trip.com's "Bestätigungsnummer des Hotels: …" after its own number. */
export function valueAfter(lines: readonly string[], label: RegExp, like = /./) {
  for (let i = 0; i < lines.length; i++) {
    const labelMatch = lines[i].match(label)
    if (!labelMatch) continue
    const rest = lines[i].slice(labelMatch[0].length).trim()
    // A sentence that starts with the label's word is not a label.
    if (rest && rest.split(' ').length > 12) continue
    const value = rest || lines[i + 1] || ''
    if (like.test(value)) return value
  }
  return ''
}

export const calledOff = (item: { reservationStatus?: unknown }) => /cancel/i.test(String(first(item.reservationStatus) ?? ''))

/** `called` is whether each reservation in the markup is cancelled; with none, the subject decides. */
export const callsOff = (called: boolean[], subject: string | null | undefined, languages: string[]) =>
  called.length ? called.every(Boolean) : wordsFor('cancelled', languages).test(String(subject ?? ''))

/** "Frankfurt(Main)Hbf" and "frankfurt main hbf" come out the same. */
export const plain = (value: string | null | undefined) => foldedWords(value).join(' ')

export function sameName(nameA: string | null | undefined, nameB: string | null | undefined) {
  const [plainA, plainB] = [plain(nameA), plain(nameB)]
  return Boolean(plainA && plainB) && (plainA.includes(plainB) || plainB.includes(plainA))
}

/** The first date from line `from` on, with its time on that line or alone on the next. Lines about when it was booked are skipped. */
export function whenIn(lines: readonly string[], from: number, sent: Date, languages: string[], timed = true): string | null {
  const issued = wordsFor('issued', languages)
  for (let i = Math.max(0, from); i < Math.min(lines.length, from + 16); i++) {
    if (issued.test(lines[i])) continue
    const day = datesIn(lines[i], sent, languages)[0]
    if (!day) continue
    const time = timesOn(lines[i].slice(day.index))[0] ?? (/^\D{0,12}\d{1,2}[:.]\d{2}\D{0,12}$/.test(lines[i + 1] ?? '') && timesOn(lines[i + 1])[0])
    if (time) return `${day.iso}T${time}`
    if (!timed) return day.iso
  }
  return null
}

export const eventOf = (event: BookingEvent) => ({ id: event.id, start: event.start, end: event.end, summary: event.summary })

/** The booking has no time zone, so a timed event must match the minute and fall within half a day. */
export function startsAt(at: string, event: BookingEvent) {
  if (event.allDay || at.length <= 10) return event.start.slice(0, 10) === at.slice(0, 10)
  const start = new Date(event.start)
  return Math.abs(start.getTime() - Date.parse(`${at}Z`)) <= DAY_MS / 2 && start.getUTCMinutes() === +at.slice(14, 16)
}

/** A booking gets an event when exactly one matches; if the user added a copy too, Gmail's wins. */
export function linked<B>(bookings: B[], date: Mail['date'], eventsFor: EventsFor<B>, matches: (booking: B, name: string, event: BookingEvent) => boolean): (B & { event?: BookedEvent })[] {
  if (!bookings.length) return bookings as (B & { event?: BookedEvent })[]
  const sent = sentOf(date).getTime()
  const events = eventsFor(sent - BEFORE, sent + AFTER, bookings)
  return bookings.map((booking) => {
    const found = events.filter((e) => matches(booking, e.name, e.event))
    const chosen = found.length === 1 ? found[0] : onlyGmails(found)
    return chosen ? { ...booking, event: eventOf(chosen.event) } : (booking as B & { event?: BookedEvent })
  })
}

function onlyGmails<F extends { event: BookingEvent }>(found: F[]) {
  const made = found.filter((e) => e.event.fromGmail)
  return made.length === 1 ? made[0] : null
}
