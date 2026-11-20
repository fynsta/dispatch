import { language, locale, t } from './i18n'
import { addDays, addMonths, DAY_MS, daysBetween, laterToday, namesIn, startOfDay } from '../../server/text/dates.ts'
import type { Language } from '../../server/text/i18n.ts'
import { TIME_WORDS } from '../../server/text/vocabulary.ts'

/** A time to snooze until or send at, with its label in the picker. */
export type Choice = { label: string; at: Date }

// A day without a time of day means this hour in the morning.
const MORNING = 8
const MINUTE = 60_000
const DASH = '[-–—]'

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// Longest first, so "mon" doesn't take the start of "montag".
const either = (names: Iterable<string>) => [...names].sort((a, b) => b.length - a.length).map(escaped).join('|')
const whole = (source: string) => new RegExp(`^(?:${source})$`, 'u')
const spaced = (source: string) => new RegExp(` (?:${source}) `, 'u')

const compiled = new Map<Language, ReturnType<typeof compile>>()
/** The patterns of the app's language: its TIME_WORDS and the names Intl gives its months and weekdays. */
function wordsHere() {
  const tongue = language()
  if (!compiled.has(tongue)) compiled.set(tongue, compile(tongue))
  return compiled.get(tongue)!
}

function compile(tongue: Language) {
  const words = TIME_WORDS[tongue]
  const weekdays = namesIn(tongue, 'weekday')
  const months = namesIn(tongue, 'month')
  const month = either(months.keys())
  const unit = [words.minute, words.hour, words.day, words.week].join('|')
  // "19h" is an hour, "2h" a length.
  const suffix = [words.am, words.pm, words.oclock, '(?<=\\d\\d ?)h'].filter(Boolean).join('|')
  const clock = `\\d{1,2}(?::\\d{2})? ?(?:${suffix})?`
  return {
    vocabulary: words,
    weekdays,
    months,
    units: [
      [whole(words.minute), MINUTE],
      [whole(words.hour), 60 * MINUTE],
      [whole(words.day), DAY_MS],
      [whole(words.week), 7 * DAY_MS],
    ] as [RegExp, number][],
    one: whole(words.one),
    half: whole(words.half),
    am: words.am ? whole(words.am) : null,
    pm: words.pm ? whole(words.pm) : null,
    relative: new RegExp(`^ (?:${words.in} )?(\\d+(?:\\.\\d+)?|${words.one}) ?(\\p{L}+) $`, 'u'),
    ahead: new RegExp(` (?:${words.in} )?(\\d+|${words.one}) ?(${words.day}|${words.week}) `, 'u'),
    dayMonth: new RegExp(` (\\d{1,2})(?:${words.ordinal})? (${month})\\.?(?: (\\d{4}))? `, 'u'),
    monthDay: new RegExp(` (${month})\\.? (\\d{1,2})(?:${words.ordinal})?(?: (\\d{4}))? `, 'u'),
    today: spaced(words.today),
    dayAfterTomorrow: words.dayAfterTomorrow ? spaced(words.dayAfterTomorrow) : null,
    tomorrow: spaced(words.tomorrow),
    nextWeek: spaced(words.nextWeek),
    weekend: spaced(words.weekend),
    nextMonth: spaced(words.nextMonth),
    weekday: new RegExp(` (?:(?:${words.beforeWeekday}) )?(${either(weekdays.keys())})\\.? `, 'u'),
    hour: new RegExp(` (?:(?:${words.beforeHour}) )?(\\d{1,2})(?::(\\d{2}))? ?(${suffix})? `, 'u'),
    part: new RegExp(` (?:(?:${words.beforePart}) )?(${either(Object.keys(words.parts))}) `, 'u'),
    filler: new RegExp(`(?<!\\p{L})(?:${words.filler})(?!\\p{L})`, 'gu'),
    length: new RegExp(` (?:${words.for}) (\\d+(?:[.,]\\d+)?|${words.half}|${words.one}) ?(${unit})\\.?(?= |$)`, 'u'),
    allDay: new RegExp(` (?:${words.allDay})(?= |$)`, 'u'),
    range: new RegExp(` (?:(${words.from}) )?(${clock}) ?(?:${words.through}|${DASH}) ?(${clock})(?= |$)`, 'u'),
    through: whole(`${words.through}|${DASH}`),
    beforeHour: whole(words.beforeHour),
    joins: whole(words.joins),
    place: whole(words.place),
    every: whole(words.every),
    other: whole(words.other),
    alone: whole([words.daily, words.weekly, words.monthly, words.yearly].join('|')),
    freqs: [
      [whole(`${words.day}|${words.daily}`), 'DAILY'],
      [whole(`${words.week}|${words.weekly}`), 'WEEKLY'],
      [whole(`${words.month}|${words.monthly}`), 'MONTHLY'],
      [whole(`${words.year}|${words.yearly}`), 'YEARLY'],
    ] as [RegExp, string][],
  }
}

