import { duration, first, text, time, wallTime, type Wall } from './ical.ts'
import { DAY_MS, day, daysIn, msOf, roundedToDays } from '../text/dates.ts'
import type { Component } from '../text/contentlines.ts'
import { byDayOf, FREQUENCIES, ruleOfParts, ruleParts, weekdayPosition, WEEKDAYS } from './rrule.ts'
import { ianaZone } from './iana.ts'
import { clockMs, instantOf } from '../text/zones.ts'

const UNSUPPORTED = ['BYWEEKNO', 'BYYEARDAY', 'BYHOUR', 'BYMINUTE', 'BYSECOND']
const MAX_PERIODS = 100_000
const ENDLESS_AFTER = 100 * 366 * DAY_MS

export type Rule = ReturnType<typeof parseRule>
type Timed ={ key: string; start: string; end: string; allDay: boolean; startMs: number; endMs: number }

const mod = (n: number, m: number) => ((n % m) + m) % m
const startOfDay = (wall: number) => wall - mod(wall, DAY_MS)
const weekday = (wall: number) => new Date(wall).getUTCDay()
const numbers = (value: string | undefined) => (value ? value.split(',').map(Number).filter((n) => Number.isInteger(n) && n !== 0) : [])

export function parseRule(value: string | null | undefined) {
  const parts = ruleParts(value)
  return {
    freq: parts.FREQ,
    interval: Math.max(1, +parts.INTERVAL || 1),
    count: parts.COUNT ? +parts.COUNT : null,
    until: parts.UNTIL ?? null,
    byDay: byDayOf(parts.BYDAY),
    byMonthDay: numbers(parts.BYMONTHDAY),
    byMonth: numbers(parts.BYMONTH).map((m) => m - 1),
    bySetPos: numbers(parts.BYSETPOS),
    wkst: Math.max(0, WEEKDAYS.indexOf(parts.WKST ?? 'MO')),
    supported: FREQUENCIES.includes(parts.FREQ) && !UNSUPPORTED.some((p) => p in parts),
  }
}

function monthDays(year: number, month: number, rule: Rule, fallback: number) {
  const length = daysIn(year, month)
  const date = (d: number) => Date.UTC(year, month, d)
  const byMonthDay = rule.byMonthDay.map((d) => (d < 0 ? length + 1 + d : d)).filter((d) => d >= 1 && d <= length)
  const byDay = rule.byDay.flatMap(({ nth, weekday: wd }) => {
    const all = Array.from({ length }, (_, i) => i + 1).filter((d) => weekday(date(d)) === wd)
    if (!nth) return all
    const picked = nth > 0 ? all[nth - 1] : all[all.length + nth]
    return picked ? [picked] : []
  })
  let days
  if (rule.byMonthDay.length && rule.byDay.length) days = byMonthDay.filter((d) => byDay.includes(d))
  else if (rule.byMonthDay.length) days = byMonthDay
  else if (rule.byDay.length) days = byDay
  else days = fallback <= length ? [fallback] : []
  return days.map(date)
}

function yearDays(year: number, rule: Rule) {
  const all: number[] = []
  for (let d = Date.UTC(year, 0, 1); d < Date.UTC(year + 1, 0, 1); d += DAY_MS) all.push(d)
  return rule.byDay.flatMap(({ nth, weekday: wd }) => {
    const matching = all.filter((d) => weekday(d) === wd)
    if (!nth) return matching
    const picked = nth > 0 ? matching[nth - 1] : matching[matching.length + nth]
    return picked != null ? [picked] : []
  })
}

