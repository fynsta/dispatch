import { AIRLINE, airlines, airports, GENERIC } from './airports.ts'
import { flightCode, flightNumber } from '../api/bookings.ts'
import { sentOf, type Mail } from './bookings.ts'
import { languagesOf, patternsFor, wordsFor } from '../text/languages.ts'
import { DAY_MS, later, nextDay } from '../text/dates.ts'
import { CLOCK, datesIn, timesOn, type Day } from '../text/maildates.ts'
import { laidOutLines, linesIn, linesOf } from './text.ts'
import { foldedWords } from '../text/fold.ts'
import { anyOf } from '../text/patterns.ts'

export type Token = { i: number; key: string; airline: string; number: string }
export type Near = { i: number; line: string }
export type Arrival = { time: string; day?: string }
export type TextFlight = { airline: string; number: string; name: string; from: { code: string; name: string }; to: { code: string; name: string }; departs: string; arrives?: string; layout: string; dayAt?: number }

const LINES_AROUND_FLIGHT = 14
const FLIGHT = new RegExp(`(?<![\\p{L}\\p{N}])(${AIRLINE}) ?(\\d{2,4})(?![\\p{L}\\p{N}]|[.,:/]\\d| ?(?:kg|cm|mm|km|min|%))`, 'gu')
const AIRCRAFT =
  /^(?:A3(?:18|19|20|21|30|32|33|38|39|40|43|45|46|50|51|59|80|88)|B7(?:07|17|27|37|38|39|47|48|57|67|77|78|79|87|89))$/
const NOT_AIRPORT_CODES = new Set(
  'NVA NVB NVD ADT CHD INF PNR CHF GBP HKD EUR USD VAT TAX API ETD ETA STD STA OUT INT DOM MIN MAX PAX NEW OLD ARR DEP BAG CAB BUS VIA AND THE FOR ARE NOT OKY OK RES SSR OSI TKT FLY AIR PDF FAQ CEO VIP GMT UTC CET CEST EST MEZ HRS PER BIS UND DER DIE DAS MIT AUF SIE TEL REQ NON PCS LBS EMD MCO ONE ALL CAN HAS WAS'.split(
    ' ',
  ),
)
const CITY_CODES: Record<string, string> = {
  BJS: 'Beijing', BUE: 'Buenos Aires', BUH: 'Bucharest', CHI: 'Chicago', DTT: 'Detroit', JKT: 'Jakarta', LON: 'London',
  MIL: 'Milan', MOW: 'Moscow', NYC: 'New York', OSA: 'Osaka', PAR: 'Paris', REK: 'Reykjavik', RIO: 'Rio de Janeiro',
  ROM: 'Rome', SAO: 'São Paulo', SEL: 'Seoul', STO: 'Stockholm', TYO: 'Tokyo', YMQ: 'Montreal', YTO: 'Toronto',
}

const placeOf = (code: string | undefined) =>
  !code || NOT_AIRPORT_CODES.has(code) ? null : airports[code] ? code : (CITY_CODES[code] ?? null)

const endOf = (place: string) => (airports[place] ? { code: place, name: airports[place][0] } : { code: '', name: place })

