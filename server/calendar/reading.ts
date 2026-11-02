import { calendarChoices } from './choices.ts'
import * as mscal from './mscal.ts'
import { BIRTHDAY, BIRTHDAY_OF, FROM_GMAIL, seriesZone } from './events.ts'
import { calendarOf, DAY, first, knownZone, messageOfMid, readEvent, text } from './ical.ts'
import { matchesEvent } from '../mail/query.ts'
import { expand } from './recur.ts'
import { alarmsOf, calendarRow, current, data, fromId, isMine, kept, list, MONTH, msOf, occurrencesIn, ownReminders, ownersOf, shape } from './copy.ts'
import { kindOf, SUBSCRIPTION, writerOf } from './sources.ts'

/*
 * What the copy of the calendars says of their events (copy.js): an event as the view shows it, the link to join its
 * meeting, how the owner answered it, and the events a search finds.
 */

// How many events a search finds at most, and how far either side of now it looks for those outside the kept span.
const FOUND = 20
const LOOKED = 5 * 12 * MONTH

export type OccurrenceRow = import('./copy.ts').OccurrenceRow

export type ResourceRow = import('./copy.ts').ResourceRow

export type CalendarRow = import('./copy.ts').CalendarRow

export type CalendarEvent = import('../api/calendar.js').CalendarEvent

export type Named = { name: string; address: string }

export type Described = { uid: string; summary: string; location: string; description: string; organizer: Named | null; attendees: Named[] }

/** Who an ORGANIZER or ATTENDEE line names, as { name, address }. */
const personOf = (line: import('./ical.ts').Line) => ({
  name: line.params.CN?.replace(/^"|"$/g, '') ?? '',
  address: line.value.replace(/^mailto:/i, ''),
})

