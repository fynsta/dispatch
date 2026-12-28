import { addDays, addMonths, ahead, DAY_MS, HOUR_MS, isDayOf, MINUTE_MS, nextWeek, on, startOfDay, weekendDay } from './dates.ts'
import { namesIn } from './dateNames.ts'
import type { Language } from './i18n.ts'
import { TIME_WORDS } from './vocabulary.ts'
import { anyOf } from './patterns.ts'
import { monthComesFirst } from './maildates.ts'

export type Conventions = { language: Language; morning: number; weekStart: number; monthFirst: boolean }

const DASH = '[-–—]'

const whole = (source: string) => new RegExp(`^(?:${source})$`, 'u')
const spaced = (source: string) => new RegExp(` (?:${source}) `, 'u')

const compiled = new Map<Language, ReturnType<typeof compile>>()
function wordsOf({ language: tongue }: Conventions) {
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
    weekday: new RegExp(` (?:(?:${words.beforeWeekday}) )?(${anyOf(weekdays.keys())})\\.? `, 'u'),
    hour: new RegExp(` (?:(?:${words.beforeHour}) )?(\\d{1,2})(?::(\\d{2}))? ?(${suffix})? `, 'u'),
    part: new RegExp(` (?:(?:${words.beforePart}) )?(${anyOf(Object.keys(words.parts))}) `, 'u'),
    filler: new RegExp(`(?<!\\p{L})(?:${words.filler})(?!\\p{L})`, 'gu'),
    length: new RegExp(` (?:${words.for}) (\\d+(?:[.,]\\d+)?|${words.half}|${words.one}) ?(${unit})\\.?(?= |$)`, 'u'),
    lengthOnNumber: new RegExp(`(?<! (?:${words.in})) (?:(\\d(?:[.,]\\d+)?)(${words.hour})|(\\d{1,3})(${words.minute}))(?= |$)`, 'u'),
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

export function parse(input: string, by: Conventions, now = new Date()): Date | null {
  return read(input, by, now)?.at ?? null
}

export function read(input: string, by: Conventions, now = new Date(), { past = false, afternoon = false } = {}): { at: Date; timed: boolean; around?: boolean; dated?: boolean } | null {
  const here = wordsOf(by)
  const { morning } = by
  let text = ` ${input.toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ')} `

  const relative = text.match(here.relative)
  const unit = relative && here.units.find(([pattern]) => pattern.test(relative[2]))?.[1]
  if (relative && unit) {
    const count = here.one.test(relative[1]) ? 1 : Number(relative[1])
    const days = (count * unit) / DAY_MS
    return Number.isInteger(days) ? { at: on(now, days, now.getHours(), now.getMinutes()), timed: false, dated: true } : { at: new Date(now.getTime() + count * unit), timed: true }
  }

  const got: { day: Date | null; hour: number | null; minute: number; wrong?: boolean; exact?: boolean; around?: boolean } = { day: null, hour: null, minute: 0 }
  const take = (pattern: RegExp, use: (match: RegExpMatchArray) => void) => {
    const match = text.match(pattern)
    if (!match) return
    use(match)
    text = text.replace(match[0], ' ')
  }
  const date = (year: number, month: number, day: number, yearGiven: boolean) => {
    const make = (y: number) => (isDayOf(y, month + 1, day) ? new Date(y, month, day, morning) : null)
    let found = make(year)
    if (!yearGiven) {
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

  take(here.ahead, (m) => {
    const unit = here.units.find(([pattern]) => pattern.test(m[2]))![1]
    const count = here.one.test(m[1]) ? 1 : Number(m[1])
    got.day = on(now, (count * unit) / DAY_MS, morning)
  })
  take(/ (\d{4})-(\d{1,2})-(\d{1,2}) /, (m) => date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), true))
  take(/ (\d{1,2})\.(\d{1,2})(?:\.(\d{4}|\d{2})?)? /, (m) => date(fullYear(m[3]), Number(m[2]) - 1, Number(m[1]), Boolean(m[3])))
  take(/ (\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))? /, (m) => {
    const monthFirst = monthComesFirst(Number(m[1]), Number(m[2]), by.language === 'en') ?? by.monthFirst
    date(fullYear(m[3]), Number(monthFirst ? m[1] : m[2]) - 1, Number(monthFirst ? m[2] : m[1]), Boolean(m[3]))
  })
  take(here.dayMonth, (m) => date(fullYear(m[3]), here.months.get(m[2])!, Number(m[1]), Boolean(m[3])))
  take(here.monthDay, (m) => date(fullYear(m[3]), here.months.get(m[1])!, Number(m[2]), Boolean(m[3])))
  take(here.today, () => (got.day = on(now, 0, morning)))
  if (here.dayAfterTomorrow) take(here.dayAfterTomorrow, () => (got.day = on(now, 2, morning)))
  take(here.tomorrow, () => (got.day = on(now, 1, morning)))
  take(here.nextWeek, () => (got.day = nextWeek(now, by.weekStart, morning)))
  take(here.weekend, () => (got.day = weekendDay(now, morning)))
  take(here.nextMonth, () => (got.day = addMonths(on(now, 0, morning), 1)))
  take(here.weekday, (m) => (got.day = on(now, ahead(now, here.weekdays.get(m[1])!), morning)))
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
    got.around = got.hour === null
    got.hour ??= part
    if (m[1] === here.vocabulary.tonight) got.day ??= on(now, 0, morning)
  })

  const { day, hour, minute, wrong, around = false } = got
  if (wrong || text.replace(here.filler, '').trim() || (!day && hour === null) || minute > 59 || (hour ?? 0) > 23) return null
  if (!day) {
    const today = on(now, 0, hour!, minute)
    return { at: today > now ? today : on(now, 1, hour!, minute), timed: true, around, dated: false }
  }
  const result = new Date(day)
  if (hour !== null) result.setHours(hour, minute, 0, 0)
  return result > now || past ? { at: result, timed: hour !== null, around, dated: true } : null
}

