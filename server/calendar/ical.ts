/*
 * iCalendar (RFC 5545) as invitations, subscriptions and CalDAV servers carry it: its components and lines, its times in
 * whatever zone they are given in, and an event as Dispatch reads it. Written out again by invite.js and calendars.js.
 */

import { createHash } from 'node:crypto'
import { windowsZones } from './data/windows-zones.js'
import { ruleOfParts, ruleParts } from './rrule.ts'

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
export const DAY = 86_400_000

export type Line = { name: string; params: Record<string, string>; value: string; raw: string }
export type Component = { name: string; lines: Line[]; children: Component[] }
/** A wall time, its digits read as UTC, in ms; `instant` gives when one happens in its zone (see wallTime). */
export type Wall = { wall: number; allDay: boolean; instant: (wall: number) => number }

/**
 * iCalendar text as components: { name, lines: [{ name, params, value, raw }], children }.
 */
export function components(text: string): Component[] {
  const root: Component = { name: 'ROOT', lines: [], children: [] }
  const stack = [root]
  // A line continues on the next one that starts with a space or a tab.
  // (A byte order mark and lines that end with a carriage return alone, as some old ones do, are read too.)
  const lines: string[] = []
  for (const raw of text.replace(/^﻿/, '').replace(/(?:\r\n|\n|\r)[ \t]/g, '').split(/\r\n|\n|\r/)) {
    // A QUOTED-PRINTABLE value goes on over the next line where one ends with an =.
    const last = lines.at(-1)
    if (last?.endsWith('=') && /;(?:ENCODING=)?QUOTED-PRINTABLE/i.test(last.split(':')[0])) lines[lines.length - 1] = last.slice(0, -1) + raw
    else if (raw.trim()) lines.push(raw)
  }
  for (const raw of lines) {
    const line = { ...contentLine(raw), raw }
    const here = (stack.at(-1) as Component)
    if (line.name === 'BEGIN') {
      const child: Component = { name: line.value.toUpperCase(), lines: [], children: [] }
      here.children.push(child)
      stack.push(child)
    } else if (line.name === 'END') {
      if (stack.length > 1) stack.pop()
    } else here.lines.push(line)
  }
  return root.children
}

/**
 * NAME;PARAM=a;PARAM="b;c:d":value, where a colon or semicolon in quotes belongs to the parameter.
 */
export function contentLine(raw: string): Omit<Line, 'raw'> {
  const parts = []
  let quoted = false
  let start = 0
  let end = raw.length
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]
    if (c === '"') quoted = !quoted
    else if (!quoted && c === ';') (parts.push(raw.slice(start, i)), (start = i + 1))
    else if (!quoted && c === ':') {
      end = i
      break
    }
  }
  parts.push(raw.slice(start, end))
  const [name, ...params] = parts
  // A parameter given again adds to the first, as TYPE=INTERNET;TYPE=pref does; vCard 2.1 gives a TYPE by its value alone.
  const kept: Record<string, string> = {}
  for (const p of params) {
    const at = p.indexOf('=')
    const key = at < 0 ? 'TYPE' : p.slice(0, at).toUpperCase()
    const value = (at < 0 ? p : p.slice(at + 1)).replace(/^"|"$/g, '')
    kept[key] = key in kept ? `${kept[key]},${value}` : value
  }
  return { name: name.toUpperCase(), params: kept, value: raw.slice(end + 1) }
}

/**
 * Text as vCard 2.1's QUOTED-PRINTABLE writes it (=C3=BC), in the charset the line names, UTF-8 where it names none.
 */
export function quotedPrintable(value: string, charset = 'utf-8') {
  const bytes = Buffer.from(value.replace(/=([0-9A-F]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))), 'latin1')
  try {
    return new TextDecoder(charset).decode(bytes)
  } catch {
    return new TextDecoder().decode(bytes)
  }
}

export const unescape = (value = '') => value.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c))
export const first = (component: Component, name: string) => component.lines.find((l) => l.name === name)
export const text = (component: Component, name: string) => unescape(first(component, name)?.value).trim()
const person = (line: Line | undefined) => line && { name: line.params.CN && !line.params.CN.includes('@') ? line.params.CN : '', address: line.value.replace(/^mailto:/i, '').toLowerCase() }

/**
 * The calendar in an iCalendar text, with its events, its tasks and the time zones it defines; null if there is none.
 */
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

