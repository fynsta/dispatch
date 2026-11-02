/*
 * iCalendar (RFC 5545) as carried by invitations, subscriptions and CalDAV servers: components and lines, times in any
 * zone they may be given in, and events as Dispatch reads them. Written back out by invite.ts and calendars.ts.
 */

import { createHash } from 'node:crypto'
import { windowsZones } from './data/windows-zones.js'
import { ruleOfParts, ruleParts } from './rrule.ts'

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA']
export const DAY = 86_400_000

export type Line = { name: string; params: Record<string, string>; value: string; raw: string }
export type Component = { name: string; lines: Line[]; children: Component[] }
/** A wall time (its digits read as UTC, in ms); `instant` converts a wall time to the real instant in this time's zone (see wallTime). */
export type Wall = { wall: number; allDay: boolean; instant: (wall: number) => number }

/** Parses iCalendar text into components: { name, lines: [{ name, params, value, raw }], children }. */
export function components(text: string): Component[] {
  const root: Component = { name: 'ROOT', lines: [], children: [] }
  const stack = [root]
  // Unfold lines: a line continues on the next one that starts with a space or tab.
  // A byte order mark and bare-CR line endings (some old producers) are accepted too.
  const lines: string[] = []
  for (const raw of text.replace(/^﻿/, '').replace(/(?:\r\n|\n|\r)[ \t]/g, '').split(/\r\n|\n|\r/)) {
    // A QUOTED-PRINTABLE value ending in "=" continues on the next line.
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

/** Splits a content line `NAME;PARAM=a;PARAM="b;c:d":value`; a colon or semicolon inside quotes belongs to the parameter. */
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
  // A repeated parameter is appended to the first (TYPE=INTERNET;TYPE=pref); vCard 2.1 gives a TYPE as a bare value.
  const merged: Record<string, string> = {}
  for (const p of params) {
    const at = p.indexOf('=')
    const key = at < 0 ? 'TYPE' : p.slice(0, at).toUpperCase()
    const value = (at < 0 ? p : p.slice(at + 1)).replace(/^"|"$/g, '')
    merged[key] = key in merged ? `${merged[key]},${value}` : value
  }
  return { name: name.toUpperCase(), params: merged, value: raw.slice(end + 1) }
}

/** Decodes vCard 2.1 QUOTED-PRINTABLE text (=C3=BC) in the line's charset, default UTF-8. */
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

/** The VCALENDAR in an iCalendar text with its events, tasks and time zones; null when there is none. */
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

// Rule parts allowed in a task's repeat rule besides FREQ and INTERVAL, with the pattern each value must match.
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
 * Normalizes a repeat rule to the subset Dispatch supports for tasks: one of four FREQs, INTERVAL, and the BYMONTH,
 * BYMONTHDAY, BYDAY, BYSETPOS, WKST, UNTIL and COUNT parts (e.g. every weekday, the first Monday, the last day of the
 * month), with FREQ and INTERVAL first. Null when there is no rule or it can't be represented.
 */
export function repeatOf(rule: string | null | undefined) {
  const parts = ruleParts(rule)
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(parts.FREQ)) return null
  const interval = Number(parts.INTERVAL ?? 1)
  if (!Number.isInteger(interval) || interval < 1 || interval > 999) return null
  const validNames = Object.keys(RULE_PARTS).filter((name) => parts[name] && RULE_PARTS[name].test(parts[name]))
  return ruleOfParts({ FREQ: parts.FREQ, ...(interval > 1 && { INTERVAL: interval }), ...Object.fromEntries(validNames.map((name) => [name, parts[name]])) })
}

/** A Message-ID as an RFC 2392 `mid:` URL (ID without angle brackets, URL-encoded), which tasks and events keep as a link to their mail. */
export const midOf = (messageId: string) => `mid:${encodeURIComponent(messageId.replace(/^<|>$/g, ''))}`

/** The Message-ID, in angle brackets, that a `mid:` URL names; null for any other URL. */
export function messageOfMid(url: string | null | undefined) {
  const mid = String(url ?? '').match(/^mid:([^/]+)/i)
  try {
    return mid ? `<${decodeURIComponent(mid[1])}>` : null
  } catch {
    return null
  }
}

/**
 * Reads a VTODO: title and notes; `due` (a YYYY-MM-DD day or an instant); `done` time or null; `remind` instant or null;
 * `repeat` (see repeatOf); `important` (PRIORITY 1 to 4, which covers Apple's and Thunderbird's high and medium);
 * `parent` (UID of the task it is a step of); and `messageId`, the Message-ID of the mail it came from (its `mid:` URL).
 */