function period(rule: Rule, start: number, k: number) {
  const startDate = new Date(start)
  const [y, m, d] = [startDate.getUTCFullYear(), startDate.getUTCMonth(), startDate.getUTCDate()]
  const inMonths = (days: number[]) => (rule.byMonth.length ? days.filter((w) => rule.byMonth.includes(new Date(w).getUTCMonth())) : days)
  if (rule.freq === 'DAILY') {
    const at = startOfDay(start) + k * rule.interval * DAY_MS
    const date = new Date(at)
    const length = daysIn(date.getUTCFullYear(), date.getUTCMonth())
    const keep =
      (!rule.byMonthDay.length || rule.byMonthDay.some((n) => (n < 0 ? length + 1 + n : n) === date.getUTCDate())) &&
      (!rule.byDay.length || rule.byDay.some((b) => b.weekday === date.getUTCDay()))
    return { begins: at, days: keep ? inMonths([at]) : [] }
  }
  if (rule.freq === 'WEEKLY') {
    const begins = startOfDay(start) - mod(weekday(start) - rule.wkst, 7) * DAY_MS + k * rule.interval * 7 * DAY_MS
    const wanted = rule.byDay.length ? rule.byDay.map((b) => b.weekday) : [weekday(start)]
    return { begins, days: inMonths(Array.from({ length: 7 }, (_, i) => begins + i * DAY_MS).filter((w) => wanted.includes(weekday(w)))) }
  }
  if (rule.freq === 'MONTHLY') {
    const begins = Date.UTC(y, m + k * rule.interval, 1)
    const date = new Date(begins)
    return { begins, days: inMonths(monthDays(date.getUTCFullYear(), date.getUTCMonth(), rule, d)) }
  }
  const year = y + k * rule.interval
  const begins = Date.UTC(year, 0, 1)
  if (rule.byMonth.length) return { begins, days: rule.byMonth.flatMap((month) => monthDays(year, month, rule, d)) }
  if (rule.byDay.length && !rule.byMonthDay.length) return { begins, days: yearDays(year, rule) }
  if (rule.byMonthDay.length) return { begins, days: Array.from({ length: 12 }, (_, month) => monthDays(year, month, rule, d)).flat() }
  return { begins, days: d <= daysIn(year, m) ? [Date.UTC(year, m, d)] : [] }
}

export function* walls(rule: Rule | { supported: false }, start: number, limit: number, ends: (wall: number) => boolean = () => false): Generator<number> {
  yield start
  if (!rule.supported) return
  let emitted = 1
  const timeOfDay = mod(start, DAY_MS)
  for (let k = 0; k < MAX_PERIODS; k++) {
    const { begins, days } = period(rule, start, k)
    if (Number.isNaN(begins) || begins > limit) return
    let picked = [...new Set(days)].sort((a, b) => a - b)
    if (rule.bySetPos.length) picked = rule.bySetPos.map((p) => (p > 0 ? picked[p - 1] : picked[picked.length + p])).filter((w) => w != null).sort((a, b) => a - b)
    for (const date of picked) {
      const wall = date + timeOfDay
      if (wall <= start) continue
      if (wall > limit || ends(wall)) return
      if (rule.count != null && emitted >= rule.count) return
      emitted++
      yield wall
    }
  }
}

export function untilOf(until: string | null | undefined, start: Wall): (wall: number) => boolean {
  if (!until) return () => false
  const read = wallTime({ name: 'UNTIL', params: {}, value: until })
  if (!read) return () => false
  if (read.allDay) return (wall) => startOfDay(wall) > read.wall
  // The standard allows only a date as UNTIL of an all-day series, but some write a UTC time.
  if (until.endsWith('Z')) return (wall) => start.instant(wall) > read.wall || (start.allDay && wall > startOfDay(read.wall))
  return (wall) => wall > read.wall
}

function lengthOf(event: Component, zones: Component[], start: Wall) {
  const end = wallTime(first(event, 'DTEND'), zones)
  if (end) return start.allDay ? Math.max(0, end.wall - start.wall) : Math.max(0, end.instant(end.wall) - start.instant(start.wall))
  const length = duration(text(event, 'DURATION'))
  if (length != null) return start.allDay ? roundedToDays(length) : length
  return start.allDay ? DAY_MS : 0
}

const listed = (event: Component, name: string, zones: Component[]) =>
  event.lines
    .filter((l) => l.name === name && l.params.VALUE !== 'PERIOD')
    .flatMap((l) => l.value.split(',').map((v) => wallTime(l, zones, v.trim())))
    .filter((w) => w != null)