// What each resource's events say, read once for as long as the resource stays the same.
const described: Map<string, { ics: string; events: Described[] }> = new Map()
function eventsOf({ calendar, href, ics }: Pick<ResourceRow, 'calendar' | 'href' | 'ics'>) {
  const known = described.get(`${calendar}\n${href}`)
  if (known?.ics === ics) return known.events
  const byUid: Map<string, Omit<Described, 'summary' | 'location' | 'description'> & { summary: string[]; location: string[]; description: string[] }> = new Map()
  for (const e of calendarOf(ics)?.events ?? []) {
    const uid = text(e, 'UID')
    const organizer = first(e, 'ORGANIZER')
    const one = byUid.get(uid) ?? {
      uid,
      summary: [],
      location: [],
      description: [],
      organizer: organizer ? personOf(organizer) : null,
      attendees: [],
    }
    one.summary.push(text(e, 'SUMMARY'))
    one.location.push(text(e, 'LOCATION'))
    one.description.push(text(e, 'DESCRIPTION'))
    one.attendees.push(...e.lines.filter((l) => l.name === 'ATTENDEE').map(personOf))
    byUid.set(uid, one)
  }
  // A repeating event's changed occurrences count with it: what any of them says finds it.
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

// Whether a query says when, so that an event may be found at one occurrence and not at another.
const timed = (query: string) => /(^|\s)-?(before|after|since|older_than|newer_than):/i.test(query)

/**
 * An occurrence a search finds: its row, or worked out from its resource.
 */
export type Found = Parameters<typeof shape>[0] & { start_ms?: number; end_ms?: number; startMs?: number; endMs?: number }

/**
 * The events of the shown calendars a search finds, in query.js's words (`matchesEvent`): of each, its next occurrence
 * the search finds, else its last one; those to come first, soonest first, then those past, latest first. Calendars of
 * the sources (account IDs) in `except` are left out.
 */
export function search(query: string, now = new Date(), { except = [] } = ({} as { except?: string[] })) {
  if (!query.trim()) return []
  const window = kept(now.getTime())
  const skip = new Set(calendarChoices().hidden)
  const occurrences = Map.groupBy(
    (data().prepare('SELECT * FROM occurrences ORDER BY start_ms').all() as OccurrenceRow[]),
    (o) => `${o.calendar}\n${o.href}\n${o.uid}`,
  )
  const sources = Object.fromEntries(
    (data().prepare('SELECT id, source FROM calendars').all() as Pick<CalendarRow, 'id' | 'source'>[]).map((c) => [c.id, c.source]),
  )
  const finds = (event: Described, o: Found) =>
    matchesEvent(query, { ...event, start: o.start, allDay: Boolean(o.all_day ?? o.allDay) }, now)
  const coming: Found[] = []
  const past: Found[] = []
  const resources = (data().prepare('SELECT calendar, href, ics FROM resources').all() as Pick<ResourceRow, 'calendar' | 'href' | 'ics'>[])
  for (const resource of resources) {
    if (skip.has(resource.calendar) || except.includes(sources[resource.calendar])) continue
    for (const event of eventsOf(resource)) {
      // Those outside the kept span, worked out a few years either side.
      const all: Found[] =
        occurrences.get(`${resource.calendar}\n${resource.href}\n${event.uid}`) ??
        occurrencesIn(
          resource.ics,
          Math.min(window.from, now.getTime() - LOOKED),
          Math.max(window.to, now.getTime() + LOOKED),
          ownersOf(sources[resource.calendar]),
          sources[resource.calendar] === SUBSCRIPTION,
        )
          .filter((o) => o.uid === event.uid)
          .map((o) => ({ ...o, calendar: resource.calendar, href: resource.href }))
      if (!all.length) continue
      // Without a time, an event is found at every occurrence or at none.
      const hits = timed(query) ? all.filter((o) => finds(event, o)) : finds(event, all[0]) ? all : []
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
 * How an account's owner answered an event in its own calendars, as answered anywhere (in Gmail, say): 'accepted',
 * 'tentative', 'declined' or 'needs-action'; null when it isn't there or they aren't invited. A repeating event's first.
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

// Where meetings are held online, by the hosts their links go to.
const MEETINGS =
  /^https:\/\/([\w-]+\.)*(zoom\.us|meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com|meet\.jit\.si|facetime\.apple\.com)\//i

/**
 * The link to join a meeting online, from what an event says: a "Join:" line at the start of a line of its description,
 * as Dispatch writes one, whatever the link's host; else its URL, its location or its description, a link to a host that
 * holds meetings.
 */
export function meetingLink(event: import('./ical.ts').Component) {
  const given = text(event, 'DESCRIPTION').match(/^Join: (https?:\/\/\S+)/im)?.[1]
  if (given) return given
  const links =
    [text(event, 'URL'), text(event, 'LOCATION'), text(event, 'DESCRIPTION'), text(event, 'X-GOOGLE-CONFERENCE')]
      .join(' ')
      .match(/https:\/\/[^\s<>"')\]]+/g) ?? []
  return links.find((l) => MEETINGS.test(l)) ?? null
}

/**
 * An occurrence as the event view shows it: what it says, who comes, and which calendar it is in; null once it has gone.
 */
export function event(id: string): CalendarEvent | null {
  // A stand-in's, asked for once its server has made the event, is the event made.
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
  const me = ownersOf(source)
  const own = occurrence.event.lines.find(
    (l) => l.name === 'ATTENDEE' && me.has(l.value.replace(/^mailto:/i, '').toLowerCase()),
  )
  const tzid = first(occurrence.event, 'DTSTART')?.params.TZID?.replace(/^\//, '')
  const endTzid = first(occurrence.event, 'DTEND')?.params.TZID?.replace(/^\//, '')
  const series = read.events.find((e) => text(e, 'UID') === name.uid && !first(e, 'RECURRENCE-ID')) ?? occurrence.event
  const alarms = alarmsOf(occurrence.event, source === SUBSCRIPTION)
  const ours = ownReminders(name.calendar, occurrence.uid)
  // Its start was read to find the occurrence.
  const shown = readEvent(occurrence.event, read.zones) as NonNullable<ReturnType<typeof readEvent>>
  return {
    ...shown,
    attendees: shown.attendees.map((a) => (a.address && me.has(a.address) ? { ...a, me: true } : a)),
    // Whether Dispatch can change it, and whether it is the account's own or an invitation, and how it was answered.
    writable: Boolean(calendar?.writable && source !== SUBSCRIPTION && writerOf(kindOf(source))),
    kind: (kindOf(source) ?? null) as CalendarEvent['kind'],
    answer: (own ? (own.params.PARTSTAT ?? 'NEEDS-ACTION').toLowerCase() : null) as CalendarEvent['answer'],
    mine: isMine(occurrence.event, me),
    // The minutes before it starts it reminds, each time, with those Dispatch keeps; null where it says nothing.
    reminders: alarms || ours.length ? [...(alarms ?? []).map((ms) => Math.round(ms / 60_000)), ...ours] : null,
    // One that repeats in UTC is in UTC, so that the editor and a rule's end count its days as its rule does.
    timeZone: knownZone(tzid) ? (tzid as string) : seriesZone(series),
    endTimeZone: knownZone(endTzid) && endTzid !== tzid ? (endTzid as string) : null,
    id,
    calendar: name.calendar,
    calendarName: calendar?.name ?? '',
    start: occurrence.start,
    end: occurrence.end,
    allDay: occurrence.allDay,
    repeats: Boolean(first(occurrence.event, 'RRULE') || first(occurrence.event, 'RECURRENCE-ID')),
    // How it repeats: its series' rule, or the one Graph gives a series, which mscal.js keeps with each occurrence.
    repeat: first(series, 'RRULE')?.value ?? (text(occurrence.event, mscal.RULE) || null),
    url: text(occurrence.event, 'URL') || null,
    meeting: meetingLink(occurrence.event),
    fromGmail: Boolean(first(occurrence.event, FROM_GMAIL)),
    birthday: text(occurrence.event, BIRTHDAY) ? { born: text(occurrence.event, BIRTHDAY), of: text(occurrence.event, BIRTHDAY_OF) || null } : null,
    mail: messageOfMid(text(occurrence.event, 'URL')),
  }
}
