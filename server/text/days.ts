import { DAY_MS, dayKey } from './dates.ts'
import { phrase } from './i18n.ts'
import { dayIn } from './zones.ts'

type InLocale = { locale: () => string | undefined; timeZone?: string }
type Saying = InLocale & { t: (text: string, vars?: Record<string, string>) => string }

const NEAR = {
  0: [phrase('Today'), phrase('today')],
  1: [phrase('Tomorrow'), phrase('tomorrow')],
  [-1]: [phrase('Yesterday'), phrase('yesterday')],
} as Record<number, [string, string] | undefined>

export const clockIn = (locale?: string) =>
  ({ hour: new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hour12 ? 'numeric' : '2-digit', minute: '2-digit' }) as const

const CLOCK = clockIn()

// Intl spaces a range's dash with thin spaces and, in newer ICU, "AM" with a narrow no-break space, where the rest of Dispatch uses plain ones
const plainSpaced = (text: string) => text.replace(/[\u2009\u202f]/g, ' ')

const calendarDay = (date: Date, timeZone?: string) => (timeZone ? dayIn(date, timeZone) : dayKey(date))

const daysApart = (from: Date, to: Date, timeZone?: string) => (Date.parse(calendarDay(to, timeZone)) - Date.parse(calendarDay(from, timeZone))) / DAY_MS

export const clock = (date: Date, { locale, timeZone }: InLocale) => plainSpaced(date.toLocaleTimeString(locale(), { ...CLOCK, timeZone }))

export const clockSpan = (from: Date, to: Date, inLocale: InLocale) =>
  calendarDay(from, inLocale.timeZone) === calendarDay(to, inLocale.timeZone)
    ? plainSpaced(new Intl.DateTimeFormat(inLocale.locale(), { ...CLOCK, timeZone: inLocale.timeZone }).formatRange(from, to))
    : `${clock(from, inLocale)} – ${clock(to, inLocale)}`

export const yearOf = (date: Date, now: Date, timeZone?: string) => (calendarDay(date, timeZone).slice(0, 4) === calendarDay(now, timeZone).slice(0, 4) ? undefined : 'numeric')

export const fixedDay = (date: Date, now: Date, { locale, timeZone }: InLocale) =>
  date.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', year: yearOf(date, now, timeZone), timeZone })

export function dayText(date: Date, now: Date, saying: Saying, inSentence = false) {
  const days = daysApart(now, date, saying.timeZone)
  const near = NEAR[days]
  if (near) return saying.t(near[inSentence ? 1 : 0])
  if (days > 1 && days < 7) return date.toLocaleDateString(saying.locale(), { weekday: 'long', timeZone: saying.timeZone })
  return fixedDay(date, now, saying)
}

export const describe = (date: Date, now: Date, saying: Saying, inSentence = false) =>
  saying.t('{day}, {time}', { day: dayText(date, now, saying, inSentence), time: clock(date, saying) })
