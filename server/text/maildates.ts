import { DAY_MS, namesIn } from './dates.ts'

/* The days and times a mail's text names. Month names come from the runtime's locale data, including the form used
 * beside a day (Russian and Polish inflect it). English abbreviations also appear in international tickets. Numeric date
 * order is never guessed from the language.
 */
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

/**
 * Whether a slashed date "first/second" puts the month first: a number above 12 can only be the day, and only Americans
 * put the month first, so outside English the day comes first. Null for an English one that could be either.
 */
export function monthComesFirst(first: number, second: number, english: boolean) {
  if (first > 12 || second > 12) return second > 12
  return english ? null : false
}

// How far before a mail's date what it names may fall.
export const BEFORE = 3 * DAY_MS

/** A day a line names, where it starts in the line and how long it is written. */
export type Day = { iso: string; index: number; length: number }

/** A time of day as mail writes it ('8:05', '4:00 PM', '4:00 p. m.'), with its hours, minutes and a or p captured. */
export const CLOCK = '([01]?\\d|2[0-3]):([0-5]\\d)(?!\\d)(?:\\s?([AaPp])\\.?\\s?[Mm]\\.?)?'
const TIME = new RegExp(`(?<![\\d:])${CLOCK}`, 'g')
const MONTH = '(\\p{L}{3,20})\\.?'
const DATES: [ RegExp, (m: RegExpMatchArray, languages: string[], sent: Date) => { y?: number | null; m: number; d: number } | null ][] = [
  // 2026-04-03
  [/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/gu, (m) => ({ y: +m[1], m: +m[2], d: +m[3] })],
  [
    /(?<!\d)(\d{4})\s*(?:年|년|\/)\s*(\d{1,2})\s*(?:月|월|\/)\s*(\d{1,2})(?:日|일)?(?!\d)/gu,
    (m) => ({ y: +m[1], m: +m[2], d: +m[3] }),
  ],
  // 03.04.2026, 03.04.26
  [/(?<![\d.])(\d{1,2})\.(\d{1,2})\.(\d{4}(?!\d)|\d{2}(?![\d.]))/gu, (m) => ({ y: fullYear(m[3]), m: +m[2], d: +m[1] })],
  // 19/06/2023, or in English where either order would do, the one reading that falls after the mail was sent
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
  return { y: year == null ? null : fullYear(year), m: monthNumber, d: +day }
}

const fullYear = (year: string) => (year.length === 2 ? 2000 + +year : +year)

/** The dates a line names. A date without a year gets the first year in which it falls no earlier than a few days before `sent`. */
export function datesIn(line: string, sent: Date, languages: string[]) {
  const found: Day[] = []
  for (const [pattern, read] of DATES) {
    for (const m of line.matchAll(pattern)) {
      const d = read(m, languages, sent)
      if (!d || d.m < 1 || d.m > 12 || d.d < 1 || d.d > 31) continue
      const y = d.y ?? yearAfter(d, sent)
      const at = new Date(Date.UTC(y, d.m - 1, d.d))
      if (at.getUTCDate() !== d.d) continue
      found.push({ iso: at.toISOString().slice(0, 10), index: m.index, length: m[0].length })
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

/** The times a line names as 24-hour 'HH:MM', so '4:00 PM' becomes '16:00'. */
export const timesOn = (line: string) => [...line.matchAll(TIME)].map((m) => clock(m))
