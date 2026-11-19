import { randomUUID } from 'node:crypto'
import { movedRule } from './recur.ts'
import { attachLine, block, calendarOf, clockMs, cn, DAY, day, first, linksFile, midOf, stamp, text, time, wallTime, zoneBlock, type Wall } from './ical.ts'
import { instantOf, knownZone, wallIn } from '../text/zones.ts'
import { components, contentLine, escapeText, fold, type Component, type Line } from '../text/contentlines.ts'
import { occurrencesOf } from './recur.ts'
import { ruleOfParts, ruleParts } from './rrule.ts'
import { isAddress } from '../text/addresses.ts'
import { hereZone } from '../text/dates.ts'
import { t } from '../text/words.ts'
import type { EventDraft } from '../api/calendar.js'

/*
 * Writes events as iCalendar, for calendars stored that way (CalDAV, see caldav.ts): creating an event, changing it,
 * changing or removing one occurrence of a repeating event, and answering an invitation. Each operation works on the
 * whole resource (a VCALENDAR with the event and its changed occurrences) and preserves whatever it doesn't understand.
 *
 * A draft is what the user gives an event: { summary, location, description, start, end, allDay, timeZone, guests,
 * reminders, repeat }. `start` and `end` are ISO instants, or YYYY-MM-DD dates for all-day events with `end` the day
 * after the last day. `timeZone` is the IANA zone the times were given in, `endTimeZone` the end's zone if different.
 * `guests` are [{ name, address }]. `reminders` are minutes before the start (negative for after it, such as an
 * all-day event's on the day); [] means never, and missing means Dispatch's default: ten minutes before a timed event,
 * none for an all-day one. `repeat` is an RRULE value (see ruleOf), or null for no repeat.
 */

export type Organizer = { name: string; address: string }

export type Patch = Partial<EventDraft>

const PRODID = 'PRODID:-//Dispatch//Dispatch//EN'
// Properties that belong to the series and are not copied onto a changed occurrence.
const SERIES = ['RRULE', 'RDATE', 'EXDATE', 'EXRULE', 'RECURRENCE-ID']
// Marks an event with no reminders; without it, an event with no VALARM gets Dispatch's default.
export const NO_ALARM = 'X-DISPATCH-NO-ALARM'
// Marks an event Gmail created from a mail; other apps can't give it other reminders.
export const FROM_GMAIL = 'X-DISPATCH-FROM-GMAIL'
// Marks a Google event whose organizer lets its guests change it.
export const GUESTS_MODIFY = 'X-DISPATCH-GUESTS-MODIFY'
// Marks an event of the Birthdays calendar as a birthday (the value, see contacts/details.ts) and, in BIRTHDAY_OF, whose by address.
export const BIRTHDAY = 'X-DISPATCH-BIRTHDAY'
export const BIRTHDAY_OF = 'X-DISPATCH-BIRTHDAY-OF'

const line: (raw: string) => Line = (raw): Line => ({ ...contentLine(raw), raw })
const write = (calendar: Component) => block(calendar).map(fold).join('\r\n') + '\r\n'
const ms = (at: string) => (at.length === 10 ? Date.parse(`${at}T00:00:00Z`) : Date.parse(at))

/** Whether the instant is the second time the zone's clock shows that wall time when clocks go back, which a TZID can't express. */
const isSecond = (instant: number, zone: string | null | undefined) => knownZone(zone) && instantOf(clockMs(instant, zone as string), zone as string) !== Math.floor(instant / 1000) * 1000

/**
 * Where a series that starts at `from` begins once one of its occurrences moves from `was` to `now` (all ms): as far
 * on the clock in `zone` as that occurrence moved, which across a daylight saving change isn't the time elapsed, or by
 * the time elapsed without a known zone. `wall` is that shift on the clock.
 */
export function movedSeries(from: number, was: number, now: number, zone: string | false | null | undefined) {
  if (!zone || !knownZone(zone)) return { begins: from + now - was, wall: now - was }
  const wall = clockMs(now, zone) - clockMs(was, zone)
  return { begins: instantOf(clockMs(from, zone) + wall, zone), wall }
}

/**
 * A start or end as an iCalendar line: a date, a wall time in an IANA zone, or else a UTC instant. UTC is also used for
 * the second occurrence of a wall time that repeats when clocks go back, since in the zone it would mean the first.
 */
export function timeLine(name: string, at: string, { allDay, zone }: { allDay?: boolean; zone?: string | null }) {
  if (allDay) return `${name};VALUE=DATE:${at.slice(0, 10).replace(/-/g, '')}`
  const wall = knownZone(zone) && !isSecond(Date.parse(at), zone) && wallIn(Date.parse(at), (zone as string))
  return wall ? `${name};TZID=${zone}:${wall}` : `${name}:${stamp(new Date(at))}`
}

/** An ATTENDEE line for a guest; RSVP is requested until they answer. */
const guestLine = ({ name, address }: { name?: string; address: string }, status = 'NEEDS-ACTION') =>
  `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=${status}${status === 'NEEDS-ACTION' ? ';RSVP=TRUE' : ''}${cn(name)}:mailto:${address}`
const addressOf = (l: Line) => l.value.replace(/^mailto:/i, '').toLowerCase()

/** A display VALARM firing `minutes` before the start, or after it when negative. */
const alarm = (minutes: number): Component => ({
  name: 'VALARM',
  lines: ['ACTION:DISPLAY', 'DESCRIPTION:Reminder', `TRIGGER:${minutes > 0 ? '-' : ''}PT${Math.abs(Math.round(minutes))}M`].map(line),
  children: [],
})

