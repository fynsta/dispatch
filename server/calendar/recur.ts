import { DAY, day, duration, first, text, time, wallTime } from './ical.ts'
import { ruleOfParts, ruleParts } from './rrule.ts'

/*
 * Expands repeating events into occurrences (RFC 5545, 3.3.10 and 3.8.5). The RRULE is evaluated in the wall time of
 * the start, so a meeting at ten stays at ten across daylight saving changes. RDATE adds occurrences, EXDATE removes
 * them, and other VEVENTs with the same UID change (RECURRENCE-ID) or cancel single occurrences. Google and Microsoft
 * list occurrences themselves; this is for CalDAV servers and subscriptions, which leave expansion to the client.
 *
 * Supports DAILY, WEEKLY, MONTHLY and YEARLY with INTERVAL, COUNT, UNTIL, BYDAY, BYMONTHDAY, BYMONTH, BYSETPOS and WKST.
 * Rules needing more (HOURLY, BYWEEKNO, BYYEARDAY, BYHOUR…) are rare in personal calendars; they yield only the first
 * occurrence rather than a wrong guess.
 */

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
const FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']
const UNSUPPORTED = ['BYWEEKNO', 'BYYEARDAY', 'BYHOUR', 'BYMINUTE', 'BYSECOND']
// Upper bound on the periods (days, weeks, months or years) evaluated for one rule.
const PERIODS = 100_000

export type Component = import('./ical.ts').Component
export type Wall = import('./ical.ts').Wall
export type Rule = ReturnType<typeof parseRule>
export type Timed = { key: string; start: string; end: string; allDay: boolean; startMs: number; endMs: number }

const mod = (n: number, m: number) => ((n % m) + m) % m
const startOfDay = (wall: number) => wall - mod(wall, DAY)
const weekday = (wall: number) => new Date(wall).getUTCDay()
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
const numbers = (value: string | undefined) => (value ? value.split(',').map(Number).filter((n) => Number.isInteger(n) && n !== 0) : [])

/** Parses an RRULE value into { freq, interval, count, until, byDay: [{ nth, weekday }], byMonthDay, byMonth (0-based), bySetPos, wkst, supported }. */
export function parseRule(value: string | null | undefined) {
  const parts = ruleParts(value)
  const byDay = (parts.BYDAY ?? '')
    .split(',')
    .map((d) => d.match(/^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/))
    .filter((m) => m != null)
    .map(([, nth, d]) => ({ nth: nth ? +nth : 0, weekday: WEEKDAYS.indexOf(d) }))
  return {
    freq: parts.FREQ,
    interval: Math.max(1, +parts.INTERVAL || 1),
    count: parts.COUNT ? +parts.COUNT : null,
    until: parts.UNTIL ?? null,
    byDay,
    byMonthDay: numbers(parts.BYMONTHDAY),
    byMonth: numbers(parts.BYMONTH).map((m) => m - 1),
    bySetPos: numbers(parts.BYSETPOS),
    wkst: Math.max(0, WEEKDAYS.indexOf(parts.WKST ?? 'MO')),
    supported: FREQUENCIES.includes(parts.FREQ) && !UNSUPPORTED.some((p) => p in parts),
  }
}

/** The days of a month (midnights as UTC ms) picked by BYMONTHDAY and BYDAY, or day `fallback` when the rule has neither. */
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

/** The days a YEARLY rule without BYMONTH picks by BYDAY alone; the nth weekday is counted within the year. */
function yearDays(year: number, rule: Rule) {
  const all: number[] = []
  for (let d = Date.UTC(year, 0, 1); d < Date.UTC(year + 1, 0, 1); d += DAY) all.push(d)
  return rule.byDay.flatMap(({ nth, weekday: wd }) => {
    const matching = all.filter((d) => weekday(d) === wd)
    if (!nth) return matching
    const picked = nth > 0 ? matching[nth - 1] : matching[matching.length + nth]
    return picked != null ? [picked] : []
  })
}

