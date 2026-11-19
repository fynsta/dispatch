import { TIME_WORDS } from './vocabulary.ts'

/* Month names come from the runtime's locale data, including the form used beside a day (Russian and Polish inflect it).
 * English abbreviations also appear in international tickets. Numeric date order is never guessed from the language.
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

const names: Map<string, Map<string, number>> = new Map()
/**
 * A language's names for each month or weekday, by number (0 is January or Sunday), alone and beside a day, in lower
 * case without an abbreviation's dot: the full names, and unless `full` the abbreviations too, with those TIME_WORDS adds.
 */
export function namesIn(language: string, kind: 'month' | 'weekday', { full = false } = {}): Map<string, number> {
  const key = `${language} ${kind} ${full}`
  if (!names.has(key)) {
    const found = new Map<string, number>()
    const count = kind === 'month' ? 12 : 7
    // 1 January 2023 was a Sunday.
    const dateOf = (i: number) => (kind === 'month' ? new Date(Date.UTC(2000, i, 20)) : new Date(Date.UTC(2023, 0, 1 + i)))
    for (const style of full ? (['long'] as const) : (['long', 'short'] as const))
      for (const withDay of [false, true]) {
        const format = new Intl.DateTimeFormat(language, { [kind]: style, ...(withDay && { day: 'numeric' }), timeZone: 'UTC' })
        for (let i = 0; i < count; i++) {
          const name = format.formatToParts(dateOf(i)).find((p) => p.type === kind)?.value
          if (name) found.set(name.toLowerCase().replace(/\.$/, ''), i)
        }
      }
    const words = TIME_WORDS[language as keyof typeof TIME_WORDS]
    if (!full) for (const [name, i] of Object.entries((kind === 'month' ? words?.months : words?.weekdays) ?? {})) found.set(name, i)
    names.set(key, found)
  }
  return names.get(key)!
}

/** Whether `at` is a time Date can parse. */
export const isTime = (at: unknown): at is string => typeof at === 'string' && !Number.isNaN(Date.parse(at))

export const DAY_MS = 86_400_000

/** A day here, as YYYY-MM-DD, as a task due on a day and an all-day event keep it. */
export const dayKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

/** The month it is, as YYYY-MM. */
export const thisMonth = () => new Date().toISOString().slice(0, 7)

export const hereZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** The day after a day, '2026-11-14'. */
export const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10)
// How far before a mail's date what it names may fall.
export const BEFORE = 3 * DAY_MS

export type Day = { iso: string; index: number }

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

/** The dates a line names. A date without a year gets the first year in which it falls no earlier than a few days before `sent`. */
export function datesIn(line: string, sent: Date, languages: string[]) {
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

const clock = (m: RegExpMatchArray) => {
  let h = +m[1]
  if (m[3]?.toLowerCase() === 'p' && h < 12) h += 12
  if (m[3]?.toLowerCase() === 'a' && h === 12) h = 0
  return `${String(h).padStart(2, '0')}:${m[2]}`
}

/** The times a line names as 24-hour 'HH:MM', so '4:00 PM' becomes '16:00'. */
export const timesOn = (line: string) => [...line.matchAll(TIME)].map((m) => clock(m))