// What of a rule Dispatch repeats tasks by, after its FREQ and INTERVAL, each part as it may be written.
const WEEKDAY = '(?:[+-]?\\d{1,2})?(?:SU|MO|TU|WE|TH|FR|SA)'
const NUMBERS = '[+-]?\\d{1,3}(?:,[+-]?\\d{1,3})*'
const RULE_PARTS: Record<string, RegExp> = {
  BYMONTH: new RegExp(`^${NUMBERS}$`),
  BYMONTHDAY: new RegExp(`^${NUMBERS}$`),
  BYDAY: new RegExp(`^${WEEKDAY}(?:,${WEEKDAY})*$`),
  BYSETPOS: new RegExp(`^${NUMBERS}$`),
  WKST: /^(SU|MO|TU|WE|TH|FR|SA)$/,
  COUNT: /^[1-9]\d{0,3}$/,
  UNTIL: /^\d{8}(T\d{6}Z?)?$/,
}

/**
 * A rule as Dispatch repeats tasks by: of one of four FREQs, every INTERVAL of them, on the days its BYMONTH,
 * BYMONTHDAY, BYDAY and BYSETPOS pick (every weekday, Monday, Wednesday and Friday, the first Monday, the last day of the
 * month), until its UNTIL or for its COUNT; FREQ and INTERVAL first. Null for none, or one it can't follow.
 */
export function repeatOf(rule: string | null | undefined) {
  const parts = ruleParts(rule)
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(parts.FREQ)) return null
  const interval = Number(parts.INTERVAL ?? 1)
  if (!Number.isInteger(interval) || interval < 1 || interval > 999) return null
  const kept = Object.keys(RULE_PARTS).filter((name) => parts[name] && RULE_PARTS[name].test(parts[name]))
  return ruleOfParts({ FREQ: parts.FREQ, ...(interval > 1 && { INTERVAL: interval }), ...Object.fromEntries(kept.map((name) => [name, parts[name]])) })
}

/** A Message-ID as an RFC 2392 URL, the link a task or an event keeps to the mail it came from: mid: and the ID without its angle brackets, escaped as a URL's path is. */
export const midOf = (messageId: string) => `mid:${encodeURIComponent(messageId.replace(/^<|>$/g, ''))}`

/**
 * The Message-ID, in angle brackets, a mid: URL names; null for any other.
 */
export function messageOfMid(url: string | null | undefined) {
  const mid = String(url ?? '').match(/^mid:([^/]+)/i)
  try {
    return mid ? `<${decodeURIComponent(mid[1])}>` : null
  } catch {
    return null
  }
}

/**
 * A VTODO as Dispatch reads it: its title and notes; when it is due, a day (YYYY-MM-DD) or an instant; when it was done,
 * or null; when to remind of it, an instant, or null; how it repeats (see repeatOf); whether it is important (a PRIORITY of 1 to 4, as Apple's and Thunderbird's high and medium are); the UID of
 * the task it is a step of; and the Message-ID its RFC 2392 `mid:` URL names, the mail it came from.
 */
export function readTodo(todo: Component, zones: Component[] = []) {
  const due = time(first(todo, 'DUE'), zones)
  const status = text(todo, 'STATUS').toUpperCase()
  const completed = time(first(todo, 'COMPLETED'), zones)
  const priority = Number(text(todo, 'PRIORITY')) || 0
  const parent = todo.lines.find((l) => l.name === 'RELATED-TO' && (l.params.RELTYPE ?? 'PARENT').toUpperCase() === 'PARENT')
  // Its first alarm that shows or sounds: at a time, or as long before or after it is due as its trigger says.
  let remind: string | null = null
  for (const alarm of todo.children.filter((c) => c.name === 'VALARM' && ['DISPLAY', 'AUDIO'].includes(text(c, 'ACTION').toUpperCase()))) {
    const trigger = first(alarm, 'TRIGGER')
    if (trigger?.params.VALUE === 'DATE-TIME') remind = time(trigger, zones)?.at ?? null
    else if (trigger && due) {
      const offset = duration(trigger.value)
      const from = due.allDay ? new Date(`${due.at}T00:00:00`).getTime() : Date.parse(due.at)
      if (offset != null) remind = new Date(from + offset).toISOString()
    }
    if (remind) break
  }
  const attachments = todo.lines
    .filter((l) => l.name === 'ATTACH' && (l.params.ENCODING ?? '').toUpperCase() === 'BASE64')
    .map((l) => {
      const name = l.params.FILENAME || l.params['X-FILENAME'] || 'file'
      return { id: fileId(name, l.value), name, type: l.params.FMTTYPE || 'application/octet-stream', content: l.value, size: Math.floor((l.value.length * 3) / 4) }
    })
  const messageId = messageOfMid(text(todo, 'URL'))
  return {
    uid: text(todo, 'UID'),
    title: text(todo, 'SUMMARY'),
    notes: text(todo, 'DESCRIPTION'),
    due: due?.at ?? null,
    done: status === 'COMPLETED' || completed ? (completed?.at ?? time(first(todo, 'LAST-MODIFIED'), zones)?.at ?? new Date(0).toISOString()) : null,
    cancelled: status === 'CANCELLED',
    important: priority >= 1 && priority <= 4,
    parent: parent ? unescape(parent.value).trim() : null,
    created: time(first(todo, 'CREATED'), zones)?.at ?? null,
    remind,
    repeat: repeatOf(text(todo, 'RRULE')),
    messageId,
    attachments,
  }
}

