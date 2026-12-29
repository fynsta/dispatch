import { language } from './i18n'
import { ahead, nextWeek, weekendDay } from './times'
import { morning } from './morning'
import { byDayOf, WEEKDAYS, withEnd, WORKDAYS } from '../../server/calendar/rrule.ts'
import { addDays, addMonths, DAY_MS, dayKey, HOUR_MS, isDayOf, MINUTE_MS, namesIn, on, sameDay, startOfDay } from '../../server/text/dates.ts'
import type { Language } from '../../server/text/i18n.ts'
import { TIME_WORDS } from '../../server/text/vocabulary.ts'
import { anyOf } from '../../server/text/patterns.ts'
import { monthComesFirst } from '../../server/text/maildates.ts'

const DASH = '[-–—]'
const MOST_WORDS_IN_A_TIME = 10

const whole = (source: string) => new RegExp(`^(?:${source})$`, 'u')
const spaced = (source: string) => new RegExp(` (?:${source}) `, 'u')

type WrittenDate = { year?: number; month: number; day: number; named?: boolean; certain?: boolean }

const fullYear = (y?: string) => (!y ? undefined : y.length === 2 ? 2000 + Number(y) : Number(y))

const compiled = new Map<Language, ReturnType<typeof compile>>()
function wordsHere() {
  const tongue = language()
  if (!compiled.has(tongue)) compiled.set(tongue, compile(tongue))
  return compiled.get(tongue)!
}

function compile(tongue: Language) {
  const words = TIME_WORDS[tongue]
  const weekdays = namesIn(tongue, 'weekday')
  const months = namesIn(tongue, 'month')
  const month = anyOf(months.keys())
  const unit = [words.minute, words.hour, words.day, words.week].join('|')
  const suffix = [words.am, words.pm, words.oclock, '(?<=\\d\\d ?)h'].filter(Boolean).join('|')
  const clock = `\\d{1,2}(?::\\d{2})? ?(?:${suffix})?`
  return {
    vocabulary: words,
    weekdays,
    months,
    units: [
      [whole(words.minute), MINUTE_MS],
      [whole(words.hour), HOUR_MS],
      [whole(words.day), DAY_MS],
      [whole(words.week), 7 * DAY_MS],
    ] as [RegExp, number][],
    one: whole(words.one),
    half: whole(words.half),
    am: words.am ? whole(words.am) : null,
    pm: words.pm ? whole(words.pm) : null,
    relative: new RegExp(`^ (?:${words.in} )?(\\d+(?:\\.\\d+)?|(?:${words.one})(?= )) ?(\\p{L}+) $`, 'u'),
    ahead: new RegExp(` (?:${words.in} )?(\\d+|(?:${words.one})(?= )) ?(${words.day}|${words.week}) `, 'u'),
    dates: [
      [/ (\d{4})-(\d{1,2})-(\d{1,2}) /, (m) => ({ year: Number(m[1]), month: Number(m[2]), day: Number(m[3]), certain: true })],
      [/ (\d{1,2})\.(\d{1,2})(?:\.( 20\d{2}(?= \d{1,2}:\d{2} )|\d{4}|\d{2})?)? /, (m) => ({ year: fullYear(m[3]), month: Number(m[2]), day: Number(m[1]), certain: /(?:\.|\d{4}) $/.test(m[0]) })],
      [
        / (\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))? /,
        (m) => {
          const monthFirst = monthComesFirst(Number(m[1]), Number(m[2]), tongue === 'en') ?? navigator.language === 'en-US'
          return { year: fullYear(m[3]), month: Number(monthFirst ? m[1] : m[2]), day: Number(monthFirst ? m[2] : m[1]), certain: m[3]?.length === 4 }
        },
      ],
      [new RegExp(` (\\d{1,2})(?:${words.ordinal})? (${month})\\.?(?: (\\d{4}))? `, 'u'), (m) => ({ year: fullYear(m[3]), month: months.get(m[2])! + 1, day: Number(m[1]), named: true })],
      [new RegExp(` (${month})\\.? (\\d{1,2})(?:${words.ordinal})?(?: (\\d{4}))? `, 'u'), (m) => ({ year: fullYear(m[3]), month: months.get(m[1])! + 1, day: Number(m[2]), named: true })],
    ] as [RegExp, (match: RegExpMatchArray) => WrittenDate][],
    namedDays: ([[words.today, 0], [words.dayAfterTomorrow, 2], [words.tomorrow, 1], [words.yesterday, -1], [words.dayBeforeYesterday, -2]] as const).flatMap(([name, days]) => (name ? [[spaced(name), days] as const] : [])),
    nextWeek: spaced(words.nextWeek),
    weekend: spaced(words.weekend),
    nextMonth: spaced(words.nextMonth),
    weekday: new RegExp(` (?:(?:${words.beforeWeekday}) )?(${anyOf(weekdays.keys())})\\.? `, 'u'),
    hour: new RegExp(` (?:(?:${words.beforeHour}) )?(\\d{1,2})(?::(\\d{2}))? ?(${suffix})? `, 'u'),
    part: new RegExp(` (?:(?:${words.beforePart}) )?(${anyOf(Object.keys(words.parts))}) `, 'u'),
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
    and: new Intl.ListFormat(tongue).formatToParts(['a', 'b']).find(({ type }) => type === 'literal')!.value.trim(),
    workday: whole(words.workday),
    alone: whole([words.daily, words.weekly, words.monthly, words.yearly].join('|')),
    freqs: [
      [whole(`${words.day}|${words.daily}`), 'DAILY'],
      [whole(`${words.week}|${words.weekly}`), 'WEEKLY'],
      [whole(`${words.month}|${words.monthly}`), 'MONTHLY'],
      [whole(`${words.year}|${words.yearly}`), 'YEARLY'],
    ] as [RegExp, string][],
  }
}

