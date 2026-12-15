import { foldedWords } from '../text/fold.ts'
import { DAY_MS, MINUTE_MS } from '../text/dates.ts'
import { BEFORE, datesIn, timesOn } from '../text/maildates.ts'
import { linesOf } from './text.ts'
import { languagesOf, wordsFor } from '../text/languages.ts'
import { first, itemsOf, type Item } from '../text/markup.ts'
import type { BookedEvent } from '../api/bookings.ts'
import type { OccurrenceFields } from '../api/calendar.ts'

export const AFTER = 400 * DAY_MS

export const GMAIL_EVENT_DELAY_MS = 10 * MINUTE_MS

export type Mail = { html?: string | false | null; text?: string | null; subject?: string | null; date?: Date | string | null; sender?: string | null }

export type BookingEvent = Pick<OccurrenceFields, 'id' | 'start' | 'end' | 'allDay' | 'summary' | 'location'> & { fromGmail: boolean }
export type EventsFor<B> = (from: number, to: number, booked: B[]) => { name: string; event: BookingEvent }[]

export const sentOf = (date: Mail['date']) => (date ? new Date(date) : new Date())

export type Reader<F, B> = {
  type: string
  marked: (item: Item) => F | F[]
  fromText?: (lines: readonly string[], languages: string[], sent: Date, mail: Mail) => F | F[] | null
  clean: (found: F, fromText: boolean) => B | null
  fill?: (marked: F, read: F[]) => F
}

export function bookingsIn<F, B>(mail: Mail, reader: Reader<F, B>): { booked: B[]; cancelled: B[] } {
  const { html, text, subject } = mail
  const items = itemsIn(html, reader.type)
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
  const of = (marked: Item[]) => checked(marked.flatMap((item) => [reader.marked(item)].flat() as F[]).map((m) => (fill ? fill(m, told) : m)), false)
  return { booked: of(items.filter((item) => !calledOff(item))), cancelled: of(items.filter(calledOff)) }
}

export const itemsIn = (html: Mail['html'], type: string) => (html && new RegExp(type, 'i').test(html) ? itemsOf(html, type) : [])

export const withCancelled = <B>({ booked, cancelled }: { booked: B[]; cancelled: B[] }) => [...booked, ...cancelled.map((b) => ({ ...b, cancelled: true as const }))]

const overlaid = (primary: object | undefined, fallback: object | undefined) => ({ ...fallback, ...Object.fromEntries(Object.entries(primary ?? {}).filter(([, v]) => v)) })

export const completedBy = <F extends { from?: object; to?: object }>(primary: F, fallback: F): F => ({ ...overlaid(primary, fallback), from: overlaid(primary.from, fallback.from), to: overlaid(primary.to, fallback.to) }) as F

export const A_PHONE = /^\+?[\d\s().\-/]{6,24}$/
export const A_REFERENCE = /^[A-Z0-9][A-Z0-9./\-]{3,23}$/i

export const short = (value: unknown, longest = 120) => {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  return text && text.length <= longest ? text : ''
}

export function valueAfter(lines: readonly string[], label: RegExp, like = /./) {
  for (let i = 0; i < lines.length; i++) {
    const labelMatch = lines[i].match(label)
    if (!labelMatch) continue
    const rest = lines[i].slice(labelMatch[0].length).trim()
    if (rest && rest.split(' ').length > 12) continue
    const value = rest || lines[i + 1] || ''
    if (like.test(value)) return value
  }
  return ''
}

export const calledOff = (item: { reservationStatus?: unknown }) => /cancel/i.test(String(first(item.reservationStatus) ?? ''))

export const callsOff = (called: boolean[], subject: string | null | undefined, languages: string[]) =>
  called.length ? called.every(Boolean) : wordsFor('cancelled', languages).test(String(subject ?? ''))

export const plain = (value: string | null | undefined) => foldedWords(value).join(' ')

export function sameName(nameA: string | null | undefined, nameB: string | null | undefined) {
  const [plainA, plainB] = [plain(nameA), plain(nameB)]
  return Boolean(plainA && plainB) && (plainA.includes(plainB) || plainB.includes(plainA))
}

export function whenIn(lines: readonly string[], from: number, sent: Date, languages: string[]): string | null {
  const issued = wordsFor('issued', languages)
  for (let i = Math.max(0, from); i < Math.min(lines.length, from + 16); i++) {
    if (issued.test(lines[i])) continue
    const day = datesIn(lines[i], sent, languages)[0]
    if (!day) continue
    const time = timesOn(lines[i].slice(day.index))[0] ?? (/^\D{0,12}\d{1,2}[:.]\d{2}\D{0,12}$/.test(lines[i + 1] ?? '') && timesOn(lines[i + 1])[0])
    if (time) return `${day.iso}T${time}`
  }
  return null
}

export const eventOf = (event: BookingEvent) => ({ id: event.id, start: event.start, end: event.end, summary: event.summary })

export function startsAt(at: string, event: BookingEvent) {
  if (event.allDay || at.length <= 10) return event.start.slice(0, 10) === at.slice(0, 10)
  const start = new Date(event.start)
  return Math.abs(start.getTime() - Date.parse(`${at}Z`)) <= DAY_MS / 2 && start.getUTCMinutes() === +at.slice(14, 16)
}

export function linked<B>(bookings: B[], date: Mail['date'], eventsFor: EventsFor<B>, matches: (booking: B, name: string, event: BookingEvent) => boolean): (B & { event?: BookedEvent })[] {
  if (!bookings.length) return bookings as (B & { event?: BookedEvent })[]
  const sent = sentOf(date).getTime()
  const events = eventsFor(sent - BEFORE, sent + AFTER, bookings)
  return bookings.map((booking) => {
    const chosen = chosenOf(events.filter((e) => matches(booking, e.name, e.event)))
    return chosen ? { ...booking, event: eventOf(chosen.event) } : (booking as B & { event?: BookedEvent })
  })
}

export function chosenOf<F extends { event: BookingEvent }>(found: F[]): F | null {
  if (found.length === 1) return found[0]
  const made = found.filter((e) => e.event.fromGmail)
  return made.length === 1 ? made[0] : null
}
