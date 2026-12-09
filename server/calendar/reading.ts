import { calendarChoices } from './choices.ts'
import * as mscal from './mscal.ts'
import { BIRTHDAY, BIRTHDAY_OF, FROM_GMAIL, GUESTS_MODIFY, isMine, seriesZone } from './events.ts'
import { calendarOf, colorIn, first, personOf, readEvent, text, tzidOf } from './ical.ts'
import { messageOfLink } from '../text/addresses.ts'
import { knownZone } from '../text/zones.ts'
import { DAY_MS, msOf } from '../text/dates.ts'
import type { Component } from '../text/contentlines.ts'
import { isDated, matchesEvent } from '../query.ts'
import { notesToMarkdown } from '../text/htmlToMarkdown.ts'
import { expand } from './recur.ts'
import { MONTH } from './span.ts'
import { splitNotes } from './notes.ts'
import { alarmsOf, allResources, calendarRow, current, data, fromId, keptSpan, occurrencesOfResource, ownAddressesOf, resourceOf, shape, sourcesById, type OccurrenceRow, type ResourceRow } from './copy.ts'
import { ownAnswer } from './answers.ts'
import { remindersOf } from './choices.ts'
import { kindOf, list, writableCalendars } from './sources.ts'
import { SUBSCRIPTION } from './subscriptions.ts'
import type { EventData, Occurrence } from '../api/calendar.js'
import { CalendarEvent } from './calendarEvent.ts'

const MAX_RESULTS = 20
const LOOKED = 5 * 12 * MONTH

type Named = { name: string; address: string }

type Described ={ uid: string; summary: string; location: string; description: string; organizer: Named | null; attendees: Named[] }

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

export function onePerEvent(occurrences: Occurrence[]): Occurrence[] {
  const writable = new Set(writableCalendars().map((c) => c.id))
  const rank = (o: Occurrence) => 2 * Number(writable.has(o.calendar)) + Number(o.mine)
  return [...Map.groupBy(occurrences, (o) => `${o.uid}\n${o.start}`).values()].map((same) => {
    const [shown, ...others] = same.toSorted((a, b) => rank(b) - rank(a))
    return others.length ? { ...shown, alsoIn: others.map((o) => o.calendar) } : shown
  })
}

export function search(query: string, now = new Date(), { except = [] } = ({} as { except?: string[] })) {
  if (!query.trim()) return []
  const kept = keptSpan(now.getTime())
  const hiddenCalendars = new Set(calendarChoices().hidden)
  const occurrences = Map.groupBy(
    data().prepare('SELECT * FROM occurrences ORDER BY start_ms').all() as OccurrenceRow[],
    (o) => `${o.calendar}\n${o.href}\n${o.uid}`,
  )
  const sources = sourcesById()
  const names = new Map(list().map((c) => [c.id, c.name]))
  const matches = (event: Described, calendar: string, o?: Occurrence) => matchesEvent(query, { ...event, calendar: names.get(calendar), start: o?.start, allDay: o?.allDay }, now)
  const dated = isDated(query)
  const coming: Occurrence[] = []
  const past: Occurrence[] = []
  for (const resource of allResources()) {
    if (hiddenCalendars.has(resource.calendar) || except.includes(sources[resource.calendar])) continue
    for (const event of eventsOf(resource)) {
      if (!dated && !matches(event, resource.calendar)) continue
      const all = (
        occurrences.get(`${resource.calendar}\n${resource.href}\n${event.uid}`) ??
        occurrencesOfResource(resource, Math.min(kept.from, now.getTime() - LOOKED), Math.max(kept.to, now.getTime() + LOOKED), sources).filter((o) => o.uid === event.uid)
      ).map(shape)
      if (!all.length) continue
      const hits = dated ? all.filter((o) => matches(event, resource.calendar, o)) : all
      const next = hits.find((o) => msOf(o.end) > now.getTime())
      if (next) coming.push(next)
      else if (hits.length) past.push(hits.at(-1) as Occurrence)
    }
  }
  const startOf = (o: Occurrence) => msOf(o.start)
  return onePerEvent([...coming.sort((a, b) => startOf(a) - startOf(b)), ...past.sort((a, b) => startOf(b) - startOf(a))]).slice(0, MAX_RESULTS)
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

export function event(id: string): CalendarEvent | null {
  id = current(id)
  const name = fromId(id)
  const resource = name && resourceOf(name.calendar, name.href)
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
  const row = calendarRow(name.calendar)
  const source = row?.source
  const ownAddresses = ownAddressesOf(source)
  const tzid = tzidOf(first(occurrence.event, 'DTSTART'))
  const endTzid = tzidOf(first(occurrence.event, 'DTEND'))
  const series = read.events.find((e) => text(e, 'UID') === name.uid && !first(e, 'RECURRENCE-ID')) ?? occurrence.event
  const reminders = remindersOf(name.calendar, occurrence.uid, alarmsOf(occurrence.event, { zones: read.zones, subscribed: source === SUBSCRIPTION }))
  const shown = readEvent(occurrence.event, read.zones) as NonNullable<ReturnType<typeof readEvent>>
  const mine = isMine(occurrence.event, ownAddresses)
  return new CalendarEvent({
    ...shown,
    description: notesToMarkdown(shown.description),
    meeting: (mine && splitNotes(shown.description).link) || shown.meeting,
    attendees: shown.attendees.map((a) => (a.address && ownAddresses.has(a.address) ? { ...a, me: true } : a)),
    writable: Boolean(calendar?.writable),
    kind: ((row && kindOf(row)) ?? null) as EventData['kind'],
    answer: ownAnswer(occurrence.event, ownAddresses),
    mine,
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
    color: colorIn(occurrence.event),
    fromGmail: Boolean(first(occurrence.event, FROM_GMAIL)),
    guestsCanModify: Boolean(first(occurrence.event, GUESTS_MODIFY)),
    birthday: text(occurrence.event, BIRTHDAY) ? { born: text(occurrence.event, BIRTHDAY), of: text(occurrence.event, BIRTHDAY_OF) || null } : null,
    mail: messageOfLink(text(occurrence.event, 'URL')),
  })
}