/** Adds a VTIMEZONE for `zone` to the calendar when a time uses it and the calendar has none yet. */
function needZone(calendar: Component, zone: string, around: number) {
  if (!knownZone(zone) || calendar.children.some((c) => c.name === 'VTIMEZONE' && text(c, 'TZID') === zone)) return
  const [made] = components(['BEGIN:VCALENDAR', ...zoneBlock(zone, around), 'END:VCALENDAR'].join('\r\n'))
  calendar.children.unshift(made.children[0])
}

/** The IANA zone of an event's DTSTART when the runtime knows it; kept when the event moves. */
const zoneOf = (event: Component) => {
  const tzid = first(event, 'DTSTART')?.params.TZID?.replace(/^\//, '')
  return knownZone(tzid) ? (tzid as string) : null
}

/** The zone a repeating event's days are counted in: its start's zone, or UTC when the start is in UTC; null when floating. */
export const seriesZone = (master: Component) => zoneOf(master) ?? (first(master, 'RRULE') && first(master, 'DTSTART')?.value.endsWith('Z') ? 'UTC' : null)

/**
 * Applies a draft's fields to a VEVENT: text, time, guests and reminders. `organizer` ({ name, address }) becomes the
 * ORGANIZER once there are guests. Returns whether the time or location changed, which guests are notified about.
 */
function apply(event: Component, calendar: Component, patch: Patch, { organizer } = ({} as { organizer?: Organizer })) {
  const set = (name: string, raw: string | null) => {
    const at = event.lines.findIndex((l) => l.name === name)
    event.lines = event.lines.filter((l) => l.name !== name)
    if (raw != null) event.lines.splice(at < 0 ? event.lines.length : at, 0, line(raw))
  }
  let moved = false
  for (const [field, name] of ([
    ['summary', 'SUMMARY'],
    ['location', 'LOCATION'],
    ['description', 'DESCRIPTION'],
  ] as ['summary' | 'location' | 'description', string][])) {
    if (typeof patch[field] !== 'string') continue
    if (field === 'location' && patch.location !== text(event, 'LOCATION')) moved = true
    set(name, patch[field].trim() ? `${name}:${escapeText(patch[field].trim())}` : null)
  }
  if (patch.mail) set('URL', `URL:${midOf(patch.mail.messageId)}`)
  if (patch.start) {
    const allDay = Boolean(patch.allDay)
    const zone = allDay ? null : (patch.timeZone ?? zoneOf(event))
    const endZone = allDay ? null : (patch.endTimeZone ?? zone)
    if (zone) needZone(calendar, zone, Date.parse(patch.start))
    const end = patch.end && ms(patch.end) > ms(patch.start) ? patch.end : allDay ? day(ms(patch.start) + DAY) : patch.start
    if (endZone && endZone !== zone) needZone(calendar, endZone, Date.parse(end))
    moved ||= patch.start !== time(first(event, 'DTSTART'))?.at || end !== time(first(event, 'DTEND'))?.at
    set('DTSTART', timeLine('DTSTART', patch.start, { allDay, zone }))
    set('DURATION', null)
    set('DTEND', timeLine('DTEND', end, { allDay, zone: endZone }))
  }
  if (Array.isArray(patch.guests)) {
    const before = new Map(event.lines.filter((l) => l.name === 'ATTENDEE').map((l) => [addressOf(l), l]))
    const ownAddress = organizer?.address.toLowerCase()
    event.lines = event.lines.filter((l) => l.name !== 'ATTENDEE')
    const guests = (patch.guests.filter((g) => g.address && g.address.toLowerCase() !== ownAddress) as { name?: string, address: string }[])
    // The organizer is added as an accepted attendee; a guest invited before keeps their answer.
    if (guests.length && organizer) {
      if (!first(event, 'ORGANIZER')) event.lines.push(line(`ORGANIZER${cn(organizer.name)}:mailto:${organizer.address}`))
      event.lines.push(before.get(organizer.address.toLowerCase()) ?? line(guestLine(organizer, 'ACCEPTED')))
    }
    for (const guest of guests) event.lines.push(before.get(guest.address.toLowerCase()) ?? line(guestLine(guest)))
    const organizes = first(event, 'ORGANIZER')
    if (!guests.length && organizer && organizes && addressOf(organizes) === ownAddress) set('ORGANIZER', null)
  }
  if (Array.isArray(patch.files)) {
    event.lines = [...event.lines.filter((l) => !linksFile(l)), ...patch.files.map((f) => line(attachLine(f)))]
  }
  if (Array.isArray(patch.reminders)) {
    event.children = event.children.filter((c) => c.name !== 'VALARM')
    set(NO_ALARM, patch.reminders.length ? null : `${NO_ALARM}:TRUE`)
    for (const minutes of patch.reminders) event.children.push(alarm(minutes))
  }
  const now = new Date()
  set('DTSTAMP', `DTSTAMP:${stamp(now)}`)
  set('LAST-MODIFIED', `LAST-MODIFIED:${stamp(now)}`)
  if (moved && first(event, 'SEQUENCE')) set('SEQUENCE', `SEQUENCE:${(Number(text(event, 'SEQUENCE')) || 0) + 1}`)
  return moved
}

/** A new event from a draft as its own VCALENDAR: { uid, ics }. */
export function newEvent(draft: Patch, { organizer, uid = `${randomUUID()}@dispatch` } = ({} as { organizer?: Organizer, uid?: string })) {
  const [calendar] = components(['BEGIN:VCALENDAR', 'VERSION:2.0', PRODID, 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT', `UID:${uid}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'))
  const event = calendar.children[0]
  // A repeating timed event gets a zone (this machine's if the draft has none) so it keeps its wall-clock time.
  const zone = draft.repeat && !draft.allDay && !draft.timeZone ? hereZone() : draft.timeZone
  apply(event, calendar, { summary: '', location: '', description: '', ...draft, ...(zone && { timeZone: zone }) }, { organizer })
  event.lines.splice(1, 0, line('SEQUENCE:0'))
  if (draft.repeat) repeatAs(calendar, event, draft.repeat)
  if (draft.repeat) pinned(calendar, event, zone)
  // VTIMEZONEs come before the events, as servers expect.
  calendar.children.sort((a, b) => Number(b.name === 'VTIMEZONE') - Number(a.name === 'VTIMEZONE'))
  return { uid, ics: write(calendar) }
}

/** The VEVENTs of one UID in a resource: the master (which has the rule) and the changed occurrences, keyed by occurrence key. */
function partsOf(calendar: Component, uid: string) {
  const zones = calendar.children.filter((c) => c.name === 'VTIMEZONE')
  const events = calendar.children.filter((c) => c.name === 'VEVENT' && text(c, 'UID') === uid)
  const master = events.find((e) => !first(e, 'RECURRENCE-ID')) ?? null
  const changes: Map<string | undefined, Component> = new Map(events.filter((e) => first(e, 'RECURRENCE-ID')).map((e) => [time(first(e, 'RECURRENCE-ID'), zones)?.at, e]))
  return { zones, master, changes, repeats: Boolean(master && (first(master, 'RRULE') || first(master, 'RDATE'))) }
}

/**
 * Rewrites a timed event's UTC or floating start and end in `zone`, so a rule it later gets repeats at the same wall
 * time there. A start that already has its own zone is left alone.
 */
function zoned(calendar: Component, event: Component, zone: string) {
  const start = first(event, 'DTSTART')
  if (!knownZone(zone) || !start || start.params.VALUE === 'DATE' || start.params.TZID) return
  const [from, to] = [time(start), time(first(event, 'DTEND'))]
  if (!from) return
  needZone(calendar, zone, Date.parse(from.at))
  event.lines = event.lines.map((l) => (l.name === 'DTSTART' ? line(timeLine('DTSTART', from.at, { zone })) : l.name === 'DTEND' && to ? line(timeLine('DTEND', to.at, { zone })) : l))
}

/** A line named `name` (RECURRENCE-ID, EXDATE) for the occurrence at `at`, written in the same form as the master's DTSTART. */
function likeStart(name: string, master: Component, at: string) {
  const start = (first(master, 'DTSTART') as Line)
  if (at.length === 10 || start.params.VALUE === 'DATE') return `${name};VALUE=DATE:${at.slice(0, 10).replace(/-/g, '')}`
  const tzid = start.params.TZID
  if (tzid && knownZone(tzid.replace(/^\//, ''))) return `${name};TZID=${tzid}:${wallIn(Date.parse(at), tzid.replace(/^\//, ''))}`
  return `${name}:${stamp(new Date(at))}`
}

/**
 * Handles a repeating event whose start is the second occurrence of a wall time that repeats when clocks go back in
 * `zone` (timeLine writes such a start in UTC). The rule is moved to start at the first occurrence, in the zone, so it
 * keeps its wall-clock time, and the real first occurrence becomes a changed occurrence at the second time, in UTC,
 * replacing any change made to it before.
 */
function pinned(calendar: Component, master: Component, zone: string | null | undefined) {
  const start = first(master, 'DTSTART')
  const from = time(start)
  if (!start?.value.endsWith('Z') || !(first(master, 'RRULE') || first(master, 'RDATE')) || !from || !zone || !isSecond(Date.parse(from.at), zone)) return
  const at = Date.parse(from.at)
  const end = time(first(master, 'DTEND'))
  const earlier = instantOf(clockMs(at, zone), zone)
  const key = new Date(earlier).toISOString()
  const occurrence: Component = { name: 'VEVENT', lines: master.lines.filter((l) => !SERIES.includes(l.name)), children: master.children.map((c) => ({ ...c })) }
  master.lines = master.lines.map((l) =>
    l.name === 'DTSTART' ? line(`DTSTART;TZID=${zone}:${wallIn(at, zone)}`) : l.name === 'DTEND' && end ? line(timeLine('DTEND', new Date(Date.parse(end.at) - at + earlier).toISOString(), { zone })) : l,
  )
  occurrence.lines.push(line(likeStart('RECURRENCE-ID', master, key)))
  const { changes } = partsOf(calendar, text(master, 'UID'))
  calendar.children = calendar.children.filter((c) => c !== changes.get(key)).concat(occurrence)
}

/**
 * Adds a separately changed occurrence `key` of a repeating event to its calendar: a copy of the event at the time it
 * `was`, identified (RECURRENCE-ID) by when the rule would have it start.
 */
function apartFrom(calendar: Component, master: Component, key: string, was: { start: string; end: string | null }) {
  const occurrence: Component = { name: 'VEVENT', lines: master.lines.filter((l) => !SERIES.includes(l.name)), children: master.children.map((c) => ({ ...c })) }
  occurrence.lines.push(line(likeStart('RECURRENCE-ID', master, key)))
  apply(occurrence, calendar, { start: was.start, end: was.end ?? undefined, allDay: was.start.length === 10 })
  calendar.children.push(occurrence)
  return occurrence
}

// Properties in which a changed occurrence may differ from its event and still equal the occurrence the rule produces.
const OWN = [...SERIES, 'DTSTART', 'DTEND', 'DURATION', 'DTSTAMP', 'LAST-MODIFIED', 'SEQUENCE']

/**
 * Whether `change` is a changed occurrence that adds nothing to its event: same start as its key, same length, same
 * other fields and reminders. Such a leftover remains from a series whose start was the second occurrence of a repeated
 * wall time (see pinned) once the series has moved.
 */
function needless(change: Component, master: Component, zones: Component[]) {
  const key = first(change, 'RECURRENCE-ID')
  if (change === master || !key || text(change, 'UID') !== text(master, 'UID')) return false
  const [at, from, to] = [time(key, zones), time(first(change, 'DTSTART'), zones), time(first(change, 'DTEND'), zones)]
  const [start, end] = [time(first(master, 'DTSTART'), zones), time(first(master, 'DTEND'), zones)]
  if (!at || !from || !to || !start || !end || from.at !== at.at || ms(to.at) - ms(from.at) !== ms(end.at) - ms(start.at)) return false
  return contentOf(change) === contentOf(master)
}

/** An event's content apart from timing and repetition, as a comparable string. */
const contentOf = (event: Component) => block({ ...event, lines: event.lines.filter((l) => !OWN.includes(l.name)).sort((a, b) => a.raw.localeCompare(b.raw)) }).join('\n')

/**
 * Whether `change` is the first occurrence of a series that starts at the second occurrence of a repeated wall time,
 * kept as a changed occurrence only for that reason (see pinned). It stands for the series' start when all occurrences move.
 */
function twin(change: Component, master: Component, zones: Component[]) {
  const key = first(change, 'RECURRENCE-ID')
  const start = first(master, 'DTSTART')
  const from = first(change, 'DTSTART')
  const zone = start?.params.TZID?.replace(/^\//, '')
  if (!start || !zone || !key || !from?.value.endsWith('Z') || !knownZone(zone) || time(key, zones)?.at !== time(start, zones)?.at) return false
  const at = Date.parse((time(from) as { at: string }).at)
  return isSecond(at, zone) && wallIn(at, zone) === start.value && contentOf(change) === contentOf(master)
}

/** A time line moved by `by` ms (whole days for a date), written in its original form: zoned, UTC or date. */
function shifted(l: Line, zones: Component[], by: number, { wall = by, zone } = ({} as { wall?: number, zone?: string })) {
  const values = l.value.split(',').map((value) => {
    const read = wallTime(l, zones, value.trim())
    if (!read) return value
    if (read.allDay) return day(read.wall + Math.round(by / DAY) * DAY).replace(/-/g, '')
    // Moved by `wall` ms on the event's zone clock, so a daylight saving change in between doesn't shift the time.
    const instant = value.endsWith('Z') ? (zone ? instantOf(clockMs(read.wall, zone) + wall, zone) : read.wall + by) : read.instant(read.wall + wall)
    const tzid = l.params.TZID?.replace(/^\//, '')
    if (value.endsWith('Z') || !tzid) return value.endsWith('Z') ? stamp(new Date(instant)) : wallIn(instant, hereZone())
    return knownZone(tzid) ? wallIn(instant, tzid) : stamp(new Date(instant))
  })
  const utc = !l.params.VALUE && l.params.TZID && !knownZone(l.params.TZID.replace(/^\//, ''))
  const params = Object.entries(l.params).filter(([k]) => !(utc && k === 'TZID'))
  return line(`${l.name}${params.map(([k, v]) => `;${k}=${/[;:,]/.test(v) ? `"${v}"` : v}`).join('')}:${values.join(',')}`)
}

/** The day (midnight, ms) a time line's value falls on, as written: in its zone, in UTC, or as a date. */
const dayOf = (l: Line, zones: Component[], value = l.value) => Math.floor((wallTime(l, zones, value) as Wall).wall / DAY) * DAY

/** An instant as a wall time (ms) in the zone of time line `l`: its TZID, UTC, or else the local zone. */
function wallOf(instant: number, l: Line) {
  const tzid = l.params.TZID?.replace(/^\//, '')
  if (tzid && knownZone(tzid)) return clockMs(instant, tzid)
  if (l.value.endsWith('Z')) return instant
  return clockMs(instant, hereZone())
}

const digits = (wall: number) => day(wall).replace(/-/g, '')

/** A time line moved `by` ms later in days, keeping the time of day. */
function redated(l: Line, zones: Component[], by: number) {
  if (!by) return l
  const values = l.value.split(',').map((value) => `${digits(dayOf(l, zones, value.trim()) + by)}${value.trim().slice(8)}`)
  return line(`${l.name}${Object.entries(l.params).map(([k, v]) => `;${k}=${/[;:,]/.test(v) ? `"${v}"` : v}`).join('')}:${values.join(',')}`)
}

/** Rewrites an event's RRULE after its start moved from line `before`: the days it picks shift by as many days as the start. */
function rerule(event: Component, before: Line, zones: Component[]) {
  const [from, to] = [dayOf(before, zones), dayOf((first(event, 'DTSTART') as Line), zones)]
  event.lines = event.lines.map((l) => (l.name === 'RRULE' ? line(`RRULE:${movedRule(l.value, from, to)}`) : l))
}

/**
 * Rewrites a RECURRENCE-ID or EXDATE in the form of `start` (a DTSTART): each day moved `by` ms, as a date alone or at
 * the start's time of day in its zone. Used for events that changed from all-day to timed, or back.
 */
function retimed(l: Line, start: Line, zones: Component[], by: number) {
  const values = l.value.split(',').map((value) => `${digits(dayOf(l, zones, value.trim()) + by)}${start.value.slice(8)}`)
  const params = Object.entries(start.params).map(([k, v]) => `;${k}=${/[;:,]/.test(v) ? `"${v}"` : v}`)
  return line(`${l.name}${params.join('')}:${values.join(',')}`)
}

/**
 * Changes an occurrence of event `uid` in a resource. With `which` 'one' only that occurrence changes (`key` is its
 * RECURRENCE-ID value, `was` its { start, end }); with 'all' the event and every occurrence change and move by the same
 * shift as this one. Returns { ics, moved }.
 */
export function changeEvent(ics: string, { uid, key, was }: { uid: string; key?: string; was?: { start: string; end: string | null } }, { repeat, ...patch }: Patch, { which = 'all', organizer }: { which?: string; organizer?: Organizer } = {}): { ics: string; moved: boolean } {
  const [calendar] = components(ics).filter((c) => c.name === 'VCALENDAR')
  if (!calendar) throw new Error(t('That event can no longer be read.'))
  const { zones, master, changes, repeats } = partsOf(calendar, uid)
  // The repeat rule belongs to the whole event: apply it after all occurrences have moved with this one.
  if (repeat !== undefined && which === 'all' && master) {
    const { ics: moved, ...rest } = changeEvent(ics, { uid, key, was }, patch, { which, organizer })
    const [after] = components(moved).filter((c) => c.name === 'VCALENDAR')
    const event = (partsOf(after, uid).master as Component)
    // An event at the second occurrence of a repeated wall time has its start in UTC while its end is still in its zone.
    const ends = first(event, 'DTEND')?.params.TZID?.replace(/^\//, '')
    const zone = patch.timeZone ?? (ends && knownZone(ends) ? ends : hereZone())
    if (repeat) zoned(after, event, zone)
    repeatAs(after, event, repeat)
    if (repeat) pinned(after, event, zone)
    if (first(event, 'SEQUENCE')) event.lines = event.lines.map((l) => (l.name === 'SEQUENCE' ? line(`SEQUENCE:${(Number(l.value) || 0) + 1}`) : l))
    return { ...rest, ics: write(after), moved: true }
  }
  const edited = changes.get(key)
  let target = edited ?? (which === 'one' && repeats ? null : master)
  // Moving all occurrences from a changed one moves the rule itself, and that occurrence with it.
  if (which === 'all' && target && master && ((repeats && patch.start && was) || twin(target, master, zones))) target = master
  if (!target && which === 'one' && master) target = apartFrom(calendar, master, key as string, was as { start: string; end: string | null })
  if (!target) throw new Error(t('That event is no longer in the calendar.'))
  if (which === 'all' && repeats && target === master && patch.start && was) {
    // The rule moves with the occurrence, and so do its changed occurrences and EXDATEs.
    const by = ms(patch.start) - ms(was.start)
    const length = ms(patch.end ?? patch.start) - ms(patch.start)
    const allDay = Boolean(patch.allDay)
    const start = time(first(master, 'DTSTART'), zones)
    if (start && start.allDay === allDay) {
      // Shift by the wall-clock difference in the event's zone, not by elapsed hours, which differ by one across a
      // daylight saving change.
      const before = (first(master, 'DTSTART') as Line)
      const zone = [patch.timeZone, before.params.TZID?.replace(/^\//, '')].find((z) => !allDay && knownZone(z))
      const { begins: starts, wall } = movedSeries(ms(start.at), ms(was.start), ms(patch.start), zone)
      let begins = allDay ? day(ms(start.at) + Math.round(by / DAY) * DAY) : new Date(starts).toISOString()
      // When moved to the second occurrence of a repeated wall time, the first occurrence is that one, not the earlier one.
      if (zone && !allDay && wallIn(ms(begins), zone) === wallIn(ms(patch.start), zone)) begins = patch.start
      const ends = allDay ? day(ms(begins) + Math.max(DAY, Math.round(length / DAY) * DAY)) : new Date(ms(begins) + length).toISOString()
      const moved = apply(master, calendar, { ...patch, start: begins, end: ends }, { organizer })
      rerule(master, before, zones)
      master.lines = master.lines.map((l) => (l.name === 'EXDATE' ? shifted(l, zones, by, { wall, zone }) : l))
      const { start: _s, end: _e, allDay: _a, timeZone: _t, ...contentPatch } = patch
      for (const change of changes.values()) {
        change.lines = change.lines.map((l) => (['RECURRENCE-ID', 'DTSTART', 'DTEND'].includes(l.name) ? shifted(l, zones, by, { wall, zone }) : l))
        apply(change, calendar, change === edited ? patch : contentPatch, { organizer })
      }
      calendar.children = calendar.children.filter((c) => !needless(c, master, zones))
      pinned(calendar, master, zone)
      return { ics: write(calendar), moved }
    }
    // From all-day to timed, or back: the event keeps its days, shifted by as many days as this occurrence moved, and so
    // do its EXDATEs and changed occurrences, rewritten in the form of the new start.
    const before = (first(master, 'DTSTART') as Line)
    const firstDay = dayOf(before, zones)
    const wasDay = was.start.length === 10 ? ms(was.start) : Math.floor(wallOf(ms(was.start), before) / DAY) * DAY
    const moved = apply(master, calendar, patch, { organizer })
    const starts = (first(master, 'DTSTART') as Line)
    const days = dayOf(starts, zones) - wasDay
    const like = (l: Line) => retimed(l, starts, zones, days)
    master.lines = master.lines.map((l) => (['DTSTART', 'DTEND'].includes(l.name) ? redated(l, zones, firstDay - wasDay) : l.name === 'EXDATE' ? like(l) : l))
    rerule(master, before, zones)
    const { start: _s, end: _e, allDay: _a, timeZone: _t, ...contentPatch } = patch
    for (const change of changes.values()) {
      const key = (first(change, 'RECURRENCE-ID') as Line)
      // A change still at its occurrence's original time follows the new time; one moved elsewhere keeps its new position.
      const kept = first(change, 'DTSTART')?.value === key.value
      const recurrence = like(key)
      change.lines = change.lines.map((l) => (l.name === 'RECURRENCE-ID' ? recurrence : l))
      if (kept) {
        const to = dayOf(recurrence, zones) - dayOf((first(master, 'DTSTART') as Line), zones)
        change.lines = change.lines.map((l) => (['DTSTART', 'DTEND'].includes(l.name) ? redated(first(master, l.name) ?? l, zones, to) : l))
      }
      apply(change, calendar, change === edited ? patch : contentPatch, { organizer })
    }
    return { ics: write(calendar), moved }
  }
  const moved = apply(target, calendar, patch, { organizer })
  if (which === 'all' && repeats) {
    // Changes to content (not timing) apply to every occurrence.
    const { start: _s, end: _e, allDay: _a, timeZone: _t, ...contentPatch } = patch
    for (const other of [master, ...changes.values()]) if (other && other !== target) apply(other, calendar, contentPatch, { organizer })
  }
  return { ics: write(calendar), moved }
}

// --- Repeats

const RULE_PARTS = ['FREQ', 'INTERVAL', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'BYSETPOS', 'COUNT', 'UNTIL', 'WKST']
const FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']

/**
 * Validates and normalizes a rule sent by the UI, keeping only the RULE_PARTS in their usual order. Returns null for
 * no rule and throws for anything that isn't a valid rule.
 */
export function ruleOf(value: string | null | undefined) {
  if (value == null || value === '') return null
  const rule = ruleParts(value)
  const INVALID = 'That is not a way an event can repeat.'
  if (Object.entries(rule).some(([k, v]) => !RULE_PARTS.includes(k) || !/^[A-Z0-9,+-]+$/.test(v))) throw new Error(INVALID)
  if (!FREQUENCIES.includes(rule.FREQ) || (rule.COUNT && rule.UNTIL)) throw new Error(INVALID)
  if (['INTERVAL', 'COUNT'].some((k) => k in rule && !(/^\d{1,4}$/.test(rule[k]) && +rule[k] > 0))) throw new Error(INVALID)
  if (rule.UNTIL && !/^\d{8}(T\d{6}Z?)?$/.test(rule.UNTIL)) throw new Error(INVALID)
  return ruleOfParts(Object.fromEntries(RULE_PARTS.filter((k) => k in rule).map((k) => [k, rule[k]])))
}

/**
 * Rewrites a rule's UNTIL in the form RFC 5545 requires for the event's start: a date for all-day events, else a UTC
 * instant. A date-only UNTIL on a timed event means the end of that day in `zone` (default: the local zone).
 */
export function untilFor<R extends string | null | undefined>(rule: R, { allDay, zone }: { allDay?: boolean; zone?: string | null }): R {
  const until = rule && ruleParts(rule).UNTIL
  if (!until) return rule
  let value = until.slice(0, 8)
  if (!allDay && until.endsWith('Z')) value = until
  else if (!allDay) {
    const read = (wallTime({ name: 'UNTIL', params: zone && knownZone(zone) ? { TZID: zone } : {}, value: until.length === 8 ? `${until}T235959` : until }) as Wall)
    value = stamp(new Date(read.instant(read.wall)))
  }
  return (ruleOfParts({ ...ruleParts(rule), UNTIL: value }) as R)
}

/** Sets the event's RRULE (placed after its times); with a null rule it becomes a single event and its changed occurrences are removed. */
function repeatAs(calendar: Component, event: Component, rule: string | null) {
  event.lines = event.lines.filter((l) => l.name !== 'RRULE' && (rule || !['RDATE', 'EXDATE'].includes(l.name)))
  if (rule) {
    const after = Math.max(event.lines.findIndex((l) => l.name === 'DTEND' || l.name === 'DURATION'), event.lines.findIndex((l) => l.name === 'DTSTART'))
    event.lines.splice(after + 1, 0, line(`RRULE:${rule}`))
  } else {
    const uid = text(event, 'UID')
    calendar.children = calendar.children.filter((c) => !(c !== event && c.name === 'VEVENT' && text(c, 'UID') === uid))
  }
}

/** How many occurrences the rule produces before `key`, counted as COUNT does (EXDATEs included). */
function countBefore(master: Component, zones: Component[], key: string) {
  const bare = { ...master, lines: master.lines.filter((l) => !['EXDATE', 'RDATE'].includes(l.name)) }
  const start = (time(first(master, 'DTSTART'), zones) as { at: string })
  return occurrencesOf(bare, zones, ms(start.at) - DAY, ms(key) + 2 * DAY).filter((o) => o.key < key).length
}

/**
 * Splits an event's rule at occurrence `key` into `before` (ends before it) and `after` (for the occurrences from it on,
 * with COUNT reduced by the number that came before). Null when `key` is the first occurrence or there is no rule.
 */
export function splitRule(master: Component, zones: Component[], key: string) {
  const rrule = first(master, 'RRULE')
  const start = time(first(master, 'DTSTART'), zones)
  if (!rrule || !start || key <= start.at) return null
  const { COUNT, UNTIL: _, ...rest } = ruleParts(rrule.value)
  // A timed series ends on the previous day in its zone, as the editor's "last day" does (not one second before the
  // occurrence, which would name the occurrence's own day).
  const zone = seriesZone(master) ?? hereZone()
  const before = day(clockMs(ms(key), zone) - DAY).replace(/-/g, '')
  const until = start.allDay ? day(ms(key) - DAY).replace(/-/g, '') : (untilFor(`FREQ=DAILY;UNTIL=${before}`, { allDay: false, zone }).match(/UNTIL=(\w+)/) as RegExpMatchArray)[1]
  return {
    before: ruleOfParts({ ...rest, UNTIL: until }),
    after: COUNT ? ruleOfParts({ ...rest, COUNT: Math.max(1, Number(COUNT) - countBefore(master, zones, key)) }) : rrule.value,
  }
}

/** The occurrence key of an EXDATE value: the start of the occurrence it excludes, as an ISO instant or a date. */
function keyOf(l: Line, zones: Component[], value: string) {
  const read = wallTime(l, zones, value.trim())
  return !read ? '' : read.allDay ? day(read.wall) : new Date(read.instant(read.wall)).toISOString()
}

/**
 * Ends a repeating event before occurrence `key` in the parsed `calendar`: shortens its rule and removes the EXDATEs and
 * changed occurrences from `key` on. Those are returned as { changes, exdates } for a continuing event to adopt. Null when
 * `key` is the first occurrence.
 */
function cut(calendar: Component, uid: string, key: string) {
  const { zones, master, changes } = partsOf(calendar, uid)
  const split = master && splitRule(master, zones, key)
  if (!master || !split) return null
  const later = (k: string) => (k.length === 10 || key.length === 10 ? k.slice(0, 10) >= key.slice(0, 10) : k >= key)
  const exdates: Line[] = []
  master.lines = master.lines.flatMap((l) => {
    if (l.name === 'RRULE') return [line(`RRULE:${split.before}`)]
    if (l.name !== 'EXDATE') return [l]
    const values = l.value.split(',')
    const [gone, kept] = [values.filter((v) => later(keyOf(l, zones, v))), values.filter((v) => !later(keyOf(l, zones, v)))]
    const params = Object.entries(l.params).map(([k, v]) => `;${k}=${/[;:,]/.test(v) ? `"${v}"` : v}`).join('')
    if (gone.length) exdates.push(line(`EXDATE${params}:${gone.join(',')}`))
    return kept.length ? [line(`EXDATE${params}:${kept.join(',')}`)] : []
  })
  const moving = [...changes].filter(([k]) => k !== undefined && later(k)).map(([, c]) => c)
  calendar.children = calendar.children.filter((c) => !moving.includes(c))
  const now = stamp(new Date())
  master.lines = master.lines.map((l) => (l.name === 'DTSTAMP' ? line(`DTSTAMP:${now}`) : l.name === 'SEQUENCE' ? line(`SEQUENCE:${(Number(l.value) || 0) + 1}`) : l))
  return { split, changes: moving, exdates, master, zones }
}

/**
 * Changes an occurrence of a repeating event and all later ones: the event ends before it, and a new event (`made`, with
 * UID `newUid`) continues from it with the same rule and the later changed occurrences and EXDATEs, modified by `patch`
 * as changing all of them would. Returns { ics, made: { uid, ics }, moved }; null for the first occurrence, where
 * changing all occurrences is equivalent.
 */
export function splitEvent(ics: string, { uid, key, was }: { uid: string; key: string; was?: { start: string; end: string | null } }, patch: Patch, { organizer, newUid = `${randomUUID()}@dispatch` } = ({} as { organizer?: Organizer, newUid?: string })) {
  const [calendar] = components(ics).filter((c) => c.name === 'VCALENDAR')
  if (!calendar) throw new Error(t('That event can no longer be read.'))
  const found = cut(calendar, uid, key)
  if (!found) return null
  const { split, changes, exdates, master, zones } = found
  const start = (time(first(master, 'DTSTART'), zones) as { at: string })
  const end = time(first(master, 'DTEND'), zones)
  const length = end ? ms(end.at) - ms(start.at) : 0
  const ends = key.length === 10 ? day(ms(key) + length) : new Date(ms(key) + length).toISOString()
  const renamed = (l: Line) => (l.name === 'UID' ? line(`UID:${newUid}`) : l)
  // The continuing event is a copy of the original starting at the occurrence.
  const fresh: Component = {
    name: 'VEVENT',
    lines: master.lines.flatMap((l) => {
      if (l.name === 'DTSTART') return [line(likeStart('DTSTART', master, key))]
      if (l.name === 'DTEND') return [line(likeStart('DTEND', master, ends))]
      if (l.name === 'RRULE') return [line(`RRULE:${split.after}`), ...exdates]
      if (l.name === 'SEQUENCE') return [line('SEQUENCE:0')]
      return l.name === 'EXDATE' ? [] : [renamed(l)]
    }),
    children: master.children.map((c) => ({ ...c })),
  }
  const [made] = components(['BEGIN:VCALENDAR', 'VERSION:2.0', PRODID, 'CALSCALE:GREGORIAN', 'END:VCALENDAR'].join('\r\n'))
  made.children = [...zones, fresh, ...changes.map((c) => ({ ...c, lines: c.lines.map(renamed) }))]
  const changed = changeEvent(write(made), { uid: newUid, key, was }, patch, { which: 'all', organizer })
  return { ics: write(calendar), made: { uid: newUid, ics: changed.ics }, moved: true }
}

/** Ends a repeating event before occurrence `key`, dropping its changed occurrences from then on; null when that is the first occurrence, leaving nothing. */
export function endingBefore(ics: string, { uid, key }: { uid: string; key: string }) {
  const [calendar] = components(ics).filter((c) => c.name === 'VCALENDAR')
  return calendar && cut(calendar, uid, key) ? write(calendar) : null
}

/**
 * Removes an occurrence of a repeating event from a resource by adding an EXDATE; for a non-repeating or single event it
 * removes the event itself. Returns the resource's iCalendar, or null when nothing is left.
 */
export function withoutOccurrence(ics: string, { uid, key }: { uid: string; key: string }) {
  const [calendar] = components(ics).filter((c) => c.name === 'VCALENDAR')
  if (!calendar) return null
  const { zones, master, repeats } = partsOf(calendar, uid)
  const isChange = (c: Component) => c.name === 'VEVENT' && text(c, 'UID') === uid && time(first(c, 'RECURRENCE-ID'), zones)?.at === key
  if (!repeats || !master) calendar.children = calendar.children.filter((c) => !(c.name === 'VEVENT' && text(c, 'UID') === uid && (c === master || isChange(c))))
  else {
    calendar.children = calendar.children.filter((c) => !isChange(c))
    master.lines.push(line(likeStart('EXDATE', master, key)))
    master.lines = master.lines.filter((l) => l.name !== 'DTSTAMP').concat(line(`DTSTAMP:${stamp(new Date())}`))
  }
  return calendar.children.some((c) => c.name === 'VEVENT') ? write(calendar) : null
}

/**
 * Sets the PARTSTAT of the attendee whose address is in `addresses` on event `uid` and each of its changed occurrences.
 * With `which` 'one', only on occurrence `key`, which becomes a separately changed occurrence (at the time it `was`) if
 * it isn't one yet. With `tell` false, ORGANIZER gets SCHEDULE-AGENT=CLIENT so the server doesn't notify the organizer
 * (RFC 6638). Null when they aren't invited.
 */
export function answerIn(ics: string, { uid, key, was }: { uid: string; key?: string; was?: { start: string; end: string | null } }, addresses: Set<string>, answer: string, { tell = true, which = 'all' }: { tell?: boolean; which?: 'one' | 'all' } = {}) {
  const [calendar] = components(ics).filter((c) => c.name === 'VCALENDAR')
  if (!calendar) return null
  const isOwn = (l: Line) => l.name === 'ATTENDEE' && addresses.has(addressOf(l))
  const { master, changes, repeats } = partsOf(calendar, uid)
  const answered =
    which === 'one' && repeats && master && key && was
      ? [changes.get(key) ?? apartFrom(calendar, master, key, was)]
      : [master, ...changes.values()]
  const events = answered.filter((e): e is Component => Boolean(e?.lines.some(isOwn)))
  if (!events.length) return null
  const written = (l: Line, params: Record<string, string>) => line(`${l.name}${Object.entries(params).map(([k, v]) => `;${k}=${/[;:,]/.test(v) ? `"${v}"` : v}`).join('')}:${l.value}`)
  for (const event of events) {
    event.lines = event.lines.map((l) => {
      if (l.name === 'ORGANIZER' && (!tell || l.params['SCHEDULE-AGENT'])) {
        const { 'SCHEDULE-AGENT': _, ...params } = l.params
        return written(l, tell ? params : { ...params, 'SCHEDULE-AGENT': 'CLIENT' })
      }
      if (!isOwn(l)) return l
      const { RSVP: _, ...params } = l.params
      return written(l, { ...params, PARTSTAT: answer.toUpperCase() })
    })
  }
  return write(calendar)
}

/** The attendees of an event in a resource as [{ name, address }], excluding the `ownAddress`. */
export function guestsOf(ics: string, uid: string, ownAddress: string | null | undefined) {
  const read = calendarOf(ics)
  const event = read?.events.find((e) => text(e, 'UID') === uid && !first(e, 'RECURRENCE-ID')) ?? read?.events.find((e) => text(e, 'UID') === uid)
  return (event?.lines ?? [])
    .filter((l) => l.name === 'ATTENDEE' && addressOf(l) !== ownAddress?.toLowerCase())
    .map((l) => ({ name: l.params.CN && !l.params.CN.includes('@') ? l.params.CN : '', address: addressOf(l) }))
}

/** Whether `ownAddress` organizes the event in a resource, or nobody does (the user's own event). */
export function organizes(ics: string, uid: string, ownAddress: string | null | undefined) {
  const event = calendarOf(ics)?.events.find((e) => text(e, 'UID') === uid)
  const organizer = event && first(event, 'ORGANIZER')
  return !organizer || addressOf(organizer) === ownAddress?.toLowerCase()
}

const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/
const isTime = (value: unknown, allDay: boolean) => typeof value === 'string' && (allDay ? DAY_TEXT.test(value) : !Number.isNaN(Date.parse(value)) && !DAY_TEXT.test(value))

/** Validates a request body into a draft with only the draft's fields; throws for unreadable times. */
export function draftOf(body: Record<string, any> = {}): Patch {
  const draft: Patch = {}
  for (const field of (['summary', 'location', 'description'] as const)) if (typeof body[field] === 'string') draft[field] = body[field].slice(0, 20_000)
  if (body.start != null) {
    draft.allDay = Boolean(body.allDay)
    if (!isTime(body.start, draft.allDay) || (body.end != null && !isTime(body.end, draft.allDay))) throw new Error(t('That is not a time an event can have.'))
    draft.start = draft.allDay ? body.start : new Date(body.start).toISOString()
    if (body.end != null) draft.end = draft.allDay ? body.end : new Date(body.end).toISOString()
    if (draft.end && ms(draft.end) < ms((draft.start as string))) throw new Error(t('An event cannot end before it starts.'))
    if (typeof body.timeZone === 'string' && knownZone(body.timeZone)) draft.timeZone = body.timeZone
    if (!draft.allDay && typeof body.endTimeZone === 'string' && knownZone(body.endTimeZone)) draft.endTimeZone = body.endTimeZone
  }
  if (Array.isArray(body.guests)) {
    draft.guests = body.guests
      .filter((g) => typeof g?.address === 'string' && isAddress(g.address.trim()))
      .map((g) => ({ name: typeof g.name === 'string' ? g.name.trim() : '', address: g.address.trim().toLowerCase() }))
  }
  // At most five (Google's limit), from four weeks before the start to a day after.
  if (Array.isArray(body.reminders))
    draft.reminders = [...new Set(body.reminders.filter((m) => Number.isFinite(m) && m >= -1440 && m <= 40320).map(Math.round))].sort((a, b) => a - b).slice(0, 5)
  if (body.meeting === true) draft.meeting = true
  // Files linked on the web, at most 25 (Google's limit).
  if (Array.isArray(body.files)) {
    draft.files = body.files
      .filter((f) => typeof f?.url === 'string' && /^https:\/\/\S+$/i.test(f.url))
      .slice(0, 25)
      .map((f) => ({ name: typeof f.name === 'string' ? f.name.trim().slice(0, 255) : '', url: f.url, type: typeof f.type === 'string' && /^[\w.+-]+\/[\w.+-]+$/.test(f.type) ? f.type : null }))
  }
  if ('repeat' in body) draft.repeat = ruleOf(body.repeat)
  if (typeof body.mail?.messageId === 'string' && body.mail.messageId.trim())
    draft.mail = { messageId: body.mail.messageId.trim(), subject: typeof body.mail.subject === 'string' ? body.mail.subject.slice(0, 1000) : null }
  return draft
}
