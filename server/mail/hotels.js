import { datesIn, linesOf, timesOn } from './itineraries.js'
import { first, itemsOf, wall } from './markup.js'
import { languagesOf, patternsFor, wordsFor } from './languages.js'
import { fold } from '../fold.js'

/*
 * The hotel stays a message books, to show as Gmail does in a card: from the schema.org markup hotels and agencies hide
 * in their HTML (LodgingReservation, as JSON-LD or as microdata), else from its text, laid out as Booking.com lays out a
 * confirmation: "Check-in" and "Check-out" each with its day, the hotel's name in a line that says it expects you or in the
 * subject. A stay is only one whose hotel, day in and day out are all there, the day out after the day in, so that no
 * other mail ever shows one; its address, phone and the booking's number come with it where the mail gives them.
 *
 * Times are the hotel's clock: '2026-12-03T16:00', from when one may check in and by when one must leave, or the day alone.
 */

const LONGEST = 120
// The most nights a stay is taken to be, as a day misread could make one of a year.
const NIGHTS = 90
const DAY_MS = 86_400_000

/** The stays `html` and `text` book, with `subject`, sent at `date`; [] for none. */
export function hotelsOf({ html, text, subject, date }) {
  const items = html && /LodgingReservation/i.test(html) ? itemsOf(html, 'LodgingReservation') : []
  // A reservation called off books no stay, nor does the text beside it.
  if (items.some((item) => /cancel/i.test(String(first(item.reservationStatus) ?? '')))) return []
  const marked = items.map(reservation)
  const read = fromText({ html, text, subject, date: date ? new Date(date) : new Date() })
  // What the markup leaves out, the text of the same stay may give.
  const stays = marked.length ? marked.map((m) => (read && sameStay(m, read) ? fill(m, read) : m)) : [read]
  return stays.map(clean).filter(Boolean)
}

// How long before a mail came, and after, the stays it books may begin.
const BEFORE = 3 * DAY_MS
const AFTER = 400 * DAY_MS

/**
 * The stays a message books, each with its event in the user's calendars where there is one (`event`), as Gmail puts them
 * there: `eventsFor(from, to)` gives the stays' events that start between `from` and `to` (see calendars.stayEvents). An
 * event is a stay's that starts on its day in, at a hotel by its name, as Gmail and the mail may name it more or less in full.
 */
export function hotelsIn({ html, text, subject, date }, eventsFor = () => []) {
  const stays = hotelsOf({ html, text, subject, date })
  if (!stays.length) return stays
  const sent = date ? Date.parse(date) : Date.now()
  const events = eventsFor(sent - BEFORE, sent + AFTER, stays)
  return stays.map((stay) => {
    const matches = events.filter((e) => matchesStay(stay, e.name, e.event))
    const found = matches.length === 1 ? matches[0] : null
    return found
      ? {
          ...stay,
          event: { id: found.event.id, start: found.event.start, end: found.event.end, summary: found.event.summary },
        }
      : stay
  })
}

/**
 * A calendar event's dates and hotel identify this stay; an unclassified title must name the hotel exactly. Gmail's event
 * ends on the day out, Add to calendar's the day after.
 */
