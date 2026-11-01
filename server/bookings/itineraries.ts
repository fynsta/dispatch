import { parseHTML } from 'linkedom'
import * as flightData from './data/flight-data.js'
import { languagesOf, wordsFor } from '../mail/languages.ts'
import { monthKey, monthsFor } from '../mail/dates.ts'

export type Airport = [ name: string, city: string, country: string, timeZone: string, size: number, served: number, also: string ]
/** Airports by their IATA code, and airlines' names by theirs (data/flight-data.js). */
export const airports = flightData.airports as unknown as Record<string, Airport>
export const airlines = (flightData.airlines as Record<string, string>)

export type Mail = import('./bookings.ts').Mail
export type Token = { i: number; key: string; airline: string; number: string }
export type Near = { i: number; line: string }
export type Day = { iso: string; index: number }
export type Arrival = { time: string; day?: string }
/**
 * A flight as the text gives it, with where its day and airports are from its number (`layout`), and for one read astride
 * it, the line of its day (`dayAt`).
 */
export type TextFlight = { airline: string; number: string; name: string; from: { code: string; name: string }; to: { code: string; name: string }; departs: string; arrives?: string; layout: string; dayAt?: number }

/*
 * The flights a mail's text books, for mail without schema.org markup (see flights.js), read the same way from every
 * sender rather than by each airline's template. A flight is a flight number of an airline that flies (data/flight-data.js)
 * with, close by and before the next flight's, two airports and a day: all three, or nothing. Times come with it only where
 * they are clear.
 *
 * Tables are read a cell to a line, as airlines lay their itineraries out in them, so that "ZRH", "12:45" and "LX 1902"
 * each stand alone.
 */

// How many lines either side of a flight number its airports, day and times may be.
const NEAR = 14
// A flight number: an airline's code and two to four digits, as "LX 1902", "UA415" or "CX0288", not inside a longer word or
// number, nor a measure. One digit is more often something else, as "CO2", than a flight.
const FLIGHT =
  /(?<![\p{L}\p{N}])([A-Z]{2}|[A-Z]\d|\d[A-Z]) ?(\d{2,4})(?![\p{L}\p{N}]|[.,:/]\d| ?(?:kg|cm|mm|km|min|%))/gu
// Aircraft, as "A380" or "B787", which read like flights of Aegean or Uni Air.
const AIRCRAFT =
  /^(?:A3(?:18|19|20|21|30|32|33|38|39|40|43|45|46|50|51|59|80|88)|B7(?:07|17|27|37|38|39|47|48|57|67|77|78|79|87|89))$/
// Words in travel mail that are also airports' codes: fares' and tickets' terms, currencies, time zones, words.
const STOP = new Set(
  'NVA NVB NVD ADT CHD INF PNR CHF GBP HKD EUR USD VAT TAX API ETD ETA STD STA OUT INT DOM MIN MAX PAX NEW OLD ARR DEP BAG CAB BUS VIA AND THE FOR ARE NOT OKY OK RES SSR OSI TKT FLY AIR PDF FAQ CEO VIP GMT UTC CET CEST EST MEZ HRS PER BIS UND DER DIE DAS MIT AUF SIE TEL REQ NON PCS LBS EMD MCO ONE ALL CAN HAS WAS'.split(
    ' ',
  ),
)
// A line longer than this is prose, whose words in brackets are no itinerary's airports.
const LONGEST_LINE = 160
// Airports as itineraries set them apart: alone on a line, in brackets, before a dot or bar, or two with what joins them.
const ALONE = /^([A-Z]{3})$/
const BRACKETED = /\(([A-Z]{3})(?=\s*[)\-–—·,])/g
const LEADING = /^([A-Z]{3}) ?[·•|]/
// An airport with the time a flight leaves or lands there, as Cathay sets them: "HKG 13:45".
const TIMED = /^([A-Z]{3}) (?:[01]?\d|2[0-3]):[0-5]\d$/
// An airport after its city's name, as ITA sets them: "Zurich ZRH".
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
  // 19/06/2023, where which is the day can't be mistaken: one of the two is past 12, or the mail isn't in English, whose
  // Americans alone put the month first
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
  const m = monthsFor(languages).get(monthKey(month))
  if (!m) return null
  const y = year == null ? null : year.length === 2 ? 2000 + +year : +year
  return { y, m, d: +day }
}

