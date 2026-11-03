import { A_REFERENCE, bookingsIn, linked, nextDay, plain, sameName, short, startsAt, valueAfter, withCancelled } from './bookings.ts'
import { datesIn, timesOn } from './itineraries.ts'
import { first, wall } from '../mail/markup.ts'
import { patternsFor, wordsFor } from '../mail/languages.ts'

/*
 * Reads the train journeys a message books, for display in a card like Gmail's. They come from the schema.org markup
 * that rail operators and agencies embed in HTML (TrainReservation), else from the text laid out as Deutsche Bahn, ÖBB,
 * SBB and Trenitalia lay out a ticket. A stop is a station with the time the train leaves it ("ab 10:13", "dep 10:13",
 * "Partenza: Milano Centrale 08:00") or arrives ("an 13:29"), on its own line or with the station on the line above,
 * and the platform beside it. A journey is a departure stop, the arrival stop after it and the train named between them
 * ("ICE 599"). A journey counts only with stations, a day and a departure time, and from text also a train, so other
 * mail never yields one.
 *
 * Times are the station's local clock: '2026-11-13T10:13'.
 */

// A train name as an operator writes it on a ticket: its kind and number, not inside a longer word or number.
const TRAIN =
  /(?<![\p{L}\p{N}])(ICE|ICN|IC|ECE|EC|EN|NJ|RJX|RJ|IRE|IR|RE|RB|TGV|FR|FA|FB|ES|EST|WB|FLX|Frecciarossa|Frecciargento|Frecciabianca|Italo|Intercity|InterCity|EuroCity|Railjet|Nightjet|Eurostar|Thalys) ?(\d{1,5})(?![\p{L}\p{N}])/u
// A time after a stop's marker word, "ab 10:13"; requires a colon, since "ab 13.11.2026" is a date.
const TIME = '(?:[01]?\\d|2[0-3]):[0-5]\\d(?![\\d.:])(?:\\s?[ap]\\.?m\\.?)?'
// A platform in a table cell of its own after the time: "7", "18a".
const BARE_PLATFORM = /^\d{1,2}[a-z]?$/i
// How many lines above a stop its station and date may sit, since a table gives each its own cell.
const ABOVE = 3
// Maximum journey length in hours; a misread date could otherwise make a week-long one.
const LONGEST_HOURS = 30

export type Train =import('../api/mail.js').Train
export type Mail = import('./bookings.ts').Mail
/** A journey as read from markup, before validation. */
export type Found = { train?: any; operator?: any; from?: { name?: any; platform?: any }; to?: { name?: any; platform?: any }; departs?: any; arrives?: any; coach?: any; seat?: any; reference?: any }
/** A journey as read from text. */
export type Leg = { train: string | null; from: { name: string; platform?: string }; to: { name: string; platform?: string }; departs: string; arrives?: string; coach?: string; seat?: string; reference: string }
/** A date found in a line: where it starts in the line and how long its text is. */
export type DayOn = { iso: string; index: number; length: number }

/** The journeys the mail books (`booked`) and cancels (`cancelled`), from its html, text and subject (see bookingsIn). */
export const journeysIn = (mail: Mail) =>
  bookingsIn<Found, Train>(mail, {
    type: 'TrainReservation',
    marked: reservation,
    fromText: (lines, languages, sent) => fromText(lines, sent, languages),
    clean,
    // Fields the markup lacks may come from the text's leg with the same departure time and station.
    fill: (marked, read) => {
      const textLeg = read.find((r) => r.departs === wall(marked.departs ?? '') && sameName(r.from?.name, marked.from?.name))
      return textLeg ? fill(marked, textLeg) : marked
    },
  })

/** The journeys the mail books; [] when none. */
export const trainsOf = (mail: Mail): Train[] => journeysIn(mail).booked

/** The journeys the mail cancels; [] when none. */
export const cancelledTrainsIn = (mail: Mail): Train[] => journeysIn(mail).cancelled

/**
 * The journeys a message books and cancels (`cancelled`), each with its calendar event (`event`) when one exists, since
 * Gmail adds them there titled "Train to München Hbf". `eventsFor(from, to)` returns the trains' events starting between
 * `from` and `to`, each with the station named in its title (see calendars.bookedEvents).
 */