/** The date `days` after `base`, at `hour`:`minute`. */
export function on(base: Date, days: number, hour: number, minute = 0) {
  const date = new Date(base)
  date.setDate(date.getDate() + days)
  date.setHours(hour, minute, 0, 0)
  return date
}

/** Days from `now` to the next `weekday` (0 is Sunday), from 1 to 7. */
export const ahead = (now: Date, weekday: number) => (weekday - now.getDay() + 7) % 7 || 7

/** Snooze options: later today (while the day lasts), this evening, tomorrow, this weekend (on weekdays), next week, next month. */
export function snoozeChoices(now = new Date()): Choice[] {
  const later = laterToday(now)
  return [
    ...(later ? [{ label: t('Later today'), at: later }] : []),
    ...(now.getHours() < 16 ? [{ label: t('This evening'), at: on(now, 0, 18) }] : []),
    { label: t('Tomorrow'), at: on(now, 1, MORNING) },
    ...(now.getDay() >= 1 && now.getDay() <= 4 ? [{ label: t('This weekend'), at: on(now, ahead(now, 6), MORNING) }] : []),
    { label: t('Next week'), at: on(now, ahead(now, 1), MORNING) },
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
    { label: t('Next week'), at: on(now, ahead(now, 1), MORNING) },
    { label: t('In 2 weeks'), at: on(now, 14, MORNING) },
  ])

/**
 * Parses a typed time: "in 2 hours", "3h", "tomorrow", "fri 3pm", "next week", "15:30", "3.11.", "3.11. 9:00",
 * "nov 3", "2026-11-03", and in German as well: "in 2 Stunden", "morgen 9 Uhr", "übermorgen", "Fr 15 Uhr",
 * "nächste Woche", "3. November". Returns null for unreadable input or a time already past.
 */
export function parse(input: string, now = new Date()): Date | null {
  return read(input, now)?.at ?? null
}

/**
 * Like `parse`, but also reports whether the input gave a time of day (`timed`) or a day alone (then `at` is that
 * day's morning). With `past`, days already begun or gone are accepted too (for an event or an overdue task): today,
 * a day with its year, or a weekday of the past week; an earlier date without a year still means next year, and a bare
 * time still means its next occurrence. With `afternoon`, an hour from 1 to 7 without am, pm or Uhr means the
 * afternoon, as in "call at 5".
 */
