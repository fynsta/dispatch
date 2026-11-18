import { calendarChoices } from './choices.ts'
import * as mscal from './mscal.ts'
import { BIRTHDAY, BIRTHDAY_OF, FROM_GMAIL, GUESTS_MODIFY, seriesZone } from './events.ts'
import { calendarOf, DAY, first, messageOfMid, readEvent, text } from './ical.ts'
import { knownZone } from '../text/zones.ts'
import type { Component, Line } from '../text/contentlines.ts'
import { matchesEvent } from '../query.ts'
import { notesMarkdown } from '../text/html.ts'
import { expand } from './recur.ts'
import { alarmsOf, calendarRow, current, data, fromId, isMine, kept, list, MONTH, msOf, occurrencesIn, ownReminders, ownersOf, shape, type CalendarRow, type OccurrenceRow, type ResourceRow } from './copy.ts'
import { kindOf, SUBSCRIPTION, writerOf } from './sources.ts'
import type { CalendarEvent } from '../api/calendar.js'

/*
 * Reads events from the local calendar copy (copy.ts): an event as the view shows it, its meeting link, the owner's
 * answer, and event search.
 */

// Maximum search results, and how far either side of now a search looks for occurrences outside the kept span.
const FOUND = 20
const LOOKED = 5 * 12 * MONTH

export type Named = { name: string; address: string }

export type Described = { uid: string; summary: string; location: string; description: string; organizer: Named | null; attendees: Named[] }

const personOf = (line: Line) => ({
  name: line.params.CN?.replace(/^"|"$/g, '') ?? '',
  address: line.value.replace(/^mailto:/i, ''),
})

// Parsed events per resource, cached until the resource's iCalendar text changes.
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
  // The text of a series' changed occurrences is merged in, so a search matching any of them finds the event.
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

// Whether the query has a date operator, which can match one occurrence of an event and not another.
const timed = (query: string) => /(^|\s)-?(before|after|since|older_than|newer_than):/i.test(query)

/** An occurrence found by a search: a stored row, or one computed from its resource. */
export type Found = Parameters<typeof shape>[0] & { start_ms?: number; end_ms?: number; startMs?: number; endMs?: number }

/**
 * Searches events of the shown calendars with the mail query syntax (`matchesEvent` in query.ts). Each event
 * contributes its next matching occurrence, else its last. Upcoming results come first (soonest first), then past ones
 * (latest first). Calendars whose source (account ID) is in `except` are skipped.
 */
export function search(query: string, now = new Date(), { except = [] } = ({} as { except?: string[] })) {
  if (!query.trim()) return []
  const keptSpan = kept(now.getTime())
  const hiddenCalendars = new Set(calendarChoices().hidden)
  const occurrences = Map.groupBy(
    (data().prepare('SELECT * FROM occurrences ORDER BY start_ms').all() as OccurrenceRow[]),
    (o) => `${o.calendar}\n${o.href}\n${o.uid}`,
  )
  const sources = Object.fromEntries(
    (data().prepare('SELECT id, source FROM calendars').all() as Pick<CalendarRow, 'id' | 'source'>[]).map((c) => [c.id, c.source]),
  )
  const matches = (event: Described, o: Found) =>
    matchesEvent(query, { ...event, start: o.start, allDay: Boolean(o.all_day ?? o.allDay) }, now)
  const coming: Found[] = []
  const past: Found[] = []
  const resources = (data().prepare('SELECT calendar, href, ics FROM resources').all() as Pick<ResourceRow, 'calendar' | 'href' | 'ics'>[])
  for (const resource of resources) {
    if (hiddenCalendars.has(resource.calendar) || except.includes(sources[resource.calendar])) continue
    for (const event of eventsOf(resource)) {
      // Events with no stored occurrences (outside the kept span) are expanded a few years either side of now.
      const all: Found[] =
        occurrences.get(`${resource.calendar}\n${resource.href}\n${event.uid}`) ??
        occurrencesIn(
          resource.ics,
          Math.min(keptSpan.from, now.getTime() - LOOKED),
          Math.max(keptSpan.to, now.getTime() + LOOKED),
          ownersOf(sources[resource.calendar]),
          sources[resource.calendar] === SUBSCRIPTION,
        )
          .filter((o) => o.uid === event.uid)
          .map((o) => ({ ...o, calendar: resource.calendar, href: resource.href }))
      if (!all.length) continue
      // Without a date operator, an event matches at all of its occurrences or none.
      const hits = timed(query) ? all.filter((o) => matches(event, o)) : matches(event, all[0]) ? all : []
      const next = hits.find((o) => (o.end_ms ?? o.endMs as number) > now.getTime())
      if (next) coming.push(next)
      else if (hits.length) past.push((hits.at(-1) as Found))
    }
  }
  const startOf = (o: Found) => (o.start_ms ?? o.startMs as number)
  return [...coming.sort((a, b) => startOf(a) - startOf(b)), ...past.sort((a, b) => startOf(b) - startOf(a))]
    .slice(0, FOUND)
    .map(shape)
}

/**
 * The account owner's answer to an event in its calendars, wherever it was given (e.g. in Gmail): 'accepted',
 * 'tentative', 'declined' or 'needs-action'; null when the event is missing or they aren't invited. For a repeating
 * event, its first occurrence's.
 */