/**
 * The flights in a mail's `html` (or `text` without any), sent at `date`; [] for none.
 */
export function fromText({ html, text, date }: Pick<Mail, 'html' | 'text'> & { date: Date }): TextFlight[] {
  const lines = linesOf(html, text)
  const languages = languagesOf({ html, text: lines.join('\n') })
  const all = numbersOn(lines)
  // Two flights on one line, as "QR124, QR 306", share what is near them, which says which is whose.
  const at = all.filter((a, k) => !all.some((b, j) => j !== k && b.i === a.i && b.key !== a.key))
  const firsts = [...new Map(at.map((a) => [a.key, a])).values()].map((token) => (at.find((a) => a.key === token.key) as Token))
  // Airlines put a flight's details around its number, after it or before it, the same way all through a mail. Around it,
  // a line is a flight's when it is nearer its number than another flight's. Astride it, where it leaves from is above it
  // and where it lands below, up to the next flight's, as Opodo sets them out, with its day above it; or beneath where it
  // lands, as ITA does.
  const ways = ['around', 'after', 'before', 'beneath', 'astride'].map((way) =>
    firsts.flatMap((token) => {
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
  ways[4] = onTheirDays(ways[4])
  // The right way reads every flight from the same places beside its number, as an itinerary lays each out alike; a way
  // that reads one flight's day before its number and the next one's after has taken another flight's. Of those that read
  // all alike, the one that reads the most, and of those the most times; where none does, only the flights every way that
  // reads them reads the same.
  const alike = ways.filter((flights) => flights.length && new Set(flights.map((f) => f.layout)).size === 1)
  const read_ = (flights: TextFlight[]) => [flights.length, flights.filter((f) => f.departs.length > 10).length + flights.filter((f) => f.arrives).length]
  const more = (a: TextFlight[], b: TextFlight[]) => read_(a)[0] > read_(b)[0] || (read_(a)[0] === read_(b)[0] && read_(a)[1] > read_(b)[1])
  const most = (list: TextFlight[][]) => list.reduce((best, flights) => (more(flights, best) ? flights : best), [] as TextFlight[])
  const what = (f: TextFlight) => `${f.departs.slice(0, 10)} ${f.from.code} ${f.to.code}`
  const read = alike.length
    ? most(alike)
    : most(ways).filter((f) =>
        ways.flat().every((g) => g.airline + g.number !== f.airline + f.number || what(g) === what(f)),
      )
  // Several flights between the same airports on one day are flights to choose from, as a travel desk lists them, and the
  // mail no booking: an itinerary never flies one way twice in a day.
  const routes = read.map((f) => `${f.from.code} ${f.to.code} ${f.departs.slice(0, 10)}`)
  return new Set(routes).size === routes.length ? read : []
}

/** The flights a mail's `html` (or `text`) and `subject` name by their numbers, as "QR124", however little else it says of them. */
export const numbersIn = (mail: Mail) => flightsNamed(mail).map((f) => `${f.airline}${f.number}`)

/**
 * The flights a mail's `html` (or `text`) and `subject` name by their numbers, each with the day on its line where there
 * is one, as a cancellation says them: "Your flight LH692 on 26.07.2021 from Stavanger to Reykjavik is cancelled."
 */
export function flightsNamed({ html, text, subject, date }: Mail) {
  const lines = [subject ?? '', ...linesOf(html, text)]
  const languages = languagesOf({ html, text: lines.join('\n') })
  const sent = date ? new Date(date) : new Date()
  const named = new Map<string, { airline: string; number: string; day: string | null }>()
  for (const n of numbersOn(lines)) {
    const day = lines[n.i].length <= LONGEST_LINE ? (datesIn(lines[n.i], sent, languages)[0]?.iso ?? null) : null
    if (!named.get(n.key)?.day) named.set(n.key, { airline: n.airline, number: n.number, day })
  }
  return [...named.values()]
}

/** Each flight number on `lines`, with the line it is on. */
function numbersOn(lines: readonly string[]) {
  const found: Token[] = []
  lines.forEach((line, i) => {
    for (const m of line.matchAll(FLIGHT)) {
      // "EN 2021" is more likely a year than a flight.
      const year = m[0].includes(' ') && /^(?:199\d|20[0-3]\d)$/.test(m[2])
      if (airlines[m[1]] !== undefined && !year && !AIRCRAFT.test(`${m[1]}${m[2]}`))
        found.push({ i, key: `${m[1]}${+m[2]}`, airline: m[1], number: String(+m[2]) })
    }
    // A number after its airline's name, as Expedia writes it: "ITA Airways 571 10:40 Uhr".
    for (const m of line.matchAll(byAirlineName())) {
      const code = (byName as Map<string, string>).get(m[1]) as string
      if (!/^(?:199\d|20[0-3]\d)$/.test(m[2]) && !found.some((f) => f.i === i && f.key === `${code}${+m[2]}`))
        found.push({ i, key: `${code}${+m[2]}`, airline: code, number: String(+m[2]) })
    }
  })
  return found
}

// The airlines by their names, and what finds a name with a flight's number after it, made when first asked. A name of
// several airlines is none's.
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
 * The flight `token` names, from lines `lo` to `hi` around it: its airports, day and times, and its `layout`, where they
 * are from its number; null without all of those.
 */
function segment(lines: readonly string[], token: Token, lo: number, hi: number, sent: Date, languages: string[]): TextFlight | null {
  const near: Near[] = []
  for (let i = lo; i <= hi; i++) near.push({ i, line: lines[i] })
  const found = airportsIn(near, token.i)
  if (!found) return null
  const [from, to] = found.pair
  // The first day near it, as a flight's comes before the day it lands; never a fare's, a purchase's or prose's.
  const days = near
    .filter(({ line }) => line.length <= LONGEST_LINE && !wordsFor('issued', languages).test(line))
    .flatMap(({ i, line }) => datesIn(line, sent, languages).map((d) => ({ i, ...d })))
  const explicit = days.find((d) => wordsFor('departure', languages).test(lines[d.i]))
  const day = explicit ?? days[0]
  if (!day) return null
  // A date under an unfamiliar prose label could be the purchase date. With conflicting days and no departure label,
  // layout alone cannot tell: leave the card out instead of taking the first labelled date.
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
 * The flight `token` names where it is set out astride its number, from lines `lo` to `hi`: the airport nearest above it
 * and the one nearest below, written as codes where the mail gives any; the last day above it, under which an itinerary
 * lists the day's flights; the last time between that day and the number, and the first below it, by its airport, with a
 * day of its own where one comes first. Null without the two airports and the day. `beneath`, the day is the first below
 * where it lands, and the first two times after it when it leaves and lands.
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
 * Flights read astride their numbers, with each that leaves under the same day as the one before it, but earlier, put on
 * the next: an itinerary lists a night's flight under the day it began, as Opodo does a connection at 00:05.
 */
function onTheirDays(flights: TextFlight[]) {
  const next = (at: string) =>
    new Date(Date.parse(`${at.slice(0, 10)}T00:00Z`) + 86_400_000).toISOString().slice(0, 10) + at.slice(10)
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
 * The two airports a flight goes from and to, `pair`, and the lines they are on, `at`: a pair said with what joins them,
 * else the airports said apart, which must be two, in the order they come; null for neither.
 */
function airportsIn(near: Near[], at: number) {
  const known = (code: string) => Boolean(airports[code]) && !STOP.has(code)
  const short = near.filter(({ line }) => line.length <= LONGEST_LINE)
  const pairs = short.flatMap(({ i, line }) =>
    [...line.matchAll(PAIR)]
      .filter((m) => known(m[1]) && known(m[2]) && m[1] !== m[2])
      .map((m) => ({ i, pair: [m[1], m[2]], at: [i, i] })),
  )
  // Two in brackets on one line are its route too, as Expedia gives it: "von Rome, Italy (FCO-…) nach Palermo, Italy (PMO-…)".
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
    // An airport written out, as "SAN FRANCISCO INTL" or "Frankfurt/Main", where its line has no code.
    if (!found.length) found.push(...[airportNamed(trimmed)].filter((c) => c !== null))
    for (const code of found) if (codes.at(-1)?.code !== code) codes.push({ i, code })
  }
  const apart =
    new Set(codes.map((c) => c.code)).size === 2
      ? [{ i: codes[0].i, pair: [codes[0].code, codes[1].code], at: [codes[0].i, codes[1].i] }]
      : []
  // Of a pair said together and two said apart, the nearer: "TPE-SFO" in a list of seats is no flight's.
  return closest([...pairs, ...apart], at)
}

// Words of airports' names that say nothing of which: "Airport", "International", "Flughafen", and the like.
const GENERIC = new Set(
  'airport airports aeroporto aeropuerto aeroport aeroporti flughafen luchthaven lotnisko havalimani international internacional internazionale internationale intl int intern terminal regional municipal airfield field the of de del di da la le el am an der des do dos du'.split(
    ' ',
  ),
)
// A line naming an airport is short, and is the name alone.
const NAME_LONGEST = 50
const NAME_WORDS = 4
const wordsOf = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1 && !GENERIC.has(w))

// The names of countries in the languages airlines write in, which name airports too ("China Bay"), made when first asked.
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

// The airports airlines fly to, by each word of their names and towns, made when first asked.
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
 * The airport a line names in words, as "LISBON AIRPORT", "Frankfurt/Main" or "TOKYO TOKYO INTL HANEDA": the one airlines fly
 * to whose name and town have every word the line has. Of several, those in the town the line names ("Frankfurt", not
 * Frankfurt-Hahn, whose town is Hahn), and then the largest; null unless that leaves one.
 */
export function airportNamed(text: string): string | null {
  // Its terminal, as "Frankfurt T2", says nothing of which airport.
  const line = text.replace(/[,·]?\s*(?:\bT\d\b|\bTerminal\s*\w{1,2}\b)/gi, '').trim()
  // An aside in brackets, as "(China)" after "Shanghai", names no airport.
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

/**
 * Of things found on lines, the one nearest line `at`; one before it where two are as near.
 */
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

/**
 * The days a line names, with the year a day without one has: the first from a few days before `sent` on.
 */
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
  const from = sent.getTime() - 3 * 86_400_000
  for (let y = sent.getUTCFullYear(); ; y++) if (Date.UTC(y, m - 1, d) >= from) return y
}

/**
 * When a flight leaves and lands, as the airport's clocks say: the times on its day's line, or else the first two near it
 * that aren't for boarding or the like. A landing on another day comes with that day, where a line gives it.
 */
function timesIn(near: Near[], day: Day & { i: number }, languages: string[]): [ departs?: string, arrives?: Arrival | false | '' ] {
  const on = timesOn
  const dayLine = (near.find((n) => n.i === day.i) as Near)
  const inDayLine = on(dayLine.line)
  if (inDayLine.length >= 2) return [inDayLine[0], { time: inDayLine[1] }]
  if (inDayLine.length === 1) {
    // The landing on a line of its own with its day, as ITA gives them.
    const next = near.find(
      (n) =>
        n.i > day.i &&
        n.i <= day.i + 3 &&
        on(n.line).length === 1 &&
        datesIn(n.line, new Date(day.iso), languages).length,
    )
    if (next) return [inDayLine[0], { time: on(next.line)[0], day: datesIn(next.line, new Date(day.iso), languages)[0].iso }]
    // Else on a line that says it is the landing, as Expedia gives it: "Ankunft: 14:15".
    const landing = near.find((n) => n.i > day.i && wordsFor('arrival', languages).test(n.line) && on(n.line).length === 1)
    return [inDayLine[0], landing && on(landing.line)[0] > inDayLine[0] && { time: on(landing.line)[0] }]
  }
  const times: { i: number; time: string; k: number }[] = []
  near.forEach(({ i, line }, k) => {
    if (wordsFor('otherTime', languages).test(line) || wordsFor('otherTime', languages).test(near[k - 1]?.line ?? ''))
      return
    for (const time of on(line)) times.push({ i, time, k })
  })
  // Each time with the day on the line beside it, as TAP gives them: "16:35", "09Dec2026", "11:30", "10Dec2026". Two such
  // say when it leaves and lands, whatever other times there are.
  const stamped = times.flatMap(({ time, k }) => {
    const beside =
      near[k + 1] && !on(near[k + 1].line).length && datesIn(near[k + 1].line, new Date(day.iso), languages)[0]
    return beside ? [{ time, day: beside.iso }] : []
  })
  if (stamped.length >= 2 && stamped[0].day === day.iso) return [stamped[0].time, stamped[1]]
  // More than two say no more which is which.
  if (times.length > 2) return []
  const [departs, arrives] = times
  if (!departs) return []
  // A landing before the leaving is on another day: the one on the line after the flight's, as Cathay gives the two days
  // one above the other ("Do 1 Mai 2025", "Fr 2 Mai 2025"); else unknown.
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

/** The times a line names, as '16:00', '4:00 PM' being '16:00'. */
export const timesOn = (line: string) => [...line.matchAll(TIME)].map((m) => clock(m))

// The last message's lines, as each kind of booking reads them from the same message in turn (sources.js).
let last: { html: Mail['html']; text: Mail['text']; lines: readonly string[] } | null = null

/**
 * A message's text a cell, paragraph or line break to a line, without empty ones; not to be changed, as it is shared.
 */
export function linesOf(html: Mail['html'], text: Mail['text']) {
  if (last && last.html === html && last.text === text) return last.lines
  last = { html, text, lines: Object.freeze(splitLines(html, text)) }
  return last.lines
}

function splitLines(html: Mail['html'], text: Mail['text']) {
  if (!html)
    return String(text ?? '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
  const { document } = parseHTML(`<html><body>${html}</body></html>`)
  for (const element of document.querySelectorAll('style, script, head, title')) element.remove()
  // What is struck through is what no longer holds, as a changed itinerary shows the old time beside the new.
  for (const element of document.querySelectorAll('del, s, strike, [style*="line-through"]')) element.remove()
  // A sender's machine-readable date takes precedence over its translated rendering, by the clock where it is: without
  // the offset after it, which would read as a time.
  for (const element of document.querySelectorAll('time[datetime]')) {
    const at = element.getAttribute('datetime')?.match(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?/)
    if (at) element.textContent = at[0]
  }
  // A line break in the source shows as a space, except where it is kept.
  const spaced = (node: Node): void => {
    if (node.nodeType === 3) node.textContent = (node.textContent ?? '').replace(/[\r\n]+/g, ' ')
    else if (!/^(?:PRE|TEXTAREA)$/.test(node.nodeName)) for (const child of node.childNodes) spaced(child)
  }
  spaced(document.body)
  for (const element of document.querySelectorAll('br, p, div, tr, li, h1, h2, h3, h4, h5, h6, table, td, th'))
    element.after(document.createTextNode('\n'))
  return document.body.textContent
    .replace(/[   ]/g, ' ')
    .replace(/[​-‍⁠﻿͏­]/g, '')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean)
}