export function trainsIn({ html, text, subject, date }: Mail, eventsFor: import('./bookings.ts').EventsFor<Train> = () => []) {
  return linked(withCancelled(journeysIn({ html, text, subject, date })), date, eventsFor, matchesTrain)
}

/** Whether an event whose title names the station `name` belongs to this journey: it goes there and starts when the train leaves. */
export const matchesTrain = (train: Train, name: string, event: import('./bookings.ts').BookingEvent) => sameName(train.to.name, name) && startsAt(train.departs, event)

function fill(marked: Found, read: Found): Found {
  const merged = (primary: object | undefined, fallback: object | undefined) => ({ ...fallback, ...Object.fromEntries(Object.entries(primary ?? {}).filter(([, v]) => v)) })
  return { ...merged(marked, read), from: merged(marked.from, read.from), to: merged(marked.to, read.to) }
}

/** Validates and normalizes a found journey; null when the stations or departure time are unclear. */
function clean(leg: Found, needsTrain: boolean): Train | null {
  const from = station(leg.from)
  const to = station(leg.to)
  const departs = leg.departs && wall(leg.departs)
  const train = short(leg.train, 40)
  if (!from || !to || plain(from.name) === plain(to.name) || !departs || departs.length < 16) return null
  if (needsTrain && !train) return null
  const arrives = leg.arrives && wall(leg.arrives)
  const hours = arrives && arrives.length > 10 && (Date.parse(`${arrives}Z`) - Date.parse(`${departs}Z`)) / 3_600_000
  const operator = short(leg.operator, 60)
  const coach = short(leg.coach, 8)
  const seat = short(leg.seat, 12)
  const reference = short(leg.reference)
  return {
    ...(train && { train }),
    ...(operator && { operator }),
    from,
    to,
    departs,
    ...(hours > 0 && hours <= LONGEST_HOURS && { arrives }),
    ...(coach && { coach }),
    ...(seat && { seat }),
    ...(reference && A_REFERENCE.test(reference) && { reference }),
  }
}

function station(value: Found['from'] = {}) {
  const name = short(value.name, 60)
  const platform = short(value.platform, 8)
  return name && /\p{L}{2}/u.test(name) ? { name, ...(platform && { platform }) } : null
}

// --- Markup

/** A TrainReservation as a journey. Google's trainNumber may already include the train kind ("ICE 599"), or trainName may hold it. */
function reservation(item: import('../mail/markup.ts').Item): Found {
  const trip = first(item.reservationFor) ?? {}
  const seat = first(first(item.reservedTicket)?.ticketedSeat) ?? {}
  const number = String(first(trip.trainNumber) ?? '').trim()
  const name = String(first(trip.trainName) ?? '').trim()
  const company = first(trip.provider) ?? first(trip.trainCompany)
  const nameOf = (place: any) => (place && typeof place === 'object' ? first(place.name) : place)
  return {
    train: /\p{L}/u.test(number) || !name ? number : `${name} ${number}`,
    operator: company && typeof company === 'object' ? first(company.name) : company,
    from: { name: nameOf(first(trip.departureStation)), platform: first(trip.departurePlatform) },
    to: { name: nameOf(first(trip.arrivalStation)), platform: first(trip.arrivalPlatform) },
    departs: first(trip.departureTime),
    arrives: first(trip.arrivalTime),
    coach: String(first(seat.seatSection) ?? '').match(/\d+[A-Z]?/i)?.[0],
    seat: first(seat.seatNumber),
    reference: first(item.reservationNumber) || first(item.reservationId),
  }
}

// --- Text

