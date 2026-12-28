import { randomUUID } from 'node:crypto'
import { movedRule } from './recur.ts'
import { addressOf, alarmLines, attachLine, calendarOf, cn, dateValue, first, linksFile, personOf, setLine, stamp, text, time, tzidOf, wallTime, zoneBlock, type Wall } from './ical.ts'
import { clockMs, instantOf, knownZone, wallIn } from '../text/zones.ts'
import { block, components, escapeText, line, PRODID, written, type Component, type Line } from '../text/contentlines.ts'
import { occurrencesOf } from './recur.ts'
import { ianaZone } from './iana.ts'
import { ruleOfParts, ruleParts } from './rrule.ts'
import { addressKey, midOf } from '../text/addresses.ts'
import { day, DAY_MS, hereZone, later, roundedToDays, SECOND_MS, startOfDayMs } from '../text/dates.ts'
import { t } from '../text/words.ts'
import type { Draft } from './sources.ts'

export type Organizer = { name: string; address: string }

const SERIES = ['RRULE', 'RDATE', 'EXDATE', 'EXRULE', 'RECURRENCE-ID']
export const NO_ALARM = 'X-DISPATCH-NO-ALARM'
// An event Gmail created from a mail: other apps can't give it other reminders.
export const FROM_GMAIL = 'X-DISPATCH-FROM-GMAIL'
export const GUESTS_MODIFY = 'X-DISPATCH-GUESTS-MODIFY'
export const BIRTHDAY = 'X-DISPATCH-BIRTHDAY'
export const BIRTHDAY_OF = 'X-DISPATCH-BIRTHDAY-OF'

const lineOf = (name: string, params: Record<string, string>, value: string) => line(`${name}${Object.entries(params).map(([k, v]) => `;${k}=${/[;:,]/.test(v) ? `"${v}"` : v}`).join('')}:${value}`)
const contentPart = ({ start: _s, end: _e, allDay: _a, timeZone: _t, ...content }: Draft) => content
const occurrenceOf = (master: Component): Component => ({ name: 'VEVENT', lines: master.lines.filter((l) => !SERIES.includes(l.name)), children: master.children.map((c) => ({ ...c })) })

const isSecond = (instant: number, zone: string | null | undefined) => knownZone(zone) && instantOf(clockMs(instant, zone as string), zone as string) !== Math.floor(instant / SECOND_MS) * SECOND_MS

export function movedSeries(from: number, was: number, now: number, zone: string | false | null | undefined) {
  if (!zone || !knownZone(zone)) return { begins: from + now - was, wall: now - was }
  const wall = clockMs(now, zone) - clockMs(was, zone)
  return { begins: instantOf(clockMs(from, zone) + wall, zone), wall }
}

export function timeLine(name: string, at: string, { allDay, zone }: { allDay?: boolean; zone?: string | null }) {
  if (allDay) return `${name};VALUE=DATE:${dateValue(at)}`
  const wall = knownZone(zone) && !isSecond(Date.parse(at), zone) && wallIn(Date.parse(at), (zone as string))
  return wall ? `${name};TZID=${zone}:${wall}` : `${name}:${stamp(new Date(at))}`
}

const guestLine = ({ name, address }: { name?: string; address: string }, status = 'NEEDS-ACTION') =>
  `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=${status}${status === 'NEEDS-ACTION' ? ';RSVP=TRUE' : ''}${cn(name)}:mailto:${address}`

const alarm = (minutes: number) => components(alarmLines(minutes).join('\r\n'))[0]

function needZone(calendar: Component, zone: string, around: number) {
  if (!knownZone(zone) || calendar.children.some((c) => c.name === 'VTIMEZONE' && text(c, 'TZID') === zone)) return
  const [made] = components(['BEGIN:VCALENDAR', ...zoneBlock(zone, around), 'END:VCALENDAR'].join('\r\n'))
  calendar.children.unshift(made.children[0])
}

