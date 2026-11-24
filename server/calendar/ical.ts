import { windowsZones } from './data/windows-zones.js'
import { byDayOf, ruleParts, weekdayPosition, WEEKDAYS } from './rrule.ts'
import { components, line, unescape, type Component, type Line } from '../text/contentlines.ts'
import { clockMs, instantOf, knownZone } from '../text/zones.ts'
import { DAY_MS, day, daysIn } from '../text/dates.ts'
import { mailtoAddress } from '../text/addresses.ts'
import { meetingLinksIn } from './meetings.ts'
import type { EventFile } from '../api/calendar.js'

export type Wall = { wall: number; allDay: boolean; instant: (wall: number) => number }

export const first = (component: Component, name: string) => component.lines.find((l) => l.name === name)
export const text = (component: Component, name: string) => unescape(first(component, name)?.value).trim()

export const addressOf = (line: Pick<Line, 'value'>) => mailtoAddress(line.value)

export const personOf = (line: Line) => ({ name: line.params.CN && !line.params.CN.includes('@') ? line.params.CN : '', address: addressOf(line) })

export const statusOf = (line: Pick<Line, 'params'>) => (line.params.PARTSTAT ?? 'NEEDS-ACTION').toLowerCase()

export const tzidOf = (line: Pick<Line, 'params'> | null | undefined) => line?.params.TZID?.replace(/^\//, '')

export function calendarOf(ics: string) {
  const calendar = components(ics).find((c) => c.name === 'VCALENDAR')
  if (!calendar) return null
  return {
    calendar,
    events: calendar.children.filter((c) => c.name === 'VEVENT'),
    todos: calendar.children.filter((c) => c.name === 'VTODO'),
    zones: calendar.children.filter((c) => c.name === 'VTIMEZONE'),
  }
}

const nameOfLink = (url: string) => {
  try {
    const { pathname, hostname } = new URL(url)
    return decodeURIComponent(pathname.split('/').filter(Boolean).pop() ?? '') || hostname
  } catch {
    return url
  }
}

export const linksFile = (l: Line) => l.name === 'ATTACH' && /^https?:\/\//i.test(l.value)

const filesOf = (event: Component): EventFile[] =>
  event.lines
    .filter(linksFile)
    .map((l) => ({ name: l.params.FILENAME || l.params['X-FILENAME'] || nameOfLink(l.value), url: l.value, type: l.params.FMTTYPE || null }))

export const attachLine = ({ name, url, type }: { name?: string | null; url: string; type?: string | null }) => `ATTACH;FILENAME="${(name || nameOfLink(url)).replace(/"/g, "'")}"${type ? `;FMTTYPE=${type}` : ''}:${url}`

export function readEvent(event: Component, zones: Component[] = []) {
  const start = time(first(event, 'DTSTART'), zones)
  if (!start) return null
  const organizer = first(event, 'ORGANIZER')
  return {
    uid: text(event, 'UID'),
    sequence: Number(text(event, 'SEQUENCE')) || 0,
    summary: text(event, 'SUMMARY'),
    location: text(event, 'LOCATION'),
    description: text(event, 'DESCRIPTION'),
    meeting: meetingLinksIn(['URL', 'LOCATION', 'DESCRIPTION', 'X-GOOGLE-CONFERENCE'].map((name) => text(event, name)).join(' '))[0] ?? null,
    start: start.at,
    end: endOf(event, zones, start),
    allDay: start.allDay,
    repeats: Boolean(first(event, 'RRULE')),
    cancelled: text(event, 'STATUS').toUpperCase() === 'CANCELLED',
    organizer: organizer ? personOf(organizer) : null,
    attendees: event.lines.filter((l) => l.name === 'ATTENDEE').map((l) => ({ ...personOf(l), status: statusOf(l) })),
    files: filesOf(event),
  }
}

function endOf(event: Component, zones: Component[], start: { at: string; allDay: boolean }) {
  const end = time(first(event, 'DTEND'), zones)
  if (end) return end.at
  const length = duration(text(event, 'DURATION'))
  if (length == null) return null
  if (start.allDay) return day(Date.parse(start.at) + Math.round(length / DAY_MS) * DAY_MS)
  return new Date(Date.parse(start.at) + length).toISOString()
}

export function duration(value: string | null | undefined) {
  const match = value?.match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/)
  if (!value || !match || value.endsWith('P') || value.endsWith('T')) return null
  const [, sign, w = 0, d = 0, h = 0, m = 0, s = 0] = match
  return (sign === '-' ? -1 : 1) * ((((+w * 7 + +d) * 24 + +h) * 60 + +m) * 60 + +s) * 1000
}