export function matchesStay(stay, name, event, exactName = false) {
  const out = stay.checkOut.slice(0, 10)
  const after = new Date(Date.parse(`${out}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10)
  const plain = (value) =>
    fold(value)
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim()
  const a = plain(stay.name)
  const b = plain(name)
  return (
    Boolean(a && b) &&
    event.start.slice(0, 10) === stay.checkIn.slice(0, 10) &&
    [out, after].includes(event.end.slice(0, 10)) &&
    (exactName ? a === b : a.includes(b) || b.includes(a))
  )
}

const sameStay = (a, b) => String(a.checkIn ?? '').slice(0, 10) === String(b.checkIn ?? '').slice(0, 10)

/**
 * The markup's stay, with what the text says that it doesn't, and the text's times on the same days: Booking.com's markup
 * gives the hour check-out begins, or midnight, where the text says by when.
 */
function fill(marked, read) {
  const timed = (a, b) => (String(b).length > 10 && String(b).slice(0, 10) === String(a ?? '').slice(0, 10) ? b : a)
  return {
    ...read,
    ...Object.fromEntries(Object.entries(marked).filter(([, v]) => v)),
    checkIn: timed(marked.checkIn, read.checkIn),
    checkOut: timed(marked.checkOut, read.checkOut),
  }
}

/** A stay as found, checked and in one shape, or null where its hotel or days aren't clear. */
function clean(stay) {
  if (!stay) return null
  const name = short(stay.name)
  const checkIn = stay.checkIn && wall(stay.checkIn)
  const checkOut = stay.checkOut && wall(stay.checkOut)
  if (!name || !checkIn || !checkOut) return null
  const nights = (Date.parse(checkOut.slice(0, 10)) - Date.parse(checkIn.slice(0, 10))) / DAY_MS
  if (nights < 1 || nights > NIGHTS) return null
  const address = short(stay.address)
  const phone = short(stay.phone)
  const reference = short(stay.reference)
  return {
    name,
    checkIn,
    checkOut,
    ...(address && { address }),
    ...(phone && A_PHONE.test(phone) && { phone }),
    ...(reference && A_REFERENCE.test(reference) && { reference }),
  }
}

const short = (value) => {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  return text && text.length <= LONGEST ? text : ''
}

// --- Markup

/** A LodgingReservation as a stay: Google's checkinDate and schema.org's checkinTime alike. */
function reservation(item) {
  const hotel = first(item.reservationFor) ?? {}
  return {
    name: typeof hotel === 'object' ? first(hotel.name) : hotel,
    address: typeof hotel === 'object' ? addressOf(first(hotel.address)) : null,
    phone: typeof hotel === 'object' ? first(hotel.telephone) : null,
    checkIn: dayOrTime(first(item.checkinTime) ?? first(item.checkinDate)),
    checkOut: dayOrTime(first(item.checkoutTime) ?? first(item.checkoutDate)),
    reference: first(item.reservationNumber) || first(item.reservationId),
  }
}

/** A time as markup gives it, or its day alone where it gives midnight, as a date written as a time. */
const dayOrTime = (value) =>
  /^\d{4}-\d{2}-\d{2}T00:00(?::00)?(?:\.0+)?(?:Z|[+-]\d{2}:?\d{2})?$/.test(String(value ?? ''))
    ? String(value).slice(0, 10)
    : value

/**
 * A PostalAddress in one line, as a letter would give it: "Los Angeles, CA 90301" where it has a region, else
 * "8001 Zürich". The address as given where it is a line already.
 */
function addressOf(address) {
  if (!address || typeof address !== 'object') return address
  const [street, city, region, code, country] = [
    'streetAddress',
    'addressLocality',
    'addressRegion',
    'postalCode',
    'addressCountry',
  ].map((k) => first(address[k]))
  const place = region
    ? [city, [region, code].filter(Boolean).join(' ')].filter(Boolean).join(', ')
    : [code, city].filter(Boolean).join(' ')
  return [street, place, typeof country === 'object' ? first(country?.name) : country].filter(Boolean).join(', ')
}

// --- Text

// What a phone number and a booking's number look like.
const A_PHONE = /^\+?[\d\s().\-/]{6,24}$/
const A_REFERENCE = /^[A-Z0-9][A-Z0-9.\-]{3,23}$/i

/**
 * The stay a mail's text books, or null where it gives no day in or out. Its hotel is '' where the text doesn't name it,
 * for markup that does to take the rest from (see clean).
 */
function fromText({ html, text, subject, date }) {
  const lines = linesOf(html, text)
  const languages = languagesOf({ html, text: lines.join('\n'), subject })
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
  // The day in from when, the day out by when, where the hotel gives a span: "(16:00 - 00:00)", "(10:30 - 11:00)".
  const inAt = checkIn.times[0]
  const outAt = checkOut.times.at(-1)
  return {
    name,
    checkIn: inAt ? `${checkIn.day}T${inAt}` : checkIn.day,
    checkOut: outAt ? `${checkOut.day}T${outAt}` : checkOut.day,
    address: valueAfter(lines, wordsFor('address', languages)),
    phone: valueAfter(lines, wordsFor('phone', languages), A_PHONE),
    reference: valueAfter(lines, wordsFor('reference', languages), A_REFERENCE),
  }
}

/**
 * The day after a label, as "Check-in Thursday, 3 December 2026 (16:00 - 00:00)", or on the line below it alone, as
 * "Check-in" over "Thursday, 3 December 2026", with the times on that day's line.
 */
function labelled(lines, label, sent, languages) {
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(label)
    if (!m) continue
    const rest = lines[i].slice(m[0].length)
    const found = dayOn(rest ? [rest, lines[i + 1]] : [lines[i + 1], lines[i + 2]], sent, languages)
    if (found) return { i: rest ? i : i + 1, ...found }
  }
  return null
}

/**
 * The days in and out where both labels stand one above the other and the days follow in their order, as Booking.com laid
 * them out until 2023: "Check-in Date:", "Check-out Date:", "Wed 28 Sept 2022 -", "from 15:00 to 21:00", "Thu 29 Sept…".
 */
function stacked(lines, sent, languages, incoming, outgoing) {
  const i = lines.findIndex(
    (line, k) =>
      incoming.test(line) &&
      !line.replace(incoming, '') &&
      outgoing.test(lines[k + 1] ?? '') &&
      !lines[k + 1].replace(outgoing, ''),
  )
  if (i < 0) return null
  const days = []
  for (let k = i + 2; k < Math.min(lines.length, i + 8) && days.length < 2; k++) {
    const found = dayOn([lines[k], lines[k + 1]], sent, languages)
    if (found) days.push(found)
  }
  return days.length === 2 ? days : null
}

/** The day on a line, with the times after it there, or on the line below it alone, as "(until 11:00)" under the day. */
function dayOn([line = '', below = ''], sent, languages) {
  const day = datesIn(line, sent, languages)[0]
  if (!day) return null
  const times = timesOn(line.slice(day.index))
  return { day: day.iso, times: times.length || !timeSpan(below, languages) ? times : timesOn(below) }
}

// A short span under a day may contain times, punctuation and the language's connectors, but not another field's label.
function timeSpan(line, languages) {
  const times = timesOn(line)
  if (!times.length || times.length > 2 || line.length > 80) return false
  const rest = line
    .replace(/\d{1,2}:\d{2}(?:\s*[ap]\.?m\.?)?/gi, '')
    .replace(new RegExp(wordsFor('timeSpan', languages).source, 'giu'), '')
  return /^[\s()\-–—]*$/.test(rest)
}

/**
 * The first value after a label that looks like one (`like`), on its line or alone on the line below; '' for none. Trip.com
 * gives the hotel's own confirmation number after its own: "Bestätigungsnummer des Hotels: …".
 */
function valueAfter(lines, label, like = /./) {
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(label)
    if (!m) continue
    const rest = lines[i].slice(m[0].length).trim()
    // A label alone on its line, or with its value: not a sentence that starts with the same word.
    if (rest && rest.split(' ').length > 12) continue
    const value = rest || lines[i + 1] || ''
    if (like.test(value)) return value
  }
  return ''
}

function named(lines, subject, languages) {
  // Without what is before it in brackets ("[Buchungsbestätigung]") and after a dash ("-NoReply").
  const plain = subject
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .replace(/^\[[^\]]*\]\s*/, '')
    .replace(/\s*-\s*NoReply$/i, '')
  for (const pattern of [
    ...patternsFor('bookedAt', languages),
    ...patternsFor('confirmed', languages),
    ...patternsFor('hostel', languages),
  ]) {
    const name = plain.match(pattern)?.[1]
    if (name) return name
  }
  for (const line of lines)
    for (const pattern of patternsFor('expects', languages)) {
      const name = line.match(pattern)?.[1]
      if (name) return name
    }
  return ''
}
