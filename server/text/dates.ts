import { TIME_WORDS } from './vocabulary.ts'

const names: Map<string, Map<string, number>> = new Map()
export function namesIn(language: string, kind: 'month' | 'weekday', { full = false } = {}): Map<string, number> {
  const key = `${language} ${kind} ${full}`
  if (!names.has(key)) {
    const found = new Map<string, number>()
    const count = kind === 'month' ? 12 : 7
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

export const isTime = (at: unknown): at is string => typeof at === 'string' && !Number.isNaN(Date.parse(at))

const twoDigits = (n: number) => String(n).padStart(2, '0')

export const SECOND_MS = 1000

export const MINUTE_MS = 60 * SECOND_MS

export const HOUR_MS = 60 * MINUTE_MS

export const DAY_MS = 24 * HOUR_MS

export const roundedToDays = (ms: number) => Math.round(ms / DAY_MS) * DAY_MS

export const startOfDayMs = (ms: number) => Math.floor(ms / DAY_MS) * DAY_MS

export const dayKey = (date: Date) => `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`

export const thisMonth = () => dayKey(new Date()).slice(0, 7)

export const hereZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

export const day = (at: number | string | Date) => new Date(at).toISOString().slice(0, 10)

export const later = (at: string, by: number) => (at.length === 10 ? day(Date.parse(at) + by) : new Date(Date.parse(at) + by).toISOString())

export const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate()

export const nextDay = (of: string) => later(of, DAY_MS)

export const previousDay = (of: string) => later(of, -DAY_MS)

export const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay()

export const isDayOf = (year: number | null, month: number, day: number) =>
  Number.isInteger(month) && Number.isInteger(day) && month >= 1 && month <= 12 && day >= 1 && day <= daysIn(year ?? 2000, month - 1)

export const isDay = (value: unknown): value is string => {
  const [, y, m, d] = (typeof value === 'string' && value.match(/^(\d{4})-(\d{2})-(\d{2})$/)) || []
  return !!y && isDayOf(+y, +m, +d)
}

export const dayOf = (day: string) => new Date(`${day}T00:00:00`)

export const msOf = (at: string) => (at.length === 10 ? dayOf(at).getTime() : Date.parse(at))

export const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate())

export const addDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)

export const minutesUntil = (at: string, now: Date) => Math.ceil((msOf(at) - now.getTime()) / MINUTE_MS)

export const minutesOfWall = (wall: string) => {
  const [hours, minutes] = wall.split(':').map(Number)
  return hours * 60 + minutes
}

export const minutesOfDay = (date: Date) => date.getHours() * 60 + date.getMinutes()

export const wallOfMinutes = (minutes: number) => `${twoDigits(Math.floor(minutes / 60))}:${twoDigits(minutes % 60)}`

export function on(base: Date, days: number, hour: number, minute = 0) {
  const date = addDays(base, days)
  date.setHours(hour, minute, 0, 0)
  return date
}

export const startOfWeek = (date: Date, first = 1) => addDays(startOfDay(date), -((date.getDay() - first + 7) % 7))

export const ahead = (now: Date, weekday: number) => (weekday - now.getDay() + 7) % 7 || 7

export const weekendDay = (now: Date, hour: number) => on(now, now.getDay() % 6 === 0 ? 0 : ahead(now, 6), hour)

export const nextWeek = (now: Date, first: number, hour: number) => on(startOfWeek(now, first), 7, hour)

export function monthWeeks(anchor: Date, first: number): Date[] {
  const start = startOfWeek(new Date(anchor.getFullYear(), anchor.getMonth(), 1), first)
  const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0)
  const weeks = Math.ceil((daysBetween(start, last) + 1) / 7)
  return Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i))
}

export function shiftedBy(date: Date, days: number, minutes = 0) {
  const moved = addDays(date, days)
  moved.setHours(date.getHours(), date.getMinutes() + minutes, 0, 0)
  return moved
}

export const sameDay =(a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()

export const daysBetween = (from: Date | number, to: Date | number) => Math.round((startOfDay(new Date(to)).getTime() - startOfDay(new Date(from)).getTime()) / DAY_MS)

export function addMonths(date: Date, months: number, day = date.getDate()) {
  const moved = new Date(date)
  moved.setFullYear(date.getFullYear(), date.getMonth() + months, Math.min(day, new Date(date.getFullYear(), date.getMonth() + months + 1, 0).getDate()))
  return moved
}

export function laterToday(now = new Date()) {
  const later = new Date(now)
  later.setHours(now.getHours() + 3, 0, 0, 0)
  return sameDay(later, now) && later.getHours() <= 21 ? later : null
}
