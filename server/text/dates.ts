import { TIME_WORDS } from './vocabulary.ts'

/* Days on this machine's clock, for the server and the window alike, and the names a language gives months and weekdays. */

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

/** Whether the value is a real YYYY-MM-DD date; rejects 2026-02-30, which Date would roll over to 2 March. */
export const isDay = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const at = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value
}

/** The start of a day here, from its YYYY-MM-DD. */
export const dayOf = (day: string) => new Date(`${day}T00:00:00`)

/** A day (YYYY-MM-DD, its start here) or an instant, as ms. */
export const msOf = (at: string) => (at.length === 10 ? dayOf(at).getTime() : Date.parse(at))

export const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate())

/** The start of the day `days` days on, by the calendar, so a daylight saving change doesn't shift it. */
export const addDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)

/** `date` moved `days` on the calendar and `minutes` on the clock, keeping its time of day where the clocks change between. */
export function shiftedBy(date: Date, days: number, minutes = 0) {
  const moved = addDays(date, days)
  moved.setHours(date.getHours(), date.getMinutes() + minutes, 0, 0)
  return moved
}

export const sameDay =(a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

/** How many days on from `from`'s day `to`'s is; negative when it is before. */
export const daysBetween = (from: Date | number, to: Date | number) => Math.round((startOfDay(new Date(to)).getTime() - startOfDay(new Date(from)).getTime()) / DAY_MS)

/** `date` moved by `months`, at its time, on `day` of that month or its last day when it is shorter (31 January to 28 February). */
export function addMonths(date: Date, months: number, day = date.getDate()) {
  const moved = new Date(date)
  moved.setFullYear(date.getFullYear(), date.getMonth() + months, Math.min(day, new Date(date.getFullYear(), date.getMonth() + months + 1, 0).getDate()))
  return moved
}

/** Three hours on, on the hour, while that is still today by 21:00, as snoozing "later today" takes it; else null. */
export function laterToday(now = new Date()) {
  const later = new Date(now)
  later.setHours(now.getHours() + 3, 0, 0, 0)
  return sameDay(later, now) && later.getHours() <= 21 ? later : null
}
