import { randomUUID } from 'node:crypto'
import { movedRule } from './recur.ts'
import { attachLine, block, calendarOf, cn, components, contentLine, DAY, day, escapeText, first, fold, instantOf, knownZone, linksFile, midOf, stamp, text, time, wallIn, wallMs, wallTime, zoneBlock } from './ical.ts'
import { occurrencesOf } from './recur.ts'
import { ruleOfParts, ruleParts } from './rrule.ts'
import { isAddress } from '../mail/addresses.ts'
import { t } from '../words.ts'

/*
 * Events written as iCalendar, for the calendars kept that way (CalDAV's, see caldav.js): a new one, one changed, an
 * occurrence of a repeating one changed or taken away, and an answer to one. Each works on the whole resource, a
 * calendar of the event and the occurrences it changes, and keeps what it does not know of it as it came.
 *
 * What the user gives an event, a draft: { summary, location, description, start, end, allDay, timeZone, guests,
 * reminders, repeat }. `start` and `end` are ISO instants, or days (YYYY-MM-DD) when it is all day, the end the day after
 * its last; `timeZone` is the IANA zone they were given in, `endTimeZone` the end's where it differs; `guests` are [{ name, address }]; `reminders` are how many
 * minutes before it starts to be reminded, each time (less than nothing for after it starts, as an all-day event's on the
 * day), [] for never, and missing for Dispatch's own: ten minutes before a timed event, none for an all-day one; `repeat`
 * is how it repeats, an RRULE's value (see ruleOf), or null for not at all.
 */

export type Organizer = { name: string; address: string }

export type Patch = Partial<import('../api/calendar.js').EventDraft>

export type Component = import('./ical.ts').Component

export type Line = import('./ical.ts').Line

const PRODID = 'PRODID:-//Dispatch//Dispatch//EN'
// Fields an occurrence changed apart from its event does not repeat.
const SERIES = ['RRULE', 'RDATE', 'EXDATE', 'EXRULE', 'RECURRENCE-ID']
// What says an event has no reminder, where no VALARM would mean Dispatch's own.
export const NO_ALARM = 'X-DISPATCH-NO-ALARM'
// What says Gmail made an event from a mail, which other apps may only give other reminders.
export const FROM_GMAIL = 'X-DISPATCH-FROM-GMAIL'
// What says an event of the Birthdays calendar is someone's birthday (details.ts's), and whose, by their address.
export const BIRTHDAY = 'X-DISPATCH-BIRTHDAY'
export const BIRTHDAY_OF = 'X-DISPATCH-BIRTHDAY-OF'

const line: (raw: string) => Line = (raw): Line => ({ ...contentLine(raw), raw })
const write = (calendar: Component) => block(calendar).map(fold).join('\r\n') + '\r\n'
const here = () => Intl.DateTimeFormat().resolvedOptions().timeZone
const ms = (at: string) => (at.length === 10 ? Date.parse(`${at}T00:00:00Z`) : Date.parse(at))
/** A wall time in an IANA zone the system knows, as YYYYMMDDTHHMMSS. */
const wallInKnown = (instant: number | string, zone: string) => (wallIn(instant, zone) as string)

/**
 * Whether an instant is the second time its zone's clock shows, the night the clocks go back, which a TZID can't name.
 */
const isSecond = (instant: number, zone: string | null | undefined) => knownZone(zone) && instantOf(wallMs(wallInKnown(instant, (zone as string))), (zone as string)) !== Math.floor(instant / 1000) * 1000

/**
 * A start or end as an iCalendar line: a day, a wall time in an IANA zone, or else an instant in UTC; and in UTC too the
 * second time a clock shows twice, which in the zone would be the first.
 */
export function timeLine(name: string, at: string, { allDay, zone }: { allDay?: boolean; zone?: string | null }) {
  if (allDay) return `${name};VALUE=DATE:${at.slice(0, 10).replace(/-/g, '')}`
  const wall = knownZone(zone) && !isSecond(Date.parse(at), zone) && wallIn(Date.parse(at), (zone as string))
  return wall ? `${name};TZID=${zone}:${wall}` : `${name}:${stamp(new Date(at))}`
}

/**
 * A guest as an ATTENDEE line: asked to answer, until they have.
 */
const guestLine = ({ name, address }: { name?: string; address: string }, status = 'NEEDS-ACTION') =>
  `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=${status}${status === 'NEEDS-ACTION' ? ';RSVP=TRUE' : ''}${cn(name)}:mailto:${address}`
const addressOf = (l: Line) => l.value.replace(/^mailto:/i, '').toLowerCase()