export type EventLine = { summary: string; location: string; start: Date | null; end: Date | null; allDay: boolean; repeat: string | null; length: number | null; around: boolean; dated: boolean }

export function parseEvent(input: string, by: Conventions, now = new Date()): EventLine {
  const here = wordsOf(by)
  const typed = input.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  const found = repeatIn(typed, by)
  const repeat = found.repeat && !(found.rest.length === typed.length - 1 && found.rest.join(' ') === typed.slice(1).join(' ') && !here.every.test(typed[0].toLowerCase())) ? found.repeat : null
  let text = ` ${(repeat ? found.rest : typed).join(' ')} `
  let length: number | null = null
  let until: string | null = null
  let allDay = false
  const lower = () => text.toLowerCase()
  const cut = (match: RegExpMatchArray, keep = ' ') => (text = text.slice(0, match.index!) + keep + text.slice(match.index! + match[0].length))

  const lasts = lower().match(here.length) ?? lower().match(here.lengthOnNumber)
  if (lasts) {
    const [amount, unit] = lasts.slice(1).filter(Boolean)
    const count = here.half.test(amount) ? 0.5 : here.one.test(amount) ? 1 : Number(amount.replace(',', '.'))
    length = count * here.units.find(([pattern]) => pattern.test(unit))![1]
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
  const days = daysIn(words, by, now)
  const best = !days && timeIn(words, by, now, Boolean(until))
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
      const ends = until && read(until, by, start, { past: true })
      end = ends ? on(start, 0, ends.at.getHours(), ends.at.getMinutes()) : new Date(start.getTime() + (length ?? HOUR_MS))
      const later = new Date(end.getTime() + 12 * HOUR_MS)
      if (end <= start && /^\d{1,2}(:\d{2})?$/.test(until!.trim()) && end.getHours() < 12 && later > start && later.getDate() === start.getDate()) end = later
      if (end <= start) end = new Date(end.getTime() + DAY_MS)
    }
  }
  const placeIndex = rest.findLastIndex((w, i) => i > 0 && (here.place.test(w.toLowerCase()) || w === '@' || (w.startsWith('@') && w.length > 1)))
  const place = placeIndex < 0 ? [] : rest[placeIndex].length > 1 && rest[placeIndex].startsWith('@') ? [rest[placeIndex].slice(1), ...rest.slice(placeIndex + 1)] : rest.slice(placeIndex + 1)
  const what = placeIndex < 0 ? rest : rest.slice(0, placeIndex)
  return { summary: what.join(' '), location: place.join(' '), start, end, allDay, repeat, length, around: Boolean(best && best.around && !allDay), dated: Boolean(days || (best && best.dated)) }
}

function timeIn(words: string[], by: Conventions, now: Date, range = false): { at: Date; timed: boolean; around?: boolean; dated?: boolean; rest: string[] } | null {
  const here = wordsOf(by)
  let best: { from: number; to: number; at: Date; timed: boolean; around?: boolean; dated?: boolean } | null = null
  for (let from = 0; from < words.length; from++) {
    for (let to = words.length; to > from; to--) {
      if (best && to - from <= best.to - best.from) break
      const run = words.slice(from, to)
      if (run.length === 1 && /^\d{1,2}$/.test(run[0]) && !range && !here.beforeHour.test(words[from - 1]?.toLowerCase() ?? '')) continue
      if (joinsAtEdge(run, by)) continue
      const found = read(run.join(' '), by, now, { past: true, afternoon: true })
      if (found) best = { from, to, ...found }
    }
  }
  if (!best) return null
  return { at: best.at, timed: best.timed, around: best.around, dated: best.dated, rest: [...words.slice(0, best.from - joinedBefore(words, best.from, by)), ...words.slice(best.to)] }
}

