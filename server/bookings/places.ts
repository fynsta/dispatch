import { cities, zones } from './data/city-data.js'
import { AIRPORT_WORDS, airports, GENERIC } from './itineraries.ts'
import { fold } from '../text/fold.ts'

/*
 * Where a station or stop is, from its name alone, as mail gives no more: the city it is named after ("Shenzhenbei
 * (Shenzhen North)", "München Hbf", "桂林西"), from GeoNames' cities (data/city-data.js), else the airport it serves when
 * named after the airport rather than its city ("Schiphol Airport").
 */

/** A place a stop may be, and how likely (`weight`, from 0 to 1). */
export type Guess = { city: string; country: string; timeZone: string; weight: number }

type City = { name: string; country: string; zone: string; population: number; own: boolean }

// How much less a city counts when the name matched is one of its names in another language, as "Monaco" is Munich's in Italian.
const OTHER_NAME = 0.01
// Pinyin endings for a city's north, south, east and west stations, written onto its name: "guilinxi", "shenzhenbei".
const PINYIN_SIDE = /^(\p{L}{3,}?)(bei|nan|dong|xi)$/u
const HAN = /^\p{Script=Han}+$/u
// The longest city name looked for, in words.
const LONGEST = 4
// Words in station names that alone name some small town ("Gare", "Central", "Airport") but never the one meant.
const NOT_A_TOWN = new Set([
  ...GENERIC,
  ...'station stazione estacion gare bahnhof hauptbahnhof hbf bf central centrale centraal centrum union north south east west nord sud ost est ouest norte sur'.split(' '),
])

const wordsOf = (text: string) => fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean)

// Cities by each of their folded names; built on first use.
let byName: Map<string, City[]> | null = null
function citiesNamed(name: string): City[] {
  if (!byName) {
    byName = new Map()
    for (const line of cities.split('\n')) {
      const [city, country, zone, population, names] = line.split('\t')
      const own = wordsOf(city).join(' ')
      for (const n of names.split('|')) byName.set(n, [...(byName.get(n) ?? []), { name: city, country, zone: zones[+zone], population: +population, own: n === own }])
    }
  }
  return byName.get(name) ?? []
}

/** The cities a name holds, by its first words that name one, the longest of them: "Hong Kong West Kowloon" holds Hong Kong. */
function citiesIn(words: string[]): City[] {
  for (let i = 0; i < words.length; i++) {
    for (let n = Math.min(LONGEST, words.length - i); n > (NOT_A_TOWN.has(words[i]) ? 1 : 0); n--) {
      const found = citiesNamed(words.slice(i, i + n).join(' '))
      if (found.length) return found
    }
    const side = words[i].match(PINYIN_SIDE)
    const chinese = side ? citiesNamed(side[1]).filter((c) => c.country === 'CN') : []
    if (chinese.length) return chinese
    if (HAN.test(words[i])) {
      for (let n = Math.min(4, words[i].length); n > 1; n--) {
        const found = citiesNamed(words[i].slice(0, n))
        if (found.length) return found
      }
    }
  }
  return []
}

// Large airports by a word of their names that no other's has and names no city: "schiphol", "heathrow"; built on first use.
let byOwnWord: Map<string, string> | null = null
function airportWord(word: string) {
  if (!byOwnWord) {
    byOwnWord = new Map()
    for (const [code, [name, , , , size]] of Object.entries(airports)) {
      if (size < 2) continue
      for (const w of wordsOf(name)) if (w.length >= 5 && !GENERIC.has(w) && !citiesNamed(w).length) byOwnWord.set(w, byOwnWord.has(w) ? '' : code)
    }
  }
  return byOwnWord.get(word) || null
}

/** The airport a station serving one is named after, its name saying so: "Schiphol Airport", "Heathrow Terminal 5"; null otherwise. */
function airportIn(words: string[]) {
  return words.some((w) => AIRPORT_WORDS.has(w)) ? (words.map(airportWord).find(Boolean) ?? null) : null
}

/**
 * Where the stop `name` may be, the likeliest first: one guess for each time zone among the cities it names, weighted by
 * their people, with names in other languages counting less; else the airport it is named after. [] when it names neither.
 */
export function guessesOf(name: string): Guess[] {
  const words = wordsOf(name)
  const found = citiesIn(words)
  const airport = !found.length && airportIn(words)
  if (airport) {
    const [, city, country, timeZone] = airports[airport]
    return [{ city, country, timeZone, weight: 1 }]
  }
  const counts = (c: City) => c.population * (c.own ? 1 : OTHER_NAME)
  const total = found.reduce((sum, c) => sum + counts(c), 0)
  const byZone = new Map<string, Guess>()
  for (const c of [...found].sort((a, b) => counts(b) - counts(a))) {
    const guess = byZone.get(c.zone) ?? { city: c.name, country: c.country, timeZone: c.zone, weight: 0 }
    byZone.set(c.zone, { ...guess, weight: guess.weight + counts(c) / total })
  }
  return [...byZone.values()].sort((a, b) => b.weight - a.weight)
}

// How much less likely a journey is to end on another clock than it starts on: a train seldom crosses a time zone.
const CROSSES = 0.001

/**
 * Where a journey's two ends are, as likely together: each end's guesses (see guessesOf), the pair whose weights,
 * multiplied, are greatest, ends on different clocks counting `CROSSES` as much. So "Perth" with "Edinburgh Waverley"
 * is Perth in Scotland. An end with no guess takes the other's clock; [{}, {}] when neither has one.
 */
export function placesOf(from: string, to: string): [Partial<Guess>, Partial<Guess>] {
  const [starts, ends] = [guessesOf(from), guessesOf(to)]
  if (!starts.length || !ends.length) {
    const timeZone = (starts[0] ?? ends[0])?.timeZone
    return [starts[0] ?? (timeZone ? { timeZone } : {}), ends[0] ?? (timeZone ? { timeZone } : {})]
  }
  const pairs = starts.flatMap((s) => ends.map((e) => ({ s, e, likely: s.weight * e.weight * (s.timeZone === e.timeZone ? 1 : CROSSES) })))
  const { s, e } = pairs.reduce((best, p) => (p.likely > best.likely ? p : best))
  return [s, e]
}