/** The legs the mail's lines book, in order. */
function fromText(lines: readonly string[], sent: Date, languages: string[]): Leg[] {
  const departs = wordsFor('trainDeparts', languages)
  const arrives = wordsFor('trainArrives', languages)
  const marked = lines.flatMap((_, i) => {
    const stop = stopOn(lines, i, departs, sent, languages) ?? stopOn(lines, i, arrives, sent, languages)
    return stop ? [{ ...stop, leaves: Boolean(stopOn(lines, i, departs, sent, languages)) }] : []
  })
  const stops = marked.length ? marked : unmarkedStops(lines, languages)
  const reference = valueAfter(lines, wordsFor('reference', languages), A_REFERENCE)
  const legs: (Leg & { end: number })[] = []
  stops.forEach((from, k) => {
    const to = stops[k + 1]
    if (!from.leaves || !to || to.leaves) return
    const before = legs.at(-1)?.end ?? -1
    // The train named between the two stops, else just above the departure, as Trenitalia writes it ("Train: Frecciarossa 9521").
    const train = trainIn(lines.slice(from.i, to.i + 1), languages) ?? trainIn(lines.slice(Math.max(before + 1, from.i - ABOVE), from.i), languages)
    const near = lines.slice(Math.max(before + 1, from.i - ABOVE), to.i + 3).join('\n')
    const whole = lines.join('\n')
    // In a ticket with a single journey, a seat or coach anywhere in the text belongs to it.
    const seated = (feature: string) => near.match(wordsFor(feature, languages))?.[1] ?? (stops.length === 2 ? whole.match(wordsFor(feature, languages))?.[1] : undefined)
    const day = from.day ?? dayAround(lines, from.i, sent, languages)
    if (!day || !from.time) return
    const arrivesOn = to.day ?? (to.time && to.time < from.time ? nextDay(day) : day)
    legs.push({
      end: to.i,
      train,
      from: { name: from.station, platform: from.platform },
      to: { name: to.station, platform: to.platform },
      departs: `${day}T${from.time}`,
      arrives: to.time && `${arrivesOn}T${to.time}`,
      coach: seated('coach'),
      seat: seated('seat'),
      reference,
    })
  })
  return legs.map(({ end, ...leg }) => leg)
}

/**
 * The stop on line `i` whose time is introduced by `marker`: "ab 10:13", "Zürich HB ab 10:02 Gleis 31", "Departure:
 * Milano Centrale 08:00". Its station is on the same line or, when the line holds only the time, on a line just above
 * (skipping a date line).
 */
function stopOn(lines: readonly string[], i: number, marker: RegExp, sent: Date, languages: string[]) {
  const line = lines[i]
  const timed = line.match(new RegExp(`(?:${marker.source})\\s*:?\\s*(?:um |ore |at )?(${TIME})`, 'iu'))
  const label = timed ? null : line.match(new RegExp(`^(?:${marker.source})\\s*:\\s*`, 'iu'))
  if (!timed && !(label && timesOn(line).length)) return null
  const time = timesOn(timed ? timed[1] : line)[0]
  const platformOf = (text: string) => text.match(wordsFor('platform', languages))?.[1]
  const day = dayOn(line, sent, languages)
  let station = rest(line, [timed?.[0], label?.[0], line.match(wordsFor('platform', languages))?.[0]], day)
  let dayAbove: DayOn | null = null
  if (!station) {
    for (let k = i - 1; k >= Math.max(0, i - ABOVE) && !station; k--) {
      const found = dayOn(lines[k], sent, languages)
      if (found) dayAbove ??= found
      if (timesOn(lines[k]).length || TRAIN.test(lines[k])) break
      // A date cell such as "Fri, 20.11.26" is not a station even though it contains a word.
      if (!found) station = rest(lines[k], [])
    }
  }
  if (!station) return null
  const below = lines[i + 1] ?? ''
  const platform = platformOf(line) ?? (BARE_PLATFORM.test(below) ? below : platformOf(below) && below.replace(wordsFor('platform', languages), '').trim() === '' ? platformOf(below) : undefined)
  return { i, station, time, day: day?.iso ?? dayAbove?.iso, platform }
}

/** What remains of a line once times, labels and the date are removed: a station name, or '' when too little is left. */
function rest(line: string, taken: (string | undefined)[], day?: DayOn | null) {
  let text = line
  if (day) text = text.slice(0, day.index) + text.slice(day.index + day.length)
  for (const part of taken) if (part) text = text.replace(part, ' ')
  text = text
    .replace(new RegExp(TIME, 'gi'), ' ')
    .replace(/(?<!\p{L})(?:um|ore|at|uhr)(?!\p{L})/giu, ' ')
    .replace(/^[\s:,;|·–-]+|[\s:,;|·–-]+$/g, '')
    .trim()
  return (text.match(/\p{L}/gu)?.length ?? 0) >= 3 && text.length <= 60 && !/\d{1,2}[:.]\d{2}/.test(text) ? text : ''
}