const LONGEST_LINE = 160
const ALONE = /^([A-Z]{3})$/
const BRACKETED = /\(([A-Z]{3})(?=\s*[)\-–—·,])/g
const LEADING = /^([A-Z]{3}) ?[·•|]/
const TIMED = new RegExp(`^([A-Z]{3}) ${CLOCK}(?:$| )`)
const AFTER_CITY = /^\p{Lu}[\p{L} .'’/-]{1,30} ([A-Z]{3})$/u
const PAIR = /(?<![\p{L}\p{N}])([A-Z]{3}) ?(?:-|–|—|→|>|to|nach|naar|vers|a) ?([A-Z]{3})(?![\p{L}\p{N}])/gu

export function fromText({ html, text, date, sender }: Pick<Mail, 'html' | 'text' | 'sender'> & { date: Date }): TextFlight[] {
  const lines = linesOf(html, text)
  const languages = languagesOf({ html, text: lines.join('\n') })
  const airline = airlineSending(sender)
  const numbered = (part: readonly string[]) => numbersOn(part, languages, airline)
  const all = numbered(lines)
  const at = all.filter((a, k) => !all.some((b, j) => j !== k && b.i === a.i && b.key !== a.key))
  const firsts = [...new Map(at.map((a) => [a.key, a])).values()].map((token) => (at.find((a) => a.key === token.key) as Token))
  const ways = ['block', 'around', 'after', 'before', 'beneath', 'astride'].map((way) =>
    firsts.flatMap((token) => {
      if (way === 'block') {
        const block = blockOf(html, text, token, numbered, languages)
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
            Math.max(previous + 1, token.i - LINES_AROUND_FLIGHT, 0),
            Math.min(next - 1, token.i + LINES_AROUND_FLIGHT, lines.length - 1),
            date,
            languages,
            way === 'beneath',
          ) ?? []
        )
      const lo =
        way === 'after'
          ? token.i
          : way === 'before'
            ? Math.max(previous + 1, token.i - LINES_AROUND_FLIGHT)
            : Math.max(Math.floor((previous + token.i) / 2) + 1, token.i - LINES_AROUND_FLIGHT, 0)
      const hi =
        way === 'before'
          ? token.i
          : way === 'after'
            ? Math.min(next - 1, token.i + LINES_AROUND_FLIGHT)
            : Math.min(Math.ceil((token.i + next) / 2) - 1, token.i + LINES_AROUND_FLIGHT, lines.length - 1)
      return segment(lines, token, Math.max(lo, 0), Math.min(hi, lines.length - 1), date, languages) ?? []
    }),
  )
  ways[5] = onTheirDays(ways[5])
  const alike = ways.filter((flights) => flights.length && new Set(flights.map((f) => f.layout)).size === 1)
  const size = (flights: TextFlight[]) => [flights.length, flights.filter((f) => f.departs.length > 10).length + flights.filter((f) => f.arrives).length]
  const more = (a: TextFlight[], b: TextFlight[]) => size(a)[0] > size(b)[0] || (size(a)[0] === size(b)[0] && size(a)[1] > size(b)[1])
  const most = (list: TextFlight[][]) => list.reduce((best, flights) => (more(flights, best) ? flights : best), [] as TextFlight[])
  const routeKey = (f: TextFlight) => `${f.departs.slice(0, 10)} ${f.from.code || f.from.name} ${f.to.code || f.to.name}`
  const read = alike.length
    ? most(alike)
    : most(ways).filter((f) =>
        ways.flat().every((g) => g.airline + g.number !== f.airline + f.number || routeKey(g) === routeKey(f)),
      )
  const routes = read.map((f) => `${f.from.code || f.from.name} ${f.to.code || f.to.name} ${f.departs.slice(0, 10)}`)
  return new Set(routes).size === routes.length ? withLabeledArrival(read, lines, languages) : []
}

export const writtenNumbers = (flight: { airline: string; number: string }) => [flightCode(flight), flightNumber(flight)]

export const numbersIn = (mail: Mail) => flightsNamed(mail).map(flightCode)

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

function numbersOn(lines: readonly string[], languages: string[], airline: string | null) {
  const found: Token[] = []
  const add = (i: number, code: string, digits: string) => {
    if (!found.some((f) => f.i === i && f.key === `${code}${+digits}`)) found.push({ i, key: `${code}${+digits}`, airline: code, number: String(+digits) })
  }
  const labelled = airline ? patternsFor('flightNumber', languages) : []
  lines.forEach((line, i) => {
    for (const m of line.matchAll(FLIGHT)) {
      const year = m[0].includes(' ') && YEAR.test(m[2])
      if (airlines[m[1]] !== undefined && !year && !AIRCRAFT.test(`${m[1]}${m[2]}`)) add(i, m[1], m[2])
    }
    for (const m of line.matchAll(byAirlineName())) if (!YEAR.test(m[2])) add(i, (byName as Map<string, string>).get(m[1]) as string, m[2])
    for (const pattern of labelled) {
      const digits = line.match(pattern)?.[1]
      if (digits) add(i, airline as string, digits)
    }
  })
  return found
}

const YEAR = /^(?:199\d|20[0-3]\d)$/