export function readTodo(todo: Component, zones: Component[] = []) {
  const due = time(first(todo, 'DUE'), zones)
  const status = text(todo, 'STATUS').toUpperCase()
  const completed = time(first(todo, 'COMPLETED'), zones)
  const priority = Number(text(todo, 'PRIORITY')) || 0
  const parent = todo.lines.find((l) => l.name === 'RELATED-TO' && (l.params.RELTYPE ?? 'PARENT').toUpperCase() === 'PARENT')
  // The first display or audio alarm: an absolute time, or an offset from the due time.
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

/** A stable ID for a file in a task's ATTACH line, derived from its name and content. */
export const fileId = (name: string, base64: string) => createHash('sha1').update(`${name}\n${base64}`).digest('hex').slice(0, 16)

/** The fallback name of a linked file: the last part of its URL path, else the host. */
const nameOfLink = (url: string) => {
  try {
    const { pathname, hostname } = new URL(url)
    return decodeURIComponent(pathname.split('/').filter(Boolean).pop() ?? '') || hostname
  } catch {
    return url
  }
}

/** Whether a line is an ATTACH linking to a file on the web (Drive, OneDrive) rather than embedding it. */
export const linksFile = (l: Line) => l.name === 'ATTACH' && /^https?:\/\//i.test(l.value)

/** The files an event links to as [{ name, url, type }]. */
export const filesOf = (event: Component): EventFile[] =>
  event.lines
    .filter(linksFile)
    .map((l) => ({ name: l.params.FILENAME || l.params['X-FILENAME'] || nameOfLink(l.value), url: l.value, type: l.params.FMTTYPE || null }))

export type EventFile = import('../api/calendar.js').EventFile

export const attachLine = ({ name, url, type }: { name?: string | null; url: string; type?: string | null }) => `ATTACH;FILENAME="${(name || nameOfLink(url)).replace(/"/g, "'")}"${type ? `;FMTTYPE=${type}` : ''}:${url}`

/** Reads a VEVENT; null when it has no readable start. */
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

/** An event's end from DTEND, or start plus DURATION; null when it has neither. */
function endOf(event: Component, zones: Component[], start: { at: string; allDay: boolean }) {
  const end = time(first(event, 'DTEND'), zones)
  if (end) return end.at
  const length = duration(text(event, 'DURATION'))
  if (length == null) return null
  if (start.allDay) return day(Date.parse(start.at) + Math.round(length / DAY) * DAY)
  return new Date(Date.parse(start.at) + length).toISOString()
}

/** Parses a DURATION such as P1D, PT1H30M or P2W into ms; null if invalid. */
export function duration(value: string | null | undefined) {
  const match = value?.match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/)
  if (!value || !match || value.endsWith('P') || value.endsWith('T')) return null
  const [, sign, w = 0, d = 0, h = 0, m = 0, s = 0] = match
  return (sign === '-' ? -1 : 1) * ((((+w * 7 + +d) * 24 + +h) * 60 + +m) * 60 + +s) * 1000
}

/** Whether the value is a real YYYY-MM-DD date; rejects 2026-02-30, which Date would roll over to 2 March. */
export const isDay = (value: unknown) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const at = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === value
}

/** The YYYY-MM-DD of a wall time read as UTC. */
export const day = (wall: number | string | Date) => new Date(wall).toISOString().slice(0, 10)

/**
 * Reads a DTSTART, DTEND or similar line as { wall, allDay, instant }: `wall` is the digits as a wall time read as UTC
 * (ms), `allDay` whether it is a date only, and `instant(wall)` converts a wall time in the line's zone to a real
 * instant, so repeats keep their time of day across daylight saving changes. The time may be UTC, in a named zone, in a
 * zone the calendar itself defines (Outlook, with names like "W. Europe Standard Time") or floating, meaning local time.
 * `value` reads one entry of a list, as in EXDATE.
 */