/**
 * The lines of a VALARM that reminds `minutes` before the start, or after it when less than nothing.
 */
const alarm = (minutes: number): Component => ({
  name: 'VALARM',
  lines: ['ACTION:DISPLAY', 'DESCRIPTION:Reminder', `TRIGGER:${minutes > 0 ? '-' : ''}PT${Math.abs(Math.round(minutes))}M`].map(line),
  children: [],
})

/**
 * A calendar's VTIMEZONE for `zone`, added when a time is given in it and the calendar has none yet.
 */
function needZone(calendar: Component, zone: string, around: number) {
  if (!knownZone(zone) || calendar.children.some((c) => c.name === 'VTIMEZONE' && text(c, 'TZID') === zone)) return
  const [made] = components(['BEGIN:VCALENDAR', ...zoneBlock(zone, around), 'END:VCALENDAR'].join('\r\n'))
  calendar.children.unshift(made.children[0])
}

/** The zone an event's start is in, when it is one the system knows; the event keeps it when moved. */
const zoneOf = (event: Component) => {
  const tzid = first(event, 'DTSTART')?.params.TZID?.replace(/^\//, '')
  return knownZone(tzid) ? (tzid as string) : null
}

/** The zone a repeating event's days are counted in: its start's, or UTC where its start is given in UTC; null for one floating. */
export const seriesZone = (master: Component) => zoneOf(master) ?? (first(master, 'RRULE') && first(master, 'DTSTART')?.value.endsWith('Z') ? 'UTC' : null)

/**
 * Takes a draft's fields into a VEVENT: what it says, when, who comes and when to remind. `organizer` ({ name, address })
 * organizes it once it has guests. Returns whether its time or place changed, which guests are told of.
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
    const own = organizer?.address.toLowerCase()
    event.lines = event.lines.filter((l) => l.name !== 'ATTENDEE')
    const guests = (patch.guests.filter((g) => g.address && g.address.toLowerCase() !== own) as { name?: string, address: string }[])
    // The organizer comes too, and says so; a guest asked before keeps their answer.
    if (guests.length && organizer) {
      if (!first(event, 'ORGANIZER')) event.lines.push(line(`ORGANIZER${cn(organizer.name)}:mailto:${organizer.address}`))
      event.lines.push(before.get(organizer.address.toLowerCase()) ?? line(guestLine(organizer, 'ACCEPTED')))
    }
    for (const guest of guests) event.lines.push(before.get(guest.address.toLowerCase()) ?? line(guestLine(guest)))
    const organizes = first(event, 'ORGANIZER')
    if (!guests.length && organizer && organizes && addressOf(organizes) === own) set('ORGANIZER', null)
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

/**
 * A new event from a draft, as a calendar of its own: { uid, ics }.
 */
export function newEvent(draft: Patch, { organizer, uid = `${randomUUID()}@dispatch` } = ({} as { organizer?: Organizer, uid?: string })) {
  const [calendar] = components(['BEGIN:VCALENDAR', 'VERSION:2.0', PRODID, 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT', `UID:${uid}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'))
  const event = calendar.children[0]
  // A time that repeats is given in a zone, this Mac's where the draft names none, so that it keeps its time on the clock.
  const zone = draft.repeat && !draft.allDay && !draft.timeZone ? here() : draft.timeZone
  apply(event, calendar, { summary: '', location: '', description: '', ...draft, ...(zone && { timeZone: zone }) }, { organizer })
  event.lines.splice(1, 0, line('SEQUENCE:0'))
  if (draft.repeat) repeatAs(calendar, event, draft.repeat)
  if (draft.repeat) pinned(calendar, event, zone)
  // A time zone goes before the events, as servers expect.
  calendar.children.sort((a, b) => Number(b.name === 'VTIMEZONE') - Number(a.name === 'VTIMEZONE'))
  return { uid, ics: write(calendar) }
}

/**
 * The VEVENTs of a resource for one UID: its master, which has the rule, and those that change one occurrence, by key.
 */
function partsOf(calendar: Component, uid: string) {
  const zones = calendar.children.filter((c) => c.name === 'VTIMEZONE')
  const events = calendar.children.filter((c) => c.name === 'VEVENT' && text(c, 'UID') === uid)
  const master = events.find((e) => !first(e, 'RECURRENCE-ID')) ?? null
  const changes: Map<string | undefined, Component> = new Map(events.filter((e) => first(e, 'RECURRENCE-ID')).map((e) => [time(first(e, 'RECURRENCE-ID'), zones)?.at, e]))
  return { zones, master, changes, repeats: Boolean(master && (first(master, 'RRULE') || first(master, 'RDATE'))) }
}

/**
 * A timed event's start and end written in `zone`, where they are in UTC or floating, so that a rule it comes to have repeats
 * at the same time on the clock there; one that has a zone of its own keeps it.
 */
function zoned(calendar: Component, event: Component, zone: string) {
  const start = first(event, 'DTSTART')
  if (!knownZone(zone) || !start || start.params.VALUE === 'DATE' || start.params.TZID) return
  const [from, to] = [time(start), time(first(event, 'DTEND'))]
  if (!from) return
  needZone(calendar, zone, Date.parse(from.at))
  event.lines = event.lines.map((l) => (l.name === 'DTSTART' ? line(timeLine('DTSTART', from.at, { zone })) : l.name === 'DTEND' && to ? line(timeLine('DTEND', to.at, { zone })) : l))
}

/**
 * An occurrence's time as its master's DTSTART gives times, for a RECURRENCE-ID or an EXDATE.
 */
function likeStart(name: string, master: Component, at: string) {
  const start = (first(master, 'DTSTART') as Line)
  if (at.length === 10 || start.params.VALUE === 'DATE') return `${name};VALUE=DATE:${at.slice(0, 10).replace(/-/g, '')}`
  const tzid = start.params.TZID
  if (tzid && knownZone(tzid.replace(/^\//, ''))) return `${name};TZID=${tzid}:${wallIn(Date.parse(at), tzid.replace(/^\//, ''))}`
  return `${name}:${stamp(new Date(at))}`
}

/**
 * A repeating event that starts the second time a clock shows twice in `zone`, its start written in UTC by timeLine: its
 * rule starts at the first, in the zone, so that it keeps its time on the clock, and its first occurrence is changed
 * apart to the second, in UTC, in place of any change made to it before.
 */
function pinned(calendar: Component, master: Component, zone: string | null | undefined) {
  const start = first(master, 'DTSTART')
  const from = time(start)
  if (!start?.value.endsWith('Z') || !(first(master, 'RRULE') || first(master, 'RDATE')) || !from || !zone || !isSecond(Date.parse(from.at), zone)) return
  const at = Date.parse(from.at)
  const end = time(first(master, 'DTEND'))
  const earlier = instantOf(wallMs(wallInKnown(at, zone)), zone)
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
 * The occurrence `key` of a repeating event changed apart from it, added to its calendar: the event once, at the time it
 * `was`, named by when its rule would have it start.
 */
function apartFrom(calendar: Component, master: Component, key: string, was: { start: string; end: string | null }) {
  const occurrence: Component = { name: 'VEVENT', lines: master.lines.filter((l) => !SERIES.includes(l.name)), children: master.children.map((c) => ({ ...c })) }
  occurrence.lines.push(line(likeStart('RECURRENCE-ID', master, key)))
  apply(occurrence, calendar, { start: was.start, end: was.end ?? undefined, allDay: was.start.length === 10 })
  calendar.children.push(occurrence)
  return occurrence
}

// What an occurrence changed apart may differ in from its event and still be the same as the occurrence its rule makes.
const OWN = [...SERIES, 'DTSTART', 'DTEND', 'DURATION', 'DTSTAMP', 'LAST-MODIFIED', 'SEQUENCE']

/**
 * Whether `change` is an occurrence changed apart that says nothing its event doesn't: at its own time, as long, with the
 * same fields and reminders. Such is left of a series that started the second time a clock shows twice (see pinned) once
 * it has moved.
 */
function needless(change: Component, master: Component, zones: Component[]) {
  const key = first(change, 'RECURRENCE-ID')
  if (change === master || !key || text(change, 'UID') !== text(master, 'UID')) return false
  const [at, from, to] = [time(key, zones), time(first(change, 'DTSTART'), zones), time(first(change, 'DTEND'), zones)]
  const [start, end] = [time(first(master, 'DTSTART'), zones), time(first(master, 'DTEND'), zones)]
  if (!at || !from || !to || !start || !end || from.at !== at.at || ms(to.at) - ms(from.at) !== ms(end.at) - ms(start.at)) return false
  return said(change) === said(master)
}

/** What an event says but when, and how it repeats, as text to compare. */
const said = (event: Component) => block({ ...event, lines: event.lines.filter((l) => !OWN.includes(l.name)).sort((a, b) => a.raw.localeCompare(b.raw)) }).join('\n')

/**
 * Whether `change` is the first occurrence of a series that starts the second time a clock shows twice, changed apart only
 * to be there (see pinned), which is the series' start when all of its occurrences move.
 */
function twin(change: Component, master: Component, zones: Component[]) {
  const key = first(change, 'RECURRENCE-ID')
  const start = first(master, 'DTSTART')
  const from = first(change, 'DTSTART')
  const zone = start?.params.TZID?.replace(/^\//, '')
  if (!start || !zone || !key || !from?.value.endsWith('Z') || !knownZone(zone) || time(key, zones)?.at !== time(start, zones)?.at) return false
  const at = Date.parse((time(from) as { at: string }).at)
  return isSecond(at, zone) && wallIn(at, zone) === start.value && said(change) === said(master)
}

/**
 * A time line moved by `by` ms (whole days for a day), written as it was: in its zone, in UTC, or as a day.
 */
function shifted(l: Line, zones: Component[], by: number, { wall = by, zone } = ({} as { wall?: number, zone?: string })) {
  const values = l.value.split(',').map((value) => {
    const read = wallTime(l, zones, value.trim())
    if (!read) return value
    if (read.allDay) return day(read.wall + Math.round(by / DAY) * DAY).replace(/-/g, '')
    // Moved on the clock of the event's zone, `wall` ms, so a change of summer time between doesn't move it.
    const instant = value.endsWith('Z') ? (zone ? instantOf(wallMs(wallInKnown(read.wall, zone)) + wall, zone) : read.wall + by) : read.instant(read.wall + wall)
    const tzid = l.params.TZID?.replace(/^\//, '')
    if (value.endsWith('Z') || !tzid) return value.endsWith('Z') ? stamp(new Date(instant)) : wallIn(instant, Intl.DateTimeFormat().resolvedOptions().timeZone)
    return knownZone(tzid) ? wallIn(instant, tzid) : stamp(new Date(instant))
  })
  const utc = !l.params.VALUE && l.params.TZID && !knownZone(l.params.TZID.replace(/^\//, ''))
  const params = Object.entries(l.params).filter(([k]) => !(utc && k === 'TZID'))
  return line(`${l.name}${params.map(([k, v]) => `;${k}=${/[;:,]/.test(v) ? `"${v}"` : v}`).join('')}:${values.join(',')}`)
}

/** The day a time line's value falls on, as written (in its zone, in UTC, or a day alone), in ms. */
const dayOf = (l: Line, zones: Component[], value = l.value) => Math.floor((wallTime(l, zones, value) as import('./ical.ts').Wall).wall / DAY) * DAY

/**
 * An instant as a wall time, in ms, where a time line `l` gives times: in its zone, in UTC, or else on this Mac.
 */
function wallOf(instant: number, l: Line) {
  const tzid = l.params.TZID?.replace(/^\//, '')
  if (tzid && knownZone(tzid)) return wallMs(wallInKnown(instant, tzid))
  if (l.value.endsWith('Z')) return instant
  return wallMs(wallInKnown(instant, Intl.DateTimeFormat().resolvedOptions().timeZone))
}

const digits = (wall: number) => day(wall).replace(/-/g, '')

/**
 * A time line on days `by` ms later, at the same time of day.
 */
function redated(l: Line, zones: Component[], by: number) {
  if (!by) return l
  const values = l.value.split(',').map((value) => `${digits(dayOf(l, zones, value.trim()) + by)}${value.trim().slice(8)}`)
  return line(`${l.name}${Object.entries(l.params).map(([k, v]) => `;${k}=${/[;:,]/.test(v) ? `"${v}"` : v}`).join('')}:${values.join(',')}`)
}

/**
 * An event's rule once its start has moved from the line `before`: the days it picks move by as many days as its start.
 */
function rerule(event: Component, before: Line, zones: Component[]) {
  const [from, to] = [dayOf(before, zones), dayOf((first(event, 'DTSTART') as Line), zones)]
  event.lines = event.lines.map((l) => (l.name === 'RRULE' ? line(`RRULE:${movedRule(l.value, from, to)}`) : l))
}

/**
 * A RECURRENCE-ID or EXDATE written as `start`, a DTSTART, writes times: each of its days `by` ms later, as a day alone or at
 * the start's time of day in its zone, as the occurrences of an event that has moved from all day to a time, or back, are.
 */
function retimed(l: Line, start: Line, zones: Component[], by: number) {
  const values = l.value.split(',').map((value) => `${digits(dayOf(l, zones, value.trim()) + by)}${start.value.slice(8)}`)
  const params = Object.entries(start.params).map(([k, v]) => `;${k}=${/[;:,]/.test(v) ? `"${v}"` : v}`)
  return line(`${l.name}${params.join('')}:${values.join(',')}`)
}

/**
 * Changes an occurrence of the event `uid` in a resource: `which` 'one' changes that occurrence alone (`key`, as its
 * RECURRENCE-ID names it, `was` its { start, end }), 'all' the event and every occurrence, moved by as much as this one
 * is. Returns { ics, moved }.
 */
export function changeEvent(ics: string, { uid, key, was }: { uid: string; key?: string; was?: { start: string; end: string | null } }, { repeat, ...patch }: Patch, { which = 'all', organizer }: { which?: string; organizer?: Organizer } = {}): { ics: string; moved: boolean } {
  const [calendar] = components(ics).filter((c) => c.name === 'VCALENDAR')
  if (!calendar) throw new Error(t('That event can no longer be read.'))
  const { zones, master, changes, repeats } = partsOf(calendar, uid)
  // How it repeats is the event's, said for all of its occurrences, after they have moved with this one.
  if (repeat !== undefined && which === 'all' && master) {
    const { ics: moved, ...rest } = changeEvent(ics, { uid, key, was }, patch, { which, organizer })
    const [after] = components(moved).filter((c) => c.name === 'VCALENDAR')
    const event = (partsOf(after, uid).master as Component)
    // An event the second time a clock shows twice has its start in UTC, and its end, after it, still in its zone.
    const ends = first(event, 'DTEND')?.params.TZID?.replace(/^\//, '')
    const zone = patch.timeZone ?? (ends && knownZone(ends) ? ends : here())
    if (repeat) zoned(after, event, zone)
    repeatAs(after, event, repeat)
    if (repeat) pinned(after, event, zone)
    if (first(event, 'SEQUENCE')) event.lines = event.lines.map((l) => (l.name === 'SEQUENCE' ? line(`SEQUENCE:${(Number(l.value) || 0) + 1}`) : l))
    return { ...rest, ics: write(after), moved: true }
  }
  const edited = changes.get(key)
  let target = edited ?? (which === 'one' && repeats ? null : master)
  // Every occurrence moved from one changed apart moves the rule, and that one with it.
  if (which === 'all' && target && master && ((repeats && patch.start && was) || twin(target, master, zones))) target = master
  if (!target && which === 'one' && master) target = apartFrom(calendar, master, key as string, was as { start: string; end: string | null })
  if (!target) throw new Error(t('That event is no longer in the calendar.'))
  if (which === 'all' && repeats && target === master && patch.start && was) {
    // The rule moves with the occurrence, and so do the occurrences it changes and leaves out.
    const by = ms(patch.start) - ms(was.start)
    const length = ms(patch.end ?? patch.start) - ms(patch.start)
    const allDay = Boolean(patch.allDay)
    const start = time(first(master, 'DTSTART'), zones)
    if (start && start.allDay === allDay) {
      // A time moves by as much on the clock of the zone it is given in, not by as many hours as lie between, which a
      // change of summer time in between would make one more or less.
      const before = (first(master, 'DTSTART') as Line)
      const zone = [patch.timeZone, before.params.TZID?.replace(/^\//, '')].find((z) => !allDay && knownZone(z))
      const wall = zone ? wallMs(wallInKnown(ms(patch.start), zone)) - wallMs(wallInKnown(ms(was.start), zone)) : by
      let begins = allDay ? day(ms(start.at) + Math.round(by / DAY) * DAY) : new Date(zone ? instantOf(wallMs(wallInKnown(ms(start.at), zone)) + wall, zone) : ms(start.at) + by).toISOString()
      // Moved to the second time a clock shows twice, the first occurrence is there, not at the first.
      if (zone && !allDay && wallIn(ms(begins), zone) === wallIn(ms(patch.start), zone)) begins = patch.start
      const ends = allDay ? day(ms(begins) + Math.max(DAY, Math.round(length / DAY) * DAY)) : new Date(ms(begins) + length).toISOString()
      const moved = apply(master, calendar, { ...patch, start: begins, end: ends }, { organizer })
      rerule(master, before, zones)
      master.lines = master.lines.map((l) => (l.name === 'EXDATE' ? shifted(l, zones, by, { wall, zone }) : l))
      const { start: _s, end: _e, allDay: _a, timeZone: _t, ...said } = patch
      for (const change of changes.values()) {
        change.lines = change.lines.map((l) => (['RECURRENCE-ID', 'DTSTART', 'DTEND'].includes(l.name) ? shifted(l, zones, by, { wall, zone }) : l))
        apply(change, calendar, change === edited ? patch : said, { organizer })
      }
      calendar.children = calendar.children.filter((c) => !needless(c, master, zones))
      pinned(calendar, master, zone)
      return { ics: write(calendar), moved }
    }
    // From all day to a time of day, or back: the event keeps its days, moved by as many as this occurrence is, and so do
    // the occurrences it leaves out and those changed apart, named now as its new start names times.
    const before = (first(master, 'DTSTART') as Line)
    const first0 = dayOf(before, zones)
    const wasDay = was.start.length === 10 ? ms(was.start) : Math.floor(wallOf(ms(was.start), before) / DAY) * DAY
    const moved = apply(master, calendar, patch, { organizer })
    const starts = (first(master, 'DTSTART') as Line)
    const days = dayOf(starts, zones) - wasDay
    const like = (l: Line) => retimed(l, starts, zones, days)
    master.lines = master.lines.map((l) => (['DTSTART', 'DTEND'].includes(l.name) ? redated(l, zones, first0 - wasDay) : l.name === 'EXDATE' ? like(l) : l))
    rerule(master, before, zones)
    const { start: _s, end: _e, allDay: _a, timeZone: _t, ...said } = patch
    for (const change of changes.values()) {
      const key = (first(change, 'RECURRENCE-ID') as Line)
      // One that kept its occurrence's time takes the new one; one moved apart keeps where it was moved to.
      const kept = first(change, 'DTSTART')?.value === key.value
      const recurrence = like(key)
      change.lines = change.lines.map((l) => (l.name === 'RECURRENCE-ID' ? recurrence : l))
      if (kept) {
        const to = dayOf(recurrence, zones) - dayOf((first(master, 'DTSTART') as Line), zones)
        change.lines = change.lines.map((l) => (['DTSTART', 'DTEND'].includes(l.name) ? redated(first(master, l.name) ?? l, zones, to) : l))
      }
      apply(change, calendar, change === edited ? patch : said, { organizer })
    }
    return { ics: write(calendar), moved }
  }
  const moved = apply(target, calendar, patch, { organizer })
  if (which === 'all' && repeats) {
    // What an occurrence says, rather than when, is said by all of them.
    const { start: _s, end: _e, allDay: _a, timeZone: _t, ...said } = patch
    for (const other of [master, ...changes.values()]) if (other && other !== target) apply(other, calendar, said, { organizer })
  }
  return { ics: write(calendar), moved }
}

// --- Repeats

const RULE_PARTS = ['FREQ', 'INTERVAL', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'BYSETPOS', 'COUNT', 'UNTIL', 'WKST']
const FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']

/**
 * A rule as the UI sends one, with the parts Dispatch repeats by (those of RULE_PARTS) in their usual order: null for none;
 * throws for what is not a rule.
 */
export function ruleOf(value: string | null | undefined) {
  if (value == null || value === '') return null
  const rule = ruleParts(value)
  const NOT = 'That is not a way an event can repeat.'
  if (Object.entries(rule).some(([k, v]) => !RULE_PARTS.includes(k) || !/^[A-Z0-9,+-]+$/.test(v))) throw new Error(NOT)
  if (!FREQUENCIES.includes(rule.FREQ) || (rule.COUNT && rule.UNTIL)) throw new Error(NOT)
  if (['INTERVAL', 'COUNT'].some((k) => k in rule && !(/^\d{1,4}$/.test(rule[k]) && +rule[k] > 0))) throw new Error(NOT)
  if (rule.UNTIL && !/^\d{8}(T\d{6}Z?)?$/.test(rule.UNTIL)) throw new Error(NOT)
  return ruleOfParts(Object.fromEntries(RULE_PARTS.filter((k) => k in rule).map((k) => [k, rule[k]])))
}

/**
 * A rule whose UNTIL is written as the event's start gives times, as RFC 5545 asks: a day, for an event all day; else an
 * instant in UTC, a day alone being until its end on the clock in `zone` (or this Mac's).
 */
export function untilFor<R extends string | null | undefined>(rule: R, { allDay, zone }: { allDay?: boolean; zone?: string | null }): R {
  const until = rule && ruleParts(rule).UNTIL
  if (!until) return rule
  let value = until.slice(0, 8)
  if (!allDay && until.endsWith('Z')) value = until
  else if (!allDay) {
    const read = (wallTime({ name: 'UNTIL', params: zone && knownZone(zone) ? { TZID: zone } : {}, value: until.length === 8 ? `${until}T235959` : until }) as import('./ical.ts').Wall)
    value = stamp(new Date(read.instant(read.wall)))
  }
  return (ruleOfParts({ ...ruleParts(rule), UNTIL: value }) as R)
}

/**
 * Makes an event repeat as `rule` says, after its times; or, with none, happen once, without the occurrences it changed.
 */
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

/**
 * How many times an event's rule has it happen before the occurrence `key`, as COUNT counts them: those left out too.
 */
function countBefore(master: Component, zones: Component[], key: string) {
  const bare = { ...master, lines: master.lines.filter((l) => !['EXDATE', 'RDATE'].includes(l.name)) }
  const start = (time(first(master, 'DTSTART'), zones) as { at: string })
  return occurrencesOf(bare, zones, ms(start.at) - DAY, ms(key) + 2 * DAY).filter((o) => o.key < key).length
}

/**
 * An event's rule cut at its occurrence `key`: `before`, which ends before it, and `after`, for those from it on, fewer by
 * as many as came before when the rule counts them. Null when `key` is its first, or it has no rule.
 */
export function splitRule(master: Component, zones: Component[], key: string) {
  const rrule = first(master, 'RRULE')
  const start = time(first(master, 'DTSTART'), zones)
  if (!rrule || !start || key <= start.at) return null
  const { COUNT, UNTIL: _, ...rest } = ruleParts(rrule.value)
  // A timed one ends with the day before, on the clock of its zone, as the editor's "last day" says it (not a second before
  // the occurrence, which that day's name would make the occurrence's own day).
  const zone = seriesZone(master) ?? here()
  const before = day(wallMs(wallInKnown(ms(key), zone)) - DAY).replace(/-/g, '')
  const until = start.allDay ? day(ms(key) - DAY).replace(/-/g, '') : (untilFor(`FREQ=DAILY;UNTIL=${before}`, { allDay: false, zone }).match(/UNTIL=(\w+)/) as RegExpMatchArray)[1]
  return {
    before: ruleOfParts({ ...rest, UNTIL: until }),
    after: COUNT ? ruleOfParts({ ...rest, COUNT: Math.max(1, Number(COUNT) - countBefore(master, zones, key)) }) : rrule.value,
  }
}

/**
 * The key of an EXDATE's value: when the occurrence it leaves out starts, as an ISO instant or a day.
 */
function keyOf(l: Line, zones: Component[], value: string) {
  const read = wallTime(l, zones, value.trim())
  return !read ? '' : read.allDay ? day(read.wall) : new Date(read.instant(read.wall)).toISOString()
}

/**
 * Ends a repeating event before its occurrence `key`, in a resource read as `calendar`: its rule, the occurrences it leaves
 * out from then on, and those changed apart, which are returned as { changes, exdates } for an event to take on from there.
 * Null when `key` is its first.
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
 * Changes an occurrence of a repeating event and those after it: the event ends before it, and a new one (`made`, whose
 * UID is `newUid`) repeats from it on as the event did, with the occurrences after it that were changed apart or left out,
 * changed as `patch` says, as changing all of them would. Returns { ics, made: { uid, ics }, moved }; null when the
 * occurrence is the event's first, where changing all of them is the same.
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
  // From the occurrence on, it is the event as it was, starting then.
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

/**
 * Ends a repeating event before its occurrence `key`, without the occurrences it changed from then on; null when that is
 * its first, which leaves nothing of it.
 */
export function endingBefore(ics: string, { uid, key }: { uid: string; key: string }) {
  const [calendar] = components(ics).filter((c) => c.name === 'VCALENDAR')
  return calendar && cut(calendar, uid, key) ? write(calendar) : null
}

/**
 * Takes an occurrence of a repeating event out of a resource, as an EXDATE; or the event, when it does not repeat or it is
 * the only one. Returns the resource's iCalendar, or null when nothing is left of it.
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

const partstatOf = (event: Component, addresses: Set<string>) =>
  event.lines.find((l) => l.name === 'ATTENDEE' && addresses.has(addressOf(l)))?.params.PARTSTAT?.toUpperCase() ?? 'NEEDS-ACTION'

/** Whether an occurrence changed apart is answered with its `event`: it says what the event did, or nothing. */
const follows = (occurrence: Component, event: Component | null, addresses: Set<string>) => !event || ['NEEDS-ACTION', partstatOf(event, addresses)].includes(partstatOf(occurrence, addresses))

/** The occurrences of the event `uid` changed apart in a resource that answering all of it answers too (see answerIn), by key. */
export function answeredWith(ics: string, uid: string, addresses: Set<string>): string[] {
  const [calendar] = components(ics).filter((c) => c.name === 'VCALENDAR')
  if (!calendar) return []
  const { master, changes } = partsOf(calendar, uid)
  return [...changes].flatMap(([key, change]) => (key && follows(change, master, addresses) ? [key] : []))
}

/**
 * Whether answering all of a series answers an occurrence of it changed apart that is a resource of its own, as Exchange
 * keeps each (see answerIn): `occurrence` and `series`, another of the series' that wasn't, are their iCalendar.
 */
export function answeredWithSeries(occurrence: string, series: string | undefined, addresses: Set<string>) {
  const eventIn = (ics: string | undefined) => (ics ? (calendarOf(ics)?.events[0] ?? null) : null)
  const changed = eventIn(occurrence)
  return Boolean(changed && follows(changed, eventIn(series), addresses))
}

/**
 * Answers the event `uid` in a resource as the attendee whose address is one of `addresses`: its PARTSTAT. With `which`
 * 'one', in the occurrence `key` alone, changed apart from the event if it isn't yet (it `was` then); with 'all', in the event
 * and each occurrence changed apart that says what the event did or nothing, while one answered apart keeps its answer.
 * Not to `tell` the organizer, its ORGANIZER says that the server is not to (RFC 6638's SCHEDULE-AGENT=CLIENT). Null when
 * they are not invited to it.
 */
export function answerIn(ics: string, { uid, key, was }: { uid: string; key?: string; was?: { start: string; end: string | null } }, addresses: Set<string>, answer: string, { tell = true, which = 'all' }: { tell?: boolean; which?: 'one' | 'all' } = {}) {
  const [calendar] = components(ics).filter((c) => c.name === 'VCALENDAR')
  if (!calendar) return null
  const mine = (l: Line) => l.name === 'ATTENDEE' && addresses.has(addressOf(l))
  const { master, changes, repeats } = partsOf(calendar, uid)
  const answered =
    which === 'one' && repeats && master && key && was
      ? [changes.get(key) ?? apartFrom(calendar, master, key, was)]
      : [master, ...[...changes.values()].filter((c) => follows(c, master, addresses))]
  const events = answered.filter((e): e is Component => Boolean(e?.lines.some(mine)))
  if (!events.length) return null
  const written = (l: Line, params: Record<string, string>) => line(`${l.name}${Object.entries(params).map(([k, v]) => `;${k}=${/[;:,]/.test(v) ? `"${v}"` : v}`).join('')}:${l.value}`)
  for (const event of events) {
    event.lines = event.lines.map((l) => {
      if (l.name === 'ORGANIZER' && (!tell || l.params['SCHEDULE-AGENT'])) {
        const { 'SCHEDULE-AGENT': _, ...params } = l.params
        return written(l, tell ? params : { ...params, 'SCHEDULE-AGENT': 'CLIENT' })
      }
      if (!mine(l)) return l
      const { RSVP: _, ...params } = l.params
      return written(l, { ...params, PARTSTAT: answer.toUpperCase() })
    })
  }
  return write(calendar)
}

/**
 * Who an event in a resource asks to come, but `own` (an address): [{ name, address }].
 */
export function guestsOf(ics: string, uid: string, own: string | null | undefined) {
  const read = calendarOf(ics)
  const event = read?.events.find((e) => text(e, 'UID') === uid && !first(e, 'RECURRENCE-ID')) ?? read?.events.find((e) => text(e, 'UID') === uid)
  return (event?.lines ?? [])
    .filter((l) => l.name === 'ATTENDEE' && addressOf(l) !== own?.toLowerCase())
    .map((l) => ({ name: l.params.CN && !l.params.CN.includes('@') ? l.params.CN : '', address: addressOf(l) }))
}

/**
 * Whether `own` organizes an event in a resource, or nobody does, as with an event of one's own.
 */
export function organizes(ics: string, uid: string, own: string | null | undefined) {
  const event = calendarOf(ics)?.events.find((e) => text(e, 'UID') === uid)
  const organizer = event && first(event, 'ORGANIZER')
  return !organizer || addressOf(organizer) === own?.toLowerCase()
}

const DAY_TEXT = /^\d{4}-\d{2}-\d{2}$/
const isTime = (value: unknown, allDay: boolean) => typeof value === 'string' && (allDay ? DAY_TEXT.test(value) : !Number.isNaN(Date.parse(value)) && !DAY_TEXT.test(value))

/**
 * A draft as the UI sends it, with only what a draft has: throws for times it cannot read.
 */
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
  // At most five, as Google keeps, from four weeks before it starts to a day after.
  if (Array.isArray(body.reminders))
    draft.reminders = [...new Set(body.reminders.filter((m) => Number.isFinite(m) && m >= -1440 && m <= 40320).map(Math.round))].sort((a, b) => a - b).slice(0, 5)
  if (body.meeting === true) draft.meeting = true
  // Files linked to on the web, at most 25, as Google keeps.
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