export function occurrencesOf(event: Component, zones: Component[], from: number, to: number): Timed[] {
  const start = wallTime(first(event, 'DTSTART'), zones)
  if (!start) return []
  const length = lengthOf(event, zones, start)
  const at: (wall: number) => Timed = (wall): Timed => {
    if (start.allDay) {
      const begins = start.instant(wall)
      return { key: day(wall), start: day(wall), end: day(wall + length), allDay: true, startMs: begins, endMs: start.instant(wall + length) }
    }
    return fromInstant(start.instant(wall))
  }
  const fromInstant = (ms: number) => ({ key: iso(ms), start: iso(ms), end: iso(ms + length), allDay: false, startMs: ms, endMs: ms + length })
  const rrule = first(event, 'RRULE')
  const rule: Rule | { supported: false; until?: undefined } = rrule ? parseRule(rrule.value) : { supported: false }
  const limit = to + DAY_MS
  const found = [...walls(rule, start.wall, limit, untilOf(rule.until, start))].map(at)
  for (const extra of listed(event, 'RDATE', zones)) {
    if (start.allDay) found.push(at(extra.wall))
    else found.push(fromInstant(extra.allDay ? start.instant(extra.wall + mod(start.wall, DAY_MS)) : extra.instant(extra.wall)))
  }
  const exdates = listed(event, 'EXDATE', zones)
  const instants = new Set(exdates.filter((x) => !x.allDay && !start.allDay).map((x) => iso(x.instant(x.wall))))
  const days = new Set(exdates.filter((x) => x.allDay || start.allDay).map((x) => day(x.wall)))
  const seen: Set<string> = new Set()
  return found
    .filter((o) => !instants.has(o.key) && !days.has(start.allDay ? o.key : day(wallOf(o.startMs, start))))
    .filter((o) => (seen.has(o.key) ? false : seen.add(o.key)))
    .filter((o) => overlaps(o, from, to))
    .sort((a, b) => a.startMs - b.startMs)
}

export function occurrencesBy(name: 'RDATE' | 'EXDATE', event: Component, zones: Component[]): Timed[] {
  const dates = listed(event, name, zones).map((date) => date.wall)
  if (!dates.length) return []
  const until = Math.max(...dates) + 2 * DAY_MS
  const without = { ...event, lines: event.lines.filter((l) => l.name !== name) }
  const [there, before] = [event, without].map((e) => occurrencesOf(e, zones, -Infinity, until))
  const [more, fewer] = name === 'RDATE' ? [there, before] : [before, there]
  const keys = new Set(fewer.map((o) => o.key))
  return more.filter((o) => !keys.has(o.key))
}

export function lastEnd({ repeat, start, end, allDay }: { repeat: string | null; start: string; end: string | null; allDay: boolean }, zone?: string | null) {
  if (!repeat) return end ?? start
  const rule = parseRule(repeat)
  if (!rule.supported || (rule.count == null && !rule.until)) return null
  const clock = allDay ? null : ianaZone(zone)
  const instant = (wall: number) => (clock ? instantOf(wall, clock) : wall)
  const first = clock ? clockMs(start, clock) : Date.parse(start)
  const length = Date.parse(end ?? start) - Date.parse(start)
  const ends = untilOf(rule.until, { wall: first, allDay, instant })
  const horizon = first + ENDLESS_AFTER
  let [last, met] = [first, 0]
  for (const wall of walls(rule, first, horizon, ends)) [last, met] = [wall, met + 1]
  if (met !== rule.count && !ends(horizon)) return null
  const lastEnds = allDay ? last + length : instant(last) + length
  if (!Number.isFinite(lastEnds)) return null
  return allDay ? day(lastEnds) : iso(lastEnds)
}

const iso = (ms: number) => new Date(ms).toISOString()
const overlaps = (o: Timed, from: number, to: number) => Math.max(o.endMs, o.startMs + 1) > from && o.startMs < to

const wallOf = (ms: number, start: Wall) => ms + (start.wall - start.instant(start.wall))

export type Expanded = Omit<Timed, 'startMs' | 'endMs'> & { uid: string; event: Component }

