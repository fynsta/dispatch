import { locale, t } from './i18n'
import { clock as sharedClock, dayText as sharedDayText, fixedDay as sharedFixedDay, yearOf } from '../../server/text/days.ts'
import { addDays, addMonths, dayOf, laterToday, MORNING, msOf, on, sameDay, startOfDay, startOfWeek } from '../../server/text/dates.ts'
import { weekStart } from './weekStart'

/** A time to snooze until or send at, with its label in the picker. */
export type Choice = { label: string; at: Date }

const MINUTE = 60_000

/** Days from `now` to the next `weekday` (0 is Sunday), from 1 to 7. */
export const ahead = (now: Date, weekday: number) => (weekday - now.getDay() + 7) % 7 || 7

/** Six this evening, while it is still before four; else null. */
export const thisEvening = (now: Date) => (now.getHours() < 16 ? on(now, 0, 18) : null)

/** The morning of this weekend's first day still to come: the coming Saturday, or today on a Saturday or Sunday. */
export const weekendDay = (now: Date) => on(now, now.getDay() % 6 === 0 ? 0 : ahead(now, 6), MORNING)

/** `weekendDay` as a choice, offered from Monday to Thursday; else null. */
export const thisWeekend = (now: Date) => (now.getDay() >= 1 && now.getDay() <= 4 ? weekendDay(now) : null)

/** The morning next week begins, on the day Settings → Calendars starts weeks on. */
export const nextWeek = (now: Date) => on(startOfWeek(now, weekStart()), 7, MORNING)

/** Snooze options: later today (while the day lasts), this evening, tomorrow, this weekend (on weekdays), next week, next month. */
export function snoozeChoices(now = new Date()): Choice[] {
  const [later, evening, weekend] = [laterToday(now), thisEvening(now), thisWeekend(now)]
  return [
    ...(later ? [{ label: t('Later today'), at: later }] : []),
    ...(evening ? [{ label: t('This evening'), at: evening }] : []),
    { label: t('Tomorrow'), at: on(now, 1, MORNING) },
    ...(weekend ? [{ label: t('This weekend'), at: weekend }] : []),
    { label: t('Next week'), at: nextWeek(now) },
    { label: t('Next month'), at: addMonths(on(now, 0, MORNING), 1) },
  ]
}

/** The choices but those at the same time as one before them. */
const distinct = (choices: Choice[]) => choices.filter((c, i) => !choices.slice(0, i).some((d) => d.at.getTime() === c.at.getTime()))

/** Send-later options: in an hour, tomorrow morning or afternoon, Monday morning. */
export const sendChoices = (now = new Date()): Choice[] =>
  distinct([
    { label: t('In an hour'), at: new Date(now.getTime() + 60 * MINUTE) },
    { label: t('Tomorrow morning'), at: on(now, 1, MORNING) },
    { label: t('Tomorrow afternoon'), at: on(now, 1, 13) },
    { label: t('Monday morning'), at: on(now, ahead(now, 1), MORNING) },
  ])

/** Remind-if-unanswered options: tomorrow, in 3 days, next week, in 2 weeks, each in the morning. */
export const remindChoices = (now = new Date()): Choice[] =>
  distinct([
    { label: t('Tomorrow'), at: on(now, 1, MORNING) },
    { label: t('In 3 days'), at: on(now, 3, MORNING) },
    { label: t('Next week'), at: nextWeek(now) },
    { label: t('In 2 weeks'), at: on(now, 14, MORNING) },
  ])

/** The time of day in the system's clock format. */
export const clock = (date: Date) => sharedClock(date, { locale })

/** A length of time as "5 h 40", or "45 min" under an hour. */
export const lengthText = (minutes: number) =>
  minutes < 60 ? t('{n} min', { n: minutes }) : minutes % 60 ? t('{h} h {m}', { h: Math.floor(minutes / 60), m: String(minutes % 60).padStart(2, '0') }) : t('{h} h', { h: minutes / 60 })