export function read(input: string, now = new Date(), { past = false, afternoon = false } = {}): { at: Date; timed: boolean } | null {
  const here = wordsHere()
  let text = ` ${input.toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ')} `

  const relative = text.match(here.relative)
  const unit = relative && here.units.find(([pattern]) => pattern.test(relative[2]))?.[1]
  if (relative && unit) {
    const count = here.one.test(relative[1]) ? 1 : Number(relative[1])
    // Whole days keep the time of day, including across daylight saving changes.
    const days = (count * unit) / DAY_MS
    return Number.isInteger(days) ? { at: on(now, days, now.getHours(), now.getMinutes()), timed: false } : { at: new Date(now.getTime() + count * unit), timed: true }
  }

  const got: { day: Date | null; hour: number | null; minute: number; wrong?: boolean; exact?: boolean } = { day: null, hour: null, minute: 0 }
  const take = (pattern: RegExp, use: (match: RegExpMatchArray) => void) => {
    const match = text.match(pattern)
    if (!match) return
    use(match)
    text = text.replace(match[0], ' ')
  }
  const date = (year: number, month: number, day: number, yearGiven: boolean) => {
    // Reject a day the month doesn't have (31.2.), which Date would roll over into the next month.
    const make = (y: number) => {
      const found = new Date(y, month, day, MORNING)
      return found.getMonth() === month && found.getDate() === day ? found : null
    }
    let found = make(year)
    if (!yearGiven) {
      // A date without a year that has already passed means next year, unless it falls in the past week (with `past`);
      // 29 February means the next leap year.
      found = null
      for (let y = year; y <= year + 8 && !found; y++) {
        const candidate = make(y)
        if (candidate && (y > year || on(candidate, past ? 8 : 1, 0) > now)) found = candidate
      }
    }
    if (!found) return void (got.wrong = true)
    got.day = found
  }
  const fullYear = (y?: string) => (!y ? now.getFullYear() : y.length === 2 ? 2000 + Number(y) : Number(y))

  // "in 2 days" or "in 3 Wochen" followed by a time: that many days ahead, at the time given.
  take(here.ahead, (m) => {
    const unit = here.units.find(([pattern]) => pattern.test(m[2]))![1]
    const count = here.one.test(m[1]) ? 1 : Number(m[1])
    got.day = on(now, (count * unit) / DAY_MS, MORNING)
  })
  take(/ (\d{4})-(\d{1,2})-(\d{1,2}) /, (m) => date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), true))
  take(/ (\d{1,2})\.(\d{1,2})(?:\.(\d{4}|\d{2})?)? /, (m) => date(fullYear(m[3]), Number(m[2]) - 1, Number(m[1]), Boolean(m[3])))
  take(/ (\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))? /, (m) => {
    const monthFirst = navigator.language === 'en-US' && Number(m[1]) <= 12
    date(fullYear(m[3]), Number(monthFirst ? m[1] : m[2]) - 1, Number(monthFirst ? m[2] : m[1]), Boolean(m[3]))
  })
  take(here.dayMonth, (m) => date(fullYear(m[3]), here.months.get(m[2])!, Number(m[1]), Boolean(m[3])))
  take(here.monthDay, (m) => date(fullYear(m[3]), here.months.get(m[1])!, Number(m[2]), Boolean(m[3])))
  take(here.today, () => (got.day = on(now, 0, MORNING)))
  if (here.dayAfterTomorrow) take(here.dayAfterTomorrow, () => (got.day = on(now, 2, MORNING)))
  take(here.tomorrow, () => (got.day = on(now, 1, MORNING)))
  take(here.nextWeek, () => (got.day = on(now, ahead(now, 1), MORNING)))
  take(here.weekend, () => (got.day = on(now, ahead(now, 6), MORNING)))
  take(here.nextMonth, () => (got.day = addMonths(on(now, 0, MORNING), 1)))
  take(here.weekday, (m) => (got.day = on(now, ahead(now, here.weekdays.get(m[1])!), MORNING)))
  take(here.hour, (m) => {
    const hour = Number(m[1])
    // 12 am is midnight and 12 pm noon; 13 pm is invalid. "15 Uhr", "19h" and "05:00" are 24-hour times; "2h" is a length.
    const twelve = !m[3] ? null : here.am?.test(m[3]) ? 0 : here.pm?.test(m[3]) ? 12 : null
    const later = afternoon && !m[3] && m[2] === undefined && !m[1].startsWith('0') && hour >= 1 && hour <= 7
    got.hour = later ? hour + 12 : twelve === null ? hour : hour > 12 ? 24 : (hour % 12) + twelve
    got.minute = Number(m[2] ?? 0)
    got.exact = Boolean(m[3]) || m[1].startsWith('0')
  })
  take(here.part, (m) => {
    // A 12-hour-clock hour given with an afternoon or evening word belongs to it: "evening at 8" is 20:00, "night at 11" is 23:00.
    const part = here.vocabulary.parts[m[1]]
    if (got.hour !== null && !got.exact && part >= 13 && got.hour >= (part >= 20 ? 6 : 1) && got.hour <= 11) got.hour += 12
    got.hour ??= part
    if (m[1] === here.vocabulary.tonight) got.day ??= on(now, 0, MORNING)
  })

  const { day, hour, minute, wrong } = got
  // Leftover text means the input was not a time.
  if (wrong || text.replace(here.filler, '').trim() || (!day && hour === null) || minute > 59 || (hour ?? 0) > 23) return null
  if (!day) {
    // A bare time means its next occurrence.
    const today = on(now, 0, hour!, minute)
    return { at: today > now ? today : on(now, 1, hour!, minute), timed: true }
  }
  const result = new Date(day)
  if (hour !== null) result.setHours(hour, minute, 0, 0)
  return result > now || past ? { at: result, timed: hour !== null } : null
}

