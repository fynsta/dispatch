import { calendarChoices } from './choices.ts'
import * as mscal from './mscal.ts'
import { BIRTHDAY, BIRTHDAY_OF, FROM_GMAIL, GUESTS_MODIFY, isMine, seriesZone } from './events.ts'
import { calendarOf, first, personOf, readEvent, text, tzidOf } from './ical.ts'
import { messageOfLink } from '../text/addresses.ts'
import { knownZone } from '../text/zones.ts'
import { DAY_MS, msOf } from '../text/dates.ts'
import type { Component } from '../text/contentlines.ts'
import { matchesEvent } from '../query.ts'
import { notesToMarkdown } from '../text/html.ts'
import { expand } from './recur.ts'
import { meetingLinksIn } from './meetings.ts'
import { splitNotes } from './notes.ts'
import { MONTH } from './span.ts'
import { alarmsOf, calendarRow, current, data, fromId, kept, list, occurrencesOfResource, ownAnswer, ownersOf, remindersOf, shape, sourcesById, type OccurrenceRow, type ResourceRow } from './copy.ts'
import { kindOf, SUBSCRIPTION } from './sources.ts'
import type { CalendarEvent } from '../api/calendar.js'

const MAX_RESULTS = 20
const LOOKED = 5 * 12 * MONTH

export type Named = { name: string; address: string }

export type Described = { uid: string; summary: string; location: string; description: string; organizer: Named | null; attendees: Named[] }

const described: Map<string, { ics: string; events: Described[] }> = new Map()
function eventsOf({ calendar, href, ics }: Pick<ResourceRow, 'calendar' | 'href' | 'ics'>) {
  const known = described.get(`${calendar}\n${href}`)
  if (known?.ics === ics) return known.events
  const byUid: Map<string, Omit<Described, 'summary' | 'location' | 'description'> & { summary: string[]; location: string[]; description: string[] }> = new Map()
  for (const e of calendarOf(ics)?.events ?? []) {
    const uid = text(e, 'UID')
    const organizer = first(e, 'ORGANIZER')
    const entry = byUid.get(uid) ?? {
      uid,
      summary: [],
      location: [],
      description: [],
      organizer: organizer ? personOf(organizer) : null,
      attendees: [],
    }
    entry.summary.push(text(e, 'SUMMARY'))
    entry.location.push(text(e, 'LOCATION'))
    entry.description.push(text(e, 'DESCRIPTION'))
    entry.attendees.push(...e.lines.filter((l) => l.name === 'ATTENDEE').map(personOf))
    byUid.set(uid, entry)
  }
  const joined = (list: string[]) => [...new Set(list)].join(' ')
  const events = [...byUid.values()].map((e) => ({
    ...e,
    summary: joined(e.summary),
    location: joined(e.location),
    description: joined(e.description),
  }))
  described.set(`${calendar}\n${href}`, { ics, events })
  return events
}

const timed = (query: string) => /(^|\s)-?(before|after|since|older_than|newer_than):/i.test(query)

export type Found = Parameters<typeof shape>[0] & { start_ms?: number; end_ms?: number; startMs?: number; endMs?: number }

export function search(query: string, now = new Date(), { except = [] } = ({} as { except?: string[] })) {
  if (!query.trim()) return []
  const keptSpan = kept(now.getTime())
  const hiddenCalendars = new Set(calendarChoices().hidden)
  const occurrences = Map.groupBy(
    (data().prepare('SELECT * FROM occurrences ORDER BY start_ms').all() as OccurrenceRow[]),
    (o) => `${o.calendar}\n${o.href}\n${o.uid}`,
  )
  const sources = sourcesById()
  const names = new Map(list().map((c) => [c.id, c.name]))
  const matches = (event: Described, o: Found, calendar: string) =>
    matchesEvent(query, { ...event, calendar: names.get(calendar), start: o.start, allDay: Boolean(o.all_day ?? o.allDay) }, now)
  const coming: Found[] = []
  const past: Found[] = []
  const resources = (data().prepare('SELECT calendar, href, ics FROM resources').all() as Pick<ResourceRow, 'calendar' | 'href' | 'ics'>[])
  for (const resource of resources) {
    if (hiddenCalendars.has(resource.calendar) || except.includes(sources[resource.calendar])) continue
    for (const event of eventsOf(resource)) {
      const all: Found[] =
        occurrences.get(`${resource.calendar}\n${resource.href}\n${event.uid}`) ??
        occurrencesOfResource(resource, Math.min(keptSpan.from, now.getTime() - LOOKED), Math.max(keptSpan.to, now.getTime() + LOOKED), sources).filter((o) => o.uid === event.uid)
      if (!all.length) continue
      const hits = timed(query) ? all.filter((o) => matches(event, o, resource.calendar)) : matches(event, all[0], resource.calendar) ? all : []
      const next = hits.find((o) => (o.end_ms ?? o.endMs as number) > now.getTime())
      if (next) coming.push(next)
      else if (hits.length) past.push((hits.at(-1) as Found))
    }
  }
  const startOf = (o: Found) => (o.start_ms ?? o.startMs as number)
  return [...coming.sort((a, b) => startOf(a) - startOf(b)), ...past.sort((a, b) => startOf(b) - startOf(a))]
    .slice(0, MAX_RESULTS)
    .map(shape)
}

