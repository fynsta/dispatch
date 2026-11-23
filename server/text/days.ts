import { daysBetween } from './dates.ts'
import { phrase } from './i18n.ts'

/** How a side says words and dates: the window's `t` and `locale`, or the server's. */
export type Saying = { t: (text: string) => string; locale: () => string | undefined }

const NEAR = {
  0: [phrase('Today'), phrase('today')],
  1: [phrase('Tomorrow'), phrase('tomorrow')],
  [-1]: [phrase('Yesterday'), phrase('yesterday')],
} as Record<number, [string, string] | undefined>

// 12-hour clocks show 2:05 PM, 24-hour clocks 02:05, following the system setting.
const twelveHour = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12
/** The time of day in the system's clock format. */
export const clock = (date: Date, { locale }: Pick<Saying, 'locale'>) => date.toLocaleTimeString(locale(), { hour: twelveHour ? 'numeric' : '2-digit', minute: '2-digit' })

/** The year to write with a date: none in this one. */
export const yearOf = (date: Date, now: Date) => (date.getFullYear() === now.getFullYear() ? undefined : 'numeric')

/** A day as it is, without "today" or a weekday in its place: "Fri, 13 Nov", with the year for another year. */
export const fixedDay = (date: Date, now: Date, { locale }: Saying) => date.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', year: yearOf(date, now) })

/**
 * A day as Dispatch writes it everywhere: "Today", "Tomorrow" and "Yesterday" by name, the coming week's days by their
 * weekday, any other as its `fixedDay`. `inSentence` writes "today" small.
 */
export function dayText(date: Date, now: Date, saying: Saying, inSentence = false) {
  const days = daysBetween(now, date)
  const near = NEAR[days]
  if (near) return saying.t(near[inSentence ? 1 : 0])
  if (days > 1 && days < 7) return date.toLocaleDateString(saying.locale(), { weekday: 'long' })
  return fixedDay(date, now, saying)
}