/** A file kept in a task as an ATTACH line: the same for as long as its name and content are. */
export const fileId = (name: string, base64: string) => createHash('sha1').update(`${name}\n${base64}`).digest('hex').slice(0, 16)

/** The name a file linked to goes by where nothing names it: the last part of its address. */
const nameOfLink = (url: string) => {
  try {
    const { pathname, hostname } = new URL(url)
    return decodeURIComponent(pathname.split('/').filter(Boolean).pop() ?? '') || hostname
  } catch {
    return url
  }
}

/** Whether a line is an ATTACH that links to a file on the web (on Drive, on OneDrive), rather than holding it. */
export const linksFile = (l: Line) => l.name === 'ATTACH' && /^https?:\/\//i.test(l.value)

/**
 * The files an event links to: [{ name, url, type }].
 */
export const filesOf = (event: Component): EventFile[] =>
  event.lines
    .filter(linksFile)
    .map((l) => ({ name: l.params.FILENAME || l.params['X-FILENAME'] || nameOfLink(l.value), url: l.value, type: l.params.FMTTYPE || null }))

export type EventFile = import('../api/calendar.js').EventFile

/**
 * A file an event links to as its ATTACH line.
 */
export const attachLine = ({ name, url, type }: { name?: string | null; url: string; type?: string | null }) => `ATTACH;FILENAME="${(name || nameOfLink(url)).replace(/"/g, "'")}"${type ? `;FMTTYPE=${type}` : ''}:${url}`

/**
 * A VEVENT as Dispatch reads it; null without a start it can read.
 */
export function readEvent(event: Component, zones: Component[] = []) {
  const start = time(first(event, 'DTSTART'), zones)
  if (!start) return null
  return {
    uid: text(event, 'UID'),
    sequence: Number(text(event, 'SEQUENCE')) || 0,
    summary: text(event, 'SUMMARY'),
    location: text(event, 'LOCATION'),
    description: text(event, 'DESCRIPTION'),
    start: start.at,
    end: endOf(event, zones, start),
    allDay: start.allDay,
    repeats: Boolean(first(event, 'RRULE')),
    cancelled: text(event, 'STATUS').toUpperCase() === 'CANCELLED',
    organizer: person(first(event, 'ORGANIZER')) ?? null,
    attendees: event.lines.filter((l) => l.name === 'ATTENDEE').map((l) => ({ ...person(l), status: (l.params.PARTSTAT ?? 'NEEDS-ACTION').toLowerCase() })),
    files: filesOf(event),
  }
}

/**
 * When an event ends: its DTEND, or its start and DURATION; null if it says neither.
 */
function endOf(event: Component, zones: Component[], start: { at: string; allDay: boolean }) {
  const end = time(first(event, 'DTEND'), zones)
  if (end) return end.at
  const length = duration(text(event, 'DURATION'))
  if (length == null) return null
  if (start.allDay) return day(Date.parse(start.at) + Math.round(length / DAY) * DAY)
  return new Date(Date.parse(start.at) + length).toISOString()
}

/**
 * A DURATION such as P1D, PT1H30M or P2W, in ms; null for what is not one.
 */