/** The days in period `k` of a rule starting at wall time `start`, and the wall time the period begins. */
function period(rule: Rule, start: number, k: number) {
  const startDate = new Date(start)
  const [y, m, d] = [startDate.getUTCFullYear(), startDate.getUTCMonth(), startDate.getUTCDate()]
  const inMonths = (days: number[]) => (rule.byMonth.length ? days.filter((w) => rule.byMonth.includes(new Date(w).getUTCMonth())) : days)
  if (rule.freq === 'DAILY') {
    const at = startOfDay(start) + k * rule.interval * DAY
    const date = new Date(at)
    const length = daysIn(date.getUTCFullYear(), date.getUTCMonth())
    const keep =
      (!rule.byMonthDay.length || rule.byMonthDay.some((n) => (n < 0 ? length + 1 + n : n) === date.getUTCDate())) &&
      (!rule.byDay.length || rule.byDay.some((b) => b.weekday === date.getUTCDay()))
    return { begins: at, days: keep ? inMonths([at]) : [] }
  }
  if (rule.freq === 'WEEKLY') {
    const begins = startOfDay(start) - mod(weekday(start) - rule.wkst, 7) * DAY + k * rule.interval * 7 * DAY
    const wanted = rule.byDay.length ? rule.byDay.map((b) => b.weekday) : [weekday(start)]
    return { begins, days: inMonths(Array.from({ length: 7 }, (_, i) => begins + i * DAY).filter((w) => wanted.includes(weekday(w)))) }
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
  // BYMONTHDAY with BYDAY: days matching both (e.g. Friday the 13th), in every month.
  if (rule.byMonthDay.length) return { begins, days: Array.from({ length: 12 }, (_, month) => monthDays(year, month, rule, d)).flat() }
  return { begins, days: d <= daysIn(year, m) ? [Date.UTC(year, m, d)] : [] }
}

/**
 * Yields the wall times of a rule from `start` (wall time in ms, read as UTC) up to `limit`, starting with `start`.
 * `ends(wall)` says whether a wall time is past the rule's UNTIL.
 */
export function* walls(rule: Rule | { supported: false }, start: number, limit: number, ends: (wall: number) => boolean = () => false): Generator<number> {
  yield start
  if (!rule.supported) return
  let emitted = 1
  const timeOfDay = mod(start, DAY)
  for (let k = 0; k < PERIODS; k++) {
    const { begins, days } = period(rule, start, k)
    if (begins > limit) return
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

/**
 * Returns a test for whether a wall time is past an UNTIL. A UTC UNTIL compares as an instant, a date-only UNTIL
 * covers its whole day, and a floating UNTIL compares as a wall time.
 */
function untilOf(until: string | null | undefined, start: Wall): (wall: number) => boolean {
  if (!until) return () => false
  const read = wallTime({ name: 'UNTIL', params: {}, value: until })
  if (!read) return () => false
  if (read.allDay) return (wall) => startOfDay(wall) > read.wall
  // An all-day series with a UTC UNTIL (the standard allows only a date there) includes no day after the UTC day it
  // names, even though that day may start before the UNTIL instant in a zone ahead of UTC.
  if (until.endsWith('Z')) return (wall) => start.instant(wall) > read.wall || (start.allDay && wall > startOfDay(read.wall))
  return (wall) => wall > read.wall
}

/** An event's length from DTEND or DURATION: ms for timed events, whole days for all-day ones; default 0, or one day if all-day. */
function lengthOf(event: Component, zones: Component[], start: Wall) {
  const end = wallTime(first(event, 'DTEND'), zones)
  if (end) return start.allDay ? Math.max(0, end.wall - start.wall) : Math.max(0, end.instant(end.wall) - start.instant(start.wall))
  const length = duration(text(event, 'DURATION'))
  if (length != null) return start.allDay ? Math.round(length / DAY) * DAY : length
  return start.allDay ? DAY : 0
}

/** The values of all EXDATE or RDATE lines as wall times, each read in its line's zone. */
const listed = (event: Component, name: string, zones: Component[]) =>
  event.lines
    .filter((l) => l.name === name && l.params.VALUE !== 'PERIOD')
    .flatMap((l) => l.value.split(',').map((v) => wallTime(l, zones, v.trim())))
    .filter((w) => w != null)

/**
 * The occurrences of one event overlapping `from` to `to` (ms) as { key, start, end, allDay, startMs, endMs }. `key`
 * is the occurrence's original start (ISO instant or date), the way a RECURRENCE-ID names it.
 */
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
  // Wall times differ from instants by at most 14 hours, so a day of slack covers the window.
  const limit = to + DAY
  const found = [...walls(rule, start.wall, limit, untilOf(rule.until, start))].map(at)
  for (const extra of listed(event, 'RDATE', zones)) {
    if (start.allDay) found.push(at(extra.wall))
    else found.push(fromInstant(extra.allDay ? start.instant(extra.wall + mod(start.wall, DAY)) : extra.instant(extra.wall)))
  }
  // An EXDATE names an occurrence by its start or by its date alone.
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

const iso = (ms: number) => new Date(ms).toISOString()
// A zero-length occurrence still counts in the window containing its start.
const overlaps = (o: Timed, from: number, to: number) => Math.max(o.endMs, o.startMs + 1) > from && o.startMs < to

/** The wall time of an instant in the zone of `start`; accurate enough to name its day, for date-only EXDATEs. */
const wallOf = (ms: number, start: Wall) => ms + (start.wall - start.instant(start.wall))

export type Expanded = Omit<Timed, 'startMs' | 'endMs'> & { uid: string; event: Component }

/**
 * Expands the VEVENTs of an iCalendar text or CalDAV resource into occurrences overlapping `from` to `to`, as
 * { uid, key, event, start, end, allDay }, where `event` is the VEVENT that defines that occurrence. An occurrence
 * changed by another VEVENT (via RECURRENCE-ID) takes its time and content from that one. A cancelled one is dropped
 * from its series, but kept when the series itself is absent.
 */
export function expand(events: Component[], zones: Component[], from: number, to: number): Expanded[] {
  const byUid: Map<string, { master: Component | null; changes: Map<string, Component> }> = new Map()
  events.forEach((event, i) => {
    // An event without a UID (some subscriptions) stands alone instead of grouping with all the others lacking one.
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
      // An occurrence moved into the window from outside it is found through its change, below.
      for (const o of occurrencesOf(master, zones, from, to)) {
        keys.add(o.key)
        if (!changes.has(o.key)) result.push({ uid, event: master, ...o })
      }
    }
    for (const [key, event] of changes) {
      // A cancelled change removes the occurrence from its series; without the series (as Outlook sends it) it is shown as cancelled.
      if (master && text(event, 'STATUS').toUpperCase() === 'CANCELLED') continue
      if (master && !keys.has(key) && !occursAt(master, zones, key)) continue
      const [changed] = occurrencesOf(withoutRepeats(event), zones, from, to)
      if (changed) result.push({ uid, event, ...changed, key })
    }
  }
  return result.sort((a, b) => a.startMs - b.startMs).map(({ startMs, endMs, ...o }) => o)
}

/** Whether the master event has an occurrence at `key`; a change may name one outside the window. */
function occursAt(master: Component, zones: Component[], key: string) {
  const at = key.length === 10 ? new Date(`${key}T00:00:00`).getTime() : Date.parse(key)
  return occurrencesOf(master, zones, at - DAY, at + DAY).some((o) => o.key === key)
}

/** A changed occurrence is a single time; its own repeat lines are ignored. */
const withoutRepeats = (event: Component) => ({ ...event, lines: event.lines.filter((l) => !['RRULE', 'RDATE', 'EXDATE'].includes(l.name)) })

/**
 * The BYDAY ordinal of a day's weekday within its month: 1 for the first, or -1 for the last when `fromEnd` is set and
 * the day is in the month's last seven days.
 */
function positionIn(wall: number, fromEnd: boolean) {
  const date = new Date(wall)
  const length = daysIn(date.getUTCFullYear(), date.getUTCMonth())
  return fromEnd && length - date.getUTCDate() < 7 ? -1 : Math.ceil(date.getUTCDate() / 7)
}

/**
 * Rewrites an RRULE for a series whose first occurrence moves from day `from` to day `to` (wall midnights in ms, read as
 * UTC), so every occurrence moves with it, possibly into another week or month. The weekdays and month days it picks
 * shift by the same number of days. A rule part that picks the original start day instead follows the new start day, with
 * its position in the month (BYDAY=1MO, BYMONTHDAY=31 or -1) recomputed there.
 */
export function movedRule(value: string, from: number, to: number) {
  const days = Math.round((to - from) / DAY)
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
    // For alternating weeks, the week start shifts too so the days of one week stay together.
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