const joins = (word: string, by: Conventions) => wordsOf(by).joins.test(word.toLowerCase())
const joinsAtEdge = (run: string[], by: Conventions) => joins(run[0], by) || joins(run.at(-1)!, by)
const joinedBefore = (words: string[], from: number, by: Conventions) => (from > 0 && joins(words[from - 1], by) ? 1 : 0)

function daysIn(typed: string[], by: Conventions, now: Date): { start: Date; end: Date; rest: string[] } | null {
  const pieces = typed.flatMap((word, source) => (read(word, by, now, { past: true }) ? [word] : word.split(new RegExp(`(${DASH})`, 'u')).filter(Boolean)).map((piece) => ({ piece, source })))
  const words = pieces.map(({ piece }) => piece)
  const day = (run: string[], from: Date, past: boolean) => {
    if (joinsAtEdge(run, by)) return null
    const found = read(run.join(' '), by, from, { past })
    return found && !found.timed ? found.at : null
  }
  const wholeFrom = (i: number) => pieces[i - 1]?.source !== pieces[i].source
  const wholeTo = (i: number) => pieces[i]?.source !== pieces[i - 1].source
  for (let through = 1; through < words.length - 1; through++) {
    if (!wordsOf(by).through.test(words[through].toLowerCase())) continue
    for (let from = 0; from < through; from++) {
      const first = wholeFrom(from) && day(words.slice(from, through), now, true)
      if (!first) continue
      for (let to = words.length; to > through + 1; to--) {
        const last = wholeTo(to) && day(words.slice(through + 1, to), first, false)
        if (!last) continue
        const before = pieces[from].source
        return { start: startOfDay(first), end: addDays(last, 1), rest: [...typed.slice(0, before - joinedBefore(typed, before, by)), ...typed.slice(pieces[to - 1].source + 1)] }
      }
    }
  }
  return null
}

export type TaskLine = { title: string; due: Date | null; timed: boolean; important: boolean; repeat: string | null }

function repeatIn(words: string[], by: Conventions): { repeat: string | null; rest: string[] } {
  const here = wordsOf(by)
  for (let i = 0; i < words.length; i++) {
    const word = words[i].toLowerCase()
    const alone = here.alone.test(word) && here.freqs.find(([p]) => p.test(word))
    if (alone) return { repeat: `FREQ=${alone[1]}`, rest: words.filter((_, j) => j !== i) }
    if (!here.every.test(word)) continue
    const found = everyFrom(words, i + 1, by)
    if (found) return { repeat: found.repeat, rest: [...words.slice(0, i), ...words.slice(found.end)] }
  }
  return { repeat: null, rest: words }
}

function everyFrom(words: string[], at: number, by: Conventions): { repeat: string; end: number } | null {
  const here = wordsOf(by)
  const next = words[at]?.toLowerCase() ?? ''
  const counted = /^\d+$/.test(next)
  const count = counted ? Number(next) : here.other.test(next) ? 2 : 1
  const unitAt = counted || here.other.test(next) ? at + 1 : at
  const unit = words[unitAt]?.toLowerCase() ?? ''
  const rule = (freq: string) => `FREQ=${freq}${count > 1 ? `;INTERVAL=${count}` : ''}`
  const freq = here.freqs.find(([p]) => p.test(unit))?.[1]
  if (freq) return { repeat: rule(freq), end: unitAt + 1 }
  if (here.weekdays.has(unit)) return { repeat: rule('WEEKLY'), end: unitAt }
  return null
}

export function repeatOf(typed: string, by: Conventions) {
  const words = typed.trim().split(/\s+/).filter(Boolean)
  return repeatIn(words, by).repeat ?? everyFrom(words, 0, by)?.repeat ?? null
}

export function parseTask(input: string, by: Conventions, now = new Date()): TaskLine {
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
  const { repeat, rest: words } = repeatIn(typed, by)
  const found = timeIn(words, by, now)
  if (!found) return { title: words.join(' '), due: repeat ? startOfDay(now) : null, timed: false, important, repeat }
  return { title: found.rest.join(' '), due: found.timed ? found.at : startOfDay(found.at), timed: found.timed, important, repeat }
}