/** A day as it is, without "today" or a weekday in its place: "Fri, 13 Nov", "Fri, 13 Nov 2025". For text that is kept. */
export const fixedDay = (date: Date, now = new Date()) => sharedFixedDay(date, now, { t, locale })

/** A day: "Today", "Tomorrow", "Yesterday", "Friday" in the coming week, else its `fixedDay`. `inSentence` writes "today" small. */
export const dayText = (date: Date, now = new Date(), { inSentence = false } = {}) => sharedDayText(date, now, { t, locale }, inSentence)

/** A time: its day and its clock, "Today, 15:00", "Friday, 08:00", "Tue, 20 Oct, 08:00". */
export const describe = (date: Date, now = new Date(), { inSentence = false } = {}) => t('{day}, {time}', { day: dayText(date, now, { inSentence }), time: clock(date) })

/** A day in text that is kept (sent, printed, saved in notes), where "today" would go stale: "Tue, 20 Oct 2026". */
export const keptDay = (date: Date) => date.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })

/** A time in text that is kept: "Tue, 20 Oct 2026, 08:00". */
export const keptTime = (date: Date) => t('{day}, {time}', { day: keptDay(date), time: clock(date) })

/** A time in a list: its clock today, else its day. */
export function shortDate(iso: string, { inSentence = false } = {}) {
  const date = new Date(iso)
  return sameDay(date, new Date()) ? clock(date) : dayText(date, new Date(), { inSentence })
}

/** A month, with its year for another year: "March", "March 2024". */
export const monthText = (date: Date, now = new Date()) => date.toLocaleDateString(locale(), { month: 'long', year: yearOf(date, now) })

/** The name of weekday `day`, 0 for Sunday. */
export const weekdayName = (day: number) => new Date(2026, 10, 1 + day).toLocaleDateString(locale(), { weekday: 'long' })

/** The name of month `month`, 1 for January. */
export const monthName = (month: number) => new Date(2026, month - 1, 1).toLocaleDateString(locale(), { month: 'long' })

export type Span = { start: string; end?: string | null; allDay?: boolean }

/** The first and last day of an all-day span, whose end is the day after its last. */
function allDays({ start, end }: Span) {
  const first = dayOf(start.slice(0, 10))
  const last = end ? addDays(dayOf(end.slice(0, 10)), -1) : first
  return [first, last < first ? first : last]
}

/** The day a timed span lies within, an end at midnight counting as the day before; null for one over several days. */
export function dayWithin({ start, end, allDay }: Span) {
  if (allDay) return null
  const [from, to] = [new Date(msOf(start)), new Date(msOf(end ?? start))]
  const last = to > from && to.getHours() === 0 && to.getMinutes() === 0 ? addDays(to, -1) : to
  return sameDay(from, last) ? startOfDay(from) : null
}

/**
 * When something is, from its start to its end: "Tomorrow, 10:00 – 11:00", "Friday – Sun, 15 Nov, all day". Under a day
 * already shown (`within` it), what the day says is left out: "10:00 – 11:00", "All day", "All day, until Sunday".
 */
export function spanText(span: Span, { within = false, inSentence = false } = {}) {
  const now = new Date()
  if (span.allDay) {
    const [first, last] = allDays(span)
    const many = last > first
    if (within) return many ? t('All day, until {date}', { date: dayText(last, now, { inSentence: true }) }) : t('All day')
    const day = dayText(first, now, { inSentence })
    return many ? t('{first} – {last}, all day', { first: day, last: dayText(last, now, { inSentence: true }) }) : t('{day}, all day', { day })
  }
  const [from, to] = [new Date(msOf(span.start)), new Date(msOf(span.end ?? span.start))]
  const day = dayWithin(span)
  if (!day) return `${describe(from, now, { inSentence })} – ${describe(to, now, { inSentence: true })}`
  const hours = to > from ? `${clock(from)} – ${clock(to)}` : clock(from)
  return within ? hours : t('{day}, {time}', { day: dayText(day, now, { inSentence }), time: hours })
}