export function wallTime(line: Omit<Line, 'raw'> | null | undefined, zones: Component[] = [], value: string | undefined = line?.value): Wall | null {
  const match = value?.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/)
  if (!line || !match) return null
  const [, y, mo, d, h, mi, s, utc] = match
  if (h === undefined) return { wall: Date.UTC(+y, +mo - 1, +d), allDay: true, instant: localInstant }
  const wall = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s)
  if (utc) return { wall, allDay: false, instant: (w) => w }
  const tzid = line.params.TZID?.replace(/^\//, '')
  // An IANA zone name is resolved from the system database; a zone the calendar defines itself uses its own rules.
  if (tzid && namedOffset(tzid, wall) != null) return { wall, allDay: false, instant: (w) => w - (namedOffset(tzid, w) as number) }
  const zone = tzid && zones.find((z) => text(z, 'TZID') === line.params.TZID)
  if (zone && definedOffset(zone, wall) != null) return { wall, allDay: false, instant: (w) => w - (definedOffset(zone, w) ?? 0) }
  // Without a readable zone, the time is local.
  return { wall, allDay: false, instant: localInstant }
}

/** The instant (ms) of a wall time in the local time zone. */
function localInstant(wall: number) {
  const date = new Date(wall)
  return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()).getTime()
}

/** Reads a DTSTART or DTEND as { at, allDay }: `at` is YYYY-MM-DD for a date-only value, else an ISO instant. */
export function time(line: Omit<Line, 'raw'> | null | undefined, zones: Component[] = []) {
  const read = wallTime(line, zones)
  if (!read) return null
  return read.allDay ? { at: day(read.wall), allDay: true } : { at: new Date(read.instant(read.wall)).toISOString(), allDay: false }
}

const formats: Map<string, Intl.DateTimeFormat | null> = new Map()

/** The offset from UTC (ms) of a wall time `wall` (digits read as UTC) in an IANA zone; undefined for an unknown zone. */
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
  // A wall time that occurs twice (clocks put back) means its first occurrence (RFC 5545, 3.3.5): of the offsets a day
  // either side, take the largest one that is valid at the resulting instant.
  const holding = [offsetAt(wall - DAY), offsetAt(wall + DAY)].filter((o) => offsetAt(wall - o) === o)
  if (holding.length) return Math.max(...holding)
  // A wall time that doesn't exist (clocks put forward): the offset at the wall time read as UTC is close enough to find
  // the instant, and the offset there is the right one.
  return offsetAt(wall - offsetAt(wall))
}