export function duration(value: string | null | undefined) {
  const match = value?.match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/)
  if (!value || !match || value.endsWith('P') || value.endsWith('T')) return null
  const [, sign, w = 0, d = 0, h = 0, m = 0, s = 0] = match
  return (sign === '-' ? -1 : 1) * ((((+w * 7 + +d) * 24 + +h) * 60 + +m) * 60 + +s) * 1000
}

/** Whether a text is a day that exists, as YYYY-MM-DD: not 2026-02-30, which Date reads as 2 March. */
export const isDay = (value: unknown) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const at = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value
}

/** A wall time read as UTC, as YYYY-MM-DD. */
export const day = (wall: number | string | Date) => new Date(wall).toISOString().slice(0, 10)

/**
 * A DTSTART, DTEND or the like as { wall, allDay, instant }: its digits as a wall time read as UTC, in ms; whether it is a
 * day alone; and `instant(wall)`, which gives when a wall time in its zone happens, so that repeats keep the time of day
 * across a change to summer time. A time is in UTC, in a named zone, in a zone the calendar defines itself (as Outlook does,
 * with names like "W. Europe Standard Time") or floating, in this Mac's. `value` reads one of a list, as EXDATE has.
 */
export function wallTime(line: Omit<Line, 'raw'> | null | undefined, zones: Component[] = [], value: string | undefined = line?.value): Wall | null {
  const match = value?.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/)
  if (!line || !match) return null
  const [, y, mo, d, h, mi, s, utc] = match
  if (h === undefined) return { wall: Date.UTC(+y, +mo - 1, +d), allDay: true, instant: localInstant }
  const wall = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)
  if (utc) return { wall, allDay: false, instant: (w) => w }
  const tzid = line.params.TZID?.replace(/^\//, '')
  // A zone named as in the IANA database is read from it; one the calendar defines itself, by its own rules.
  if (tzid && namedOffset(tzid, wall) != null) return { wall, allDay: false, instant: (w) => w - (namedOffset(tzid, w) as number) }
  const zone = tzid && zones.find((z) => text(z, 'TZID') === line.params.TZID)
  if (zone && definedOffset(zone, wall) != null) return { wall, allDay: false, instant: (w) => w - (definedOffset(zone, w) ?? 0) }
  // Without a zone it can read, the time is this Mac's.
  return { wall, allDay: false, instant: localInstant }
}

/**
 * When a wall time happens on this Mac.
 */
function localInstant(wall: number) {
  const t = new Date(wall)
  return new Date(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate(), t.getUTCHours(), t.getUTCMinutes(), t.getUTCSeconds()).getTime()
}

/**
 * A DTSTART or DTEND as { at, allDay }: a day alone is all day, as YYYY-MM-DD; a time, as an ISO instant.
 */
export function time(line: Omit<Line, 'raw'> | null | undefined, zones: Component[] = []) {
  const read = wallTime(line, zones)
  if (!read) return null
  return read.allDay ? { at: day(read.wall), allDay: true } : { at: new Date(read.instant(read.wall)).toISOString(), allDay: false }
}

const formats: Map<string, Intl.DateTimeFormat | null> = new Map()

/**
 * How far ahead of UTC a wall time `wall` (its digits read as UTC) is in an IANA zone, in ms; undefined for a zone it does not know.
 */
export function namedOffset(zone: string, wall: number) {
  if (!formats.has(zone)) {
    try {
      formats.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }))
    } catch {
      formats.set(zone, null)
    }
  }
  const format = formats.get(zone)
  if (!format) return undefined
  const offsetAt = (instant: number) => {
    const parts = Object.fromEntries(format.formatToParts(new Date(instant)).map((p) => [p.type, Number(p.value)]))
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - instant
  }
  // A wall time that happens twice, as the hour clocks are put back, is its first time (RFC 5545, 3.3.5): of the offsets
  // a day either side, the largest that holds at the instant it gives.
  const holding = [offsetAt(wall - DAY), offsetAt(wall + DAY)].filter((o) => offsetAt(wall - o) === o)
  if (holding.length) return Math.max(...holding)
  // One that does not happen, as the clocks are put forward: the offset at the wall time read as UTC is near enough to
  // find the instant, and the offset there is the right one.
  return offsetAt(wall - offsetAt(wall))
}

/**
 * The offset a VTIMEZONE gives a wall time: that of its STANDARD or DAYLIGHT part that began last before it.
 */