export function answerOf(accountId: string, uid: string) {
  const row = (data()
      .prepare(
        `SELECT o.answer FROM occurrences o JOIN calendars c ON c.id = o.calendar
       WHERE c.source = ? AND o.uid = ? AND o.answer IS NOT NULL ORDER BY o.start_ms LIMIT 1`,
      )
      .get(accountId, uid) as Pick<OccurrenceRow, 'answer'> | undefined)
  return row?.answer ?? null
}

// Hosts of online meeting links.
const MEETINGS =
  /^https:\/\/([\w-]+\.)*(zoom\.us|meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com|meet\.jit\.si|facetime\.apple\.com)\//i

/**
 * The meeting link of an event: a "Join:" line in the description (which Dispatch writes) on any host; else the first
 * link on a known meeting host in its URL, location, description or X-GOOGLE-CONFERENCE.
 */
export function meetingLink(event: Component) {
  const given = text(event, 'DESCRIPTION').match(/^Join: (https?:\/\/\S+)/im)?.[1]
  if (given) return given
  const links =
    [text(event, 'URL'), text(event, 'LOCATION'), text(event, 'DESCRIPTION'), text(event, 'X-GOOGLE-CONFERENCE')]
      .join(' ')
      .match(/https:\/\/[^\s<>"')\]]+/g) ?? []
  return links.find((l) => MEETINGS.test(l)) ?? null
}

/** An occurrence as the event view shows it; null once it no longer exists. */
export function event(id: string): CalendarEvent | null {
  // An ID of a pending (stand-in) event resolves to the real event once the server has created it.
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
    at - 400 * DAY,
    at + 400 * DAY,
  ).find((o) => o.key === name.key)
  if (!occurrence) return null
  const calendar = list().find((c) => c.id === name.calendar)
  const source = calendarRow(name.calendar)?.source
  const ownAddresses = ownersOf(source)
  const ownAttendee = occurrence.event.lines.find(
    (l) => l.name === 'ATTENDEE' && ownAddresses.has(l.value.replace(/^mailto:/i, '').toLowerCase()),
  )
  const tzid = first(occurrence.event, 'DTSTART')?.params.TZID?.replace(/^\//, '')
  const endTzid = first(occurrence.event, 'DTEND')?.params.TZID?.replace(/^\//, '')
  const series = read.events.find((e) => text(e, 'UID') === name.uid && !first(e, 'RECURRENCE-ID')) ?? occurrence.event
  const alarms = alarmsOf(occurrence.event, source === SUBSCRIPTION)
  const keptReminders = ownReminders(name.calendar, occurrence.uid)
  // Parsing succeeds because the start was already read to find the occurrence.
  const shown = readEvent(occurrence.event, read.zones) as NonNullable<ReturnType<typeof readEvent>>
  return {
    ...shown,
    description: notesMarkdown(shown.description),
    attendees: shown.attendees.map((a) => (a.address && ownAddresses.has(a.address) ? { ...a, me: true } : a)),
    // writable: Dispatch can change it. mine: the account's own event rather than an invitation. answer: the owner's RSVP.
    writable: Boolean(calendar?.writable && source !== SUBSCRIPTION && writerOf(kindOf(source))),
    kind: (kindOf(source) ?? null) as CalendarEvent['kind'],
    answer: (ownAttendee ? (ownAttendee.params.PARTSTAT ?? 'NEEDS-ACTION').toLowerCase() : null) as CalendarEvent['answer'],
    mine: isMine(occurrence.event, ownAddresses),
    // Reminder offsets in minutes before the start: the event's alarms plus those Dispatch keeps; null when it has none.
    reminders: alarms || keptReminders.length ? [...(alarms ?? []).map((ms) => Math.round(ms / 60_000)), ...keptReminders] : null,
    // A series that repeats in UTC is shown in UTC, so the editor and a rule's end count its days the way the rule does.
    timeZone: knownZone(tzid) ? (tzid as string) : seriesZone(series),
    endTimeZone: knownZone(endTzid) && endTzid !== tzid ? (endTzid as string) : null,
    id,
    calendar: name.calendar,
    calendarName: calendar?.name ?? '',
    start: occurrence.start,
    end: occurrence.end,
    allDay: occurrence.allDay,
    repeats: Boolean(first(occurrence.event, 'RRULE') || first(occurrence.event, 'RECURRENCE-ID')),
    // The series' RRULE, or for Microsoft Graph the rule that mscal.ts stores with each occurrence.
    repeat: first(series, 'RRULE')?.value ?? (text(occurrence.event, mscal.RULE) || null),
    url: text(occurrence.event, 'URL') || null,
    meeting: meetingLink(occurrence.event),
    fromGmail: Boolean(first(occurrence.event, FROM_GMAIL)),
    guestsCanModify: Boolean(first(occurrence.event, GUESTS_MODIFY)),
    birthday: text(occurrence.event, BIRTHDAY) ? { born: text(occurrence.event, BIRTHDAY), of: text(occurrence.event, BIRTHDAY_OF) || null } : null,
    mail: messageOfMid(text(occurrence.event, 'URL')),
  }
}
