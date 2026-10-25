import { DAY, day, duration, first, text, time, wallTime } from './ical.js'

/*
 * When a repeating event happens (RFC 5545, 3.3.10 and 3.8.5): its RRULE worked out in the wall time of its start, so that a
 * meeting at ten stays at ten after a change to summer time, with what RDATE adds and EXDATE takes away, and the occurrences
 * that another VEVENT with the same UID changes (a RECURRENCE-ID) or cancels. Google and Microsoft list occurrences
 * themselves; this is for what CalDAV servers and subscriptions give, which leave it to the calendar.
 *
 * DAILY, WEEKLY, MONTHLY and YEARLY with INTERVAL, COUNT, UNTIL, BYDAY, BYMONTHDAY, BYMONTH, BYSETPOS and WKST. A rule
 * that asks for more (HOURLY, BYWEEKNO, BYYEARDAY, BYHOUR…) is rare in calendars people keep, and gives its first
 * occurrence alone rather than a guess at the others.
 */

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
const FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']
const UNSUPPORTED = ['BYWEEKNO', 'BYYEARDAY', 'BYHOUR', 'BYMINUTE', 'BYSECOND']
// However far a rule goes, it is worked out this many periods (days, weeks, months or years) at most.
const PERIODS = 100_000

const mod = (n, m) => ((n % m) + m) % m
const startOfDay = (wall) => wall - mod(wall, DAY)
const weekday = (wall) => new Date(wall).getUTCDay()
const daysIn = (year, month) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
const numbers = (value) => (value ? value.split(',').map(Number).filter((n) => Number.isInteger(n) && n !== 0) : [])