export function parse(input: string, now = new Date()): Date | null {
  return read(input, now)?.at ?? null
}

export function read(input: string, now = new Date(), { past = false, afternoon = false } = {}): { at: Date; timed: boolean; dated: boolean } | null {
  const here = wordsHere()
  let text = ` ${input.toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ')} `

  const relative = text.match(here.relative)
  const unit = relative && here.units.find(([pattern]) => pattern.test(relative[2]))?.[1]
  if (relative && unit) {
    const count = here.one.test(relative[1]) ? 1 : Number(relative[1])
    const days = (count * unit) / DAY_MS
    return Number.isInteger(days) ? { at: on(now, days, now.getHours(), now.getMinutes()), timed: false, dated: false } : { at: new Date(now.getTime() + count * unit), timed: true, dated: false }
  }

  const got: { day: Date | null; severalDays?: boolean; hour: number | null; minute: number; wrong?: boolean; exact?: boolean } = { day: null, hour: null, minute: 0 }
  const takeDay = (day: Date) => {
    if (got.day && !sameDay(got.day, day)) got.wrong = true
    got.day = day
  }
  const take = (pattern: RegExp, use: (match: RegExpMatchArray) => void) => {
    const match = text.match(pattern)
    if (!match) return
    use(match)
    text = text.replace(match[0], ' ')
  }
  const date = ({ year, month, day }: WrittenDate) => {
    const make = (y: number) => (isDayOf(y, month, day) ? new Date(y, month - 1, day, morning()) : null)
    let found = year === undefined ? null : make(year)
    if (year === undefined) {
      const thisYear = now.getFullYear()
      for (let y = thisYear; y <= thisYear + 8 && !found; y++) {
        const candidate = make(y)
        if (candidate && (y > thisYear || on(candidate, past ? 8 : 1, 0) > now)) found = candidate
      }
    }
    if (!found) return void (got.wrong = true)
    takeDay(found)
  }

  take(here.ahead, (m) => {
    const unit = here.units.find(([pattern]) => pattern.test(m[2]))![1]
    const count = here.one.test(m[1]) ? 1 : Number(m[1])
    takeDay(on(now, (count * unit) / DAY_MS, morning()))
  })
  for (const [pattern, written] of here.dates) take(pattern, (m) => date(written(m)))
  for (const [name, days] of here.namedDays) take(name, () => takeDay(on(now, days, morning())))
  take(here.nextWeek, () => (takeDay(nextWeek(now)), (got.severalDays = true)))
  take(here.weekend, () => (takeDay(weekendDay(now)), (got.severalDays = true)))
  take(here.nextMonth, () => takeDay(addMonths(on(now, 0, morning()), 1)))
  take(here.weekday, (m) => {
    const weekday = here.weekdays.get(m[1])!
    if (got.day && got.severalDays) got.day = on(got.day, (weekday - got.day.getDay() + 7) % 7, morning())
    else if (got.day?.getDay() !== weekday) takeDay(on(now, ahead(now, weekday), morning()))
  })
  take(here.hour, (m) => {
    const hour = Number(m[1])
    const twelve = !m[3] ? null : here.am?.test(m[3]) ? 0 : here.pm?.test(m[3]) ? 12 : null
    const later = afternoon && !m[3] && m[2] === undefined && !m[1].startsWith('0') && hour >= 1 && hour <= 7
    got.hour = later ? hour + 12 : twelve === null ? hour : hour > 12 ? 24 : (hour % 12) + twelve
    got.minute = Number(m[2] ?? 0)
    got.exact = Boolean(m[3]) || m[1].startsWith('0')
  })
  take(here.part, (m) => {
    const part = here.vocabulary.parts[m[1]]
    if (got.hour !== null && !got.exact && part >= 13 && got.hour >= (part >= 20 ? 6 : 1) && got.hour <= 11) got.hour += 12
    got.hour ??= part
    if (m[1] === here.vocabulary.tonight) got.day ??= on(now, 0, morning())
  })

  const { day, hour, minute, wrong } = got
  if (wrong || text.replace(here.filler, '').trim() || (!day && hour === null) || minute > 59 || (hour ?? 0) > 23) return null
  if (!day) {
    const today = on(now, 0, hour!, minute)
    return { at: today > now ? today : on(now, 1, hour!, minute), timed: true, dated: false }
  }
  const result = new Date(day)
  if (hour !== null) result.setHours(hour, minute, 0, 0)
  return result > now || past ? { at: result, timed: hour !== null, dated: true } : null
}

