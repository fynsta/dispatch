import { alarmsOf, keptSpan, occurrencesIn } from './copy.ts'
import { MINUTE_MS } from '../text/dates.ts'
import * as calendars from './calendars.ts'
import { calendarOf, first, readEvent, text, tzidOf } from './ical.ts'
import { draftOf } from './requested.ts'
import * as writing from './writing.ts'
import { refusal } from '../refusal.ts'
import { t } from '../text/words.ts'

export function eventsToImport(ics: string) {
  const { events = [], zones = [] } = calendarOf(ics) ?? {}
  const masters = new Set(events.filter((e) => !first(e, 'RECURRENCE-ID')).map((e) => text(e, 'UID')))
  const own = events.filter((e) => !first(e, 'RECURRENCE-ID') || !masters.has(text(e, 'UID')))
  return own.flatMap((event) => {
    const read = readEvent(event, zones)
    if (!read || read.cancelled) return []
    const reminders = alarmsOf(event, { zones })
    const draft = draftOf({
      summary: read.summary,
      location: read.location,
      description: read.description,
      start: read.start,
      end: read.end,
      allDay: read.allDay,
      timeZone: tzidOf(first(event, 'DTSTART')),
      ...(first(event, 'RRULE') && { repeat: read.repeat }),
      ...(reminders && { reminders: reminders.map((lead) => lead / MINUTE_MS) }),
    })
    return [{ uid: read.uid, draft }]
  })
}

function heldBy(calendarId: string, ics: string) {
  const { from, to } = keptSpan()
  return new Set(occurrencesIn(ics, from, to).filter((o) => calendars.holds(calendarId, o.summary, o.startMs)).map((o) => o.uid))
}

export async function importEvents(calendarId: string, ics: string) {
  const events = eventsToImport(ics)
  if (!events.length) throw refusal(400, t('There are no events in this file.'))
  const held = heldBy(calendarId, ics)
  const fresh = events.filter((e) => !held.has(e.uid))
  for (const { draft } of fresh) await writing.create(calendarId, draft)
  return { added: fresh.length, known: events.length - fresh.length }
}
