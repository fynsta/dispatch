import { byDayOf, clamped, endOf, ruleOfParts, ruleParts, weekdayPosition, WEEKDAYS, withoutEnd } from '../../../server/calendar/rrule.ts'
import { phrase } from '../../../server/text/i18n.ts'
import { dayKey, dayOf } from '../../../server/text/dates.ts'
import { language, listed, locale, t, tn } from '../i18n'
import { dayText, monthName, weekdayName } from '../times'

const WORKDAYS = 'MO,TU,WE,TH,FR'

function plain(rule: string, start: Date) {
  const { INTERVAL, WKST: _, ...parts } = ruleParts(clamped(withoutEnd(rule), dayKey(start)))
  if (INTERVAL && INTERVAL !== '1') parts.INTERVAL = INTERVAL
  if (parts.FREQ === 'DAILY' && parts.BYDAY === WORKDAYS && !parts.INTERVAL) parts.FREQ = 'WEEKLY'
  if (parts.FREQ === 'WEEKLY' && parts.BYDAY === WEEKDAYS[start.getDay()]) delete parts.BYDAY
  if ((parts.FREQ === 'MONTHLY' || parts.FREQ === 'YEARLY') && parts.BYMONTHDAY === String(start.getDate())) delete parts.BYMONTHDAY
  if (parts.FREQ === 'YEARLY' && parts.BYMONTH === String(start.getMonth() + 1)) delete parts.BYMONTH
  return ruleOfParts(Object.fromEntries(Object.entries(parts).sort()))
}

export const sameRule = (a: string, b: string, start: Date) => plain(a, start) === plain(b, start)

export function repeatChoices(start: Date): [string, string][] {
  const code = WEEKDAYS[start.getDay()]
  const { nth } = weekdayPosition(dayKey(start))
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

const nameOfDay = (code: string) => weekdayName(WEEKDAYS.indexOf(code))

function dayOfMonth(n: number) {
  if (n === -1) return t('last {day}', { day: t('day') })
  if (language() === 'de') return `${n}.`
  const tens = n % 100
  return `${n}${tens > 10 && tens < 14 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`
}

function withStart(parts: Record<string, string>, start: Date) {
  const filled = { ...parts }
  if (filled.FREQ === 'WEEKLY' && !filled.BYDAY) filled.BYDAY = WEEKDAYS[start.getDay()]
  if ((filled.FREQ === 'MONTHLY' || filled.FREQ === 'YEARLY') && !filled.BYDAY && !filled.BYMONTHDAY) filled.BYMONTHDAY = String(start.getDate())
  if (filled.FREQ === 'YEARLY' && !filled.BYDAY && !filled.BYMONTH) filled.BYMONTH = String(start.getMonth() + 1)
  return filled
}

function howOften(parts: Record<string, string>) {
  const freq = parts.FREQ in EVERY ? parts.FREQ : 'YEARLY'
  const n = Number(parts.INTERVAL || 1)
  const every = tn(n, ...EVERY[freq])
  const byDay = byDayOf(parts.BYDAY)
  const days = [...new Set(byDay.map((d) => WEEKDAYS[d.weekday]))]
  const position = byDay.find((d) => d.nth)?.nth ?? Number(/^-?\d+$/.test(parts.BYSETPOS ?? '') ? parts.BYSETPOS : 0)
  const workdays = days.length === 5 && WORKDAYS.split(',').every((d) => days.includes(d))
  const month = /^\d+$/.test(parts.BYMONTH ?? '') ? Number(parts.BYMONTH) : null
  const monthDays = (parts.BYMONTHDAY ?? '').split(',').filter(Boolean).map(Number).filter((d) => Number.isInteger(d) && d !== 0)
  if (parts.BYSETPOS === '-1' && !days.length && monthDays.length > 1 && monthDays.every((d, i) => d === 28 + i)) return every

  if (freq === 'YEARLY' && month && monthDays.length === 1 && monthDays[0] > 0 && !days.length) {
    return t('{how} on {date}', { how: every, date: new Date(2026, month - 1, monthDays[0]).toLocaleDateString(locale(), { month: 'long', day: 'numeric' }) })
  }
  const how = freq === 'YEARLY' && month ? t('{how} in {month}', { how: every, month: monthName(month) }) : every
  if (days.length && !position) {
    if (workdays && n === 1 && (freq === 'DAILY' || freq === 'WEEKLY')) return t('Every weekday')
    return t('{how} on {days}', { how: freq === 'DAILY' && n === 1 ? t('Every week') : how, days: listed(days.map(nameOfDay)) })
  }
  if (days.length) {
    const kind = days.length === 7 ? t('day') : workdays ? t('weekday') : days.length === 1 ? nameOfDay(days[0]) : null
    return kind && NTH[position] ? t('{how} on the {which}', { how, which: t(NTH[position], { day: kind }) }) : how
  }
  if (monthDays.length) return t('{how} on the {which}', { how, which: listed(monthDays.map(dayOfMonth)) })
  return how
}

export function repeatText(rule: string, { start, zone, now = new Date() }: { start?: Date; zone?: string | null; now?: Date } = {}) {
  const how = howOften(start ? withStart(ruleParts(rule), start) : ruleParts(rule))
  const end = endOf(rule, zone)
  if (!end) return how
  if ('count' in end) return tn(end.count, '{how}, once', '{how}, {n} times', { how })
  return t('{how}, until {day}', { how, day: dayText(dayOf(end.until), now, { inSentence: true }) })
}