// 12-hour clocks show 2:05 PM, 24-hour clocks 02:05, following the system setting.
const twelveHour = new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12
/** The time of day in the system's clock format. */
export const clock = (date: Date) => date.toLocaleTimeString(locale(), { hour: twelveHour ? 'numeric' : '2-digit', minute: '2-digit' })

/** A day written out, "3 November 2026": English as en-GB writes it, other languages as their own locale does. */
export const longDay = (iso: string) => new Date(iso).toLocaleDateString(language() === 'en' ? 'en-GB' : locale(), { day: 'numeric', month: 'long', year: 'numeric' })

/** A length of time as "5 h 40", or "45 min" under an hour. */
export const lengthText = (minutes: number) =>
  minutes < 60 ? t('{n} min', { n: minutes }) : minutes % 60 ? t('{h} h {m}', { h: Math.floor(minutes / 60), m: String(minutes % 60).padStart(2, '0') }) : t('{h} h', { h: minutes / 60 })

/** A day and its month: "3 Nov", "Nov 3". */
export const dayMonth = (date: Date) => date.toLocaleDateString(locale(), { day: 'numeric', month: 'short' })

/** A day with its month written short and its year: "3 Nov 2026". */
export const mediumDay = (date: Date) => date.toLocaleDateString(locale(), { dateStyle: 'medium' })

/** The time for today, day and month for this year, otherwise the short numeric date. */
export function shortDate(iso: string) {
  const date = new Date(iso)
  const now = new Date()
  if (date.toDateString() === now.toDateString()) return clock(date)
  if (date.getFullYear() === now.getFullYear()) return dayMonth(date)
  return date.toLocaleDateString(locale(), { day: 'numeric', month: 'numeric', year: '2-digit' })
}

/** A date and time as a message header shows it: "Oct 29, 2:31 PM", with the year only for other years. */
export function stamp(date: Date, now = new Date()) {
  const year = date.getFullYear() === now.getFullYear() ? undefined : 'numeric'
  return `${date.toLocaleDateString(locale(), { day: 'numeric', month: 'short', year })}, ${clock(date)}`
}

/**
 * A day relative to today: "Today", "Tomorrow", "Yesterday", "Friday" within the week, "Tue, Oct 20" otherwise, with the
 * year only for other years. `inSentence` uses lowercase "today" and "tomorrow" for use inside a sentence.
 */
