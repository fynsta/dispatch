import { daysBetween } from './dates.ts'
import { phrase } from './i18n.ts'

export type Saying = { t: (text: string) => string; locale: () => string | undefined }

const NEAR = {
  0: [phrase('Today'), phrase('today')],
  1: [phrase('Tomorrow'), phrase('tomorrow')],
  [-1]: [phrase('Yesterday'), phrase('yesterday')],
} as Record<number, [string, string] | undefined>

const twelveHour = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12
export const clock = (date: Date, { locale }: Pick<Saying, 'locale'>) => date.toLocaleTimeString(locale(), { hour: twelveHour ? 'numeric' : '2-digit', minute: '2-digit' })

export const yearOf = (date: Date, now: Date) => (date.getFullYear() === now.getFullYear() ? undefined : 'numeric')

export const fixedDay = (date: Date, now: Date, { locale }: Saying) => date.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', year: yearOf(date, now) })

export function dayText(date: Date, now: Date, saying: Saying, inSentence = false) {
  const days = daysBetween(now, date)
  const near = NEAR[days]
  if (near) return saying.t(near[inSentence ? 1 : 0])
  if (days > 1 && days < 7) return date.toLocaleDateString(saying.locale(), { weekday: 'long' })
  return fixedDay(date, now, saying)
}
