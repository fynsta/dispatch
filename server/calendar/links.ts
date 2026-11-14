import { appointmentOf, busOf, flightOf, stayOf, tableOf, trainOf } from '../bookings/inCalendar.ts'
import { data, fromId, idOf, UNFOLDED, type BookedRow, type OccurrenceKey } from './copy.ts'
import type { EventKind, Occurrence } from '../api/calendar.js'

/*
 * Records which message booked which event, once a mail's card has matched its event. This lets an event find its
 * mail again without searching mail, even after a rename. Stored in the local calendar copy; when the copy is rebuilt
 * for a new schema version, the next read of each mail restores the links.
 */

/** Records that the events of `bookings` (all of one `kind`, as parsed from a message) were booked by `messageId`, and what it says of each. */
export function keepLinks(accountId: string, messageId: string | null | undefined, kind: string, bookings: { event?: { id: string } | null }[]) {
  if (!messageId) return
  const keep = data().prepare('INSERT OR REPLACE INTO booked (uid, account, message_id, kind, booking) VALUES (?, ?, ?, ?, ?)')
  for (const booking of bookings) {
    const uid = booking.event && fromId(booking.event.id)?.uid
    if (uid) keep.run(uid, accountId, messageId, kind, JSON.stringify(booking))
  }
}

/** { checkIn, checkOut } for those the mail gives a time (not just a date) for; null when neither. */
function timesOf(stay: { checkIn?: string; checkOut?: string }) {
  const times = Object.fromEntries((['checkIn', 'checkOut'] as const).filter((k) => (stay[k]?.length ?? 0) > 10).map((k) => [k, stay[k]]))
  return Object.keys(times).length ? times : null
}

/** The message that booked event `uid` as { account, messageId, kind, booked }, `booked` being what it says of the event; null when unknown. */
export function linkOf(uid: string) {
  const row = (data().prepare('SELECT account, message_id, kind, booking FROM booked WHERE uid = ?').get(uid) as Omit<BookedRow, 'uid'> | undefined)
  return row ? { account: row.account, messageId: row.message_id, kind: row.kind, booked: JSON.parse(row.booking) } : null
}

/** The kind of booking an event's title says it is, as Gmail titles them (a hotel stay only when all-day). */
const titled = (o: { summary: string; allDay: boolean }): EventKind | null =>
  flightOf(o.summary) ? 'flights' : o.allDay && stayOf(o.summary) ? 'hotels' : busOf(o.summary) ? 'buses' : trainOf(o.summary) ? 'trains' : tableOf(o.summary) ? 'restaurants' : appointmentOf(o.summary) ? 'appointments' : null

/**
 * The IDs of events ending after `since` whose booking isn't kept yet, that link to the mail they were made from
 * (`URL:mid:`), as Gmail's do, or are titled as a booking is.
 */
export function unlinkedBookings(since: number) {
  const rows = data()
    .prepare(`SELECT o.calendar, o.href, o.uid, min(o.key) AS key, o.summary, o.all_day, instr(${UNFOLDED}, 'URL:mid:') > 0 AS made FROM occurrences o JOIN resources r USING (calendar, href) WHERE o.end_ms > ? AND o.uid NOT IN (SELECT uid FROM booked) GROUP BY o.calendar, o.href, o.uid`)
    .all(since) as (OccurrenceKey & { summary: string; all_day: number; made: number })[]
  return rows.filter((r) => r.made || titled({ summary: r.summary, allDay: Boolean(r.all_day) })).map(idOf)
}

/**
 * Sets each occurrence's `kind` ('flights', 'hotels', …): the kind of the mail that booked it when known, else guessed
 * from its title (`titled`). An all-day stay also gets `stay` with the mail's check-in and check-out times and the hotel
 * named in its title.
 */
export function withBookings(occurrences: Occurrence[]): Occurrence[] {
  const rows = new Map((data().prepare('SELECT uid, kind, booking FROM booked').all() as Pick<BookedRow, 'uid' | 'kind' | 'booking'>[]).map((r) => [r.uid, r]))
  return occurrences.map((o) => {
    const row = rows.get(o.uid)
    const kind = o.kind ?? (row?.kind as EventKind | undefined) ?? titled(o)
    const times = kind === 'hotels' && o.allDay && row && timesOf(JSON.parse(row.booking))
    const stay = times ? { ...times, hotel: stayOf(o.summary) || o.summary } : null
    return kind ? { ...o, kind, ...(stay && { stay }) } : o
  })
}