export function dayText(date: Date, now = new Date(), { inSentence = false } = {}) {
  const days = daysBetween(now, date)
  const near = { 0: inSentence ? t('today') : t('Today'), 1: inSentence ? t('tomorrow') : t('Tomorrow'), [-1]: inSentence ? t('yesterday') : t('Yesterday') }[days]
  if (near) return near
  if (days > 1 && days < 7) return date.toLocaleDateString(locale(), { weekday: 'long' })
  const year = date.getFullYear() === now.getFullYear() ? undefined : 'numeric'
  return date.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', year })
}

/** `dayText` with the time: "Today, 15:00", "Friday, 08:00", "Tue, Oct 20, 08:00". */
export const describe = (date: Date, now = new Date(), { inSentence = false } = {}) => t('{day}, {time}', { day: dayText(date, now, { inSentence }), time: clock(date) })

/** `describe` inside a sentence: "snoozed until tomorrow, 08:00". */
export const timeInSentence = (date: Date) => describe(date, new Date(), { inSentence: true })

/** A new event parsed from a typed line: summary, location, start and end (null until a time is given), all-day flag, and RRULE repeat (see repeatIn) or null. */
export type EventLine = { summary: string; location: string; start: Date | null; end: Date | null; allDay: boolean; repeat: string | null }

/**
 * Parses an event line such as "Lunch with Anna tomorrow 12:30 for 1h at Café Rosa": the time is the longest run of
 * words that parses as a time (see `read`), the length follows " for" or is a range ("10–11:30"), and the location
 * follows a last " at" or "@". Without a time of day the event is all day; without a length it lasts an hour (or the
 * day). `start` is null until the line gives a time.
 */
export function parseEvent(input: string, now = new Date()): EventLine {
  const here = wordsHere()
  const typed = input.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  // "Every week" makes it repeat, but a lone leading "Daily" is part of the name ("Daily standup").
  const found = repeatIn(typed)
  const repeat = found.repeat && !(found.rest.length === typed.length - 1 && found.rest.join(' ') === typed.slice(1).join(' ') && !here.every.test(typed[0].toLowerCase())) ? found.repeat : null
  let text = ` ${(repeat ? found.rest : typed).join(' ')} `
  let length: number | null = null
  let until: string | null = null
  let allDay = false
  const lower = () => text.toLowerCase()
  const cut = (match: RegExpMatchArray, keep = ' ') => (text = text.slice(0, match.index!) + keep + text.slice(match.index! + match[0].length))

  const lasts = lower().match(here.length)
  if (lasts) {
    const count = here.half.test(lasts[1]) ? 0.5 : here.one.test(lasts[1]) ? 1 : Number(lasts[1].replace(',', '.'))
    length = count * here.units.find(([pattern]) => pattern.test(lasts[2]))![1]
    cut(lasts)
  }
  const wholeDay = lower().match(here.allDay)
  if (wholeDay) (allDay = true), cut(wholeDay)
  const range = lower().match(here.range)
  // A range needs two times, at least one with minutes, am, pm or Uhr; two bare numbers only count after "from" ("von 3 bis 5").
  if (range && (/[^\d\s]/.test(range[2] + range[3]) || range[1])) {
    until = range[3]
    cut(range, ` ${range[2]} `)
  }

  const words = text.trim().split(' ').filter(Boolean)
  const days = daysIn(words, now)
  const best = !days && timeIn(words, now, Boolean(until))
  let rest = words
  let start: Date | null = null
  let end: Date | null = null
  if (days) {
    ;({ rest, start, end } = days)
    allDay = true
  } else if (best) {
    rest = best.rest
    start = best.at
    allDay ||= !best.timed
    if (allDay) {
      start = startOfDay(start)
      end = addDays(start, Math.max(1, Math.round((length ?? DAY_MS) / DAY_MS)))
    } else {
      const ends = until && read(until, start, { past: true })
      end = ends ? new Date(start.getFullYear(), start.getMonth(), start.getDate(), ends.at.getHours(), ends.at.getMinutes()) : new Date(start.getTime() + (length ?? 60 * MINUTE))
      // An end without am, pm or Uhr is the first matching clock time after the start: 9–5 ends at 17:00.
      const later = new Date(end.getTime() + 12 * 60 * MINUTE)
      if (end <= start && /^\d{1,2}(:\d{2})?$/.test(until!.trim()) && end.getHours() < 12 && later > start && later.getDate() === start.getDate()) end = later
      // A range that ends before it starts runs past midnight.
      if (end <= start) end = new Date(end.getTime() + DAY_MS)
    }
  }
  const placeIndex = rest.findLastIndex((w, i) => i > 0 && (here.place.test(w.toLowerCase()) || w === '@' || (w.startsWith('@') && w.length > 1)))
  const place = placeIndex < 0 ? [] : rest[placeIndex].length > 1 && rest[placeIndex].startsWith('@') ? [rest[placeIndex].slice(1), ...rest.slice(placeIndex + 1)] : rest.slice(placeIndex + 1)
  const what = placeIndex < 0 ? rest : rest.slice(0, placeIndex)
  return { summary: what.join(' '), location: place.join(' '), start, end, allDay, repeat }
}