function changeable(ics: string) {
  const read = calendarOf(ics)
  if (!read) return null
  const { calendar, events, zones } = read
  for (const event of events) event.lines = event.lines.map((l) => inIanaZone(l, calendar, zones))
  return calendar
}

function inIanaZone(l: Line, calendar: Component, zones: Component[]) {
  const tzid = tzidOf(l)
  const zone = ianaZone(tzid)
  if (!zone || zone === tzid) return l
  const values = l.value.split(',').map((value) => {
    const read = wallTime(l, zones, value.trim())
    if (!read || read.allDay) return value
    const at = read.instant(read.wall)
    needZone(calendar, zone, at)
    return wallIn(at, zone)
  })
  return lineOf(l.name, { ...l.params, TZID: zone }, values.join(','))
}

const isFloating = (l: Line) => !l.params.TZID && /T\d{6}$/.test(l.value)

function zoneOf(event: Component) {
  const start = first(event, 'DTSTART')
  return start && isFloating(start) ? hereZone() : ianaZone(tzidOf(start))
}

export const seriesZone = (master: Component) => zoneOf(master) ?? (first(master, 'RRULE') && first(master, 'DTSTART')?.value.endsWith('Z') ? 'UTC' : null)

function apply(event: Component, calendar: Component, patch: Draft, { organizer } = ({} as { organizer?: Organizer })) {
  const set = (name: string, raw: string | null) => setLine(event, name, raw)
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
  if ('color' in patch) set('COLOR', patch.color ? `COLOR:${patch.color.color}` : null)
  if (patch.start) {
    const allDay = Boolean(patch.allDay)
    const zone = allDay ? null : (patch.timeZone ?? zoneOf(event))
    const endZone = allDay ? null : (patch.endTimeZone ?? zone)
    if (zone) needZone(calendar, zone, Date.parse(patch.start))
    const end = patch.end && Date.parse(patch.end) > Date.parse(patch.start) ? patch.end : allDay ? day(Date.parse(patch.start) + DAY_MS) : patch.start
    if (endZone && endZone !== zone) needZone(calendar, endZone, Date.parse(end))
    moved ||= patch.start !== time(first(event, 'DTSTART'))?.at || end !== time(first(event, 'DTEND'))?.at
    set('DTSTART', timeLine('DTSTART', patch.start, { allDay, zone }))
    set('DURATION', null)
    set('DTEND', timeLine('DTEND', end, { allDay, zone: endZone }))
  }
  if (Array.isArray(patch.guests)) {
    const before = new Map(event.lines.filter((l) => l.name === 'ATTENDEE').map((l) => [addressOf(l), l]))
    const ownAddress = organizer && addressKey(organizer.address)
    event.lines = event.lines.filter((l) => l.name !== 'ATTENDEE')
    const guests = (patch.guests.filter((g) => g.address && addressKey(g.address) !== ownAddress) as { name?: string, address: string }[])
    if (guests.length && organizer) {
      if (!first(event, 'ORGANIZER')) event.lines.push(line(`ORGANIZER${cn(organizer.name)}:mailto:${organizer.address}`))
      event.lines.push(before.get(addressKey(organizer.address)) ?? line(guestLine(organizer, 'ACCEPTED')))
    }
    for (const guest of guests) event.lines.push(before.get(addressKey(guest.address)) ?? line(guestLine(guest)))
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

export function newEvent(draft: Draft, { organizer, uid = `${randomUUID()}@dispatch` } = ({} as { organizer?: Organizer, uid?: string })) {
  const [calendar] = components(['BEGIN:VCALENDAR', 'VERSION:2.0', PRODID, 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT', `UID:${uid}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'))
  const event = calendar.children[0]
  const zone = draft.repeat && !draft.allDay && !draft.timeZone ? hereZone() : draft.timeZone
  apply(event, calendar, { summary: '', location: '', description: '', ...draft, ...(zone && { timeZone: zone }) }, { organizer })
  event.lines.splice(1, 0, line('SEQUENCE:0'))
  if (draft.repeat) repeatAs(calendar, event, draft.repeat)
  if (draft.repeat) pinned(calendar, event, zone)
  // Servers expect VTIMEZONEs before the events.
  calendar.children.sort((a, b) => Number(b.name === 'VTIMEZONE') - Number(a.name === 'VTIMEZONE'))
  return { uid, ics: written(calendar) }
}

function partsOf(calendar: Component, uid: string) {
  const zones = calendar.children.filter((c) => c.name === 'VTIMEZONE')
  const events = calendar.children.filter((c) => c.name === 'VEVENT' && text(c, 'UID') === uid)
  const master = events.find((e) => !first(e, 'RECURRENCE-ID')) ?? null
  const changes: Map<string | undefined, Component> = new Map(events.filter((e) => first(e, 'RECURRENCE-ID')).map((e) => [time(first(e, 'RECURRENCE-ID'), zones)?.at, e]))
  return { zones, master, changes, repeats: Boolean(master && (first(master, 'RRULE') || first(master, 'RDATE'))) }
}

function zoned(calendar: Component, event: Component, zone: string) {
  const start = first(event, 'DTSTART')
  if (!knownZone(zone) || !start || start.params.VALUE === 'DATE' || start.params.TZID) return
  const [from, to] = [time(start), time(first(event, 'DTEND'))]
  if (!from) return
  needZone(calendar, zone, Date.parse(from.at))
  event.lines = event.lines.map((l) => (l.name === 'DTSTART' ? line(timeLine('DTSTART', from.at, { zone })) : l.name === 'DTEND' && to ? line(timeLine('DTEND', to.at, { zone })) : l))
}

export function likeStart(name: string, master: Component, at: string) {
  const start = (first(master, 'DTSTART') as Line)
  if (at.length === 10 || start.params.VALUE === 'DATE') return `${name};VALUE=DATE:${dateValue(at)}`
  const zone = zoneOf(master)
  if (!zone) return `${name}:${stamp(new Date(at))}`
  return `${name}${start.params.TZID ? `;TZID=${start.params.TZID}` : ''}:${wallIn(Date.parse(at), zone)}`
}

function pinned(calendar: Component, master: Component, zone: string | null | undefined) {
  const start = first(master, 'DTSTART')
  const from = time(start)
  if (!start?.value.endsWith('Z') || !(first(master, 'RRULE') || first(master, 'RDATE')) || !from || !zone || !isSecond(Date.parse(from.at), zone)) return
  const at = Date.parse(from.at)
  const end = time(first(master, 'DTEND'))
  const earlier = instantOf(clockMs(at, zone), zone)
  const key = new Date(earlier).toISOString()
  const occurrence = occurrenceOf(master)
  master.lines = master.lines.map((l) =>
    l.name === 'DTSTART' ? line(`DTSTART;TZID=${zone}:${wallIn(at, zone)}`) : l.name === 'DTEND' && end ? line(timeLine('DTEND', new Date(Date.parse(end.at) - at + earlier).toISOString(), { zone })) : l,
  )
  occurrence.lines.push(line(likeStart('RECURRENCE-ID', master, key)))
  const { changes } = partsOf(calendar, text(master, 'UID'))
  calendar.children = calendar.children.filter((c) => c !== changes.get(key)).concat(occurrence)
}

function apartFrom(calendar: Component, master: Component, key: string, was: { start: string; end: string | null }) {
  const occurrence = occurrenceOf(master)
  occurrence.lines.push(line(likeStart('RECURRENCE-ID', master, key)))
  apply(occurrence, calendar, { start: was.start, end: was.end ?? undefined, allDay: was.start.length === 10 })
  calendar.children.push(occurrence)
  return occurrence
}

const OWN = [...SERIES, 'DTSTART', 'DTEND', 'DURATION', 'DTSTAMP', 'LAST-MODIFIED', 'SEQUENCE']

function needless(change: Component, master: Component, zones: Component[]) {
  const key = first(change, 'RECURRENCE-ID')
  if (change === master || !key || text(change, 'UID') !== text(master, 'UID')) return false
  const [at, from, to] = [time(key, zones), time(first(change, 'DTSTART'), zones), time(first(change, 'DTEND'), zones)]
  const [start, end] = [time(first(master, 'DTSTART'), zones), time(first(master, 'DTEND'), zones)]
  if (!at || !from || !to || !start || !end || from.at !== at.at || Date.parse(to.at) - Date.parse(from.at) !== Date.parse(end.at) - Date.parse(start.at)) return false
  return contentOf(change) === contentOf(master)
}

const contentOf = (event: Component) => block({ ...event, lines: event.lines.filter((l) => !OWN.includes(l.name)).sort((a, b) => a.raw.localeCompare(b.raw)) }).join('\n')

function twin(change: Component, master: Component, zones: Component[]) {
  const key = first(change, 'RECURRENCE-ID')
  const start = first(master, 'DTSTART')
  const from = first(change, 'DTSTART')
  const zone = tzidOf(start)
  if (!start || !zone || !key || !from?.value.endsWith('Z') || !knownZone(zone) || time(key, zones)?.at !== time(start, zones)?.at) return false
  const at = Date.parse((time(from) as { at: string }).at)
  return isSecond(at, zone) && wallIn(at, zone) === start.value && contentOf(change) === contentOf(master)
}

function shifted(l: Line, zones: Component[], by: number, { wall = by, zone } = ({} as { wall?: number, zone?: string })) {
  const values = l.value.split(',').map((value) => {
    const read = wallTime(l, zones, value.trim())
    if (!read) return value
    if (read.allDay) return dateValue(read.wall + roundedToDays(by))
    const instant = value.endsWith('Z') ? (zone ? instantOf(clockMs(read.wall, zone) + wall, zone) : read.wall + by) : read.instant(read.wall + wall)
    const tzid = tzidOf(l)
    if (value.endsWith('Z') || !tzid) return value.endsWith('Z') ? stamp(new Date(instant)) : wallIn(instant, hereZone())
    return knownZone(tzid) ? wallIn(instant, tzid) : stamp(new Date(instant))
  })
  const { TZID, ...rest } = l.params
  return lineOf(l.name, !l.params.VALUE && TZID && !knownZone(tzidOf(l)) ? rest : l.params, values.join(','))
}

const dayOf = (l: Line, zones: Component[], value = l.value) => startOfDayMs((wallTime(l, zones, value) as Wall).wall)

function wallOf(instant: number, l: Line) {
  const tzid = tzidOf(l)
  if (tzid && knownZone(tzid)) return clockMs(instant, tzid)
  if (l.value.endsWith('Z')) return instant
  return clockMs(instant, hereZone())
}

function redated(l: Line, zones: Component[], by: number) {
  if (!by) return l
  const values = l.value.split(',').map((value) => `${dateValue(dayOf(l, zones, value.trim()) + by)}${value.trim().slice(8)}`)
  return lineOf(l.name, l.params, values.join(','))
}

function rerule(event: Component, before: Line, zones: Component[]) {
  const [from, to] = [dayOf(before, zones), dayOf((first(event, 'DTSTART') as Line), zones)]
  event.lines = event.lines.map((l) => (l.name === 'RRULE' ? line(`RRULE:${movedRule(l.value, from, to)}`) : l))
}

function retimed(l: Line, start: Line, zones: Component[], by: number) {
  const values = l.value.split(',').map((value) => `${dateValue(dayOf(l, zones, value.trim()) + by)}${start.value.slice(8)}`)
  return lineOf(l.name, start.params, values.join(','))
}

export function changeEvent(ics: string, { uid, key, was }: { uid: string; key?: string; was?: { start: string; end: string | null } }, { repeat, ...patch }: Draft, { which = 'all', organizer }: { which?: string; organizer?: Organizer } = {}): { ics: string; moved: boolean } {
  const calendar = changeable(ics)
  if (!calendar) throw new Error(t('That event can no longer be read.'))
  const { zones, master, changes, repeats } = partsOf(calendar, uid)
  if (repeat !== undefined && which === 'all' && master) {
    const { ics: moved, ...rest } = changeEvent(ics, { uid, key, was }, patch, { which, organizer })
    const after = calendarOf(moved)?.calendar as Component
    const event = (partsOf(after, uid).master as Component)
    const ends = tzidOf(first(event, 'DTEND'))
    const zone = patch.timeZone ?? (ends && knownZone(ends) ? ends : hereZone())
    if (repeat) zoned(after, event, zone)
    repeatAs(after, event, repeat)
    if (repeat) pinned(after, event, zone)
    if (first(event, 'SEQUENCE')) event.lines = event.lines.map((l) => (l.name === 'SEQUENCE' ? line(`SEQUENCE:${(Number(l.value) || 0) + 1}`) : l))
    return { ...rest, ics: written(after), moved: true }
  }
  const edited = changes.get(key)
  let target = edited ?? (which === 'one' && repeats ? null : master)
  if (which === 'all' && target && master && ((repeats && patch.start && was) || twin(target, master, zones))) target = master
  if (!target && which === 'one' && master) target = apartFrom(calendar, master, key as string, was as { start: string; end: string | null })
  if (!target) throw new Error(t('That event is no longer in the calendar.'))
  if (which === 'all' && repeats && target === master && patch.start && was) {
    const by = Date.parse(patch.start) - Date.parse(was.start)
    const length = Date.parse(patch.end ?? patch.start) - Date.parse(patch.start)
    const allDay = Boolean(patch.allDay)
    const start = time(first(master, 'DTSTART'), zones)
    if (start && start.allDay === allDay) {
      const before = (first(master, 'DTSTART') as Line)
      const zone = allDay ? undefined : (patch.timeZone ?? zoneOf(master) ?? undefined)
      const { begins: starts, wall } = movedSeries(Date.parse(start.at), Date.parse(was.start), Date.parse(patch.start), zone)
      let begins = allDay ? day(Date.parse(start.at) + roundedToDays(by)) : new Date(starts).toISOString()
      if (zone && wallIn(Date.parse(begins), zone) === wallIn(Date.parse(patch.start), zone)) begins = patch.start
      const ends = allDay ? day(Date.parse(begins) + Math.max(DAY_MS, roundedToDays(length))) : new Date(Date.parse(begins) + length).toISOString()
      const moved = apply(master, calendar, { ...patch, start: begins, end: ends }, { organizer })
      rerule(master, before, zones)
      master.lines = master.lines.map((l) => (l.name === 'EXDATE' ? shifted(l, zones, by, { wall, zone }) : l))
      for (const change of changes.values()) {
        change.lines = change.lines.map((l) => (['RECURRENCE-ID', 'DTSTART', 'DTEND'].includes(l.name) ? shifted(l, zones, by, { wall, zone }) : l))
        apply(change, calendar, change === edited ? patch : contentPart(patch), { organizer })
      }
      calendar.children = calendar.children.filter((c) => !needless(c, master, zones))
      pinned(calendar, master, zone)
      return { ics: written(calendar), moved }
    }
    const before = (first(master, 'DTSTART') as Line)
    const firstDay = dayOf(before, zones)
    const wasDay = was.start.length === 10 ? Date.parse(was.start) : startOfDayMs(wallOf(Date.parse(was.start), before))
    const moved = apply(master, calendar, patch, { organizer })
    const starts = (first(master, 'DTSTART') as Line)
    const days = dayOf(starts, zones) - wasDay
    const like = (l: Line) => retimed(l, starts, zones, days)
    master.lines = master.lines.map((l) => (['DTSTART', 'DTEND'].includes(l.name) ? redated(l, zones, firstDay - wasDay) : l.name === 'EXDATE' ? like(l) : l))
    rerule(master, before, zones)
    for (const change of changes.values()) {
      const key = (first(change, 'RECURRENCE-ID') as Line)
      const kept = first(change, 'DTSTART')?.value === key.value
      const recurrence = like(key)
      change.lines = change.lines.map((l) => (l.name === 'RECURRENCE-ID' ? recurrence : l))
      if (kept) {
        const to = dayOf(recurrence, zones) - dayOf((first(master, 'DTSTART') as Line), zones)
        change.lines = change.lines.map((l) => (['DTSTART', 'DTEND'].includes(l.name) ? redated(first(master, l.name) ?? l, zones, to) : l))
      }
      apply(change, calendar, change === edited ? patch : contentPart(patch), { organizer })
    }
    return { ics: written(calendar), moved }
  }
  const moved = apply(target, calendar, patch, { organizer })
  if (which === 'all' && repeats) {
    for (const other of [master, ...changes.values()]) if (other && other !== target) apply(other, calendar, contentPart(patch), { organizer })
  }
  return { ics: written(calendar), moved }
}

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

function countBefore(master: Component, zones: Component[], key: string) {
  const bare = { ...master, lines: master.lines.filter((l) => !['EXDATE', 'RDATE'].includes(l.name)) }
  const start = (time(first(master, 'DTSTART'), zones) as { at: string })
  return occurrencesOf(bare, zones, Date.parse(start.at) - DAY_MS, Date.parse(key) + 2 * DAY_MS).filter((o) => o.key < key).length
}

export function splitRule(master: Component, zones: Component[], key: string) {
  const rrule = first(master, 'RRULE')
  const start = time(first(master, 'DTSTART'), zones)
  if (!rrule || !start || key <= start.at) return null
  const { COUNT, UNTIL: _, ...rest } = ruleParts(rrule.value)
  const zone = seriesZone(master) ?? hereZone()
  const before = dateValue(clockMs(Date.parse(key), zone) - DAY_MS)
  const until = start.allDay ? dateValue(Date.parse(key) - DAY_MS) : (untilFor(`FREQ=DAILY;UNTIL=${before}`, { allDay: false, zone }).match(/UNTIL=(\w+)/) as RegExpMatchArray)[1]
  return {
    before: ruleOfParts({ ...rest, UNTIL: until }),
    after: COUNT ? ruleOfParts({ ...rest, COUNT: Math.max(1, Number(COUNT) - countBefore(master, zones, key)) }) : rrule.value,
  }
}

function keyOf(l: Line, zones: Component[], value: string) {
  const read = wallTime(l, zones, value.trim())
  return !read ? '' : read.allDay ? day(read.wall) : new Date(read.instant(read.wall)).toISOString()
}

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
    if (gone.length) exdates.push(lineOf('EXDATE', l.params, gone.join(',')))
    return kept.length ? [lineOf('EXDATE', l.params, kept.join(','))] : []
  })
  const moving = [...changes].filter(([k]) => k !== undefined && later(k)).map(([, c]) => c)
  calendar.children = calendar.children.filter((c) => !moving.includes(c))
  const now = stamp(new Date())
  master.lines = master.lines.map((l) => (l.name === 'DTSTAMP' ? line(`DTSTAMP:${now}`) : l.name === 'SEQUENCE' ? line(`SEQUENCE:${(Number(l.value) || 0) + 1}`) : l))
  return { split, changes: moving, exdates, master, zones }
}