export function answerOf(accountId: string, uid: string) {
  const row = (data()
      .prepare(
        `SELECT o.answer FROM occurrences o JOIN calendars c ON c.id = o.calendar
       WHERE c.source = ? AND o.uid = ? AND o.answer IS NOT NULL ORDER BY o.start_ms LIMIT 1`,
      )
      .get(accountId, uid) as Pick<OccurrenceRow, 'answer'> | undefined)
  return row?.answer ?? null
}

export function meetingLink(event: Component) {
  const given = splitNotes(text(event, 'DESCRIPTION')).link
  if (given) return given
  return meetingLinksIn(['URL', 'LOCATION', 'DESCRIPTION', 'X-GOOGLE-CONFERENCE'].map((name) => text(event, name)).join(' '))[0] ?? null
}

export function event(id: string): CalendarEvent | null {
  id = current(id)
  const name = fromId(id)
  const resource =
    name && (data().prepare('SELECT ics FROM resources WHERE calendar = ? AND href = ?').get(name.calendar, name.href) as Pick<ResourceRow, 'ics'> | undefined)
  const read = resource && calendarOf(resource.ics)
  if (!name || !read) return null
  const at = msOf(name.key)
  const occurrence = expand(
    read.events.filter((e) => text(e, 'UID') === name.uid),
    read.zones,
    at - 400 * DAY_MS,
    at + 400 * DAY_MS,
  ).find((o) => o.key === name.key)
  if (!occurrence) return null
  const calendar = list().find((c) => c.id === name.calendar)
  const source = calendarRow(name.calendar)?.source
  const ownAddresses = ownersOf(source)
  const tzid = tzidOf(first(occurrence.event, 'DTSTART'))
  const endTzid = tzidOf(first(occurrence.event, 'DTEND'))
  const series = read.events.find((e) => text(e, 'UID') === name.uid && !first(e, 'RECURRENCE-ID')) ?? occurrence.event
  const reminders = remindersOf(name.calendar, occurrence.uid, alarmsOf(occurrence.event, { zones: read.zones, subscribed: source === SUBSCRIPTION }))
  const shown = readEvent(occurrence.event, read.zones) as NonNullable<ReturnType<typeof readEvent>>
  return {
    ...shown,
    description: notesToMarkdown(shown.description),
    attendees: shown.attendees.map((a) => (a.address && ownAddresses.has(a.address) ? { ...a, me: true } : a)),
    writable: Boolean(calendar?.writable),
    kind: (kindOf(source) ?? null) as CalendarEvent['kind'],
    answer: ownAnswer(occurrence.event, ownAddresses) as CalendarEvent['answer'],
    mine: isMine(occurrence.event, ownAddresses),
    reminders: reminders && reminders.map((ms) => Math.round(ms / 60_000)),
    timeZone: knownZone(tzid) ? (tzid as string) : seriesZone(series),
    endTimeZone: knownZone(endTzid) && endTzid !== tzid ? (endTzid as string) : null,
    id,
    calendar: name.calendar,
    calendarName: calendar?.name ?? '',
    start: occurrence.start,
    end: occurrence.end,
    allDay: occurrence.allDay,
    repeats: Boolean(first(occurrence.event, 'RRULE') || first(occurrence.event, 'RECURRENCE-ID')),
    repeat: first(series, 'RRULE')?.value ?? (text(occurrence.event, mscal.RULE) || null),
    url: text(occurrence.event, 'URL') || null,
    meeting: meetingLink(occurrence.event),
    fromGmail: Boolean(first(occurrence.event, FROM_GMAIL)),
    guestsCanModify: Boolean(first(occurrence.event, GUESTS_MODIFY)),
    birthday: text(occurrence.event, BIRTHDAY) ? { born: text(occurrence.event, BIRTHDAY), of: text(occurrence.event, BIRTHDAY_OF) || null } : null,
    mail: messageOfLink(text(occurrence.event, 'URL')),
  }
}