/**
 * Finds the longest run of `words` that parses as a time (see `read`) and returns it with the remaining words; a word
 * that joins the time to the rest, such as "at" in "lunch at 12", is removed with the time. Null when there is no time.
 */
function timeIn(words: string[], now: Date, range = false): { at: Date; timed: boolean; rest: string[] } | null {
  const here = wordsHere()
  let best: { from: number; to: number; at: Date; timed: boolean } | null = null
  for (let from = 0; from < words.length; from++) {
    for (let to = words.length; to > from; to--) {
      if (best && to - from <= best.to - best.from) break
      const run = words.slice(from, to)
      // A lone number is an hour only after "at" or inside a range; otherwise it is a count ("3 pizzas", "chapter 5").
      if (run.length === 1 && /^\d{1,2}$/.test(run[0]) && !range && !here.beforeHour.test(words[from - 1]?.toLowerCase() ?? '')) continue
      if (joinsAtEdge(run)) continue
      const found = read(run.join(' '), now, { past: true, afternoon: true })
      if (found) best = { from, to, ...found }
    }
  }
  if (!best) return null
  return { at: best.at, timed: best.timed, rest: [...words.slice(0, best.from - joinedBefore(words, best.from)), ...words.slice(best.to)] }
}

const joins = (word: string) => wordsHere().joins.test(word.toLowerCase())
/** Whether a run starts or ends on a joining word. */
const joinsAtEdge = (run: string[]) => joins(run[0]) || joins(run.at(-1)!)
/** 1 when the word before `from` joins a time to the rest, as "at" in "lunch at 12", which goes with the time. */
const joinedBefore = (words: string[], from: number) => (from > 0 && joins(words[from - 1]) ? 1 : 0)

/**
 * Finds a range of days, as "dec 30 - jan 2", "mon-wed" or "30.12.–2.1.", and returns it as an all-day event's start
 * and (exclusive) end with the remaining words; the last day is read from the first, so "fri to mon" ends on the Monday after.
 */