function definedOffset(zone: Component, wall: number): number | undefined {
  const year = new Date(wall).getUTCFullYear()
  let latest: { onset: number; to: number } | null = null
  for (const part of zone.children.filter((c) => c.name === 'STANDARD' || c.name === 'DAYLIGHT')) {
    const to = offsetOf(text(part, 'TZOFFSETTO'))
    // Onsets are wall times too, so the two compare as they are, but for the hour that a change skips or repeats.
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

/**
 * When a STANDARD or DAYLIGHT part begins in `year`, as a wall time read as UTC: by its yearly RRULE; without one, it holds
 * from its DTSTART on, so a zone of one such part (Outlook's for India or Tokyo, from 1601) is a fixed offset.
 */
function onsetIn(part: Component, year: number): number | null {
  const start = first(part, 'DTSTART')?.value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/)
  if (!start) return null
  const [, y, mo, d, h, mi, s] = start.map(Number)
  const rule = ruleParts(first(part, 'RRULE')?.value)
  if (!rule.FREQ) return year >= y ? Date.UTC(y, mo - 1, d, h, mi, s) : null
  if (rule.FREQ !== 'YEARLY' || year < y) return null
  const month = rule.BYMONTH ? +rule.BYMONTH - 1 : mo - 1
  const byDay = rule.BYDAY?.match(/^([+-]?\d)?(SU|MO|TU|WE|TH|FR|SA)$/)
  let date = rule.BYMONTHDAY ? +rule.BYMONTHDAY : d
  if (byDay) {
    const weekday = DAYS.indexOf(byDay[2])
    const nth = +(byDay[1] ?? 1)
    if (nth > 0) date = 1 + ((weekday - new Date(Date.UTC(year, month, 1)).getUTCDay() + 7) % 7) + (nth - 1) * 7
    else {
      const last = new Date(Date.UTC(year, month + 1, 0))
      date = last.getUTCDate() - ((last.getUTCDay() - weekday + 7) % 7) + (nth + 1) * 7
    }
  }
  const onset = Date.UTC(year, month, date, h, mi, s)
  // A rule that has ended (its UNTIL is in UTC) gives no onset after it: zones list their old rules beside the current ones.
  const until = rule.UNTIL && wallTime({ name: 'UNTIL', params: {}, value: rule.UNTIL })
  return until && onset - offsetOf(text(part, 'TZOFFSETFROM')) > until.instant(until.wall) ? null : onset
}

/**
 * Lines longer than 75 octets go on over the next ones, each starting with a space.
 */
export function fold(line: string) {
  const out: string[] = []
  let rest = Buffer.from(line)
  while (rest.length > 75) {
    let cut: number = out.length ? 74 : 75
    // Not inside a UTF-8 character.
    while ((rest[cut] & 0xc0) === 0x80) cut--
    out.push(rest.subarray(0, cut).toString())
    rest = rest.subarray(cut)
  }
  out.push(rest.toString())
  return out.join('\r\n ')
}

/** A component written out again as it came, with what it holds. */
export const block: (c: Component) => string[] = (c): string[] => [`BEGIN:${c.name}`, ...c.lines.map((l) => l.raw), ...c.children.flatMap(block), `END:${c.name}`]

export const stamp = (date: Date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

/** Text as an iCalendar value holds it, with its backslashes, semicolons, commas and line breaks escaped. */
export const escapeText = (value = '') => value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')

/** A CN parameter for a person's name, if they have one. */
export const cn = (name: string | null | undefined) => (name ?`;CN="${name.replace(/"/g, "'")}"` : '')

/**
 * When a time is, as a wall time in the IANA zone `zone` (YYYYMMDDTHHMMSS); null for a zone the system does not know.
 */
export function wallIn(instant: number | string | Date, zone: string) {
  let parts
  try {
    parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
        .formatToParts(new Date(instant))
        .map((p) => [p.type, p.value]),
    )
  } catch {
    return null
  }
  return `${parts.year}${parts.month}${parts.day}T${parts.hour}${parts.minute}${parts.second}`
}

/** Whether the system knows an IANA zone. */
export const knownZone = (zone: string | null | undefined) => Boolean(zone) && wallIn(0, (zone as string)) != null

/** The IANA zone a TZID or Outlook names, as "Europe/Berlin" or "W. Europe Standard Time"; null for one not known. */
export const ianaZone = (name: string | null | undefined) => (!name ? null : knownZone(name) ? name : ((windowsZones as Record<string, string>)[name] ?? null))

const offsetText = (ms: number) => {
  const minutes = Math.round(Math.abs(ms) / 60_000)
  return `${ms < 0 ? '-' : '+'}${String(Math.floor(minutes / 60)).padStart(2, '0')}${String(minutes % 60).padStart(2, '0')}`
}

/**
 * A VTIMEZONE for an IANA zone around an instant, as servers want one beside a time given in it: its offsets in that year
 * and the next, from the changes the system knows between them, each a part without a rule of its own.
 */
export function zoneBlock(zone: string, around: number | string | Date) {
  const year = new Date(around).getUTCFullYear()
  const offset = (ms: number) => wallMs((wallIn(ms, zone) as string)) - ms
  const from = Date.UTC(year, 0, 1)
  const to = Date.UTC(year + 2, 0, 1)
  const parts: ZoneChange[] = []
  let before = offset(from)
  for (let at = from; at < to; at += DAY) {
    const next = offset(at + DAY)
    if (next === before) continue
    // The hour of the change, then its minute.
    let low = at
    let high = at + DAY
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
  // Changes that come round the same way in the second year (the last Sunday of March, the first of November) are yearly
  // rules, so that a client that reads the zone from here, not by its name, has them in every year.
  const half = parts.length / 2
  const rules = Number.isInteger(half) && half > 0 ? parts.slice(0, half).map((part, i) => yearlyRule(part, parts[i + half])) : []
  const yearly = rules.length > 0 && rules.every(Boolean)
  for (const [i, part] of (yearly ? parts.slice(0, half) : parts).entries()) {
    const kind = part.to > part.from ? 'DAYLIGHT' : 'STANDARD'
    // A part begins at the wall time it changes from.
    // A rule that repeats begins as far back as time zones usually do, so that it holds in the years before this one too.
    const begins = stamp(new Date(part.at + part.from)).replace('Z', '')
    lines.push(`BEGIN:${kind}`, `DTSTART:${yearly ? `1970${begins.slice(4)}` : begins}`, ...(yearly ? [`RRULE:${rules[i]}`] : []), `TZOFFSETFROM:${offsetText(part.from)}`, `TZOFFSETTO:${offsetText(part.to)}`, `END:${kind}`)
  }
  lines.push('END:VTIMEZONE')
  return lines
}

export type ZoneChange = { at: number; from: number; to: number }

/**
 * The yearly rule a change of offset repeats by in the year after `part`'s, if it is the same weekday of the same month at the same hour.
 */
function yearlyRule(part: ZoneChange, next: ZoneChange) {
  if (next.from !== part.from || next.to !== part.to) return null
  const [a, b] = [new Date(part.at + part.from), new Date(next.at + next.from)]
  const days = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  if (a.getUTCMonth() !== b.getUTCMonth() || a.getUTCDay() !== b.getUTCDay() || (a.getTime() % DAY) !== (b.getTime() % DAY)) return null
  const nth = (d: Date) => ({ first: Math.ceil(d.getUTCDate() / 7), last: d.getUTCDate() + 7 > days(d) })
  const [x, y] = [nth(a), nth(b)]
  const which = x.last && y.last ? -1 : x.first === y.first ? x.first : null
  return which && `FREQ=YEARLY;BYMONTH=${a.getUTCMonth() + 1};BYDAY=${which}${DAYS[a.getUTCDay()]}`
}

/** A wall time as YYYYMMDDTHHMMSS, its digits read as UTC, in ms. */
export const wallMs = (wall: string) => Date.UTC(+wall.slice(0, 4), +wall.slice(4, 6) - 1, +wall.slice(6, 8), +wall.slice(9, 11), +wall.slice(11, 13), +wall.slice(13, 15))

/**
 * The instant a wall time (ms, read as UTC) is in the IANA zone `zone`: its first, where the clocks show it twice, and the
 * hour on where they skip it (see namedOffset), as the times read from a calendar are.
 */
export function instantOf(wall: number, zone: string) {
  const offset = namedOffset(zone, wall)
  if (offset != null) return wall - offset
  let at = wall
  for (let i = 0; i < 2; i++) at = wall - (wallMs((wallIn(at, zone) as string)) - at)
  return at
}
