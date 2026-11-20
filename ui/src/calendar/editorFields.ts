import { formatPerson } from '../../../server/text/addresses.ts'
import { peopleIn } from '../compose/drafts'
import { linkOf } from './calendar'
import { instantIn, wallOf } from '../dates'
import { endOf, withEnd, withoutEnd } from '../../../server/calendar/rrule.ts'
import type { CalendarEvent, CalendarInfo, EventDraft, EventFile } from '../../../server/api/calendar.js'
import { addDays, dayKey, hereZone, msOf, nextDay } from '../../../server/text/dates.ts'
import { joinedNotes, splitNotes } from '../../../server/calendar/notes.ts'

/** The editor's form state: dates and times as typed, on the wall clock in `zone`. */
export type Fields = {
  calendar: string
  summary: string
  location: string
  description: string
  allDay: boolean
  startDate: string
  startTime: string
  endDate: string
  endTime: string
  zone: string
  endZone: string
  guests: string
  reminders: number[]
  meeting: boolean
  /** Meeting link, stored as a "Join:" line at the top of the notes, which the event view's Join button reads. */
  link: string
  /** The block a meeting service added to the notes for joining, put back after them unchanged. */
  block: string | null
  /** RRULE without its end: '' for none, KEPT for a rule the editor can't show (left unchanged). */
  repeat: string
  ends: 'never' | 'on' | 'after'
  /** Last repeat day, or repeat count, depending on `ends`. */
  until: string
  count: number
  files: EventFile[]
}

export const KEPT = 'kept'

/** Default reminders in minutes before start: 10 for timed events, none for all-day ones. */
export const defaultReminders = (allDay: boolean): number[] => (allDay ? [] : [10])

export function fieldsOf(event: CalendarEvent | null, draft: (Partial<EventDraft> & { calendar?: string }) | null, calendar: CalendarInfo | null): Fields {
  const zone = event?.timeZone ?? draft?.timeZone ?? hereZone()
  const endZone = event?.endTimeZone ?? draft?.endTimeZone ?? zone
  const nextHour = new Date(Math.ceil(Date.now() / 3600_000) * 3600_000)
  const source = event ?? draft
  const { notes, link, block } = splitNotes(source?.description ?? '')
  const allDay = Boolean(source?.allDay)
  const start = source?.start ? new Date(msOf(source.start)) : nextHour
  const rule = event ? event.repeat : (draft?.repeat ?? null)
  const ending = rule ? endOf(rule, event?.timeZone ?? draft?.timeZone) : null
  const end = source?.end ? new Date(msOf(source.end)) : allDay ? addDays(start, 1) : new Date(start.getTime() + 3600_000)
  // An all-day end is the day after the last day; the editor shows the last day.
  const [from, to] = allDay
    ? [
        { date: dayKey(start), time: '09:00' },
        { date: dayKey(addDays(end, -1)), time: '10:00' },
      ]
    : [wallOf(start, zone), wallOf(end, endZone)]
  return {
    calendar: event?.calendar ?? draft?.calendar ?? calendar?.id ?? '',
    summary: source?.summary ?? '',
    location: source?.location ?? '',
    description: notes,
    allDay,
    startDate: from.date,
    startTime: from.time,
    endDate: to.date,
    endTime: to.time,
    zone,
    endZone,
    guests: (event?.attendees ?? draft?.guests ?? [])
      .filter((g) => g.address !== event?.organizer?.address || !event?.mine)
      .map((g) => formatPerson(g))
      .join(', '),
    reminders: (event ? event.reminders : draft?.reminders) ?? defaultReminders(allDay),
    meeting: false,
    link: link ?? '',
    block,
    repeat: rule ? withoutEnd(rule) : event?.repeats ? KEPT : '',
    ends: ending ? ('count' in ending ? 'after' : 'on') : 'never',
    until: ending && 'until' in ending ? ending.until : dayKey(addDays(start, 28)),
    count: ending && 'count' in ending ? ending.count : 10,
    files: source?.files ?? [],
  }
}

/** The RRULE including its end; null for no repeat, undefined to leave the existing rule unchanged. */
function ruleFrom(fields: Fields) {
  if (fields.repeat === KEPT) return undefined
  if (!fields.repeat) return null
  return withEnd(fields.repeat, fields.ends === 'on' ? { until: fields.until } : fields.ends === 'after' ? { count: Math.max(1, Math.round(fields.count) || 1) } : null)
}

/** Converts the fields to a draft: instants for timed events, days for all-day ones. */
export function draftFrom(fields: Fields): EventDraft {
  const start = fields.allDay ? fields.startDate : instantIn(fields.startDate, fields.startTime, fields.zone).toISOString()
  const endDay = fields.endDate < fields.startDate ? fields.startDate : fields.endDate
  const end = fields.allDay ? nextDay(endDay) :instantIn(fields.endDate, fields.endTime, fields.endZone).toISOString()
  return {
    summary: fields.summary.trim(),
    location: fields.location.trim(),
    description: joinedNotes({ notes: fields.description, link: linkOf(fields.link), block: fields.block }),
    allDay: fields.allDay,
    start,
    end,
    ...(!fields.allDay && { timeZone: fields.zone }),
    ...(!fields.allDay && fields.endZone !== fields.zone && { endTimeZone: fields.endZone }),
    guests: peopleIn(fields.guests),
    reminders: fields.reminders,
    ...(fields.meeting && { meeting: true }),
    ...(ruleFrom(fields) !== undefined && { repeat: ruleFrom(fields) }),
    files: fields.files,
  }
}

/** The fields that differ between two drafts, so an update sends only those. */
export function changes(before: EventDraft, after: EventDraft): Partial<EventDraft> {
  const patch: Partial<EventDraft> = {}
  for (const field of ['summary', 'location', 'description'] as const) if (before[field] !== after[field]) patch[field] = after[field]
  if (before.start !== after.start || before.end !== after.end || before.allDay !== after.allDay || before.timeZone !== after.timeZone || before.endTimeZone !== after.endTimeZone) {
    Object.assign(patch, {
      start: after.start,
      end: after.end,
      allDay: after.allDay,
      timeZone: after.timeZone,
      ...(after.endTimeZone && { endTimeZone: after.endTimeZone }),
    })
  }
  if (before.guests.map((g) => g.address).join() !== after.guests.map((g) => g.address).join()) patch.guests = after.guests
  if (before.reminders?.join() !== after.reminders?.join()) patch.reminders = after.reminders
  if (after.meeting) patch.meeting = true
  if (before.files?.map((f) => f.url).join() !== after.files?.map((f) => f.url).join()) patch.files = after.files
  if (before.repeat !== after.repeat && after.repeat !== undefined) patch.repeat = after.repeat
  return patch
}

/** Where a span from `from` to `to` ends once its start moves to `start`: it keeps its length. */
export const endKept = (start: Date, from: Date, to: Date) => new Date(start.getTime() + Math.max(0, to.getTime() - from.getTime()))

export function rezoned(fields: Fields, zone: string, endZone: string): Fields {
  const start = wallOf(instantIn(fields.startDate, fields.startTime, fields.zone), zone)
  const end = wallOf(instantIn(fields.endDate, fields.endTime, fields.endZone), endZone)
  return { ...fields, zone, endZone, startDate: start.date, startTime: start.time, endDate: end.date, endTime: end.time }
}