function daysIn(typed: string[], now: Date): { start: Date; end: Date; rest: string[] } | null {
  const pieces = typed.flatMap((word, source) => (read(word, now, { past: true }) ? [word] : word.split(new RegExp(`(${DASH})`, 'u')).filter(Boolean)).map((piece) => ({ piece, source })))
  const words = pieces.map(({ piece }) => piece)
  const day = (run: string[], from: Date, past: boolean) => {
    if (joinsAtEdge(run)) return null
    const found = read(run.join(' '), from, { past })
    return found && !found.timed ? found.at : null
  }
  const wholeFrom = (i: number) => pieces[i - 1]?.source !== pieces[i].source
  const wholeTo = (i: number) => pieces[i]?.source !== pieces[i - 1].source
  for (let through = 1; through < words.length - 1; through++) {
    if (!wordsHere().through.test(words[through].toLowerCase())) continue
    for (let from = 0; from < through; from++) {
      const first = wholeFrom(from) && day(words.slice(from, through), now, true)
      if (!first) continue
      for (let to = words.length; to > through + 1; to--) {
        const last = wholeTo(to) && day(words.slice(through + 1, to), first, false)
        if (!last) continue
        const start = new Date(first.getFullYear(), first.getMonth(), first.getDate())
        const end = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1)
        const before = pieces[from].source
        return { start, end, rest: [...typed.slice(0, before - joinedBefore(typed, before)), ...typed.slice(pieces[to - 1].source + 1)] }
      }
    }
  }
  return null
}

/**
 * A new task parsed from a typed line: title, due date (a day, or with `timed` a time on it), importance, and the
 * repeat as an RRULE with FREQ and INTERVAL, or null.
 */
export type TaskLine = { title: string; due: Date | null; timed: boolean; important: boolean; repeat: string | null }

/**
 * Finds a repeat in a typed line and returns it with the remaining words: "daily", "weekly", "every day", "every 2
 * weeks", or "every monday" (weekly; "monday" stays as the first due day); in German "täglich", "jede Woche",
 * "alle 2 Tage", "jeden Montag".
 */
function repeatIn(words: string[]): { repeat: string | null; rest: string[] } {
  const here = wordsHere()
  for (let i = 0; i < words.length; i++) {
    const word = words[i].toLowerCase()
    const alone = here.alone.test(word) && here.freqs.find(([p]) => p.test(word))
    if (alone) return { repeat: `FREQ=${alone[1]}`, rest: words.filter((_, j) => j !== i) }
    if (!here.every.test(word) || i + 1 >= words.length) continue
    const count = /^\d+$/.test(words[i + 1]) ? Number(words[i + 1]) : here.other.test(words[i + 1].toLowerCase()) ? 2 : 1
    const unitIndex = count > 1 || here.other.test(words[i + 1].toLowerCase()) ? i + 2 : i + 1
    const unit = words[unitIndex]?.toLowerCase() ?? ''
    const freq = here.freqs.find(([p]) => p.test(unit))?.[1]
    const rule = (f: string) => `FREQ=${f}${count > 1 ? `;INTERVAL=${count}` : ''}`
    if (freq) return { repeat: rule(freq), rest: [...words.slice(0, i), ...words.slice(unitIndex + 1)] }
    if (here.weekdays.has(unit)) return { repeat: rule('WEEKLY'), rest: [...words.slice(0, i), ...words.slice(unitIndex)] }
  }
  return { repeat: null, rest: words }
}

/**
 * Parses a task line such as "Send Anna the contract friday 10:00 !": the longest run of words that parses as a time
 * is the due date (a day alone or a time on it); a "!" on its own or before the first word marks it important; "every
 * week", "daily" or "every monday" makes it repeat (see repeatIn).
 */
export function parseTask(input: string, now = new Date()): TaskLine {
  let important = false
  const typed = input
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .flatMap((w, i) => {
      if (/^!+$/.test(w)) return (important = true), []
      if (i === 0 && w.startsWith('!')) return (important = true), [w.replace(/^!+/, '')]
      return [w]
    })
  const { repeat, rest: words } = repeatIn(typed)
  const found = timeIn(words, now)
  // A repeating task without a day starts today.
  if (!found) return { title: words.join(' '), due: repeat ? new Date(now.getFullYear(), now.getMonth(), now.getDate()) : null, timed: false, important, repeat }
  const due = found.timed ? found.at : new Date(found.at.getFullYear(), found.at.getMonth(), found.at.getDate())
  return { title: found.rest.join(' '), due, timed: found.timed, important, repeat }
}
