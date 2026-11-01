import { A_REFERENCE, linked, plain, sameName, short, startsAt, valueAfter } from './bookings.ts'
import { datesIn, linesOf, timesOn } from './itineraries.ts'
import { first, itemsOf, wall } from './markup.ts'
import { languagesOf, wordsFor } from '../mail/languages.ts'

/*
 * The train journeys a message books, to show as Gmail does in a card: from the schema.org markup rail operators and
 * agencies hide in their HTML (TrainReservation), else from its text, laid out as Deutsche Bahn, ÖBB, SBB and Trenitalia
 * lay out a ticket: a stop is a station with when the train leaves it ("ab 10:13", "dep 10:13", "Partenza: Milano
 * Centrale 08:00") or arrives ("an 13:29"), on its line or the station's line above, with its platform beside it; a
 * journey is a departure, the arrival after it and the train between them ("ICE 599"). One is only one whose stations, day
 * and time of leaving are there, and from the text its train too, so that no other mail ever shows one.
 *
 * Times are the station's clock: '2026-11-13T10:13'.
 */

// A train as its operator names it on a ticket: its kind and number, not inside a longer word or number.
const TRAIN =
  /(?<![\p{L}\p{N}])(ICE|ICN|IC|ECE|EC|EN|NJ|RJX|RJ|IRE|IR|RE|RB|TGV|FR|FA|FB|ES|EST|WB|FLX|Frecciarossa|Frecciargento|Frecciabianca|Italo|Intercity|InterCity|EuroCity|Railjet|Nightjet|Eurostar|Thalys) ?(\d{1,5})(?![\p{L}\p{N}])/u
// A time after its stop's word, "ab 10:13": with a colon, as "ab 13.11.2026" gives a day.
const TIME = '(?:[01]?\\d|2[0-3]):[0-5]\\d(?![\\d.:])(?:\\s?[ap]\\.?m\\.?)?'
// A platform in a table's cell of its own, after the time: "7", "18a".
const BARE_PLATFORM = /^\d{1,2}[a-z]?$/i
// How many lines above a stop's its station and day may be, as a table gives each its own cell.
const ABOVE = 3
// The longest a journey is taken to be, as a day misread could make one of a week.
const LONGEST_HOURS = 30

export type Train = import('../api/mail.js').Train
export type Mail = import('./bookings.ts').Mail
/**
 * A journey as the markup gives it, before it is checked.
 */
export type Found = { train?: any; operator?: any; from?: { name?: any; platform?: any }; to?: { name?: any; platform?: any }; departs?: any; arrives?: any; coach?: any; seat?: any; reference?: any }
/**
 * A journey as the text gives it.
 */
export type Leg = { train: string | null; from: { name: string; platform?: string }; to: { name: string; platform?: string }; departs: string; arrives?: string; coach?: string; seat?: string; reference: string }
/** A day a line names, where it is in the line and how long.
 */
export type DayOn = { iso: string; index: number; length: number }

/**
 * The journeys `html` and `text` book, with `subject`, sent at `date`; [] for none.
 */
export function trainsOf({ html, text, subject, date }: Mail): Train[] {
  const items = html && /TrainReservation/i.test(html) ? itemsOf(html, 'TrainReservation') : []
  if (items.some((item) => /cancel/i.test(String(first(item.reservationStatus) ?? '')))) return []
  const sent = date ? new Date(date) : new Date()
  const lines = linesOf(html, text)
  const languages = languagesOf({ html, text: lines.join('\n'), subject })
  if (!items.length && wordsFor('cancelled', languages).test(String(subject ?? ''))) return []
  const read = fromText(lines, sent, languages)
  if (!items.length) return read.map((leg) => clean(leg, true)).filter((t) => t !== null)
  // What the markup leaves out, the text's leg that leaves at the same time from the same station may give.
  return items
    .map(reservation)
    .map((m) => {
      const same = read.find((r) => r.departs === wall(m.departs ?? '') && sameName(r.from.name, m.from.name))
      return clean(same ? fill(m, same) : m, false)
    })
    .filter((t) => t !== null)
}

/**
 * The journeys a message books, each with its event in the user's calendars where there is one (`event`), as Gmail puts
 * them there, titled "Train to München Hbf": `eventsFor(from, to)` gives the trains' events that start between `from` and
 * `to`, each with the station its title names (see calendars.bookedEvents).
 */
export function trainsIn({ html, text, subject, date }: Mail, eventsFor: import('./bookings.ts').EventsFor<Train> = () => []) {
  return linked(trainsOf({ html, text, subject, date }), date, eventsFor, matchesTrain)
}

/**
 * Whether an event, whose title names the station `name`, is of this journey: to it, leaving when the train leaves.
 */
export const matchesTrain = (train: Train, name: string, event: import('./bookings.ts').BookingEvent) => sameName(train.to.name, name) && startsAt(train.departs, event)

