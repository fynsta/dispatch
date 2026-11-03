import * as flightData from './data/flight-data.js'
import { documentOf } from '../mail/format.ts'
import { BEFORE, nextDay, sentOf } from './bookings.ts'
import { languagesOf, patternsFor, wordsFor } from '../mail/languages.ts'
import { monthKey, monthsFor } from '../mail/dates.ts'

export type Airport = [ name: string, city: string, country: string, timeZone: string, size: number, served: number, also: string ]
/** Airports by IATA code, and airline names by IATA code (data/flight-data.js). */
export const airports = flightData.airports as unknown as Record<string, Airport>
export const airlines = (flightData.airlines as Record<string, string>)

export type Mail = import('./bookings.ts').Mail
export type Token = { i: number; key: string; airline: string; number: string }
export type Near = { i: number; line: string }
export type Day = { iso: string; index: number }
export type Arrival = { time: string; day?: string }
/**
 * A flight as read from text. `layout` records where its day and airports sit relative to its flight number; for one
 * read astride its number, `dayAt` is the line of its day.
 */
export type TextFlight = { airline: string; number: string; name: string; from: { code: string; name: string }; to: { code: string; name: string }; departs: string; arrives?: string; layout: string; dayAt?: number }

/*
 * Reads the flights a mail's text books, for mail without schema.org markup (see flights.ts). All senders are read the
 * same way, not by airline template. A flight is the number of an airline that flies (data/flight-data.js) with two
 * airports and a day close to it, before the next flight's number; all three or nothing. Times are included only when clear.
 *
 * Table cells are read one per line, as airlines lay out itineraries in tables, so "ZRH", "12:45" and "LX 1902" each
 * stand alone.
 */

// How many lines either side of a flight number its airports, day and times may be.
const NEAR = 14
// A flight number: an airline code and two to four digits ("LX 1902", "UA415", "CX0288"), not inside a longer word or
// number, nor a measurement. One digit is more often something else ("CO2") than a flight.
const FLIGHT =
  /(?<![\p{L}\p{N}])([A-Z]{2}|[A-Z]\d|\d[A-Z]) ?(\d{2,4})(?![\p{L}\p{N}]|[.,:/]\d| ?(?:kg|cm|mm|km|min|%))/gu
// Aircraft types such as "A380" or "B787", which look like flight numbers of Aegean or Uni Air.
const AIRCRAFT =
  /^(?:A3(?:18|19|20|21|30|32|33|38|39|40|43|45|46|50|51|59|80|88)|B7(?:07|17|27|37|38|39|47|48|57|67|77|78|79|87|89))$/