export function splitEvent(ics: string, { uid, key, was }: { uid: string; key: string; was?: { start: string; end: string | null } }, patch: Draft, { organizer, newUid = `${randomUUID()}@dispatch` } = ({} as { organizer?: Organizer, newUid?: string })) {
  const calendar = changeable(ics)
  if (!calendar) throw new Error(t('That event can no longer be read.'))
  const found = cut(calendar, uid, key)
  if (!found) return null
  const { split, changes, exdates, master, zones } = found
  const start = (time(first(master, 'DTSTART'), zones) as { at: string })
  const end = time(first(master, 'DTEND'), zones)
  const length = end ? Date.parse(end.at) - Date.parse(start.at) : 0
  const ends = later(key, length)
  const renamed = (l: Line) => (l.name === 'UID' ? line(`UID:${newUid}`) : l)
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
  const changed = changeEvent(written(made), { uid: newUid, key, was }, patch, { which: 'all', organizer })
  return { ics: written(calendar), made: { uid: newUid, ics: changed.ics }, moved: true }
}

export function endingBefore(ics: string, { uid, key }: { uid: string; key: string }) {
  const calendar = changeable(ics)
  return calendar && cut(calendar, uid, key) ? written(calendar) : null
}

export function withoutOccurrence(ics: string, { uid, key }: { uid: string; key: string }) {
  const calendar = changeable(ics)
  if (!calendar) return null
  const { zones, master, repeats } = partsOf(calendar, uid)
  const isChange = (c: Component) => c.name === 'VEVENT' && text(c, 'UID') === uid && time(first(c, 'RECURRENCE-ID'), zones)?.at === key
  if (!repeats || !master) calendar.children = calendar.children.filter((c) => !(c.name === 'VEVENT' && text(c, 'UID') === uid && (c === master || isChange(c))))
  else {
    calendar.children = calendar.children.filter((c) => !isChange(c))
    master.lines.push(line(likeStart('EXDATE', master, key)))
    master.lines = master.lines.filter((l) => l.name !== 'DTSTAMP').concat(line(`DTSTAMP:${stamp(new Date())}`))
  }
  return calendar.children.some((c) => c.name === 'VEVENT') ? written(calendar) : null
}