/** The offset a VTIMEZONE gives a wall time: that of the STANDARD or DAYLIGHT part that began most recently before it. */
function definedOffset(zone: Component, wall: number): number | undefined {
  const year = new Date(wall).getUTCFullYear()
  let latest: { onset: number; to: number } | null = null
  for (const part of zone.children.filter((c) => c.name === 'STANDARD' || c.name === 'DAYLIGHT')) {
    const to = offsetOf(text(part, 'TZOFFSETTO'))
    // Onsets are wall times too, so they compare directly, except within the hour a change skips or repeats.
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
 * When a STANDARD or DAYLIGHT part begins in `year`, as a wall time read as UTC, from its yearly RRULE. Without a rule it
 * applies from its DTSTART on, so a zone with a single such part (Outlook's India or Tokyo, from 1601) is a fixed offset.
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
  // A rule whose UTC UNTIL has passed yields no later onset, since zones list their old rules next to the current ones.
  const until = rule.UNTIL && wallTime({ name: 'UNTIL', params: {}, value: rule.UNTIL })
  return until && onset - offsetOf(text(part, 'TZOFFSETFROM')) > until.instant(until.wall) ? null : onset
}

/** Folds a line longer than 75 octets onto continuation lines that start with a space, never splitting a UTF-8 character. */
export function fold(line: string) {
  const chunks: string[] = []
  let rest = Buffer.from(line)
  while (rest.length > 75) {
    let cut: number = chunks.length ? 74 : 75
    // Move back to a UTF-8 character boundary.
    while ((rest[cut] & 0xc0) === 0x80) cut--
    chunks.push(rest.subarray(0, cut).toString())
    rest = rest.subarray(cut)
  }
  chunks.push(rest.toString())
  return chunks.join('\r\n ')
}

/** A component's original lines with its children, nested between BEGIN and END. */
export const block: (c: Component) => string[] = (c): string[] => [`BEGIN:${c.name}`, ...c.lines.map((l) => l.raw), ...c.children.flatMap(block), `END:${c.name}`]

export const stamp = (date: Date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')

/** Escapes backslashes, semicolons, commas and line breaks for an iCalendar text value. */
export const escapeText = (value = '') => value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n')

/** A `;CN="…"` parameter for a person's name, or an empty string without one. */
export const cn = (name: string | null | undefined) => (name ?`;CN="${name.replace(/"/g, "'")}"` : '')

/** An instant as a YYYYMMDDTHHMMSS wall time in the IANA zone `zone`; null for an unknown zone. */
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

/** Whether the runtime knows this IANA zone. */
export const knownZone = (zone: string | null | undefined) => Boolean(zone) && wallIn(0, (zone as string)) != null

/** The IANA zone for a TZID, which may be an IANA name ("Europe/Berlin") or a Windows name ("W. Europe Standard Time"); null if unknown. */
export const ianaZone = (name: string | null | undefined) => (!name ? null : knownZone(name) ? name : ((windowsZones as Record<string, string>)[name] ?? null))

const offsetText = (ms: number) => {
  const minutes = Math.round(Math.abs(ms) / 60_000)
  return `${ms < 0 ? '-' : '+'}${String(Math.floor(minutes / 60)).padStart(2, '0')}${String(minutes % 60).padStart(2, '0')}`
}

/**
 * Builds a VTIMEZONE for an IANA zone around an instant, for servers that want one beside a zoned time: the offset
 * changes the system knows in that year and the next, each as a part without its own rule (unless it recurs yearly).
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
    // Binary-search the minute of the change within the day.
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
  // Changes that recur the same way in the second year (the last Sunday of March, the first of November) become yearly
  // rules, so a client reading the zone from here instead of by name gets them in every year.
  const half = parts.length / 2
  const rules = Number.isInteger(half) && half > 0 ? parts.slice(0, half).map((part, i) => yearlyRule(part, parts[i + half])) : []
  const yearly = rules.length > 0 && rules.every(Boolean)
  for (const [i, part] of (yearly ? parts.slice(0, half) : parts).entries()) {
    const kind = part.to > part.from ? 'DAYLIGHT' : 'STANDARD'
    // A part begins at the wall time it changes from. A yearly rule starts in 1970, as time zones usually do, so it
    // also holds in earlier years.
    const begins = stamp(new Date(part.at + part.from)).replace('Z', '')
    lines.push(`BEGIN:${kind}`, `DTSTART:${yearly ? `1970${begins.slice(4)}` : begins}`, ...(yearly ? [`RRULE:${rules[i]}`] : []), `TZOFFSETFROM:${offsetText(part.from)}`, `TZOFFSETTO:${offsetText(part.to)}`, `END:${kind}`)
  }
  lines.push('END:VTIMEZONE')
  return lines
}

export type ZoneChange = { at: number; from: number; to: number }

/** The yearly RRULE an offset change repeats by, when next year's change falls on the same weekday of the same month at the same hour; else null. */
function yearlyRule(part: ZoneChange, next: ZoneChange) {
  if (next.from !== part.from || next.to !== part.to) return null
  const [thisYear, nextYear] = [new Date(part.at + part.from), new Date(next.at + next.from)]
  const days = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  if (thisYear.getUTCMonth() !== nextYear.getUTCMonth() || thisYear.getUTCDay() !== nextYear.getUTCDay() || (thisYear.getTime() % DAY) !== (nextYear.getTime() % DAY)) return null
  const nth = (d: Date) => ({ first: Math.ceil(d.getUTCDate() / 7), last: d.getUTCDate() + 7 > days(d) })
  const [thisPos, nextPos] = [nth(thisYear), nth(nextYear)]
  const which = thisPos.last && nextPos.last ? -1 : thisPos.first === nextPos.first ? thisPos.first : null
  return which && `FREQ=YEARLY;BYMONTH=${thisYear.getUTCMonth() + 1};BYDAY=${which}${DAYS[thisYear.getUTCDay()]}`
}

/** A YYYYMMDDTHHMMSS wall time as ms, its digits read as UTC. */
export const wallMs = (wall: string) => Date.UTC(+wall.slice(0, 4), +wall.slice(4, 6) - 1, +wall.slice(6, 8), +wall.slice(9, 11), +wall.slice(11, 13), +wall.slice(13, 15))

/**
 * The instant (ms) of a wall time (ms, read as UTC) in the IANA zone `zone`. A wall time shown twice resolves to its
 * first occurrence, and one that is skipped to the hour after (see namedOffset), matching how times read from a
 * calendar are resolved.
 */
export function instantOf(wall: number, zone: string) {
  const offset = namedOffset(zone, wall)
  if (offset != null) return wall - offset
  let at = wall
  for (let i = 0; i < 2; i++) at = wall - (wallMs((wallIn(at, zone) as string)) - at)
  return at
}