function airlineSending(sender: string | null | undefined): string | null {
  const name = sender?.trim()
  if (!name) return null
  byAirlineName()
  return [...(byName as Map<string, string>)].find(([airline]) => name === airline || name.startsWith(`${airline} `))?.[1] ?? null
}

let byName: Map<string, string> | null = null
let byNameFound: RegExp | null = null
function byAirlineName(): RegExp {
  if (byNameFound) return byNameFound
  const codes = new Map<string, string | null>()
  for (const [code, name] of Object.entries(airlines)) if (name.length >= 5) codes.set(name, codes.has(name) ? null : code)
  byName = new Map([...codes].filter((entry): entry is [string, string] => entry[1] !== null))
  byNameFound = new RegExp(`(?<![\\p{L}\\p{N}])(${anyOf(byName.keys())}) (\\d{1,4})(?![\\p{L}\\p{N}]|[.,:/]\\d)`, 'gu')
  return byNameFound
}

function segment(lines: readonly string[], token: Token, lo: number, hi: number, sent: Date, languages: string[]): TextFlight | null {
  const near: Near[] = []
  for (let i = lo; i <= hi; i++) near.push({ i, line: lines[i] })
  const found = airportsIn(near, token.i)
  if (!found) return null
  const [from, to] = found.pair
  const datesOn = ({ i, line }: Near) =>
    line.length <= LONGEST_LINE && !wordsFor('issued', languages).test(line) ? datesIn(line, sent, languages).map((d) => ({ i, ...d })) : []
  const days = near.flatMap(datesOn)
  const heading = days.length ? null : headingAbove(lines, lo, datesOn)
  const explicit = days.find((d) => wordsFor('departure', languages).test(lines[d.i]))
  const day = explicit ?? days[0] ?? heading
  if (!day) return null
  if (
    !explicit &&
    new Set(days.map((d) => d.iso)).size > 1 &&
    /^[\p{L}\s’'().-]+[:：]\s*$/u.test(lines[day.i].slice(0, day.index))
  )
    return null
  const [departs, arrives] = timesIn(heading ? [{ i: heading.i, line: lines[heading.i] }, ...near] : near, day, languages)
  const headed = heading || (day.i < token.i && isHeading(lines[day.i]) && !days.some((d) => d.i > day.i && d.i < token.i))
  return {
    airline: token.airline,
    number: token.number,
    name: airlines[token.airline] || '',
    from: endOf(from),
    to: endOf(to),
    departs: departs ? `${day.iso}T${departs}` : day.iso,
    ...(arrives && { arrives: `${arrives.day ?? day.iso}T${arrives.time}` }),
    layout: [headed ? 'heading' : day.i - token.i, ...found.at.map((i) => i - token.i)].join(' '),
  }
}

const HEADING_LONGEST = 40
const isHeading = (line: string) => line.length <= HEADING_LONGEST && !timesOn(line).length

function headingAbove<D>(lines: readonly string[], lo: number, datesOn: (near: Near) => D[]) {
  for (let i = lo - 1; i >= 0; i--) {
    const [day] = datesOn({ i, line: lines[i] })
    if (day) return isHeading(lines[i]) ? day : null
  }
  return null
}

function astride(lines: readonly string[], token: Token, lo: number, hi: number, sent: Date, languages: string[], beneath = false): TextFlight | null {
  const codeOn = (line: string) => [ALONE, LEADING, TIMED, AFTER_CITY].map((p) => placeOf(line.trim().match(p)?.[1])).find(Boolean)
  const nearest = (from: number, to: number, step: number, find: (line: string) => string | null | undefined) => {
    for (let i = from; step > 0 ? i <= to : i >= to; i += step) {
      const code = lines[i].length <= LONGEST_LINE && find(lines[i])
      if (code) return { i, code }
    }
    return null
  }
  let [from, to] = [nearest(token.i, lo, -1, codeOn), nearest(token.i + 1, Math.min(hi + 1, lines.length - 1), 1, codeOn)]
  if (!from && !to) [from, to] = [nearest(token.i - 1, lo, -1, placeNamed), nearest(token.i + 1, hi, 1, placeNamed)]
  if (!from || !to || from.code === to.code) return null
  const dayOn = (i: number) =>
    (lines[i].length <= LONGEST_LINE &&
      !wordsFor('issued', languages).test(lines[i]) &&
      datesIn(lines[i], sent, languages).at(-1)) ||
    null
  const timesAt = (i: number) => (wordsFor('otherTime', languages).test(lines[i]) ? [] : timesOn(lines[i]))
  if (beneath) {
    let dayAt = to.i + 1
    while (dayAt <= hi && !dayOn(dayAt)) dayAt++
    if (dayAt > hi) return null
    const day = (dayOn(dayAt) as Day).iso
    const [departs, arrives] = Array.from({ length: hi - dayAt + 1 }, (_, k) => timesAt(dayAt + k)).flat()
    return {
      airline: token.airline,
      number: token.number,
      name: airlines[token.airline] || '',
      from: endOf(from.code),
      to: endOf(to.code),
      departs: departs ? `${day}T${departs}` : day,
      ...(arrives && arrives > departs && { arrives: `${day}T${arrives}` }),
      layout: 'beneath',
    }
  }
  let dayAt = token.i
  while (dayAt >= 0 && !dayOn(dayAt)) dayAt--
  if (dayAt < 0) return null
  const day = (dayOn(dayAt) as Day).iso
  let departs: string | null = null
  for (let i = Math.max(dayAt, lo); i <= token.i; i++) departs = timesAt(i).at(-1) ?? departs
  let arrives: { day: string; time?: string } | null = null
  const landingBy = Math.min(to.i <= hi ? to.i + 2 : to.i, hi)
  for (let i = token.i + 1; i <= landingBy && !arrives?.time; i++) {
    const landing = dayOn(i)
    if (landing) arrives = { day: landing.iso }
    const time = timesAt(i)[0]
    if (time) arrives = { day: arrives?.day ?? day, time }
  }
  return {
    airline: token.airline,
    number: token.number,
    name: airlines[token.airline] || '',
    from: endOf(from.code),
    to: endOf(to.code),
    departs: departs ? `${day}T${departs}` : day,
    ...(arrives?.time && { arrives: `${arrives.day}T${arrives.time}` }),
    layout: 'astride',
    dayAt,
  }
}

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

function airportsIn(near: Near[], at: number) {
  const short = near.filter(({ line }) => line.length <= LONGEST_LINE)
  const pairs = short.flatMap(({ i, line }) =>
    [...line.matchAll(PAIR)]
      .map((m) => [placeOf(m[1]), placeOf(m[2])])
      .filter((pair): pair is string[] => Boolean(pair[0] && pair[1]) && pair[0] !== pair[1])
      .map((pair) => ({ i, pair, at: [i, i] })),
  )
  for (const { i, line } of short) {
    const both = [...new Set([...line.matchAll(BRACKETED)].map((m) => placeOf(m[1])).filter((p): p is string => p !== null))]
    if (both.length === 2) pairs.push({ i, pair: both, at: [i, i] })
  }
  const codes: { i: number; code: string }[] = []
  for (const { i, line } of short) {
    const trimmed = line.trim()
    const found = [
      trimmed.match(ALONE)?.[1],
      trimmed.match(LEADING)?.[1],
      trimmed.match(TIMED)?.[1],
      trimmed.match(AFTER_CITY)?.[1],
      ...[...trimmed.matchAll(BRACKETED)].map((m) => m[1]),
    ]
      .map(placeOf)
      .filter((p): p is string => p !== null)
    if (!found.length) found.push(...[placeNamed(trimmed)].filter((c) => c !== null))
    for (const code of found) if (codes.at(-1)?.code !== code) codes.push({ i, code })
  }
  const towns = new Set(codes.flatMap((c) => (airports[c.code] ? [airports[c.code][1]] : [])))
  const places = codes.filter((c) => airports[c.code] || !towns.has(c.code))
  const apart =
    new Set(places.map((c) => c.code)).size === 2
      ? [{ i: places[0].i, pair: [places[0].code, places[1].code], at: [places[0].i, places[1].i] }]
      : []
  return closest([...pairs, ...apart], at)
}

const NAME_LONGEST = 50
const NAME_WORDS = 4
const allWordsOf = (text: string) => foldedWords(text).filter((w) => w.length > 1)
const wordsOf = (text: string) => allWordsOf(text).filter((w) => !GENERIC.has(w))

let countryNames: Set<string> | null = null
function countries() {
  if (countryNames) return countryNames
  countryNames = new Set()
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
  for (const language of ['en', 'de', 'fr', 'it', 'es', 'pt', 'nl']) {
    const names = new Intl.DisplayNames([language], { type: 'region', fallback: 'none' })
    for (const a of letters) for (const b of letters) countryNames.add(allWordsOf(names.of(a + b) ?? '').join(' '))
  }
  countryNames.delete('')
  return countryNames
}

let byWords: Map<string, string[]> | null = null
function byWord() {
  if (byWords) return byWords
  byWords = new Map()
  for (const [code, [name, city, , , , served, also]] of Object.entries(airports)) {
    if (!served || NOT_AIRPORT_CODES.has(code)) continue
    for (const word of new Set(wordsOf(`${name} ${city} ${also}`)))
      byWords.set(word, [...(byWords.get(word) ?? []), code])
  }
  return byWords
}

export function airportNamed(text: string): string | null {
  const found = airportsNamed(text)
  return found.length === 1 ? found[0] : null
}

export function zoneNamed(text: string): string | null {
  const zones = new Set(airportsNamed(text).map((c) => airports[c][3]))
  return zones.size === 1 ? [...zones][0] : null
}

function cityNamed(text: string): string | null {
  const found = airportsNamed(text)
  const towns = new Set(found.map((c) => airports[c][1]))
  return found.length > 1 && towns.size === 1 ? [...towns][0] : null
}

const placeNamed = (text: string) => airportNamed(text) ?? cityNamed(text)

function airportsNamed(text: string): string[] {
  const line = text.replace(/[,·]?\s*(?:\bT\d\b|\bTerminal\s*\w{1,2}\b)/gi, '').trim()
  const found = wholeNamed(line)
  const [city, region, ...more] = line.split(',')
  return found.length || !region || more.length || region.trim().split(/\s+/).length > 2 ? found : wholeNamed(city)
}

function wholeNamed(line: string): string[] {
  if (line.length > NAME_LONGEST || /\d/.test(line) || line.startsWith('(')) return []
  const said = [...new Set(wordsOf(line))]
  if (!said.length || said.length > NAME_WORDS || said.join('').length < 4 || countries().has(allWordsOf(line).join(' ')))
    return []
  let found = said.map((w) => byWord().get(w) ?? []).reduce((a, b) => a.filter((c) => b.includes(c)))
  for (const inTown of [(w: string[]) => w.every((x) => said.includes(x)), (w: string[]) => w.some((x) => said.includes(x))]) {
    const kept = found.filter((c) => inTown(wordsOf(airports[c][1])))
    if (found.length > 1 && kept.length) found = kept
  }
  if (found.length > 1) {
    const largest = Math.max(...found.map((c) => airports[c][4]))
    found = found.filter((c) => airports[c][4] === largest)
  }
  return found
}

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

function timesIn(near: Near[], day: Day & { i: number }, languages: string[]): [ departs?: string, arrives?: Arrival | false | '' ] {
  const on = timesOn
  const dayLine = (near.find((n) => n.i === day.i) as Near)
  const inDayLine = on(dayLine.line)
  if (inDayLine.length >= 2) return [inDayLine[0], { time: inDayLine[1] }]
  if (inDayLine.length === 1) {
    const next = near.find(
      (n) =>
        n.i > day.i &&
        n.i <= day.i + 3 &&
        on(n.line).length === 1 &&
        datesIn(n.line, new Date(day.iso), languages).length,
    )
    if (next) return [inDayLine[0], { time: on(next.line)[0], day: datesIn(next.line, new Date(day.iso), languages)[0].iso }]
    const landing = near.find((n) => n.i > day.i && wordsFor('arrival', languages).test(n.line) && on(n.line).length === 1)
    if (!landing) return [inDayLine[0]]
    const time = on(landing.line)[0]
    const lands = datesIn(landing.line, new Date(day.iso), languages)[0]?.iso
    return [inDayLine[0], lands && lands > day.iso ? { time, day: lands } : time > inDayLine[0] && { time }]
  }
  const times: { i: number; time: string; k: number }[] = []
  const other = (line: string) => wordsFor('otherTime', languages).test(line)
  const labelled = (above = '') => other(above) && !on(above).length
  near.forEach(({ i, line }, k) => {
    if (other(line) || labelled(near[k - 1]?.line)) return
    for (const time of on(line)) times.push({ i, time, k })
  })
  const datedBy = (step: 1 | -1) =>
    times.flatMap(({ time, k }) => {
      const beside = near[k + step] && !on(near[k + step].line).length && datesIn(near[k + step].line, new Date(day.iso), languages)[0]
      return beside ? [{ time, day: beside.iso }] : []
    })
  for (const stamped of [datedBy(1), datedBy(-1)]) if (stamped.length >= 2 && stamped[0].day === day.iso) return [stamped[0].time, stamped[1]]
  if (times.length > 2) return []
  const [departs, arrives] = times
  if (!departs) return []
  const marked = arrives && daysLaterOn(near[arrives.k].line)
  if (marked) return [departs.time, { time: arrives.time, day: daysAfter(day.iso, marked) }]
  if (!arrives || arrives.time > departs.time) return [departs.time, arrives && { time: arrives.time }]
  const after = near.find((n) => n.i === day.i + 1)
  const lands = after && !on(after.line).length && datesIn(after.line, new Date(day.iso), languages)[0]?.iso
  return [departs.time, lands && lands > day.iso && { time: arrives.time, day: lands }]
}

const DAYS_LATER = new RegExp(`${CLOCK}\\s?\\(?\\+(\\d)(?!\\d)`)
const daysLaterOn = (line: string) => Number(line.match(DAYS_LATER)?.[4] ?? 0)
const daysAfter = (day: string, days: number) => later(day, days * DAY_MS)

function withLabeledArrival(flights: TextFlight[], lines: readonly string[], languages: string[]) {
  const [only] = flights
  if (flights.length !== 1 || only.arrives || only.departs.length < 16) return flights
  const labeled = lines.filter((line) => wordsFor('arrival', languages).test(line) && !wordsFor('otherTime', languages).test(line) && timesOn(line).length === 1).at(-1)
  if (!labeled) return flights
  const time = timesOn(labeled)[0]
  const days = daysLaterOn(labeled) || (time < only.departs.slice(11) ? 1 : 0)
  return [{ ...only, arrives: `${daysAfter(only.departs.slice(0, 10), days)}T${time}` }]
}

const FLIGHT_BLOCK_LINES = 40

function blockOf(html: Mail['html'], text: Mail['text'], token: Token, numbered: (lines: readonly string[]) => Token[], languages: string[]): [ number, number ] | null {
  const { body, lines } = laidOutLines(html, text)
  const own = (node: Node) => numbered(linesIn(node)).every((n) => n.key === token.key)
  const naming = (node: Node): Node | undefined =>
    numbered(linesIn(node)).some((n) => n.key === token.key)
      ? (node.nodeType === 3 ? node : [...node.childNodes].map(naming).find(Boolean) ?? node)
      : undefined
  const found = body && naming(body)
  let block = found && (found.nodeType === 3 ? found.parentElement : (found as Element))
  if (!block || !own(block)) return null
  const fits = (parent: Element) => {
    const said = linesIn(parent)
    return said.length <= FLIGHT_BLOCK_LINES && !said.some((line) => wordsFor('otherTime', languages).test(line))
  }
  const grows = (parent: Element | null): parent is Element => Boolean(parent) && parent !== body && own(parent as Element) && fits(parent as Element)
  while (grows(block.parentElement)) block = block.parentElement
  const said = linesIn(block)
  if (said.length > FLIGHT_BLOCK_LINES) return null
  for (let from = Math.max(token.i - said.length + 1, 0); from <= token.i; from++)
    if (said.every((line, k) => lines[from + k] === line)) return [from, from + said.length - 1]
  return null
}