export function answerIn(ics: string, { uid, key, was }: { uid: string; key?: string; was?: { start: string; end: string | null } }, addresses: Set<string>, answer: string, { tell = true, which = 'all' }: { tell?: boolean; which?: 'one' | 'all' } = {}) {
  const calendar = calendarOf(ics)?.calendar
  if (!calendar) return null
  const isOwn = (l: Line) => l.name === 'ATTENDEE' && addresses.has(addressOf(l))
  const { master, changes, repeats } = partsOf(calendar, uid)
  const answered =
    which === 'one' && repeats && master && key && was
      ? [changes.get(key) ?? apartFrom(calendar, master, key, was)]
      : [master, ...changes.values()]
  const events = answered.filter((e): e is Component => Boolean(e?.lines.some(isOwn)))
  if (!events.length) return null
  const withParams = (l: Line, params: Record<string, string>) => lineOf(l.name, params, l.value)
  for (const event of events) {
    event.lines = event.lines.map((l) => {
      if (l.name === 'ORGANIZER' && (!tell || l.params['SCHEDULE-AGENT'])) {
        const { 'SCHEDULE-AGENT': _, ...params } = l.params
        return withParams(l, tell ? params : { ...params, 'SCHEDULE-AGENT': 'CLIENT' })
      }
      if (!isOwn(l)) return l
      const { RSVP: _, ...params } = l.params
      return withParams(l, { ...params, PARTSTAT: answer.toUpperCase() })
    })
  }
  return written(calendar)
}

export function guestsOf(ics: string, uid: string, own: Set<string>) {
  const read = calendarOf(ics)
  const event = read?.events.find((e) => text(e, 'UID') === uid && !first(e, 'RECURRENCE-ID')) ?? read?.events.find((e) => text(e, 'UID') === uid)
  return (event?.lines ?? [])
    .filter((l) => l.name === 'ATTENDEE' && !own.has(addressOf(l)))
    .map(personOf)
}

export const isMine = (event: Component, own: Set<string>) => {
  const organizer = first(event, 'ORGANIZER')
  return !organizer || own.has(addressOf(organizer))
}

export function organizes(ics: string, uid: string, own: Set<string>) {
  const event = calendarOf(ics)?.events.find((e) => text(e, 'UID') === uid)
  return !event || isMine(event, own)
}