export const dateValue = (at: string | number) => (typeof at === 'number' ? day(at) : at.slice(0, 10)).replace(/-/g, '')

export const wallValue = (wall: number) => stamp(new Date(wall)).slice(0, 15)

export function wallTime(line: Omit<Line, 'raw'> | null | undefined, zones: Component[] = [], value: string | undefined = line?.value): Wall | null {
  const match = value?.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/)
  if (!line || !match) return null
  const [, y, mo, d, h, mi, s, utc] = match
  if (h === undefined) return { wall: Date.UTC(+y, +mo - 1, +d), allDay: true, instant: localInstant }
  const wall = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)
  if (utc) return { wall, allDay: false, instant: (w) => w }
  const tzid = tzidOf(line)
  if (tzid && knownZone(tzid)) return { wall, allDay: false, instant: (w) => instantOf(w, tzid) }
  const zone = tzid && zones.find((z) => text(z, 'TZID') === line.params.TZID)
  if (zone && definedOffset(zone, wall) != null) return { wall, allDay: false, instant: (w) => w - (definedOffset(zone, w) ?? 0) }
  return { wall, allDay: false, instant: localInstant }
}

export function localInstant(wall: number) {
  const date = new Date(wall)
  return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()).getTime()
}

export function time(line: Omit<Line, 'raw'> | null | undefined, zones: Component[] = []) {
  const read = wallTime(line, zones)
  if (!read) return null
  return read.allDay ? { at: day(read.wall), allDay: true } : { at: new Date(read.instant(read.wall)).toISOString(), allDay: false }
}

export function alarmsIn(component: Component, zones: Component[] = []) {
  return component.children
    .filter((c) => c.name === 'VALARM' && ['DISPLAY', 'AUDIO'].includes(text(c, 'ACTION').toUpperCase()))
    .flatMap((alarm): ({ at: string } | { offset: number; fromEnd: boolean })[] => {
      const trigger = first(alarm, 'TRIGGER')
      if (trigger?.params.VALUE === 'DATE-TIME') {
        const at = time(trigger, zones)?.at
        return at ? [{ at }] : []
      }
      const offset = duration(trigger?.value)
      return offset == null ? [] : [{ offset, fromEnd: trigger?.params.RELATED === 'END' }]
    })
}

function definedOffset(zone: Component, wall: number): number | undefined {
  const year = new Date(wall).getUTCFullYear()
  let latest: { onset: number; to: number } | null = null
  for (const part of zone.children.filter((c) => c.name === 'STANDARD' || c.name === 'DAYLIGHT')) {
    const to = offsetOf(text(part, 'TZOFFSETTO'))
    for (const onset of [year - 1, year].map((y) => onsetIn(part, y)).filter((o) => o != null)) {
      if (onset <= wall && (!latest || onset > latest.onset)) latest = { onset, to }
    }
  }
  return latest?.to
}

const offsetOf = (value: string) => {
  const match = value.match(/^([+-])(\d{2})(\d{2})(\d{2})?$/)
  return match ? (match[1] === '-' ? -1 : 1) * ((+match[2] * 60 + +match[3]) * 60 + +(match[4] ?? 0)) * 1000 : 0
}

function onsetIn(part: Component, year: number): number | null {
  const start = first(part, 'DTSTART')?.value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/)
  if (!start) return null
  const [, y, mo, d, h, mi, s] = start.map(Number)
  const rule = ruleParts(first(part, 'RRULE')?.value)
  if (!rule.FREQ) return year >= y ? Date.UTC(y, mo - 1, d, h, mi, s) : null
  if (rule.FREQ !== 'YEARLY' || year < y) return null
  const month = rule.BYMONTH ? +rule.BYMONTH - 1 : mo - 1
  const [byDay] = byDayOf(rule.BYDAY)
  let date = rule.BYMONTHDAY ? +rule.BYMONTHDAY : d
  if (byDay) {
    const { weekday } = byDay
    const nth = byDay.nth || 1
    if (nth > 0) date = 1 + ((weekday - new Date(Date.UTC(year, month, 1)).getUTCDay() + 7) % 7) + (nth - 1) * 7
    else {
      const last = daysIn(year, month)
      date = last - ((new Date(Date.UTC(year, month, last)).getUTCDay() - weekday + 7) % 7) + (nth + 1) * 7
    }
  }
  const onset = Date.UTC(year, month, date, h, mi, s)
  const until = rule.UNTIL && wallTime({ name: 'UNTIL', params: {}, value: rule.UNTIL })
  return until && onset - offsetOf(text(part, 'TZOFFSETFROM')) > until.instant(until.wall) ? null : onset
}

