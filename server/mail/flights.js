import { parseHTML } from 'linkedom'
import { instantOf as instantIn, wallIn as clockIn } from '../calendar/ical.js'
import { airlines, airports } from './data/flight-data.js'
import { fromText, numbersIn } from './itineraries.js'
import { fromPass } from './passes.js'

/*
 * The flights a message books, to show as Gmail does in a card: from the schema.org markup airlines and agencies hide in
 * their HTML (FlightReservation, as JSON-LD or as microdata), from the Wallet boarding passes attached (passes.js), and
 * from its text, read the same way whoever sent it (itineraries.js). A flight is only one whose airline, number and day
 * of departure are all there, so that no other mail ever shows one; what else the mail says (where from and to, at what
 * times, the booking's code, a seat) comes with it where it is clear.
 *
 * Times are the clock at the airport, as airlines give them: '2026-04-03T10:40', or '2026-04-03' when only the day is
 * known. Markup that gives an offset has it dropped, as the clock it gives is the airport's already.
 */

const RESERVATION = /^(?:https?:\/\/)?(?:schema\.org\/)?FlightReservation$/i
// An airline's IATA code, two letters or a letter and a digit, and a flight's number, up to four digits.
const CODE = /^(?:[A-Z]{2}|[A-Z]\d|\d[A-Z])$/
const NUMBER = /^\d{1,4}$/
const AIRPORT = /^[A-Z]{3}$/
const DAY = /^\d{4}-\d{2}-\d{2}/
const LONGEST = 80

/**
 * The flights `html` and `text` book, and the Wallet boarding passes with them (their pass.json, `passes`), sent at
 * `date`; [] for none. Markup and passes come first, as the sender says them outright; the text is read for what they
 * leave out (see itineraries.js).
 */
export function flightsOf({ html, text, date, passes = [] }) {
  const marked = [...(html && /FlightReservation/i.test(html) ? fromMarkup(html) : []), ...passes.flatMap((pass) => fromPass(pass, date ?? Date.now()))]
  const read = fromText({ html, text, date: date ? new Date(date) : new Date() })
  // Markup may leave out when, as SWISS's boarding passes do, and a pass's barcode gives the day alone, which the text
  // then gives.
  const filled = marked.map((m) => {
    const same = String(m.departs ?? '').length < 16 && read.find((r) => String(r.airline).toUpperCase() === String(m.airline).toUpperCase() && Number(r.number) === Number(m.number) && r.departs.startsWith(m.departs ?? ''))
    return same ? merge(m, same) : m
  })
  // What the markup says outright is kept over what the text seems to say of the same flight.
  const marks = new Set(filled.map((m) => `${String(m.airline).toUpperCase()}${Number(m.number)}`))
  return dedupe([...filled, ...read.filter((r) => !marks.has(`${r.airline}${Number(r.number)}`))].map(clean).filter(Boolean))
}

const DAY_MS = 86_400_000
// How long before a mail came, and after, the flights it books may leave.
const BEFORE = 3 * DAY_MS
const AFTER = 400 * DAY_MS

/**
 * The flights a message books, each with its event in the user's calendars where there is one (`event`), as Gmail puts
 * them there: `eventsFor(numbers, from, to)` gives the events of flights by number that start between `from` and `to`
 * (see calendars.flightEvents). A flight that the mail names only by its number, which Gmail understood, comes from its
 * event, as no other mail could have put it there with that number.
 */
export function flightsIn({ html, text, subject, date, passes }, eventsFor = () => []) {
  const sent = date ? Date.parse(date) : Date.now()
  const read = flightsOf({ html, text, date, passes })
  const numbers = [...new Set([...read.map((f) => `${f.airline}${f.number}`), ...numbersIn({ html, text, subject })])]
  const events = numbers.length ? eventsFor(numbers, sent - BEFORE, sent + AFTER) : []
  const used = new Set()
  const linked = read.map((flight) => {
    const found = events.find((e) => !used.has(e) && e.number === `${flight.airline}${flight.number}` && sameDay(flight, e.event))
    if (!found) return flight
    used.add(found)
    return { ...flight, event: eventOf(found.event) }
  })
  // A number the mail says more of keeps what it says, as an event on another day is of another booking; and Gmail's
  // events of one flight twice make one.
  const told = new Set(read.map((f) => `${f.airline}${f.number}`))
  const known = new Set()
  const fromEvents = events
    .filter((e) => !used.has(e) && !told.has(e.number))
    .map((e) => flightOfEvent(e))
    .filter((f) => f && !known.has(keyOf(f)) && known.add(keyOf(f)))
  return [...linked, ...fromEvents]
}

