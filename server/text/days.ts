import { daysBetween } from './dates.ts'
import { phrase } from './i18n.ts'

type InLocale = { locale: () => string | undefined }
type Saying = InLocale & { t: (text: string) => string }

const NEAR = {
  0: [phrase('Today'), phrase('today')],
  1: [phrase('Tomorrow'), phrase('tomorrow')],
  [-1]: [phrase('Yesterday'), phrase('yesterday')],
} as Record<number, [string, string] | undefined>

const twelveHour = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12
const CLOCK = { hour: twelveHour ? 'numeric' : '2-digit', minute: '2-digit' } as const

// Intl spaces a range's dash with thin spaces and, in newer ICU, "AM" with a narrow no-break space, where the rest of Dispatch uses plain ones
const plainSpaced = (text: string) => text.replace(/[\u2009\u202f]/g, ' ')

export const clock = (date: Date, { locale }: InLocale) => plainSpaced(date.toLocaleTimeString(locale(), CLOCK))

export const clockSpan = (from: Date, to: Date, { locale }: InLocale) =>
  from.toDateString() === to.toDateString()
    ? plainSpaced(new Intl.DateTimeFormat(locale(), CLOCK).formatRange(from, to))
    : `${clock(from, { locale })} – ${clock(to, { locale })}`

export const yearOf = (date: Date, now: Date) => (date.getFullYear() === now.getFullYear() ? undefined : 'numeric')

export const fixedDay = (date: Date, now: Date, { locale }: InLocale) => date.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', year: yearOf(date, now) })

export function dayText(date: Date, now: Date, saying: Saying, inSentence = false) {
  const days = daysBetween(now, date)
  const near = NEAR[days]
  if (near) return saying.t(near[inSentence ? 1 : 0])
  if (days > 1 && days < 7) return date.toLocaleDateString(saying.locale(), { weekday: 'long' })
  return fixedDay(date, now, saying)
}
