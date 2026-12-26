import { locale, t } from './i18n'
import { clock as sharedClock, clockSpan as sharedClockSpan, dayText as sharedDayText, describe as sharedDescribe, fixedDay as sharedFixedDay, yearOf } from '../../server/text/days.ts'
import { addDays, addMonths, dayOf, HOUR_MS, laterToday, msOf, on, sameDay, startOfDay, startOfWeek } from '../../server/text/dates.ts'
import { weekStart } from './weekStart'
import { morning } from './morning'

export type Choice = { label: string; at: Date }


export const ahead = (now: Date, weekday: number) => (weekday - now.getDay() + 7) % 7 || 7

export const thisEvening = (now: Date) => (now.getHours() < 16 ? on(now, 0, 18) : null)

export const weekendDay = (now: Date) => on(now, now.getDay() % 6 === 0 ? 0 : ahead(now, 6), morning())

export const thisWeekend = (now: Date) => (now.getDay() >= 1 && now.getDay() <= 4 ? weekendDay(now) : null)

export const nextWeek = (now: Date) => on(startOfWeek(now, weekStart()), 7, morning())

export function snoozeChoices(now = new Date()): Choice[] {
  const [later, evening, weekend] = [laterToday(now), thisEvening(now), thisWeekend(now)]
  return [
    ...(later ? [{ label: t('Later today'), at: later }] : []),
    ...(evening ? [{ label: t('This evening'), at: evening }] : []),
    { label: t('Tomorrow'), at: on(now, 1, morning()) },
    ...(weekend ? [{ label: t('This weekend'), at: weekend }] : []),
    { label: t('Next week'), at: nextWeek(now) },
    { label: t('Next month'), at: addMonths(on(now, 0, morning()), 1) },
  ]
}

const distinct = (choices: Choice[]) => choices.filter((c, i) => !choices.slice(0, i).some((d) => d.at.getTime() === c.at.getTime()))

export const sendChoices = (now = new Date()): Choice[] =>
  distinct([
    { label: t('In an hour'), at: new Date(now.getTime() + HOUR_MS) },
    { label: t('Tomorrow morning'), at: on(now, 1, morning()) },
    { label: t('Tomorrow afternoon'), at: on(now, 1, 13) },
    { label: t('Monday morning'), at: on(now, ahead(now, 1), morning()) },
  ])

export const remindChoices = (now = new Date()): Choice[] =>
  distinct([
    { label: t('Tomorrow'), at: on(now, 1, morning()) },
    { label: t('In 3 days'), at: on(now, 3, morning()) },
    { label: t('Next week'), at: nextWeek(now) },
    { label: t('In 2 weeks'), at: on(now, 14, morning()) },
  ])

export const clock = (date: Date) => sharedClock(date, { locale })

export const clockSpan = (from: Date, to: Date) => sharedClockSpan(from, to, { locale })

export const lengthText = (minutes: number) =>
  minutes < 60 ? t('{n} min', { n: minutes }) : minutes % 60 ? t('{h} h {m}', { h: Math.floor(minutes / 60), m: String(minutes % 60).padStart(2, '0') }) : t('{h} h', { h: minutes / 60 })

export const fixedDay = (date: Date, now = new Date()) => sharedFixedDay(date, now, { locale })

export const dayText = (date: Date, now = new Date(), { inSentence = false } = {}) => sharedDayText(date, now, { t, locale }, inSentence)

export const describe = (date: Date, now = new Date(), { inSentence = false } = {}) => sharedDescribe(date, now, { t, locale }, inSentence)

export const shortWeekday = (day: Date) => day.toLocaleDateString(locale(), { weekday: 'short' })

export const keptDay =(date: Date) => date.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })

export const keptTime = (date: Date) => t('{day}, {time}', { day: keptDay(date), time: clock(date) })

export const fullDate = (iso: string) => keptTime(new Date(iso))

export function shortDate(iso: string, { inSentence = false } = {}) {
  const date = new Date(iso)
  return sameDay(date, new Date()) ? clock(date) : dayText(date, new Date(), { inSentence })
}

export const monthText = (date: Date, now = new Date()) => date.toLocaleDateString(locale(), { month: 'long', year: yearOf(date, now) })

export const weekdayName = (day: number) => new Date(2026, 10, 1 + day).toLocaleDateString(locale(), { weekday: 'long' })

export const shortMonth = (date: Date, withYear: boolean) => date.toLocaleDateString(locale(), { month: 'short', year: withYear ? '2-digit' : undefined })

export const monthName = (month: number) => new Date(2026, month - 1, 1).toLocaleDateString(locale(), { month: 'long' })

export type Span = { start: string; end?: string | null; allDay?: boolean }

function allDays({ start, end }: Span) {
  const first = dayOf(start.slice(0, 10))
  const last = end ? addDays(dayOf(end.slice(0, 10)), -1) : first
  return [first, last < first ? first : last]
}

export const startDate = ({ start }: { start: string }) => new Date(msOf(start))

const instantsOf = ({ start, end }: Span): [Date, Date] => [startDate({ start }), new Date(msOf(end ?? start))]

export function dayWithin(span: Span) {
  if (span.allDay) return null
  const [from, to] = instantsOf(span)
  const last = to > from && to.getHours() === 0 && to.getMinutes() === 0 ? addDays(to, -1) : to
  return sameDay(from, last) ? startOfDay(from) : null
}

const hoursOf = (from: Date, to: Date) => (to > from ? clockSpan(from, to) : clock(from))

const acrossDays = (span: Span, now: Date, inSentence: boolean) => {
  const [from, to] = instantsOf(span)
  return `${describe(from, now, { inSentence })} – ${describe(to, now, { inSentence: true })}`
}

export function spanText(span: Span, { inSentence = false } = {}) {
  const now = new Date()
  if (span.allDay) {
    const [first, last] = allDays(span)
    const day = dayText(first, now, { inSentence })
    return last > first ? t('{first} – {last}, all day', { first: day, last: dayText(last, now, { inSentence: true }) }) : t('{day}, all day', { day })
  }
  const day = dayWithin(span)
  return day ? t('{day}, {time}', { day: dayText(day, now, { inSentence }), time: hoursOf(...instantsOf(span)) }) : acrossDays(span, now, inSentence)
}

export function spanWithinDay(span: Span) {
  const now = new Date()
  if (span.allDay) {
    const [first, last] = allDays(span)
    return last > first ? t('All day, until {date}', { date: dayText(last, now, { inSentence: true }) }) : t('All day')
  }
  const [from, to] = instantsOf(span)
  return dayWithin(span) ? hoursOf(from, to) : `${clock(from)} – ${describe(to, now, { inSentence: true })}`
}