/**
 * Stops written without a word marking them, as Trip.com writes them: the time alone on its line and the station on the
 * next, a departure and an arrival with the train labelled between them ("Train number: G907").
 */
function unmarkedStops(lines: readonly string[], languages: string[]) {
  const alone = new RegExp(`^${TIME}$`, 'iu')
  const stops = lines.flatMap((line, i) => {
    const station = alone.test(line.trim()) && rest(lines[i + 1] ?? '', [])
    return station ? [{ i, station, time: timesOn(line)[0], day: undefined, platform: undefined }] : []
  })
  return stops.flatMap((from, k) => {
    const to = stops[k + 1]
    return k % 2 === 0 && to && labelledTrainIn(lines.slice(from.i, to.i), languages) ? [{ ...from, leaves: true }, { ...to, leaves: false }] : []
  })
}

/** The train named in the lines ("ICE 599"), or labelled there by its number; null when none. */
function trainIn(lines: readonly string[], languages: string[]) {
  for (const line of lines) {
    const match = line.match(TRAIN)
    if (match) return `${match[1]} ${match[2]}`
  }
  return labelledTrainIn(lines, languages)
}

/** The train the lines label by its number, whatever kind it is: "Train number: G907"; null when none. */
function labelledTrainIn(lines: readonly string[], languages: string[]) {
  const labels = patternsFor('trainNumber', languages)
  return lines.flatMap((line) => labels.map((label) => line.match(label)?.[1])).find(Boolean) ?? null
}

// Day-first dates: "13.11.26" (Deutsche Bahn's tables) and slashed "13/11/2026" (European style).
const SHORT_DAY = /(?<![\d.])(\d{1,2})\.(\d{1,2})\.(\d{2})(?![\d.])/
const SLASHED = /(?<![\d/])(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/
// The text of a date as datesIn finds it, from where it starts: "13.11.2026", "13 Nov 2026", "Nov 13, 2026".
const WRITTEN_DAY = /^(?:\d{1,4}(?:[./-]\d{1,2}[./-]\d{2,4}|(?:\.|st|nd|rd|th)?\s?\p{L}{3,20}\.?,?(?:\s\d{4})?)|\p{L}{3,20}\.?\s\d{1,2}(?:st|nd|rd|th)?(?:,?\s\d{4})?)/u

/** The date a line names, with its index and length in the line; null when it has none. */
function dayOn(line: string, sent: Date, languages: string[]): DayOn | null {
  const found = datesIn(line, sent, languages)[0]
  if (found) return { iso: found.iso, index: found.index, length: (line.slice(found.index).match(WRITTEN_DAY)?.[0] ?? '').length }
  const numeric = line.match(SHORT_DAY) ?? line.match(SLASHED)
  if (!numeric) return null
  const year = numeric[3].length === 2 ? 2000 + +numeric[3] : +numeric[3]
  const date = new Date(Date.UTC(year, +numeric[2] - 1, +numeric[1]))
  if (date.getUTCDate() !== +numeric[1] || date.getUTCMonth() !== +numeric[2] - 1) return null
  return { iso: date.toISOString().slice(0, 10), index: (numeric.index as number), length: numeric[0].length }
}

/** The date for a stop that names none: the nearest one above it (as "Hinfahrt am 13.11.2026" heads a journey), else below. */
function dayAround(lines: readonly string[], i: number, sent: Date, languages: string[]) {
  for (let k = i; k >= Math.max(0, i - 16); k--) {
    const day = !wordsFor('issued', languages).test(lines[k]) && dayOn(lines[k], sent, languages)
    if (day) return day.iso
  }
  for (let k = i + 1; k < Math.min(lines.length, i + 6); k++) {
    const day = dayOn(lines[k], sent, languages)
    if (day) return day.iso
  }
  return null
}
