import { A_PHONE, A_REFERENCE, bookingsIn, linked, plain, short, valueAfter, withCancelled, type EventsFor, type Mail } from './bookings.ts'
import { DAY_MS, nextDay } from '../text/dates.ts'
import { CLOCK, datesIn, timesOn } from '../text/maildates.ts'
import { addressOf, first, itemsOf, itemName, referenceOf, wall, type Item } from '../text/markup.ts'
import { patternsFor, wordsFor } from '../text/languages.ts'
import type { Hotel } from '../api/mail.js'

const LONGEST_STAY_NIGHTS = 90

export type Found = { name?: any; checkIn?: any; checkOut?: any; address?: any; phone?: any; reference?: any; hotelReference?: any }
export type DayOn = { day: string; times: string[] }

export const staysIn = (mail: Mail) =>
  bookingsIn(mail, {
    type: 'LodgingReservation',
    marked: reservation,
    fromText,
    clean,
    fill: (marked, read) => {
      const same = read.find((r) => sameStay(marked, r))
      return same ? fill(marked, same) : marked
    },
  })

export const hotelsOf = (mail: Mail) => staysIn(mail).booked

export const cancelledStaysIn = (mail: Mail) => staysIn(mail).cancelled

export function hotelsIn({ html, text, subject, date }: Mail, eventsFor: EventsFor<Hotel> = () => []) {
  return linked(withCancelled(staysIn({ html, text, subject, date })), date, eventsFor, (stay, name, event) => matchesStay(stay, name, event))
}

export function matchesStay(stay: Hotel, name: string, event: { start: string; end: string }, exactName = false) {
  const plainStay = plain(stay.name)
  const plainName = plain(name)
  return (
    Boolean(plainStay && plainName) &&
    event.start.slice(0, 10) === stay.checkIn.slice(0, 10) &&
    event.end.slice(0, 10) === nextDay(stay.checkOut.slice(0, 10)) &&
    (exactName ? plainStay === plainName : plainStay.includes(plainName) || plainName.includes(plainStay))
  )
}

const sameStay = (stay: Found, other: Found) => String(stay.checkIn ?? '').slice(0, 10) === String(other.checkIn ?? '').slice(0, 10)

function fill(marked: Found, read: Found): Found {
  const timed = (fromMarkup: unknown, fromText: unknown) => (String(fromText).length > 10 && String(fromText).slice(0, 10) === String(fromMarkup ?? '').slice(0, 10) ? fromText : fromMarkup)
  return {
    ...read,
    ...Object.fromEntries(Object.entries(marked).filter(([, v]) => v)),
    checkIn: timed(marked.checkIn, read.checkIn),
    checkOut: timed(marked.checkOut, read.checkOut),
  }
}

function clean(stay: Found): Hotel | null {
  const name = short(stay.name)
  const checkIn = stay.checkIn && wall(stay.checkIn)
  const checkOut = stay.checkOut && wall(stay.checkOut)
  if (!name || !checkIn || !checkOut) return null
  const nights = (Date.parse(checkOut.slice(0, 10)) - Date.parse(checkIn.slice(0, 10))) / DAY_MS
  if (nights < 1 || nights > LONGEST_STAY_NIGHTS) return null
  const address = short(stay.address)
  const phone = short(stay.phone)
  const reference = short(stay.reference)
  const hotelReference = short(stay.hotelReference)
  return {
    name,
    checkIn,
    checkOut,
    ...(address && { address }),
    ...(phone && A_PHONE.test(phone) && { phone }),
    ...(reference && A_REFERENCE.test(reference) && { reference }),
    ...(hotelReference && A_REFERENCE.test(hotelReference) && { hotelReference }),
  }
}

function reservation(item: Item): Found {
  const hotel = first(item.reservationFor) ?? {}
  return {
    name: itemName(hotel),
    address: typeof hotel === 'object' ? addressOf(first(hotel.address)) : null,
    phone: typeof hotel === 'object' ? first(hotel.telephone) : null,
    checkIn: dayOrTime(first(item.checkinTime) ?? first(item.checkinDate)),
    checkOut: dayOrTime(first(item.checkoutTime) ?? first(item.checkoutDate)),
    reference: referenceOf(item),
  }
}