/** Whether a flight leaves on the day its event starts, by the clock at its airport where that is known. */
function sameDay(flight, event) {
  const tz = airports[flight.from.code]?.[3]
  if (tz) return wallIn(event.start, tz).slice(0, 10) === flight.departs.slice(0, 10)
  return Math.abs(Date.parse(event.start) - Date.parse(`${flight.departs.slice(0, 10)}T12:00Z`)) <= 1.5 * DAY_MS
}

const eventOf = (event) => ({ id: event.id, start: event.start, end: event.end, summary: event.summary })

/**
 * A flight as Gmail's event says it: "Flight to Doha (QR 124)", from "Zürich ZRH", at the time it starts by that airport's
 * clock. Null where the airport it leaves from isn't one known, whose clock that is.
 */
function flightOfEvent({ number, event }) {
  const [, airline, digits] = number.match(/^([A-Z0-9]{2})(\d+)$/)
  const code = event.location.match(/(?:^|\s)([A-Z]{3})$/)?.[1]
  const tz = airports[code]?.[3]
  if (!tz || event.allDay) return null
  const to = event.summary.match(/^(?:Flight to|Flug nach|Vol pour|Volo per|Vuelo a|Vlucht naar) (.+?) \(/)?.[1]
  const flight = clean({ airline, number: digits, from: { code, name: event.location.replace(/\s*[A-Z]{3}$/, '') }, to: { name: to }, departs: wallIn(event.start, tz) })
  return flight && { ...flight, event: eventOf(event) }
}

/** An instant as the clock in time zone `tz` gives it, '2026-04-03T10:40'. */
function wallIn(instant, tz) {
  const w = clockIn(instant, tz)
  return `${w.slice(0, 4)}-${w.slice(4, 6)}-${w.slice(6, 8)}T${w.slice(9, 11)}:${w.slice(11, 13)}`
}

/** A flight as one line says it, for finding the same one twice: its airline, number and day. */
export const keyOf = (flight) => `${flight.airline}${flight.number} ${flight.departs.slice(0, 10)}`

function dedupe(flights) {
  const seen = new Map()
  for (const flight of flights) {
    const key = keyOf(flight)
    const kept = seen.get(key)
    // The same flight said twice keeps what either says.
    seen.set(key, kept ? merge(kept, flight) : flight)
  }
  // In the mail's order, as the clocks of different airports don't sort.
  return [...seen.values()]
}

function merge(a, b) {
  const place = (x = {}, y = {}) => ({ ...y, ...Object.fromEntries(Object.entries(x).filter(([, v]) => v)) })
  return {
    ...b,
    ...Object.fromEntries(Object.entries(a).filter(([, v]) => v)),
    from: place(a.from, b.from),
    to: place(a.to, b.to),
    departs: String(a.departs ?? '').length >= String(b.departs ?? '').length ? a.departs : b.departs,
  }
}

/** A flight as found, checked and in one shape, or null where its airline, number or day isn't clear. */
function clean(flight) {
  const airline = String(flight.airline ?? '').trim().toUpperCase()
  const number = String(flight.number ?? '').trim().replace(/^0+(?=\d)/, '')
  if (!CODE.test(airline) || !NUMBER.test(number) || !DAY.test(flight.departs ?? '')) return null
  const departs = wall(flight.departs)
  const arrives = flight.arrives && DAY.test(flight.arrives) ? wall(flight.arrives) : null
  if (!departs) return null
  const from = place(flight.from)
  const to = place(flight.to)
  const lands = arrives && arrives >= departs.slice(0, 10) ? arrives : null
  const name = short(flight.name) || airlines[airline]
  const minutes = lands && duration(departs, from.code, lands, to.code)
  return {
    airline,
    number,
    ...(name && { name }),
    from,
    to,
    departs,
    ...(lands && { arrives: lands }),
    ...(minutes && { minutes }),
    ...(short(flight.reference) && /^[A-Z0-9]{5,8}$/.test(short(flight.reference)) && { reference: short(flight.reference) }),
    ...(short(flight.seat) && /^\d{1,3}[A-K]$/.test(short(flight.seat)) && { seat: short(flight.seat) }),
  }
}

/** A time as the airport's clock gives it, to the minute, or its day alone; null for one that is no date. */
function wall(value) {
  const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/)
  if (!m) return null
  const [, y, mo, d, h, mi] = m
  const day = new Date(Date.UTC(+y, +mo - 1, +d))
  if (day.getUTCMonth() !== +mo - 1 || day.getUTCDate() !== +d) return null
  if (h == null) return `${y}-${mo}-${d}`
  return +h < 24 && +mi < 60 ? `${y}-${mo}-${d}T${h}:${mi}` : null
}