// Words in travel mail that look like airport codes: fare and ticket terms, currencies, time zones, ordinary words.
const STOP = new Set(
  'NVA NVB NVD ADT CHD INF PNR CHF GBP HKD EUR USD VAT TAX API ETD ETA STD STA OUT INT DOM MIN MAX PAX NEW OLD ARR DEP BAG CAB BUS VIA AND THE FOR ARE NOT OKY OK RES SSR OSI TKT FLY AIR PDF FAQ CEO VIP GMT UTC CET CEST EST MEZ HRS PER BIS UND DER DIE DAS MIT AUF SIE TEL REQ NON PCS LBS EMD MCO ONE ALL CAN HAS WAS'.split(
    ' ',
  ),
)
// Lines longer than this are prose; bracketed words in them aren't itinerary airports.
const LONGEST_LINE = 160
// Ways itineraries write airport codes: alone on a line, in brackets, before a dot or bar, or two joined by a separator.
const ALONE = /^([A-Z]{3})$/
const BRACKETED = /\(([A-Z]{3})(?=\s*[)\-–—·,])/g
const LEADING = /^([A-Z]{3}) ?[·•|]/
// An airport with the departure or arrival time, as Cathay writes it: "HKG 13:45".
const TIMED = /^([A-Z]{3}) (?:[01]?\d|2[0-3]):[0-5]\d$/
// An airport after its city name, as ITA writes it: "Zurich ZRH".
const AFTER_CITY = /^\p{Lu}[\p{L} .'’/-]{1,30} ([A-Z]{3})$/u
const PAIR = /(?<![\p{L}\p{N}])([A-Z]{3}) ?(?:-|–|—|→|>|to|nach|naar|vers|a) ?([A-Z]{3})(?![\p{L}\p{N}])/gu
const TIME = /(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)(?!\d)(?: ?([ap])\.?m\.?)?/gi
const MONTH = '(\\p{L}{3,20})\\.?'
const DATES: [ RegExp, (m: RegExpMatchArray, languages: string[]) => { y?: number | null; m: number; d: number } | null ][] = [
  // 2026-04-03
  [/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/gu, (m) => ({ y: +m[1], m: +m[2], d: +m[3] })],
  [
    /(?<!\d)(\d{4})\s*(?:年|년|\/)\s*(\d{1,2})\s*(?:月|월|\/)\s*(\d{1,2})(?:日|일)?(?!\d)/gu,
    (m) => ({ y: +m[1], m: +m[2], d: +m[3] }),
  ],
  // 03.04.2026
  [/(?<![\d.])(\d{1,2})\.(\d{1,2})\.(\d{4})(?!\d)/gu, (m) => ({ y: +m[3], m: +m[2], d: +m[1] })],
  // 19/06/2023, accepted only when day and month are unambiguous: one of the two exceeds 12, or the mail isn't English
  // (only Americans put the month first)
  [
    /(?<![\d/])(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/gu,
    (m, languages) =>
      +m[1] > 12 && +m[2] <= 12
        ? { y: +m[3], m: +m[2], d: +m[1] }
        : +m[2] > 12 && +m[1] <= 12
          ? { y: +m[3], m: +m[1], d: +m[2] }
          : [...languages].includes('en')
            ? null
            : { y: +m[3], m: +m[2], d: +m[1] },
  ],
  // 03APR26, 09Dec2026, 01May
  [
    /(?<![\p{L}\p{N}])(\d{2})(\p{L}{3})(\d{4}|\d{2})?(?![\p{L}\p{N}])/gu,
    (m, languages) => named(m[1], m[2], m[3], languages),
  ],
  // 3 Apr 2026, 3. April, 23 November 25, 11 Nov. 2026, 6th Oct 2024
  [
    new RegExp(`(?<![\\p{L}\\p{N}])(\\d{1,2})(?:\\.|st|nd|rd|th)? ${MONTH},? ?(\\d{4}|\\d{2}(?![\\d:]))?`, 'gu'),
    (m, languages) => named(m[1], m[2], m[3], languages),
  ],
  // Dec 03, 2026, April 3, Sep 13
  [
    new RegExp(`(?<![\\p{L}\\p{N}])${MONTH} (\\d{1,2})(?:st|nd|rd|th)?(?![\\d:.])(?:,? (\\d{4}))?`, 'gu'),
    (m, languages) => named(m[2], m[1], m[3], languages),
  ],
]

function named(day: string, month: string, year: string | undefined, languages: string[]) {
  const monthNumber = monthsFor(languages).get(monthKey(month))
  if (!monthNumber) return null
  const fullYear = year == null ? null : year.length === 2 ? 2000 + +year : +year
  return { y: fullYear, m: monthNumber, d: +day }
}

/** The flights in a mail's `html` (or its `text` when there is no html), for a mail sent at `date`; [] when none. */
export function fromText({ html, text, date, sender }: Pick<Mail, 'html' | 'text' | 'sender'> & { date: Date }): TextFlight[] {
  const lines = linesOf(html, text)
  const languages = languagesOf({ html, text: lines.join('\n') })
  const airline = airlineSending(sender)
  const numbered = (part: readonly string[]) => numbersOn(part, languages, airline)
  const all = numbered(lines)
  // Two flights on one line ("QR124, QR 306") share the nearby details, which don't say which belongs to which, so both are dropped.
  const at = all.filter((a, k) => !all.some((b, j) => j !== k && b.i === a.i && b.key !== a.key))
  const firsts = [...new Map(at.map((a) => [a.key, a])).values()].map((token) => (at.find((a) => a.key === token.key) as Token))
  // Airlines place a flight's details around its number, either after or before it, consistently through a mail. In the
  // "block" way, each flight's details are in a table or row of its own, however long (as the Lufthansa Group lays them
  // out); it comes first, so that it wins over a way reading as many. In the "around" way, a line belongs to the flight
  // whose number is nearest. In the "astride" way, the departure airport is above the number and the arrival airport
  // below, up to the next flight, with the day above (as Opodo lays it out); "beneath" has them below the arrival (as ITA
  // does).
  const ways = ['block', 'around', 'after', 'before', 'beneath', 'astride'].map((way) =>
    firsts.flatMap((token) => {
      if (way === 'block') {
        const block = blockOf(html, text, token, numbered)
        return (block && segment(lines, token, ...block, date, languages)) ?? []
      }
      const others = at.filter((a) => a.key !== token.key)
      const previous = Math.max(-Infinity, ...others.filter((o) => o.i < token.i).map((o) => o.i))
      const next = Math.min(Infinity, ...others.filter((o) => o.i > token.i).map((o) => o.i))
      if (way === 'astride' || way === 'beneath')
        return (
          astride(
            lines,
            token,
            Math.max(previous + 1, token.i - NEAR, 0),
            Math.min(next - 1, token.i + NEAR, lines.length - 1),
            date,
            languages,
            way === 'beneath',
          ) ?? []
        )
      const lo =
        way === 'after'
          ? token.i
          : way === 'before'
            ? Math.max(previous + 1, token.i - NEAR)
            : Math.max(Math.floor((previous + token.i) / 2) + 1, token.i - NEAR, 0)
      const hi =
        way === 'before'
          ? token.i
          : way === 'after'
            ? Math.min(next - 1, token.i + NEAR)
            : Math.min(Math.ceil((token.i + next) / 2) - 1, token.i + NEAR, lines.length - 1)
      return segment(lines, token, Math.max(lo, 0), Math.min(hi, lines.length - 1), date, languages) ?? []
    }),
  )
  ways[5] = onTheirDays(ways[5])
  // The right way reads every flight from the same places relative to its number, since an itinerary lays each flight
  // out alike; a way that takes one flight's day from before its number and the next one's from after has picked up
  // another flight's. Among the ways that read all flights alike, take the one reading the most flights, then the most
  // times. If none reads them all alike, keep only the flights that every way reading them reads the same.
  const alike = ways.filter((flights) => flights.length && new Set(flights.map((f) => f.layout)).size === 1)
  const size = (flights: TextFlight[]) => [flights.length, flights.filter((f) => f.departs.length > 10).length + flights.filter((f) => f.arrives).length]
  const more = (a: TextFlight[], b: TextFlight[]) => size(a)[0] > size(b)[0] || (size(a)[0] === size(b)[0] && size(a)[1] > size(b)[1])
  const most = (list: TextFlight[][]) => list.reduce((best, flights) => (more(flights, best) ? flights : best), [] as TextFlight[])
  const routeKey = (f: TextFlight) => `${f.departs.slice(0, 10)} ${f.from.code} ${f.to.code}`
  const read = alike.length
    ? most(alike)
    : most(ways).filter((f) =>
        ways.flat().every((g) => g.airline + g.number !== f.airline + f.number || routeKey(g) === routeKey(f)),
      )
  // Several flights between the same airports on one day are alternatives, as a travel desk lists them, so the mail is
  // no booking: an itinerary never flies the same route twice in a day.
  const routes = read.map((f) => `${f.from.code} ${f.to.code} ${f.departs.slice(0, 10)}`)
  return new Set(routes).size === routes.length ? read : []
}

/** The flight numbers (such as "QR124") a mail's html or text and subject mention, however little else they say about them. */
export const numbersIn = (mail: Mail) => flightsNamed(mail).map((f) => `${f.airline}${f.number}`)

/**
 * The flights a mail's html or text and subject mention by number, each with the day on its line when there is one, as
 * in a cancellation: "Your flight LH692 on 26.07.2021 from Stavanger to Reykjavik is cancelled."
 */
export function flightsNamed({ html, text, subject, date, sender }: Mail) {
  const lines = [subject ?? '', ...linesOf(html, text)]
  const languages = languagesOf({ html, text: lines.join('\n') })
  const sent = sentOf(date)
  const named = new Map<string, { airline: string; number: string; day: string | null }>()
  for (const n of numbersOn(lines, languages, airlineSending(sender))) {
    const day = lines[n.i].length <= LONGEST_LINE ? (datesIn(lines[n.i], sent, languages)[0]?.iso ?? null) : null
    if (!named.get(n.key)?.day) named.set(n.key, { airline: n.airline, number: n.number, day })
  }
  return [...named.values()]
}

/**
 * When the trip leaves and lands, from a line giving both days and times, as Booking.com sums up its flights ("Mi., 11.
 * Nov. · 15:10 - Do., 12. Nov. · 14:50"): '2026-11-11T15:10' and '2026-11-12T14:50'. Null when there is none.
 */
export function tripIn({ html, text, date }: Pick<Mail, 'html' | 'text' | 'date'>) {
  const lines = linesOf(html, text)
  const languages = languagesOf({ html, text: lines.join('\n') })
  const spans = lines.flatMap((line) => {
    const days = line.length <= LONGEST_LINE ? datesIn(line, sentOf(date), languages) : []
    const times = timesOn(line)
    return days.length === 2 && times.length === 2 ? [{ departs: `${days[0].iso}T${times[0]}`, arrives: `${days[1].iso}T${times[1]}` }] : []
  })
  return spans[0] ?? null
}

/**
 * Each flight number on `lines`, with the line it is on. Where the mail comes from an airline (`airline`, its code), a
 * number it labels without that code is its own: "Flight Nr. 238".
 */
function numbersOn(lines: readonly string[], languages: string[], airline: string | null) {
  const found: Token[] = []
  const add = (i: number, code: string, digits: string) => {
    if (!found.some((f) => f.i === i && f.key === `${code}${+digits}`)) found.push({ i, key: `${code}${+digits}`, airline: code, number: String(+digits) })
  }
  const labelled = airline ? patternsFor('flightNumber', languages) : []
  lines.forEach((line, i) => {
    for (const m of line.matchAll(FLIGHT)) {
      // "EN 2021" is more likely a year than a flight.
      const year = m[0].includes(' ') && YEAR.test(m[2])
      if (airlines[m[1]] !== undefined && !year && !AIRCRAFT.test(`${m[1]}${m[2]}`)) add(i, m[1], m[2])
    }
    // A number after the airline's name, as Expedia writes it: "ITA Airways 571 10:40 Uhr".
    for (const m of line.matchAll(byAirlineName())) if (!YEAR.test(m[2])) add(i, (byName as Map<string, string>).get(m[1]) as string, m[2])
    for (const pattern of labelled) {
      const digits = line.match(pattern)?.[1]
      if (digits) add(i, airline as string, digits)
    }
  })
  return found
}

const YEAR = /^(?:199\d|20[0-3]\d)$/

/** The airline whose name the sender's begins with ("TAP Air Portugal Flight Info"); null when none does. */
export function airlineSending(sender: string | null | undefined): string | null {
  const name = sender?.trim()
  if (!name) return null
  byAirlineName()
  return [...(byName as Map<string, string>)].find(([airline]) => name === airline || name.startsWith(`${airline} `))?.[1] ?? null
}

// Airline codes by name, and a regex finding a name followed by a flight number; both built on first use. A name shared
// by several airlines is dropped.
let byName: Map<string, string> | null = null
let byNameFound: RegExp | null = null
function byAirlineName(): RegExp {
  if (byNameFound) return byNameFound
  const codes = new Map<string, string | null>()
  for (const [code, name] of Object.entries(airlines)) if (name.length >= 5) codes.set(name, codes.has(name) ? null : code)
  byName = new Map([...codes].filter((entry): entry is [string, string] => entry[1] !== null))
  const names = [...byName.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  byNameFound = new RegExp(`(?<![\\p{L}\\p{N}])(${names.join('|')}) (\\d{1,4})(?![\\p{L}\\p{N}]|[.,:/]\\d)`, 'gu')
  return byNameFound
}

/**
 * The flight `token` names, read from lines `lo` to `hi` around it: airports, day and times, plus its `layout` (where
 * they sit relative to the number). Null without airports and a day.
 */
function segment(lines: readonly string[], token: Token, lo: number, hi: number, sent: Date, languages: string[]): TextFlight | null {
  const near: Near[] = []
  for (let i = lo; i <= hi; i++) near.push({ i, line: lines[i] })
  const found = airportsIn(near, token.i)
  if (!found) return null
  const [from, to] = found.pair
  // The first date nearby, since the departure date comes before the arrival date; never a fare's, purchase's or prose's date.
  const days = near
    .filter(({ line }) => line.length <= LONGEST_LINE && !wordsFor('issued', languages).test(line))
    .flatMap(({ i, line }) => datesIn(line, sent, languages).map((d) => ({ i, ...d })))
  const explicit = days.find((d) => wordsFor('departure', languages).test(lines[d.i]))
  const day = explicit ?? days[0]
  if (!day) return null
  // A date under an unfamiliar prose label could be the purchase date. With conflicting dates and no departure label,
  // layout alone can't tell; return nothing rather than take the first labelled date.
  if (
    !explicit &&
    new Set(days.map((d) => d.iso)).size > 1 &&
    /^[\p{L}\s’'().-]+[:：]\s*$/u.test(lines[day.i].slice(0, day.index))
  )
    return null
  const [departs, arrives] = timesIn(near, day, languages)
  return {
    airline: token.airline,
    number: token.number,
    name: airlines[token.airline] || '',
    from: { code: from, name: airports[from][0] },
    to: { code: to, name: airports[to][0] },
    departs: departs ? `${day.iso}T${departs}` : day.iso,
    ...(arrives && { arrives: `${arrives.day ?? day.iso}T${arrives.time}` }),
    layout: [day.i, ...found.at].map((i) => i - token.i).join(' '),
  }
}

/**
 * The flight `token` names when its details are laid out astride its number, read from lines `lo` to `hi`: the nearest
 * airport above and below it (codes where the mail gives any); the last date above it, under which an itinerary lists
 * that day's flights; the last time between that date and the number, and the first time below it near its airport,
 * with a date of its own when one comes first. Null without both airports and a date. With `beneath`, the date is the
 * first one below the arrival airport and the departure and arrival times are the first two times after it.
 */
function astride(lines: readonly string[], token: Token, lo: number, hi: number, sent: Date, languages: string[], beneath = false): TextFlight | null {
  const known = (code: string) => Boolean(airports[code]) && !STOP.has(code)
  const codeOn = (line: string) =>
    [ALONE, LEADING, TIMED, AFTER_CITY].map((p) => line.trim().match(p)?.[1]).find(
      (c) => c && known(c),
    )
  const nearest = (from: number, to: number, step: number, find: (line: string) => string | null | undefined) => {
    for (let i = from; step > 0 ? i <= to : i >= to; i += step) {
      const code = lines[i].length <= LONGEST_LINE && find(lines[i])
      if (code) return { i, code }
    }
    return null
  }
  let [from, to] = [nearest(token.i - 1, lo, -1, codeOn), nearest(token.i + 1, hi, 1, codeOn)]
  if (!from && !to) [from, to] = [nearest(token.i - 1, lo, -1, airportNamed), nearest(token.i + 1, hi, 1, airportNamed)]
  if (!from || !to || from.code === to.code) return null
  const dayOn = (i: number) =>
    (lines[i].length <= LONGEST_LINE &&
      !wordsFor('issued', languages).test(lines[i]) &&
      datesIn(lines[i], sent, languages).at(-1)) ||
    null
  const timesOn = (i: number) =>
    wordsFor('otherTime', languages).test(lines[i]) ? [] : [...lines[i].matchAll(TIME)].map(clock)
  if (beneath) {
    let dayAt = to.i + 1
    while (dayAt <= hi && !dayOn(dayAt)) dayAt++
    if (dayAt > hi) return null
    const day = (dayOn(dayAt) as Day).iso
    const [departs, arrives] = Array.from({ length: hi - dayAt + 1 }, (_, k) => timesOn(dayAt + k)).flat()
    return {
      airline: token.airline,
      number: token.number,
      name: airlines[token.airline] || '',
      from: { code: from.code, name: airports[from.code][0] },
      to: { code: to.code, name: airports[to.code][0] },
      departs: departs ? `${day}T${departs}` : day,
      ...(arrives && arrives > departs && { arrives: `${day}T${arrives}` }),
      layout: 'beneath',
    }
  }
  let dayAt = token.i - 1
  while (dayAt >= 0 && !dayOn(dayAt)) dayAt--
  if (dayAt < 0) return null
  const day = (dayOn(dayAt) as Day).iso
  let departs: string | null = null
  for (let i = Math.max(dayAt, lo); i < token.i; i++) departs = timesOn(i).at(-1) ?? departs
  let arrives: { day: string; time?: string } | null = null
  for (let i = token.i + 1; i <= Math.min(to.i, hi) && !arrives?.time; i++) {
    const landing = dayOn(i)
    if (landing) arrives = { day: landing.iso }
    const time = timesOn(i)[0]
    if (time) arrives = { day: arrives?.day ?? day, time }
  }
  return {
    airline: token.airline,
    number: token.number,
    name: airlines[token.airline] || '',
    from: { code: from.code, name: airports[from.code][0] },
    to: { code: to.code, name: airports[to.code][0] },
    departs: departs ? `${day}T${departs}` : day,
    ...(arrives?.time && { arrives: `${arrives.day}T${arrives.time}` }),
    layout: 'astride',
    dayAt,
  }
}

/**
 * Moves flights read astride their numbers to the next day when they leave under the same date as the previous flight
 * but earlier: an itinerary lists a night flight under the day its journey began (Opodo does this for a 00:05 connection).
 */
function onTheirDays(flights: TextFlight[]) {
  const next = (at: string) => nextDay(at.slice(0, 10)) + at.slice(10)
  return flights.map((flight, k) => {
    const { dayAt, ...rest } = flight
    const before = flights[k - 1]
    if (!before || before.dayAt !== dayAt || flight.departs.length < 16 || flight.departs >= before.departs) return rest
    return {
      ...rest,
      departs: next(flight.departs),
      ...(flight.arrives &&
        flight.arrives.slice(0, 10) === flight.departs.slice(0, 10) && { arrives: next(flight.arrives) }),
    }
  })
}

/**
 * The departure and arrival airports as `pair`, with the lines they are on as `at`: either a pair written together with
 * a joining separator, or exactly two airports written apart, in order of appearance. Null for neither.
 */
function airportsIn(near: Near[], at: number) {
  const known = (code: string) => Boolean(airports[code]) && !STOP.has(code)
  const short = near.filter(({ line }) => line.length <= LONGEST_LINE)
  const pairs = short.flatMap(({ i, line }) =>
    [...line.matchAll(PAIR)]
      .filter((m) => known(m[1]) && known(m[2]) && m[1] !== m[2])
      .map((m) => ({ i, pair: [m[1], m[2]], at: [i, i] })),
  )
  // Two bracketed airports on one line are also a route, as Expedia writes it: "von Rome, Italy (FCO-…) nach Palermo, Italy (PMO-…)".
  for (const { i, line } of short) {
    const both = [...new Set([...line.matchAll(BRACKETED)].map((m) => m[1]).filter(known))]
    if (both.length === 2) pairs.push({ i, pair: both, at: [i, i] })
  }
  const codes: { i: number; code: string }[] = []
  for (const { i, line } of short) {
    const trimmed = line.trim()
    const found = ([
        trimmed.match(ALONE)?.[1],
        trimmed.match(LEADING)?.[1],
        trimmed.match(TIMED)?.[1],
        trimmed.match(AFTER_CITY)?.[1],
        ...[...trimmed.matchAll(BRACKETED)].map((m) => m[1]),
      ].filter((c) => c && known(c)) as string[])
    // An airport written out ("SAN FRANCISCO INTL", "Frankfurt/Main") when the line has no code.
    if (!found.length) found.push(...[airportNamed(trimmed)].filter((c) => c !== null))
    for (const code of found) if (codes.at(-1)?.code !== code) codes.push({ i, code })
  }
  const apart =
    new Set(codes.map((c) => c.code)).size === 2
      ? [{ i: codes[0].i, pair: [codes[0].code, codes[1].code], at: [codes[0].i, codes[1].i] }]
      : []
  // Of a pair written together and two written apart, take the nearer: "TPE-SFO" in a list of seats is no flight's.
  return closest([...pairs, ...apart], at)
}

// Words in airport names that don't distinguish one airport from another: "Airport", "International", "Flughafen" and the like.
const GENERIC = new Set(
  'airport airports arpt aeroporto aeropuerto aeroport aeroporti flughafen luchthaven lotnisko havalimani international internacional internazionale internationale intl int intern terminal regional municipal airfield field the of de del di da la le el am an der des do dos du'.split(
    ' ',
  ),
)
// A line naming an airport is short and contains only the name.
const NAME_LONGEST = 50
const NAME_WORDS = 4
const wordsOf = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1 && !GENERIC.has(w))

// Country names in the languages airlines write in (some are also airport names, like "China Bay"); built on first use.
let countryNames: Set<string> | null = null
function countries() {
  if (countryNames) return countryNames
  countryNames = new Set()
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  for (const language of ['en', 'de', 'fr', 'it', 'es', 'pt', 'nl']) {
    const names = new Intl.DisplayNames([language], { type: 'region', fallback: 'none' })
    for (const a of letters) for (const b of letters) countryNames.add(wordsOf(names.of(a + b) ?? '').join(' '))
  }
  countryNames.delete('')
  return countryNames
}

// Airports airlines fly to, indexed by each word of their names and towns; built on first use.
let byWords: Map<string, string[]> | null = null
function byWord() {
  if (byWords) return byWords
  byWords = new Map()
  for (const [code, [name, city, , , , served, also]] of Object.entries(airports)) {
    if (!served || STOP.has(code)) continue
    for (const word of new Set(wordsOf(`${name} ${city} ${also}`)))
      byWords.set(word, [...(byWords.get(word) ?? []), code])
  }
  return byWords
}

/**
 * The IATA code of the airport a line names in words, such as "LISBON AIRPORT", "Frankfurt/Main" or "TOKYO TOKYO INTL
 * HANEDA": the served airport whose name and town contain every word of the line. When several match, prefer those in the
 * town the line names ("Frankfurt", not Frankfurt-Hahn, whose town is Hahn), then the largest; null unless exactly one remains.
 */
export function airportNamed(text: string): string | null {
  // A terminal ("Frankfurt T2") doesn't identify the airport.
  const line = text.replace(/[,·]?\s*(?:\bT\d\b|\bTerminal\s*\w{1,2}\b)/gi, '').trim()
  // A bracketed aside such as "(China)" after "Shanghai" names no airport.
  if (line.length > NAME_LONGEST || /\d/.test(line) || line.startsWith('(')) return null
  const said = [...new Set(wordsOf(line))]
  if (!said.length || said.length > NAME_WORDS || said.join('').length < 4 || countries().has(said.join(' ')))
    return null
  let found = said.map((w) => byWord().get(w) ?? []).reduce((a, b) => a.filter((c) => b.includes(c)))
  if (found.length > 1) {
    const inTown = found.filter((c) => wordsOf(airports[c][1]).some((w) => said.includes(w)))
    if (inTown.length) found = inTown
  }
  if (found.length > 1) {
    const largest = Math.max(...found.map((c) => airports[c][4]))
    found = found.filter((c) => airports[c][4] === largest)
  }
  return found.length === 1 ? found[0] : null
}

/** The found item whose line is nearest line `at`; the earlier one when two are equally near. */
function closest<T extends { i: number }>(found: T[], at: number) {
  return found.reduce(
    (best, f) =>
      !best ||
      Math.abs(f.i - at) < Math.abs(best.i - at) ||
      (Math.abs(f.i - at) === Math.abs(best.i - at) && f.i < best.i)
        ? f
        : best,
    (null as T | null),
  )
}

/** The dates a line names. A date without a year gets the first year in which it falls no earlier than a few days before `sent`. */
export function datesIn(line: string, sent: Date, languages = languagesOf({ text: line })) {
  const found: Day[] = []
  for (const [pattern, read] of DATES) {
    for (const m of line.matchAll(pattern)) {
      const d = read(m, languages)
      if (!d || d.m < 1 || d.m > 12 || d.d < 1 || d.d > 31) continue
      const y = d.y ?? yearAfter(d, sent)
      const at = new Date(Date.UTC(y, d.m - 1, d.d))
      if (at.getUTCDate() !== d.d) continue
      found.push({ iso: at.toISOString().slice(0, 10), index: m.index })
    }
  }
  return found
}

function yearAfter({ m, d }: { m: number; d: number }, sent: Date) {
  const from = sent.getTime() - BEFORE
  for (let y = sent.getUTCFullYear(); ; y++) if (Date.UTC(y, m - 1, d) >= from) return y
}

/**
 * When a flight leaves and lands on the airports' clocks: the times on its date's line, else the first two nearby that
 * aren't boarding times or the like. A landing on another day includes that day when a line gives it.
 */
function timesIn(near: Near[], day: Day & { i: number }, languages: string[]): [ departs?: string, arrives?: Arrival | false | '' ] {
  const on = timesOn
  const dayLine = (near.find((n) => n.i === day.i) as Near)
  const inDayLine = on(dayLine.line)
  if (inDayLine.length >= 2) return [inDayLine[0], { time: inDayLine[1] }]
  if (inDayLine.length === 1) {
    // The landing on a line of its own with its date, as ITA writes it.
    const next = near.find(
      (n) =>
        n.i > day.i &&
        n.i <= day.i + 3 &&
        on(n.line).length === 1 &&
        datesIn(n.line, new Date(day.iso), languages).length,
    )
    if (next) return [inDayLine[0], { time: on(next.line)[0], day: datesIn(next.line, new Date(day.iso), languages)[0].iso }]
    // Else on a line labelled as the landing, as Expedia writes it ("Ankunft: 14:15"), with the day when it gives one, as
    // the Lufthansa Group does ("Arrival Date 11.12.2026 Arrival Time 12:15").
    const landing = near.find((n) => n.i > day.i && wordsFor('arrival', languages).test(n.line) && on(n.line).length === 1)
    if (!landing) return [inDayLine[0]]
    const time = on(landing.line)[0]
    const lands = datesIn(landing.line, new Date(day.iso), languages)[0]?.iso
    return [inDayLine[0], lands && lands > day.iso ? { time, day: lands } : time > inDayLine[0] && { time }]
  }
  const times: { i: number; time: string; k: number }[] = []
  near.forEach(({ i, line }, k) => {
    if (wordsFor('otherTime', languages).test(line) || wordsFor('otherTime', languages).test(near[k - 1]?.line ?? ''))
      return
    for (const time of on(line)) times.push({ i, time, k })
  })
  // Times each with a date line beside them, below as TAP's tickets write them ("16:35", "09Dec2026", "11:30",
  // "10Dec2026") or above as its notices do ("Mon 07 December 2026", "16:35"). Two such pairs give the departure and
  // arrival, whatever other times there are.
  const datedBy = (step: 1 | -1) =>
    times.flatMap(({ time, k }) => {
      const beside = near[k + step] && !on(near[k + step].line).length && datesIn(near[k + step].line, new Date(day.iso), languages)[0]
      return beside ? [{ time, day: beside.iso }] : []
    })
  for (const stamped of [datedBy(1), datedBy(-1)]) if (stamped.length >= 2 && stamped[0].day === day.iso) return [stamped[0].time, stamped[1]]
  // With more than two times, which is which can't be told.
  if (times.length > 2) return []
  const [departs, arrives] = times
  if (!departs) return []
  // An arrival time before the departure is on another day: the date on the line after the flight's, as Cathay lists the
  // two dates one above the other ("Do 1 Mai 2025", "Fr 2 Mai 2025"); otherwise unknown.
  if (!arrives || arrives.time > departs.time) return [departs.time, arrives && { time: arrives.time }]
  const after = near.find((n) => n.i === day.i + 1)
  const lands = after && !on(after.line).length && datesIn(after.line, new Date(day.iso), languages)[0]?.iso
  return [departs.time, lands && lands > day.iso && { time: arrives.time, day: lands }]
}

const clock = (m: RegExpMatchArray) => {
  let h = +m[1]
  if (m[3]?.toLowerCase() === 'p' && h < 12) h += 12
  if (m[3]?.toLowerCase() === 'a' && h === 12) h = 0
  return `${String(h).padStart(2, '0')}:${m[2]}`
}

/** The times a line names as 24-hour 'HH:MM', so '4:00 PM' becomes '16:00'. */
export const timesOn = (line: string) => [...line.matchAll(TIME)].map((m) => clock(m))

// Cache of the last message's lines and the body they were read from, since each kind of booking reads the same message in turn.
let last: { html: Mail['html']; text: Mail['text']; lines: readonly string[]; body: Element | null } | null = null

function read(html: Mail['html'], text: Mail['text']) {
  if (last && last.html === html && last.text === text) return last
  const body = html ? laidOut(html) : null
  const lines = body
    ? linesIn(body)
    : String(text ?? '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
  last = { html, text, lines: Object.freeze(withoutPreviousTrip(lines)), body }
  return last
}

/** A message's text with one line per cell, paragraph or line break, without empty lines. The result is shared and must not be modified. */
export const linesOf = (html: Mail['html'], text: Mail['text']) => read(html, text).lines

// Lines in a flight's block at most: a block as long as a whole mail is no flight's own.
const BLOCK = 40

/**
 * The lines from and to which the flight `token` names has a block of its own: the largest element around its number
 * that names no other flight, as an itinerary gives each flight a table or row, by the flight numbers `numbered` finds.
 * Null in mail without HTML, or when the block is the mail itself.
 */
function blockOf(html: Mail['html'], text: Mail['text'], token: Token, numbered: (lines: readonly string[]) => Token[]): [ number, number ] | null {
  const { body, lines } = read(html, text)
  const own = (node: Node) => numbered(linesIn(node)).every((n) => n.key === token.key)
  const naming = (node: Node): Node | undefined =>
    numbered(linesIn(node)).some((n) => n.key === token.key)
      ? (node.nodeType === 3 ? node : [...node.childNodes].map(naming).find(Boolean) ?? node)
      : undefined
  const found = body && naming(body)
  let block = found && (found.nodeType === 3 ? found.parentElement : (found as Element))
  if (!block || !own(block)) return null
  while (block.parentElement && block.parentElement !== body && own(block.parentElement)) block = block.parentElement
  const said = linesIn(block)
  if (said.length > BLOCK) return null
  for (let from = Math.max(token.i - said.length + 1, 0); from <= token.i; from++)
    if (said.every((line, k) => lines[from + k] === line)) return [from, from + said.length - 1]
  return null
}

/**
 * The lines without the trip as it was, where a change gives it under a heading of its own before the trip as it is
 * now ("Your Previous Itinerary", "New Itinerary"): it no longer applies, as struck-through text doesn't.
 */
function withoutPreviousTrip(lines: string[]) {
  const was = lines.findIndex((line) => patternsFor('previousTrip').some((p) => p.test(line)))
  const now = was < 0 ? -1 : lines.findIndex((line, i) => i > was && patternsFor('newTrip').some((p) => p.test(line)))
  return now < 0 ? lines : [...lines.slice(0, was), ...lines.slice(now)]
}

/** The body of `html` as it reads: without what isn't read, and with a line break after each cell, paragraph and break. */
function laidOut(html: string) {
  const document = documentOf(html)
  for (const element of document.querySelectorAll('style, script, head, title')) element.remove()
  // Struck-through text no longer applies; a changed itinerary shows the old time beside the new.
  for (const element of document.querySelectorAll('del, s, strike, [style*="line-through"]')) element.remove()
  // Prefer a sender's machine-readable date over its translated text, as local clock time without the trailing offset
  // (which would read as a time).
  for (const element of document.querySelectorAll('time[datetime]')) {
    const at = element.getAttribute('datetime')?.match(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?/)
    if (at) element.textContent = at[0]
  }
  // A source line break renders as a space, except inside PRE and TEXTAREA.
  const spaced = (node: Node): void => {
    if (node.nodeType === 3) node.textContent = (node.textContent ?? '').replace(/[\r\n]+/g, ' ')
    else if (!/^(?:PRE|TEXTAREA)$/.test(node.nodeName)) for (const child of node.childNodes) spaced(child)
  }
  spaced(document.body)
  for (const element of document.querySelectorAll('br, p, div, tr, li, h1, h2, h3, h4, h5, h6, table, td, th'))
    element.after(document.createTextNode('\n'))
  return document.body
}

/** The lines of a laid-out node, without empty ones. */
function linesIn(node: Node) {
  return (node.textContent ?? '')
    .replace(/[   ]/g, ' ')
    .replace(/[​-‍⁠﻿͏­]/g, '')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
}