/** An RRULE's value as { freq, interval, count, until, byDay: [{ nth, weekday }], byMonthDay, byMonth, bySetPos, wkst, supported }. */
export function parseRule(value) {
  const parts = Object.fromEntries(value.split(';').filter(Boolean).map((p) => [p.slice(0, p.indexOf('=')).toUpperCase(), p.slice(p.indexOf('=') + 1).toUpperCase()]))
  const byDay = (parts.BYDAY ?? '')
    .split(',')
    .map((d) => d.match(/^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/))
    .filter(Boolean)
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

/** The days of a month (as midnights, wall times read as UTC) that BYMONTHDAY and BYDAY pick, or its day `fallback`. */
function monthDays(year, month, rule, fallback) {
  const length = daysIn(year, month)
  const date = (d) => Date.UTC(year, month, d)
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

/** The days of a year that a YEARLY rule without BYMONTH picks by BYDAY alone, its nth counted in the year. */
function yearDays(year, rule) {
  const all = []
  for (let d = Date.UTC(year, 0, 1); d < Date.UTC(year + 1, 0, 1); d += DAY) all.push(d)
  return rule.byDay.flatMap(({ nth, weekday: wd }) => {
    const matching = all.filter((d) => weekday(d) === wd)
    if (!nth) return matching
    const picked = nth > 0 ? matching[nth - 1] : matching[matching.length + nth]
    return picked != null ? [picked] : []
  })
}

/** The days period `k` of a rule holds, starting from the wall time `start`, and where that period begins. */
function period(rule, start, k) {
  const s = new Date(start)
  const [y, m, d] = [s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate()]
  const inMonths = (days) => (rule.byMonth.length ? days.filter((w) => rule.byMonth.includes(new Date(w).getUTCMonth())) : days)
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
  // BYMONTHDAY with BYDAY: the days of the month that are both (Friday the 13th), in every month.
  if (rule.byMonthDay.length) return { begins, days: Array.from({ length: 12 }, (_, month) => monthDays(year, month, rule, d)).flat() }
  return { begins, days: d <= daysIn(year, m) ? [Date.UTC(year, m, d)] : [] }
}

/**
 * The wall times a rule gives from `start` (a wall time, in ms, read as UTC) up to the wall time `limit`, `start` first.
 * `ends(wall)` says whether a wall time is past the rule's UNTIL.
 */
export function* walls(rule, start, limit, ends = () => false) {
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
 * Whether a wall time is past an UNTIL. An UNTIL in UTC compares as an instant; a day alone, as the whole of that day; one
 * in local time, as a wall time.
 */
function untilOf(until, start) {
  if (!until) return () => false
  const read = wallTime({ name: 'UNTIL', params: {}, value: until })
  if (!read) return () => false
  if (read.allDay) return (wall) => startOfDay(wall) > read.wall
  // A series of days with an UNTIL in UTC, which the standard gives only as a day, has no day after the UTC day it names,
  // though that day's start here may come before the UNTIL in a zone ahead of UTC.
  if (until.endsWith('Z')) return (wall) => start.instant(wall) > read.wall || (start.allDay && wall > startOfDay(read.wall))
  return (wall) => wall > read.wall
}

/** How long an event lasts: in ms for a time, in whole days for a day; from its DTEND or DURATION, else none, or a day. */
function lengthOf(event, zones, start) {
  const end = wallTime(first(event, 'DTEND'), zones)
  if (end) return start.allDay ? Math.max(0, end.wall - start.wall) : Math.max(0, end.instant(end.wall) - start.instant(start.wall))
  const length = duration(text(event, 'DURATION'))
  if (length != null) return start.allDay ? Math.round(length / DAY) * DAY : length
  return start.allDay ? DAY : 0
}

/** The values of every EXDATE or RDATE line, as wall times read with each line's zone. */
const listed = (event, name, zones) =>
  event.lines
    .filter((l) => l.name === name && l.params.VALUE !== 'PERIOD')
    .flatMap((l) => l.value.split(',').map((v) => wallTime(l, zones, v.trim())))
    .filter(Boolean)

/**
 * One event's occurrences that overlap `from` to `to` (instants, ms), as { key, start, end, allDay, startMs, endMs }: the
 * key names an occurrence as a RECURRENCE-ID does, by when the rule would have it start (an ISO instant, or a day).
 */
export function occurrencesOf(event, zones, from, to) {
  const start = wallTime(first(event, 'DTSTART'), zones)
  if (!start) return []
  const length = lengthOf(event, zones, start)
  const at = (wall) => {
    if (start.allDay) {
      const begins = start.instant(wall)
      return { key: day(wall), start: day(wall), end: day(wall + length), allDay: true, startMs: begins, endMs: start.instant(wall + length) }
    }
    return fromInstant(start.instant(wall))
  }
  const fromInstant = (ms) => ({ key: iso(ms), start: iso(ms), end: iso(ms + length), allDay: false, startMs: ms, endMs: ms + length })
  const rrule = first(event, 'RRULE')
  const rule = rrule ? parseRule(rrule.value) : { supported: false }
  // Wall times and instants are at most 14 hours apart, so a day either side covers the window.
  const limit = to + DAY
  const found = [...walls(rule, start.wall, limit, untilOf(rule.until, start))].map(at)
  for (const extra of listed(event, 'RDATE', zones)) {
    if (start.allDay) found.push(at(extra.wall))
    else found.push(fromInstant(extra.allDay ? start.instant(extra.wall + mod(start.wall, DAY)) : extra.instant(extra.wall)))
  }
  // An EXDATE names an occurrence by when it starts, or by its day alone.
  const exdates = listed(event, 'EXDATE', zones)
  const instants = new Set(exdates.filter((x) => !x.allDay && !start.allDay).map((x) => iso(x.instant(x.wall))))
  const days = new Set(exdates.filter((x) => x.allDay || start.allDay).map((x) => day(x.wall)))
  const seen = new Set()
  return found
    .filter((o) => !instants.has(o.key) && !days.has(start.allDay ? o.key : day(wallOf(o.startMs, start))))
    .filter((o) => (seen.has(o.key) ? false : seen.add(o.key)))
    .filter((o) => overlaps(o, from, to))
    .sort((a, b) => a.startMs - b.startMs)
}

const iso = (ms) => new Date(ms).toISOString()
// An occurrence with no length still counts in the window it starts in.
const overlaps = (o, from, to) => Math.max(o.endMs, o.startMs + 1) > from && o.startMs < to

/** The wall time of an instant in the zone of `start`, near enough to name its day (an EXDATE that gives a day alone). */
const wallOf = (ms, start) => ms + (start.wall - start.instant(start.wall))

/**
 * The occurrences of a calendar's events (VEVENTs, as one iCalendar text or a CalDAV resource holds them) that overlap
 * `from` to `to`, as { uid, key, event, start, end, allDay }, `event` being the VEVENT that says what that occurrence is: an
 * occurrence that another VEVENT changes (by its RECURRENCE-ID) takes its time and what it says from that one, and one
 * cancelled is left out of its series; without the series beside it, it is kept.
 */
export function expand(events, zones, from, to) {
  const byUid = new Map()
  events.forEach((event, i) => {
    // An event with no UID, as some subscriptions give, is one of its own, not one of all the others without.
    const uid = text(event, 'UID') || `\0${i}`
    if (!byUid.has(uid)) byUid.set(uid, { master: null, changes: new Map() })
    const entry = byUid.get(uid)
    const changed = time(first(event, 'RECURRENCE-ID'), zones)
    if (changed) entry.changes.set(changed.at, event)
    else if (!entry.master) entry.master = event
  })
  const out = []
  for (const [group, { master, changes }] of byUid) {
    const uid = group.startsWith('\0') ? '' : group
    const keys = new Set()
    if (master) {
      // An occurrence moved into the window from outside it is found from its change, below.
      for (const o of occurrencesOf(master, zones, from, to)) {
        keys.add(o.key)
        if (!changes.has(o.key)) out.push({ uid, event: master, ...o })
      }
    }
    for (const [key, event] of changes) {
      // Called off, it is gone from its series; alone, as Outlook keeps an occurrence, it shows called off, as an event does.
      if (master && text(event, 'STATUS').toUpperCase() === 'CANCELLED') continue
      if (master && !keys.has(key) && !occursAt(master, zones, key)) continue
      const [own] = occurrencesOf(withoutRepeats(event), zones, from, to)
      if (own) out.push({ uid, event, ...own, key })
    }
  }
  return out.sort((a, b) => a.startMs - b.startMs).map(({ startMs, endMs, ...o }) => o)
}

/** Whether a master event has an occurrence at `key`, wherever that is: a change names one that may lie outside the window. */
function occursAt(master, zones, key) {
  const at = key.length === 10 ? new Date(`${key}T00:00:00`).getTime() : Date.parse(key)
  return occurrencesOf(master, zones, at - DAY, at + DAY).some((o) => o.key === key)
}

/** A changed occurrence is one time, whatever rule its lines repeat. */
const withoutRepeats = (event) => ({ ...event, lines: event.lines.filter((l) => !['RRULE', 'RDATE', 'EXDATE'].includes(l.name)) })

/**
 * Where a day falls in its month, as BYDAY counts weekdays (1 the first): from the start, or from the end (-1, the last)
 * when `fromEnd` and it is in the month's last seven days.
 */
function positionIn(wall, fromEnd) {
  const date = new Date(wall)
  const length = daysIn(date.getUTCFullYear(), date.getUTCMonth())
  return fromEnd && length - date.getUTCDate() < 7 ? -1 : Math.ceil(date.getUTCDate() / 7)
}

/**
 * An RRULE's value for a series whose first occurrence moves from the day `from` to the day `to` (wall midnights, in ms, read
 * as UTC): the weekdays and days of the month it picks move by as many days, so that every occurrence moves with the first,
 * into another week or month as well. What picks the day the series started on picks the day it now starts on, its place in
 * the month (BYDAY=1MO, BYMONTHDAY=31 or -1) worked out there again; another day the rule picks moves by as many days.
 */
export function movedRule(value, from, to) {
  const days = Math.round((to - from) / DAY)
  if (!days) return value
  const rule = parseRule(value)
  const [was, now] = [new Date(from), new Date(to)]
  const monthly = rule.freq === 'MONTHLY' || (rule.freq === 'YEARLY' && rule.byMonth.length > 0)
  const parts = value.split(';').filter(Boolean).map((p) => [p.slice(0, p.indexOf('=')).toUpperCase(), p.slice(p.indexOf('=') + 1)])
  const set = (name, v) => {
    const at = parts.findIndex(([k]) => k === name)
    if (at >= 0) parts[at][1] = v
    else parts.push([name, v])
  }
  if (rule.byDay.length) {
    const byDay = rule.byDay.map(({ nth, weekday: wd }) => {
      const moved = WEEKDAYS[mod(wd + days, 7)]
      if (!nth) return moved
      const own = monthly && wd === was.getUTCDay() && positionIn(from, nth < 0) === nth
      return `${own ? positionIn(to, nth < 0) : nth}${moved}`
    })
    set('BYDAY', byDay.join(','))
    // Weeks that alternate begin as many days later, so that the days of one week stay in one.
    if (rule.freq === 'WEEKLY' && rule.interval > 1) set('WKST', WEEKDAYS[mod(rule.wkst + days, 7)])
  }
  if (rule.byMonthDay.length) {
    const length = (date) => daysIn(date.getUTCFullYear(), date.getUTCMonth())
    const own = (n) => (n > 0 ? n : length(was) + 1 + n) === was.getUTCDate()
    const fromEnd = positionIn(to, true) === -1
    const moved = (n) => (n > 0 ? mod(n - 1 + days, 31) + 1 : -(mod(-n - 1 - days, 31) + 1))
    set('BYMONTHDAY', rule.byMonthDay.map((n) => (!own(n) ? moved(n) : n < 0 && fromEnd ? now.getUTCDate() - length(now) - 1 : now.getUTCDate())).join(','))
  }
  const months = now.getUTCFullYear() * 12 + now.getUTCMonth() - (was.getUTCFullYear() * 12 + was.getUTCMonth())
  if (rule.byMonth.length && months) set('BYMONTH', rule.byMonth.map((m) => mod(m + months, 12) + 1).join(','))
  return parts.map(([k, v]) => `${k}=${v}`).join(';')
}