const isMissing = ({ year, month, day, certain }: WrittenDate) => !isDayOf(year ?? null, month, day) && month >= 1 && month <= 12 && day >= 1 && (certain || day <= 31)

function missingDays(words: string[]) {
  const missing: WrittenDate[] = []
  const pieces = words.flatMap((word) => (/^\d{4}-/.test(word) ? [word] : word.split(new RegExp(DASH, 'u'))))
  let rest = ` ${pieces.join(' ').toLowerCase().replace(/[,\s]+/g, ' ').trim()} `
  while (rest.trim()) {
    let length = rest.indexOf(' ', 1)
    for (const [pattern, written] of wordsHere().dates) {
      const match = rest.match(pattern)
      if (match?.index !== 0) continue
      const date = written(match)
      if (isMissing(date)) missing.push(date)
      length = match[0].length - 1
      break
    }
    rest = rest.slice(length)
  }
  return missing
}

function namesMissingDay(words: string[], now: Date) {
  const missing = missingDays(words)
  if (!missing.length) return false
  if (missing.some((date) => date.named)) return true
  const other = longestTimeIn(words, now, { range: false, without: (word) => missingDays([word]).length > 0 })
  return !other || (other.timed && !other.dated)
}

export type EventLine = { summary: string; location: string; start: Date | null; end: Date | null; allDay: boolean; repeat: string | null }

export function parseEvent(input: string, now = new Date()): EventLine {
  const here = wordsHere()
  const typed = input.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  if (namesMissingDay(typed, now)) return { summary: typed.join(' '), location: '', start: null, end: null, allDay: false, repeat: null }
  const { repeat, rest: once } = repeatIn(typed, now, { aloneFrom: 1 })
  let text = ` ${once.join(' ')} `
  let length: number | null = null
  let until: string | null = null
  let allDay = false
  const lower = () => text.toLowerCase()
  const cut = (match: RegExpMatchArray, keep = ' ') => (text = text.slice(0, match.index!) + keep + text.slice(match.index! + match[0].length))

  const lasts = lower().match(here.length)
  if (lasts) {
    const count = here.half.test(lasts[1]) ? 0.5 : here.one.test(lasts[1]) ? 1 : Number(lasts[1].replace(',', '.'))
    length = count * here.units.find(([pattern]) => pattern.test(lasts[2]))![1] || null
    cut(lasts)
  }
  const wholeDay = lower().match(here.allDay)
  if (wholeDay) (allDay = true), cut(wholeDay)
  const range = lower().match(here.range)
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
      end = (until && endOfRange(until, start)) || new Date(start.getTime() + (length ?? HOUR_MS))
    }
  }
  const placeIndex = rest.findLastIndex((w, i) => i > 0 && (here.place.test(w.toLowerCase()) || w === '@' || (w.startsWith('@') && w.length > 1)))
  const place = placeIndex < 0 ? [] : rest[placeIndex].length > 1 && rest[placeIndex].startsWith('@') ? [rest[placeIndex].slice(1), ...rest.slice(placeIndex + 1)] : rest.slice(placeIndex + 1)
  const what = placeIndex < 0 ? rest : rest.slice(0, placeIndex)
  return { summary: what.join(' '), location: place.join(' '), start, end, allDay, repeat: repeat && ruleFrom(repeat, start ?? now) }
}

