import { byDayOf, endOf, ruleOfParts, ruleParts, WEEKDAYS, withoutEnd } from '../../../server/calendar/rrule.ts'
import { phrase } from '../../../server/text/i18n.ts'
import { dayOf } from '../../../server/text/dates.ts'
import { language, listed, locale, t, tn } from '../i18n'
import { dayName } from './calendar'

/*
 * An event's or a task's repetition is an RRULE value ("FREQ=WEEKLY;BYDAY=MO,WE;COUNT=10"), said in words here. The
 * choices offered are derived from the start, so "every week" falls on its weekday; rules from elsewhere are described as
 * closely as possible.
 */

const WORKDAYS = 'MO,TU,WE,TH,FR'

/** Canonical form of a rule for an event starting `start`: no end, and parts the start already implies are dropped. */
function plain(rule: string, start: Date) {
  const { INTERVAL, WKST: _, ...parts } = ruleParts(withoutEnd(rule))
  if (INTERVAL && INTERVAL !== '1') parts.INTERVAL = INTERVAL
  if (parts.FREQ === 'DAILY' && parts.BYDAY === WORKDAYS && !parts.INTERVAL) parts.FREQ = 'WEEKLY'
  if (parts.FREQ === 'WEEKLY' && parts.BYDAY === WEEKDAYS[start.getDay()]) delete parts.BYDAY
  if ((parts.FREQ === 'MONTHLY' || parts.FREQ === 'YEARLY') && parts.BYMONTHDAY === String(start.getDate())) delete parts.BYMONTHDAY
  if (parts.FREQ === 'YEARLY' && parts.BYMONTH === String(start.getMonth() + 1)) delete parts.BYMONTH
  return ruleOfParts(Object.fromEntries(Object.entries(parts).sort()))
}

/** Whether two rules repeat an event starting `start` the same way, ignoring their end. */
export const sameRule = (a: string, b: string, start: Date) => plain(a, start) === plain(b, start)

/** The repeat options offered for something starting `start`, as [rule, label]. The nth weekday of the month becomes "last" when it is. */
export function repeatChoices(start: Date): [string, string][] {
  const code = WEEKDAYS[start.getDay()]
  const nth = start.getDate() + 7 > new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate() && start.getDate() > 28 ? -1 : Math.ceil(start.getDate() / 7)
  const rules = ['FREQ=DAILY', `FREQ=WEEKLY;BYDAY=${WORKDAYS}`, 'FREQ=WEEKLY', 'FREQ=WEEKLY;INTERVAL=2', 'FREQ=MONTHLY', `FREQ=MONTHLY;BYDAY=${nth > 4 ? -1 : nth}${code}`, 'FREQ=YEARLY']
  return rules.map((rule) => [rule, repeatText(rule, { start })])
}

const EVERY: Record<string, [string, string]> = {
  DAILY: [phrase('Every day'), phrase('Every {n} days')],
  WEEKLY: [phrase('Every week'), phrase('Every {n} weeks')],
  MONTHLY: [phrase('Every month'), phrase('Every {n} months')],
  YEARLY: [phrase('Every year'), phrase('Every {n} years')],
}
const NTH: Record<number, string> = {
  1: phrase('first {day}'),
  2: phrase('second {day}'),
  3: phrase('third {day}'),
  4: phrase('fourth {day}'),
  5: phrase('fifth {day}'),
  [-1]: phrase('last {day}'),
}

const weekdayName = (code: string) => dayName(WEEKDAYS.indexOf(code))

/** A day of the month as an ordinal: "15th", "15." in German, or "last day" for -1. */
function dayOfMonth(n: number) {
  if (n === -1) return t('last {day}', { day: t('day') })
  if (language() === 'de') return `${n}.`
  const tens = n % 100
  return `${n}${tens > 10 && tens < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`
}