const dayOrTime = (value: unknown) =>
  /^\d{4}-\d{2}-\d{2}T00:00(?::00)?(?:\.0+)?(?:Z|[+-]\d{2}:?\d{2})?$/.test(String(value ?? ''))
    ? String(value).slice(0, 10)
    : value

function fromText(lines: readonly string[], languages: string[], date: Date, { html, subject }: Mail): Found | null {
  const incoming = wordsFor('checkIn', languages)
  const outgoing = wordsFor('checkOut', languages)
  const [checkIn, checkOut] =
    stacked(lines, date, languages, incoming, outgoing) ??
    (() => {
      const checkIn = labelled(lines, incoming, date, languages)
      return [checkIn, checkIn && labelled(lines.slice(checkIn.i + 1), outgoing, date, languages)]
    })()
  if (!checkIn || !checkOut) return null
  const hotel = html && itemsOf(html, '(?:Hotel|LodgingBusiness)').find((item) => first(item.name))
  const name = hotel ? first(hotel.name) : named(lines, String(subject ?? ''), languages)
  const inAt = checkIn.times[0]
  const outAt = checkOut.times.at(-1)
  return {
    name,
    checkIn: inAt ? `${checkIn.day}T${inAt}` : checkIn.day,
    checkOut: outAt ? `${checkOut.day}T${outAt}` : checkOut.day,
    address: valueAfter(lines, wordsFor('address', languages)),
    phone: valueAfter(lines, wordsFor('phone', languages), A_PHONE),
    reference: valueAfter(lines, wordsFor('reference', languages), A_REFERENCE),
    hotelReference: valueAfter(lines, wordsFor('hotelReference', languages), A_REFERENCE),
  }
}

function labelled(lines: readonly string[], label: RegExp, sent: Date, languages: string[]) {
  for (let i = 0; i < lines.length; i++) {
    const labelMatch = lines[i].match(label)
    if (!labelMatch) continue
    const rest = lines[i].slice(labelMatch[0].length)
    const found = dayOn(rest ? [rest, lines[i + 1]] : [lines[i + 1], lines[i + 2]], sent, languages)
    if (found) return { i: rest ? i : i + 1, ...found }
  }
  return null
}

function stacked(lines: readonly string[], sent: Date, languages: string[], incoming: RegExp, outgoing: RegExp) {
  const i = lines.findIndex(
    (line, k) =>
      incoming.test(line) &&
      !line.replace(incoming, '') &&
      outgoing.test(lines[k + 1] ?? '') &&
      !lines[k + 1].replace(outgoing, ''),
  )
  if (i < 0) return null
  const days: DayOn[] = []
  for (let k = i + 2; k < Math.min(lines.length, i + 8) && days.length < 2; k++) {
    const found = dayOn([lines[k], lines[k + 1]], sent, languages)
    if (found) days.push(found)
  }
  return days.length === 2 ? days : null
}

function dayOn([line = '', below = '']: (string | undefined)[], sent: Date, languages: string[]): DayOn | null {
  const day = datesIn(line, sent, languages)[0]
  if (!day) return null
  const times = timesOn(line.slice(day.index))
  return { day: day.iso, times: times.length || !timeSpan(below, languages) ? times : timesOn(below) }
}

function timeSpan(line: string, languages: string[]) {
  const times = timesOn(line)
  if (!times.length || times.length > 2 || line.length > 80) return false
  const rest = line
    .replace(new RegExp(CLOCK, 'g'), '')
    .replace(new RegExp(wordsFor('timeSpan', languages).source, 'giu'), '')
  return /^[\s()\-–—]*$/.test(rest)
}

function named(lines: readonly string[], subject: string, languages: string[]) {
  const cleanSubject = subject
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/^\[[^\]]*\]\s*/, '')
    .replace(/\s*-\s*NoReply$/i, '')
  for (const pattern of [
    ...patternsFor('bookedAt', languages),
    ...patternsFor('cancelledFor', languages),
    ...patternsFor('confirmed', languages),
    ...patternsFor('hotelNumberFor', languages),
    ...patternsFor('hostel', languages),
  ]) {
    const name = cleanSubject.match(pattern)?.[1]
    if (name) return name
  }
  for (const line of lines)
    for (const pattern of patternsFor('expects', languages)) {
      const name = line.match(pattern)?.[1]
      if (name) return name
    }
  return ''
}