function fill(marked: Found, read: Found): Found {
  const kept = (a: object | undefined, b: object | undefined) => ({ ...b, ...Object.fromEntries(Object.entries(a ?? {}).filter(([, v]) => v)) })
  return { ...kept(marked, read), from: kept(marked.from, read.from), to: kept(marked.to, read.to) }
}

/**
 * A journey as found, checked and in one shape, or null where its stations or when it leaves aren't clear.
 */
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

/**
 * A TrainReservation as a journey: Google's trainNumber may hold the train's kind as well ("ICE 599"), or its name hold it.
 */
function reservation(item: import('./markup.ts').Item) {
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

/**
 * The legs a mail's lines book, in their order.
 */
function fromText(lines: readonly string[], sent: Date, languages: string[]): Leg[] {
  const departs = wordsFor('trainDeparts', languages)
  const arrives = wordsFor('trainArrives', languages)
  const stops = lines.flatMap((_, i) => {
    const stop = stopOn(lines, i, departs, sent, languages) ?? stopOn(lines, i, arrives, sent, languages)
    return stop ? [{ ...stop, leaves: Boolean(stopOn(lines, i, departs, sent, languages)) }] : []
  })
  const reference = valueAfter(lines, wordsFor('reference', languages), A_REFERENCE)
  const legs: (Leg & { end: number })[] = []
  stops.forEach((from, k) => {
    const to = stops[k + 1]
    if (!from.leaves || !to || to.leaves) return
    const before = legs.at(-1)?.end ?? -1
    // The train between the two stops, else just above the departure, as Trenitalia gives it ("Train: Frecciarossa 9521").
    const train = trainIn(lines.slice(from.i, to.i + 1)) ?? trainIn(lines.slice(Math.max(before + 1, from.i - ABOVE), from.i))
    const near = lines.slice(Math.max(before + 1, from.i - ABOVE), to.i + 3).join('\n')
    const whole = lines.join('\n')
    // A seat a ticket of one journey gives anywhere is its own.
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
 * The stop on line `i` whose time `marker` marks: "ab 10:13", "Zürich HB ab 10:02 Gleis 31", "Departure: Milano Centrale
 * 08:00"; its station on its line or, where the line has no more than the time, on one just above, past its day's.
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
      // A day's cell is no station's, "Fri, 20.11.26" though it has a word.
      if (!found) station = rest(lines[k], [])
    }
  }
  if (!station) return null
  const below = lines[i + 1] ?? ''
  const platform = platformOf(line) ?? (BARE_PLATFORM.test(below) ? below : platformOf(below) && below.replace(wordsFor('platform', languages), '').trim() === '' ? platformOf(below) : undefined)
  return { i, station, time, day: day?.iso ?? dayAbove?.iso, platform }
}

/**
 * What a line says once its times, labels and day are taken out: a station's name, or '' where little is left.
 */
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

/** The train a few lines name, "ICE 599", or null. */
function trainIn(lines: readonly string[]) {
  for (const line of lines) {
    const m = line.match(TRAIN)
    if (m) return `${m[1]} ${m[2]}`
  }
  return null
}

// "13.11.26", as Deutsche Bahn's tables give a day, and a day before its month written with slashes, as Europe writes it.
const SHORT_DAY = /(?<![\d.])(\d{1,2})\.(\d{1,2})\.(\d{2})(?![\d.])/
const SLASHED = /(?<![\d/])(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/
// A day as datesIn finds it, from where it starts: "13.11.2026", "13 Nov 2026", "Nov 13, 2026".
const WRITTEN_DAY = /^(?:\d{1,4}(?:[./-]\d{1,2}[./-]\d{2,4}|(?:\.|st|nd|rd|th)?\s?\p{L}{3,20}\.?,?(?:\s\d{4})?)|\p{L}{3,20}\.?\s\d{1,2}(?:st|nd|rd|th)?(?:,?\s\d{4})?)/u

/**
 * The day a line names, its index and length in it, or null.
 */
function dayOn(line: string, sent: Date, languages: string[]): DayOn | null {
  const found = datesIn(line, sent, languages)[0]
  if (found) return { iso: found.iso, index: found.index, length: (line.slice(found.index).match(WRITTEN_DAY)?.[0] ?? '').length }
  const m = line.match(SHORT_DAY) ?? line.match(SLASHED)
  if (!m) return null
  const year = m[3].length === 2 ? 2000 + +m[3] : +m[3]
  const at = new Date(Date.UTC(year, +m[2] - 1, +m[1]))
  if (at.getUTCDate() !== +m[1] || at.getUTCMonth() !== +m[2] - 1) return null
  return { iso: at.toISOString().slice(0, 10), index: (m.index as number), length: m[0].length }
}

/**
 * The day of a stop that names none: the nearest named above it, as "Hinfahrt am 13.11.2026" heads a journey, else below.
 */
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

const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