function endOfRange(until: string, start: Date) {
  const ends = read(until, start, { past: true })
  if (!ends) return null
  const end = on(start, 0, ends.at.getHours(), ends.at.getMinutes())
  if (end > start) return end
  const later = new Date(end.getTime() + 12 * HOUR_MS)
  const mayBeAfternoon = /^\d{1,2}(:\d{2})?$/.test(until.trim()) && end.getHours() < 12
  return mayBeAfternoon && later > start && sameDay(later, start) ? later : new Date(end.getTime() + DAY_MS)
}

type TimeRun = NonNullable<ReturnType<typeof read>> & { from: number; to: number }

function longestTimeIn(words: string[], now: Date, { range, without }: { range: boolean; without?: (word: string) => boolean }): TimeRun | null {
  const here = wordsHere()
  let best: TimeRun | null = null
  for (let from = 0; from < words.length; from++) {
    for (let to = Math.min(words.length, from + MOST_WORDS_IN_A_TIME); to > from; to--) {
      if (best && to - from <= best.to - best.from) break
      const run = words.slice(from, to)
      if (run.length === 1 && /^\d{1,2}$/.test(run[0]) && !range && !here.beforeHour.test(words[from - 1]?.toLowerCase() ?? '')) continue
      if (joinsAtEdge(run) || (without && run.some(without))) continue
      const found = read(run.join(' '), now, { past: true, afternoon: true })
      if (found) best = { from, to, ...found }
    }
  }
  return best
}

const mayBeDecimal = (word: string) => /^\d{1,2}\.\d{1,2}$/.test(word)

function timeIn(words: string[], now: Date, range = false): { at: Date; timed: boolean; dated: boolean; rest: string[] } | null {
  const sure = longestTimeIn(words, now, { range, without: mayBeDecimal })
  const best = sure?.dated || !words.some(mayBeDecimal) ? sure : longestTimeIn(words, now, { range })
  if (!best) return null
  return { at: best.at, timed: best.timed, dated: best.dated, rest: [...words.slice(0, best.from - joinedBefore(words, best.from)), ...words.slice(best.to)] }
}

const joins = (word: string) => wordsHere().joins.test(word.toLowerCase())
const joinsAtEdge = (run: string[]) => joins(run[0]) || joins(run.at(-1)!)
const joinedBefore = (words: string[], from: number) => (from > 0 && joins(words[from - 1]) ? 1 : 0)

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
    for (let from = Math.max(0, through - MOST_WORDS_IN_A_TIME); from < through; from++) {
      const first = wholeFrom(from) && day(words.slice(from, through), now, true)
      if (!first) continue
      for (let to = Math.min(words.length, through + 1 + MOST_WORDS_IN_A_TIME); to > through + 1; to--) {
        const last = wholeTo(to) && day(words.slice(through + 1, to), first, false)
        if (!last) continue
        const before = pieces[from].source
        return { start: startOfDay(first), end: addDays(last, 1), rest: [...typed.slice(0, before - joinedBefore(typed, before)), ...typed.slice(pieces[to - 1].source + 1)] }
      }
    }
  }
  return null
}

export type TaskLine = { title: string; due: Date | null; timed: boolean; important: boolean; repeat: string | null }

type Repeat = { rule: string; days: number[]; until?: Date }

const frequencyOf = (word: string) => wordsHere().freqs.find(([pattern]) => pattern.test(word))?.[1]

function repeatIn(words: string[], now: Date, { aloneFrom = 0 } = {}): { repeat: Repeat | null; rest: string[] } {
  const here = wordsHere()
  for (let i = 0; i < words.length; i++) {
    const found = here.every.test(words[i].toLowerCase()) && everyFrom(words, i + 1)
    if (!found) continue
    const { until, rest } = lastDayIn(words.slice(found.end), now)
    const before = words.slice(0, i)
    const day = timeIn([...before, ...rest], now)?.dated ? [] : firstDayOf(found.days, words.slice(i, found.end), now)
    return { repeat: { ...found, until }, rest: [...before, ...day, ...rest] }
  }
  const alone = words.findIndex((word, i) => i >= aloneFrom && here.alone.test(word.toLowerCase()))
  if (alone < 0) return { repeat: null, rest: words }
  const { until, rest } = lastDayIn(words.slice(alone + 1), now)
  return { repeat: { rule: `FREQ=${frequencyOf(words[alone].toLowerCase())}`, days: [], until }, rest: [...words.slice(0, alone), ...rest] }
}

