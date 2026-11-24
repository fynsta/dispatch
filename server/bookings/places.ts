import { cities, zones } from './data/city-data.js'
import { AIRPORT_WORDS, airports, GENERIC } from './airports.ts'
import { foldedWords } from '../text/fold.ts'

export type Guess = { city: string; country: string; timeZone: string; weight: number }

type City = { name: string; country: string; zone: string; population: number; own: boolean }

const OTHER_NAME = 0.01
const PINYIN_SIDE = /^(\p{L}{3,}?)(bei|nan|dong|xi)$/u
const HAN = /^\p{Script=Han}+$/u
const LONGEST = 4
const NOT_A_TOWN = new Set([
  ...GENERIC,
  ...'station stazione estacion gare bahnhof hauptbahnhof hbf bf central centrale centraal centrum union north south east west nord sud ost est ouest norte sur'.split(' '),
])

let byName: Map<string, City[]> | null = null
function citiesNamed(name: string): City[] {
  if (!byName) {
    byName = new Map()
    for (const line of cities.split('\n')) {
      const [city, country, zone, population, names] = line.split('\t')
      const own = foldedWords(city).join(' ')
      for (const n of names.split('|')) byName.set(n, [...(byName.get(n) ?? []), { name: city, country, zone: zones[+zone], population: +population, own: n === own }])
    }
  }
  return byName.get(name) ?? []
}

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

let byOwnWord: Map<string, string> | null = null
function airportWord(word: string) {
  if (!byOwnWord) {
    byOwnWord = new Map()
    for (const [code, [name, , , , size]] of Object.entries(airports)) {
      if (size < 2) continue
      for (const w of foldedWords(name)) if (w.length >= 5 && !GENERIC.has(w) && !citiesNamed(w).length) byOwnWord.set(w, byOwnWord.has(w) ? '' : code)
    }
  }
  return byOwnWord.get(word) || null
}

function airportIn(words: string[]) {
  return words.some((w) => AIRPORT_WORDS.has(w)) ? (words.map(airportWord).find(Boolean) ?? null) : null
}

export function guessesOf(name: string): Guess[] {
  const words = foldedWords(name)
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

const CROSSES = 0.001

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
