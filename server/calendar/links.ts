import { titledBooking } from '../bookings/inCalendar.ts'
import { data, fromId, idOf, UNFOLDED, type BookedRow, type OccurrenceKey } from './copy.ts'
import type { EventKind, Occurrence } from '../api/calendar.js'

export function keepLinks(accountId: string, messageId: string | null | undefined, kind: string, bookings: { event?: { id: string } | null }[]) {
  if (!messageId) return
  const keep = data().prepare('INSERT OR REPLACE INTO booked (uid, account, message_id, kind, booking) VALUES (?, ?, ?, ?, ?)')
  for (const booking of bookings) {
    const uid = booking.event && fromId(booking.event.id)?.uid
    if (uid) keep.run(uid, accountId, messageId, kind, JSON.stringify(booking))
  }
}

function timesOf(stay: { checkIn?: string; checkOut?: string }) {
  const times = Object.fromEntries((['checkIn', 'checkOut'] as const).filter((k) => (stay[k]?.length ?? 0) > 10).map((k) => [k, stay[k]]))
  return Object.keys(times).length ? times : null
}

export function linkOf(uid: string) {
  const row = (data().prepare('SELECT account, message_id, kind, booking FROM booked WHERE uid = ?').get(uid) as Omit<BookedRow, 'uid'> | undefined)
  return row ? { account: row.account, messageId: row.message_id, kind: row.kind, booked: JSON.parse(row.booking) } : null
}

export function unlinkedBookings(since: number) {
  const rows = data()
    .prepare(`SELECT o.calendar, o.href, o.uid, min(o.key) AS key, o.summary, o.all_day, instr(${UNFOLDED}, 'URL:mid:') > 0 AS made FROM occurrences o JOIN resources r USING (calendar, href) WHERE o.end_ms > ? AND o.uid NOT IN (SELECT uid FROM booked) GROUP BY o.calendar, o.href, o.uid`)
    .all(since) as (OccurrenceKey & { summary: string; all_day: number; made: number })[]
  return rows.filter((r) => r.made || titledBooking({ summary: r.summary, allDay: Boolean(r.all_day) })).map(idOf)
}

export function withBookings(occurrences: Occurrence[]): Occurrence[] {
  const rows = new Map((data().prepare('SELECT uid, kind, booking FROM booked').all() as Pick<BookedRow, 'uid' | 'kind' | 'booking'>[]).map((r) => [r.uid, r]))
  return occurrences.map((o) => {
    const row = rows.get(o.uid)
    const titled = titledBooking(o)
    const kind = o.kind ?? (row?.kind as EventKind | undefined) ?? titled?.kind ?? null
    const times = kind === 'hotels' && o.allDay && row && timesOf(JSON.parse(row.booking))
    const stay = times ? { ...times, hotel: (titled?.kind === 'hotels' && titled.name) || o.summary } : null
    return kind ? { ...o, kind, ...(stay && { stay }) } : o
  })
}
