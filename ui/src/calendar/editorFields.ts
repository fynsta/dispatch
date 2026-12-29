import { formatPerson, peopleOnLine } from '../../../server/text/addresses.ts'
import { typedUrl, webUrl } from '../../../server/net/hosts.ts'
import { instantIn, wallOf } from '../dates'
import { endOf, withEnd, withoutEnd } from '../../../server/calendar/rrule.ts'
import type { CalendarEvent, CalendarInfo, EventDraft, EventFile } from '../../../server/api/calendar.ts'
import { addDays, dayKey, dayOf, daysBetween, hereZone, HOUR_MS, msOf, nextDay } from '../../../server/text/dates.ts'
import { joinedNotes, splitNotes } from '../../../server/calendar/notes.ts'
import { defaultReminders } from '../../../server/calendar/reminders.ts'
import { clamp } from '../../../server/numbers.ts'
import { t } from '../i18n'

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
  link: string
  block: string | null
  repeat: string
  ends: 'never' | 'on' | 'after'
  until: string
  count: number
  files: EventFile[]
  color: EventDraft['color']
}

export const KEPT = 'kept'

function meetingLinkOf(typed: string) {
  const text = typedUrl(typed)
  if (!text) return null
  const url = webUrl(text)
  return url?.hostname.includes('.') ? url.href : null
}

export function fieldsOf(event: CalendarEvent | null, draft: (Partial<EventDraft> & { calendar?: string }) | null, calendar: CalendarInfo | null): Fields {
  const zone = event?.timeZone ?? draft?.timeZone ?? hereZone()
  const endZone = event?.endTimeZone ?? draft?.endTimeZone ?? zone
  const nextHour = new Date(Math.ceil(Date.now() / HOUR_MS) * HOUR_MS)
  const source = event ?? draft
  const { notes, link, block } = splitNotes(source?.description ?? '')
  const allDay = Boolean(source?.allDay)
  const start = source?.start ? new Date(msOf(source.start)) : nextHour
  const rule = event ? event.repeat : (draft?.repeat ?? null)
  const ending = rule ? endOf(rule, event?.timeZone ?? draft?.timeZone) : null
  const end = source?.end ? new Date(msOf(source.end)) : allDay ? addDays(start, 1) : new Date(start.getTime() + HOUR_MS)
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
    guests: (event ? event.guests() : (draft?.guests ?? []))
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
    color: event?.color ? { id: '', color: event.color } : (draft?.color ?? null),
  }
}

export const MOST_TIMES = 999

export const timesOf = (typed: number) => clamp(Math.round(typed) || 1, 1, MOST_TIMES)

function ruleFrom(fields: Fields) {
  if (fields.repeat === KEPT) return undefined
  if (!fields.repeat) return null
  return withEnd(fields.repeat, fields.ends === 'on' ? { until: fields.until } : fields.ends === 'after' ? { count: timesOf(fields.count) } : null)
}

export const startsAt = (fields: Fields) => instantIn(fields.startDate, fields.startTime, fields.zone)
export const endsAt = (fields: Fields) => instantIn(fields.endDate, fields.endTime, fields.endZone)

export function problemWith(fields: Fields) {
  if (!fields.calendar) return t('Pick a calendar for the event.')
  if (fields.link.trim() && !meetingLinkOf(fields.link)) return t('The meeting link is not a web address.')
  if (!fields.allDay && endsAt(fields) < startsAt(fields)) return t('The event ends before it starts.')
  if (fields.repeat && fields.repeat !== KEPT && fields.ends === 'on' && fields.until < fields.startDate) return t('It stops repeating before it starts.')
}

export function draftFrom(fields: Fields): EventDraft {
  const start = fields.allDay ? fields.startDate : startsAt(fields).toISOString()
  const endDay = fields.endDate < fields.startDate ? fields.startDate : fields.endDate
  const end = fields.allDay ? nextDay(endDay) : endsAt(fields).toISOString()
  const repeat = ruleFrom(fields)
  return {
    summary: fields.summary.trim(),
    location: fields.location.trim(),
    description: joinedNotes({ notes: fields.description, link: meetingLinkOf(fields.link), block: fields.block }),
    allDay: fields.allDay,
    start,
    end,
    ...(!fields.allDay && { timeZone: fields.zone }),
    ...(!fields.allDay && fields.endZone !== fields.zone && { endTimeZone: fields.endZone }),
    guests: peopleOnLine(fields.guests),
    reminders: fields.reminders,
    ...(fields.meeting && { meeting: true }),
    ...(repeat !== undefined && { repeat }),
    files: fields.files,
    ...(fields.color && { color: fields.color }),
  }
}

export function changes(before: EventDraft, after: EventDraft): Partial<EventDraft> {
  const patch: Partial<EventDraft> = {}
  for (const field of ['summary', 'location', 'description'] as const) if (before[field] !== after[field]) patch[field] = after[field]
  if ((['start', 'end', 'allDay', 'timeZone', 'endTimeZone'] as const).some((field) => before[field] !== after[field])) {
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
  if (before.color?.color !== after.color?.color) patch.color = after.color ?? null
  return patch
}

export const endKept = (start: Date, from: Date, to: Date) => new Date(start.getTime() + Math.max(0, to.getTime() - from.getTime()))

export function startingOn(fields: Fields, startDate: string, startTime: string) {
  if (fields.allDay) {
    const days = daysBetween(dayOf(fields.startDate), dayOf(fields.endDate))
    return { startDate, startTime, endDate: dayKey(addDays(dayOf(startDate), Math.max(0, days))) }
  }
  const end = wallOf(endKept(startsAt({ ...fields, startDate, startTime }), startsAt(fields), endsAt(fields)), fields.endZone)
  return { startDate, startTime, endDate: end.date, endTime: end.time }
}

export function rezoned(fields: Fields, zone: string, endZone: string) {
  const start = wallOf(startsAt(fields), zone)
  const end = wallOf(endsAt(fields), endZone)
  return { zone, endZone, startDate: start.date, startTime: start.time, endDate: end.date, endTime: end.time }
}