/** An airport as a flight names it, with the city it serves where its code is known, as a card's title says it. */
function place(value = {}) {
  const code = String(value.code ?? '').trim().toUpperCase()
  const name = short(value.name)
  const city = AIRPORT.test(code) && airports[code]?.[1]
  return { ...(AIRPORT.test(code) && { code }), ...(name && name.toUpperCase() !== code && { name }), ...(city && { city }) }
}

// The longest a flight is taken to be, as a day and a day's time over airports' clocks are easily mistaken.
const LONGEST_FLIGHT = 20 * 60

/** How many minutes a flight takes, from the clocks at the airports it leaves and lands at; null where one isn't known. */
function duration(departs, from, arrives, to) {
  const [a, b] = [airports[from]?.[3], airports[to]?.[3]]
  if (!a || !b || departs.length < 16 || arrives.length < 16) return null
  const minutes = (instantOf(arrives, b) - instantOf(departs, a)) / 60_000
  return minutes > 0 && minutes <= LONGEST_FLIGHT ? minutes : null
}

/** The instant a time is by the clock in time zone `tz`, in ms. */
const instantOf = (at, tz) => instantIn(Date.parse(`${at}Z`), tz)

const short = (value) => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim()
  return text && text.length <= LONGEST ? text : ''
}

// --- Markup

/** The flights the FlightReservations in `html` book, as JSON-LD or as microdata. */
export function fromMarkup(html) {
  const { document } = parseHTML(html)
  const found = []
  const visit = (item) => {
    if (Array.isArray(item)) return item.forEach(visit)
    if (!item || typeof item !== 'object') return
    if ([item['@type']].flat().some((type) => RESERVATION.test(String(type)))) found.push(...reservation(item))
    else for (const value of Object.values(item)) if (value && typeof value === 'object') visit(value)
  }
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    // Booking.com's has line breaks inside its strings, which JSON doesn't allow.
    for (const json of [script.textContent, script.textContent.replace(/[\u0000-\u001f]+/g, ' ')]) {
      try {
        visit(JSON.parse(json))
        break
      } catch {
        // Markup that isn't JSON says nothing.
      }
    }
  }
  for (const element of document.querySelectorAll('[itemscope]')) {
    if (element.parentElement?.closest('[itemscope]')) continue
    visit(itemOf(element))
  }
  return found
}

/** A FlightReservation's flights: the one it is for, or each where it is for several. */
function reservation(item) {
  const reference = first(item.reservationNumber) || first(item.reservationId)
  const seat = first(item.airplaneSeat)
  return [item.reservationFor]
    .flat()
    .filter((f) => f && typeof f === 'object')
    .map((flight) => {
      const airline = first(flight.airline) ?? first(flight.provider) ?? {}
      const raw = String(first(flight.flightNumber) ?? '').replace(/\s+/g, '')
      // A number may come with its airline's code before it, as "LX1902".
      const [, prefix, number] = raw.toUpperCase().match(/^([A-Z]{2}|[A-Z]\d|\d[A-Z])?(\d{1,4})$/) ?? []
      const code = (typeof airline === 'object' && first(airline.iataCode)) || prefix
      return {
        airline: code,
        number,
        name: typeof airline === 'object' ? first(airline.name) : airline,
        from: airportOf(first(flight.departureAirport)),
        to: airportOf(first(flight.arrivalAirport)),
        departs: first(flight.departureTime),
        arrives: first(flight.arrivalTime),
        reference,
        seat,
      }
    })
}

const airportOf = (airport) => (airport && typeof airport === 'object' ? { code: first(airport.iataCode), name: first(airport.name) } : { name: airport })
const first = (value) => (Array.isArray(value) ? value[0] : value)

/**
 * A microdata item as JSON-LD would give it: its type, and each property within it but not within an item inside it, as
 * the item, or the value its element gives (content, datetime, href, or its text).
 */
function itemOf(element) {
  const item = { '@type': (element.getAttribute('itemtype') ?? '').trim() }
  const walk = (parent) => {
    for (const child of parent.children) {
      const name = child.getAttribute('itemprop')
      if (name) {
        const value = child.hasAttribute('itemscope') ? itemOf(child) : (child.getAttribute('content') ?? child.getAttribute('datetime') ?? child.getAttribute('href') ?? child.textContent.trim())
        item[name] = item[name] === undefined ? value : [item[name], value].flat()
      }
      if (!child.hasAttribute('itemscope')) walk(child)
    }
  }
  walk(element)
  return item
}