/** A rule's parts with what it takes from an event's `start` filled in: the weekday, the day of the month, the month. */
function withStart(parts: Record<string, string>, start: Date) {
  const filled = { ...parts }
  if (filled.FREQ === 'WEEKLY' && !filled.BYDAY) filled.BYDAY = WEEKDAYS[start.getDay()]
  if ((filled.FREQ === 'MONTHLY' || filled.FREQ === 'YEARLY') && !filled.BYDAY && !filled.BYMONTHDAY) filled.BYMONTHDAY = String(start.getDate())
  if (filled.FREQ === 'YEARLY' && !filled.BYDAY && !filled.BYMONTH) filled.BYMONTH = String(start.getMonth() + 1)
  return filled
}

/** How often a rule repeats, without its end: "Every 2 weeks on Monday and Thursday", "Every month on the last weekday". */
function howOften(parts: Record<string, string>) {
  const freq = parts.FREQ in EVERY ? parts.FREQ : 'YEARLY'
  const n = Number(parts.INTERVAL || 1)
  const every = tn(n, ...EVERY[freq])
  const byDay = byDayOf(parts.BYDAY)
  const days = [...new Set(byDay.map((d) => WEEKDAYS[d.weekday]))]
  // Position of the days in the month or year: "1MO" or BYSETPOS=1 is the first, -1 the last.
  const position = byDay.find((d) => d.nth)?.nth ?? Number(/^-?\d+$/.test(parts.BYSETPOS ?? '') ? parts.BYSETPOS : 0)
  const workdays = days.length === 5 && WORKDAYS.split(',').every((d) => days.includes(d))
  const month = /^\d+$/.test(parts.BYMONTH ?? '') ? Number(parts.BYMONTH) : null
  const monthDays = (parts.BYMONTHDAY ?? '').split(',').filter(Boolean).map(Number).filter((d) => Number.isInteger(d) && d !== 0)
  // A task due on the 29th or 30th (or 29 February) repeats on the last of the days from the 28th up to it, which clamps
  // it in short months (server/tasks/tasks.ts, anchored). That is just a plain "every month" (or year), described as such.
  if (parts.BYSETPOS === '-1' && !days.length && monthDays.length > 1 && monthDays.every((d, i) => d === 28 + i)) return every

  if (freq === 'YEARLY' && month && monthDays.length === 1 && monthDays[0] > 0 && !days.length) {
    return t('{how} on {date}', { how: every, date: new Date(2026, month - 1, monthDays[0]).toLocaleDateString(locale(), { month: 'long', day: 'numeric' }) })
  }
  const how = freq === 'YEARLY' && month ? t('{how} in {month}', { how: every, month: new Date(2026, month - 1, 1).toLocaleDateString(locale(), { month: 'long' }) }) : every
  if (days.length && !position) {
    if (workdays && n === 1 && (freq === 'DAILY' || freq === 'WEEKLY')) return t('Every weekday')
    return t('{how} on {days}', { how: freq === 'DAILY' && n === 1 ? t('Every week') : how, days: listed(days.map(weekdayName)) })
  }
  if (days.length) {
    const kind = days.length === 7 ? t('day') : workdays ? t('weekday') : days.length === 1 ? weekdayName(days[0]) : null
    return kind && NTH[position] ? t('{how} on the {which}', { how, which: t(NTH[position], { day: kind }) }) : how
  }
  if (monthDays.length) return t('{how} on the {which}', { how, which: listed(monthDays.map(dayOfMonth)) })
  return how
}

/**
 * Describes a repeat rule in words, including its end: "Every week on Monday and Wednesday, 10 times", "Every weekday",
 * "Every month on the last Friday", "Every year on March 15, until Dec 31". With an event's `start`, what the rule takes
 * from the start is named too ("Every week on Thursday"), and the end day is read on the clock of its `zone`.
 */
export function repeatText(rule: string, { start, zone, now = new Date() }: { start?: Date; zone?: string | null; now?: Date } = {}) {
  const how = howOften(start ? withStart(ruleParts(rule), start) : ruleParts(rule))
  const end = endOf(rule, zone)
  if (!end) return how
  if ('count' in end) return tn(end.count, '{how}, once', '{how}, {n} times', { how })
  const last = dayOf(end.until)
  const day = last.toLocaleDateString(locale(), { month: 'short', day: 'numeric', ...(last.getFullYear() !== now.getFullYear() && { year: 'numeric' }) })
  return t('{how}, until {day}', { how, day })
}
