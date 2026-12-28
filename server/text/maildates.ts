import { namesIn } from './dateNames.ts'
import { DAY_MS, day, isDayOf } from './dates.ts'

const cache: Map<string, Map<string, number>> = new Map()
export const monthKey = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/\p{M}|[.\s]/gu, '')
    .toLowerCase()

export function monthsFor(languages: string[]): Map<string, number> {
  const tags = [...new Set(['en', ...languages])].sort()
  const key = tags.join(',')
  if (!cache.has(key)) {
    const months = new Map()
    for (const tag of tags) for (const [name, m] of namesIn(tag, 'month')) months.set(monthKey(name), m + 1)
    if (cache.size > 128) cache.clear()
    cache.set(key, months)
  }
  return (cache.get(key) as Map<string, number>)
}

export function monthComesFirst(first: number, second: number, english: boolean) {
  if (first > 12 || second > 12) return second > 12
  return english ? null : false
}

export const BEFORE = 3 * DAY_MS

export type Day = { iso: string; index: number; length: number }

export const CLOCK = '([01]?\\d|2[0-3]):([0-5]\\d)(?!\\d)(?:\\s?([AaPp])\\.?\\s?[Mm]\\.?)?'
const TIME = new RegExp(`(?<![\\d:])${CLOCK}`, 'g')
const MONTH = '(\\p{L}{3,20})\\.?'
const DATES: [ RegExp, (m: RegExpMatchArray, languages: string[], sent: Date) => { y?: number | null; m: number; d: number } | null ][] = [
  [/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/gu, (m) => ({ y: +m[1], m: +m[2], d: +m[3] })],
  [
    /(?<!\d)(\d{4})\s*(?:年|년|\/)\s*(\d{1,2})\s*(?:月|월|\/)\s*(\d{1,2})(?:日|일)?(?!\d)/gu,
    (m) => ({ y: +m[1], m: +m[2], d: +m[3] }),
  ],
  [/(?<![\d.])(\d{1,2})\.(\d{1,2})\.(\d{4}(?!\d)|\d{2}(?![\d.]))/gu, (m) => ({ y: fullYear(m[3]), m: +m[2], d: +m[1] })],
  [
    /(?<![\d/])(\d{1,2})\/(\d{1,2})\/(\d{4})(?!\d)/gu,
    (m, languages, sent) => {
      const dayFirst = { y: +m[3], m: +m[2], d: +m[1] }
      const monthFirst = { y: +m[3], m: +m[1], d: +m[2] }
      const order = monthComesFirst(+m[1], +m[2], languages.includes('en'))
      if (order !== null) return order ? monthFirst : dayFirst
      const ahead = [dayFirst, monthFirst].filter((d) => Date.UTC(d.y, d.m - 1, d.d) >= sent.getTime() - BEFORE)
      return ahead.length === 1 ? ahead[0] : null
    },
  ],
  [
    /(?<![\p{L}\p{N}])(\d{2})(\p{L}{3})(\d{4}|\d{2})?(?![\p{L}\p{N}])/gu,
    (m, languages) => named(m[1], m[2], m[3], languages),
  ],
  [
    new RegExp(`(?<![\\p{L}\\p{N}])(\\d{1,2})(?:\\.|st|nd|rd|th)? ${MONTH},? ?(\\d{4}|\\d{2}(?![\\d:]))?`, 'gu'),
    (m, languages) => named(m[1], m[2], m[3], languages),
  ],
  [
    new RegExp(`(?<![\\p{L}\\p{N}])${MONTH} (\\d{1,2})(?:st|nd|rd|th)?(?![\\d:.])(?:,? (\\d{4}))?`, 'gu'),
    (m, languages) => named(m[2], m[1], m[3], languages),
  ],
]

function named(day: string, month: string, year: string | undefined, languages: string[]) {
  const monthNumber = monthsFor(languages).get(monthKey(month))
  if (!monthNumber) return null
  return { y: year == null ? null : fullYear(year), m: monthNumber, d: +day }
}

const fullYear = (year: string) => (year.length === 2 ? 2000 + +year : +year)

export function datesIn(line: string, sent: Date, languages: string[]) {
  const found: Day[] = []
  for (const [pattern, read] of DATES) {
    for (const m of line.matchAll(pattern)) {
      const d = read(m, languages, sent)
      if (!d || !isDayOf(null, d.m, d.d)) continue
      const y = d.y ?? yearAfter(d, sent)
      if (!isDayOf(y, d.m, d.d)) continue
      found.push({ iso: day(Date.UTC(y, d.m - 1, d.d)), index: m.index, length: m[0].length })
    }
  }
  return found
}

function yearAfter({ m, d }: { m: number; d: number }, sent: Date) {
  const from = sent.getTime() - BEFORE
  for (let y = sent.getUTCFullYear(); ; y++) if (Date.UTC(y, m - 1, d) >= from) return y
}

const clock = (m: RegExpMatchArray) => {
  let h = +m[1]
  if (m[3]?.toLowerCase() === 'p' && h < 12) h += 12
  if (m[3]?.toLowerCase() === 'a' && h === 12) h = 0
  return `${String(h).padStart(2, '0')}:${m[2]}`
}

export const timesOn = (line: string) => [...line.matchAll(TIME)].map((m) => clock(m))