export function setLine(component: Component, name: string, raw: string | null) {
  const at = component.lines.findIndex((l) => l.name === name)
  component.lines = component.lines.filter((l) => l.name !== name)
  if (raw != null) component.lines.splice(at < 0 ? component.lines.length : at, 0, line(raw))
}

export const alarmLines = (minutes: number) => ['BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Reminder', `TRIGGER:${minutes > 0 ? '-' : ''}PT${Math.abs(Math.round(minutes))}M`, 'END:VALARM']
export const stamp = (date: Date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

export const cn = (name: string | null | undefined) => (name ?`;CN="${name.replace(/"/g, "'")}"` : '')

export const ianaZone = (name: string | null | undefined) => (!name ? null : knownZone(name) ? name : ((windowsZones as Record<string, string>)[name] ?? null))

const offsetText = (ms: number) => {
  const minutes = Math.round(Math.abs(ms) / 60_000)
  return `${ms < 0 ? '-' : '+'}${String(Math.floor(minutes / 60)).padStart(2, '0')}${String(minutes % 60).padStart(2, '0')}`
}

export function zoneBlock(zone: string, around: number | string | Date) {
  const year = new Date(around).getUTCFullYear()
  const offset = (ms: number) => clockMs(ms, zone) - ms
  const from = Date.UTC(year, 0, 1)
  const to = Date.UTC(year + 2, 0, 1)
  const parts: ZoneChange[] = []
  let before = offset(from)
  for (let at = from; at < to; at += DAY_MS) {
    const next = offset(at + DAY_MS)
    if (next === before) continue
    let low = at
    let high = at + DAY_MS
    while (high - low > 60_000) {
      const middle = Math.floor((low + high) / 2 / 60_000) * 60_000
      if (offset(middle) === before) low = middle
      else high = middle
    }
    parts.push({ at: high, from: before, to: next })
    before = next
  }
  const lines = ['BEGIN:VTIMEZONE', `TZID:${zone}`]
  if (!parts.length) lines.push('BEGIN:STANDARD', 'DTSTART:19700101T000000', `TZOFFSETFROM:${offsetText(before)}`, `TZOFFSETTO:${offsetText(before)}`, 'END:STANDARD')
  const half = parts.length / 2
  const rules = Number.isInteger(half) && half > 0 ? parts.slice(0, half).map((part, i) => yearlyRule(part, parts[i + half])) : []
  const yearly = rules.length > 0 && rules.every(Boolean)
  for (const [i, part] of (yearly ? parts.slice(0, half) : parts).entries()) {
    const kind = part.to > part.from ? 'DAYLIGHT' : 'STANDARD'
    const begins = wallValue(part.at + part.from)
    lines.push(`BEGIN:${kind}`, `DTSTART:${yearly ? `1970${begins.slice(4)}` : begins}`, ...(yearly ? [`RRULE:${rules[i]}`] : []), `TZOFFSETFROM:${offsetText(part.from)}`, `TZOFFSETTO:${offsetText(part.to)}`, `END:${kind}`)
  }
  lines.push('END:VTIMEZONE')
  return lines
}

export type ZoneChange = { at: number; from: number; to: number }

function yearlyRule(part: ZoneChange, next: ZoneChange) {
  if (next.from !== part.from || next.to !== part.to) return null
  const [thisYear, nextYear] = [new Date(part.at + part.from), new Date(next.at + next.from)]
  if (thisYear.getUTCMonth() !== nextYear.getUTCMonth() || thisYear.getUTCDay() !== nextYear.getUTCDay() || (thisYear.getTime() % DAY_MS) !== (nextYear.getTime() % DAY_MS)) return null
  const [thisPos, nextPos] = [weekdayPosition(day(thisYear)), weekdayPosition(day(nextYear))]
  const which = thisPos.last && nextPos.last ? -1 : thisPos.nth === nextPos.nth ? thisPos.nth : null
  return which && `FREQ=YEARLY;BYMONTH=${thisYear.getUTCMonth() + 1};BYDAY=${which}${WEEKDAYS[thisYear.getUTCDay()]}`
}