export function expand(events: Component[], zones: Component[], from: number, to: number): Expanded[] {
  const byUid: Map<string, { master: Component | null; changes: Map<string, Component> }> = new Map()
  events.forEach((event, i) => {
    const uid = text(event, 'UID') || `\0${i}`
    if (!byUid.has(uid)) byUid.set(uid, { master: null, changes: new Map() })
    const entry = (byUid.get(uid) as { master: Component | null, changes: Map<string, Component> })
    const changed = time(first(event, 'RECURRENCE-ID'), zones)
    if (changed) entry.changes.set(changed.at, event)
    else if (!entry.master) entry.master = event
  })
  const result: (Timed & { uid: string; event: Component })[] = []
  for (const [group, { master, changes }] of byUid) {
    const uid = group.startsWith('\0') ? '' : group
    const keys: Set<string> = new Set()
    if (master) {
      for (const o of occurrencesOf(master, zones, from, to)) {
        keys.add(o.key)
        if (!changes.has(o.key)) result.push({ uid, event: master, ...o })
      }
    }
    for (const [key, event] of changes) {
      // Outlook sends a cancelled change without its series.
      if (master && text(event, 'STATUS').toUpperCase() === 'CANCELLED') continue
      if (master && !keys.has(key) && !occursAt(master, zones, key)) continue
      const [changed] = occurrencesOf(withoutRepeats(event), zones, from, to)
      if (changed) result.push({ uid, event, ...changed, key })
    }
  }
  return result.sort((a, b) => a.startMs - b.startMs).map(({ startMs, endMs, ...o }) => o)
}

function occursAt(master: Component, zones: Component[], key: string) {
  const at = msOf(key)
  return occurrencesOf(master, zones, at - DAY_MS, at + DAY_MS).some((o) => o.key === key)
}

const withoutRepeats = (event: Component) => ({ ...event, lines: event.lines.filter((l) => !['RRULE', 'RDATE', 'EXDATE'].includes(l.name)) })

function positionIn(wall: number, fromEnd: boolean) {
  const { nth, last } = weekdayPosition(day(wall))
  return fromEnd && last ? -1 : nth
}

export function movedRule(value: string, from: number, to: number) {
  const days = Math.round((to - from) / DAY_MS)
  if (!days) return value
  const rule = parseRule(value)
  const [was, now] = [new Date(from), new Date(to)]
  const monthly = rule.freq === 'MONTHLY' || (rule.freq === 'YEARLY' && rule.byMonth.length > 0)
  const parts = ruleParts(value)
  const set = (name: string, v: string) => (parts[name] = v)
  if (rule.byDay.length) {
    const byDay = rule.byDay.map(({ nth, weekday: wd }) => {
      const moved = WEEKDAYS[mod(wd + days, 7)]
      if (!nth) return moved
      const followsStart = monthly && wd === was.getUTCDay() && positionIn(from, nth < 0) === nth
      return `${followsStart ? positionIn(to, nth < 0) : nth}${moved}`
    })
    set('BYDAY', byDay.join(','))
    if (rule.freq === 'WEEKLY' && rule.interval > 1) set('WKST', WEEKDAYS[mod(rule.wkst + days, 7)])
  }
  if (rule.byMonthDay.length) {
    const length = (date: Date) => daysIn(date.getUTCFullYear(), date.getUTCMonth())
    const isStartDay = (n: number) => (n > 0 ? n : length(was) + 1 + n) === was.getUTCDate()
    const fromEnd = positionIn(to, true) === -1
    const moved = (n: number) => (n > 0 ? mod(n - 1 + days, 31) + 1 : -(mod(-n - 1 - days, 31) + 1))
    set('BYMONTHDAY', rule.byMonthDay.map((n) => (!isStartDay(n) ? moved(n) : n < 0 && fromEnd ? now.getUTCDate() - length(now) - 1 : now.getUTCDate())).join(','))
  }
  const months = now.getUTCFullYear() * 12 + now.getUTCMonth() - (was.getUTCFullYear() * 12 + was.getUTCMonth())
  if (rule.byMonth.length && months) set('BYMONTH', rule.byMonth.map((m) => mod(m + months, 12) + 1).join(','))
  return ruleOfParts(parts)
}