const unpointed = (word = '') => word.toLowerCase().replace(/[.,]$/, '')

function everyFrom(words: string[], at: number): Repeat & { end: number } | null {
  const here = wordsHere()
  const next = words[at]?.toLowerCase() ?? ''
  const counted = /^\d+$/.test(next)
  const count = counted ? Number(next) : here.other.test(next) ? 2 : 1
  const unitAt = counted || here.other.test(next) ? at + 1 : at
  const unit = unpointed(words[unitAt])
  const rule = (freq: string) => `FREQ=${freq}${count > 1 ? `;INTERVAL=${count}` : ''}`
  const freq = frequencyOf(unit)
  if (freq) return { rule: rule(freq), days: [], end: unitAt + 1 }
  if (here.workday.test(unit)) return { rule: rule('WEEKLY'), days: byDayOf(WORKDAYS).map((d) => d.weekday), end: unitAt + 1 }
  const { days, end } = weekdaysFrom(words, unitAt)
  return days.length ? { rule: rule('WEEKLY'), days, end } : null
}

function weekdaysFrom(words: string[], at: number): { days: number[]; end: number } {
  const here = wordsHere()
  const day = here.weekdays.get(unpointed(words[at]))
  if (day === undefined) return { days: [], end: at }
  const joined = words[at + 1]?.toLowerCase() === here.and ? at + 2 : words[at].endsWith(',') ? at + 1 : null
  const more = joined === null ? null : weekdaysFrom(words, joined)
  return more?.days.length ? { days: [...new Set([day, ...more.days])], end: more.end } : { days: [day], end: at + 1 }
}

function firstDayOf(days: number[], typed: string[], now: Date): string[] {
  if (!days.length) return []
  const { weekdays } = wordsHere()
  const [first] = days.toSorted((a, b) => ahead(now, a) - ahead(now, b))
  const name = typed.find((word) => weekdays.get(unpointed(word)) === first) ?? [...weekdays].find(([, day]) => day === first)![0]
  return [name]
}

function lastDayIn(words: string[], now: Date): { until?: Date; rest: string[] } {
  const here = wordsHere()
  for (let i = 0; i < words.length; i++) {
    if (!joins(words[i]) || !here.through.test(words[i].toLowerCase())) continue
    for (let to = Math.min(words.length, i + 1 + MOST_WORDS_IN_A_TIME); to > i + 1; to--) {
      const run = words.slice(i + 1, to)
      const found = joinsAtEdge(run) ? null : read(run.join(' '), now, { past: true })
      if (found && !found.timed) return { until: startOfDay(found.at), rest: [...words.slice(0, i), ...words.slice(to)] }
    }
  }
  return { rest: words }
}

const mondayFirst = (day: number) => (day + 6) % 7

function ruleFor({ rule, days }: Repeat, start: Date) {
  if (days.every((day) => day === start.getDay())) return rule
  return `${rule};BYDAY=${days.toSorted((a, b) => mondayFirst(a) - mondayFirst(b)).map((day) => WEEKDAYS[day]).join()}`
}

function ruleFrom(repeat: Repeat, start: Date) {
  const { until } = repeat
  if (until && until < startOfDay(start)) return null
  return withEnd(ruleFor(repeat, start), until ? { until: dayKey(until) } : null)
}

export function repeatOf(typed: string, start: Date) {
  const words = typed.trim().split(/\s+/).filter(Boolean)
  const repeat = repeatIn(words, start).repeat ?? everyFrom(words, 0)
  return repeat && ruleFor(repeat, start)
}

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
  if (namesMissingDay(typed, now)) return { title: typed.join(' '), due: null, timed: false, important, repeat: null }
  const { repeat, rest: words } = repeatIn(typed, now)
  const found = timeIn(words, now) ?? { at: repeat && now, timed: false, rest: words }
  const due = found.at && !found.timed ? startOfDay(found.at) : found.at
  return { title: found.rest.join(' '), due, timed: found.timed, important, repeat: repeat && ruleFrom(repeat, due ?? now) }
}
