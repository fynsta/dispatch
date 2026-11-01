import { appointmentOf, flightOf, stayOf, tableOf, trainOf } from './calendars.ts'
import { data, fromId } from './copy.ts'

export type BookedRow = import('./copy.ts').BookedRow

type Occurrence = import('../api/calendar.js').Occurrence

type EventKind = import('../api/calendar.js').EventKind

/*
 * Which message booked which event, kept once a mail's card has found its event (sources.js), so that the event finds
 * its mail again without looking through mail (booked.js), whatever it is called by then. Kept with the copy of the
 * calendars, which a new version makes again; then the next reading of a mail finds them again.
 */

/**
 * Keeps that the events of `bookings` (one kind's, as a message gives them) are those of the message `messageId`; and of
 * a stay, the times one may check in and must check out, where the mail gives them, for the views to show.
 */
export function keepLinks(accountId: string, messageId: string | null | undefined, kind: string, bookings: { event?: { id: string } | null; checkIn?: string; checkOut?: string }[]) {
  if (!messageId) return
  const keep = data().prepare('INSERT OR REPLACE INTO booked (uid, account, message_id, kind, times) VALUES (?, ?, ?, ?, ?)')
  for (const b of bookings) {
    const uid = b.event && fromId(b.event.id)?.uid
    if (uid) keep.run(uid, accountId, messageId, kind, kind === 'hotels' ? timesOf(b) : null)
  }
}

/**
 * A stay's times, { checkIn, checkOut }, those of the two the mail gives a time of, as JSON; null for neither.
 */
function timesOf(stay: { checkIn?: string; checkOut?: string }) {
  const times = Object.fromEntries((['checkIn', 'checkOut'] as const).filter((k) => (stay[k]?.length ?? 0) > 10).map((k) => [k, stay[k]]))
  return Object.keys(times).length ? JSON.stringify(times) : null
}

/**
 * The message that booked the event `uid`, { account, messageId, kind }; null where none is known.
 */
export function linkOf(uid: string) {
  const row = (data().prepare('SELECT account, message_id, kind FROM booked WHERE uid = ?').get(uid) as Omit<BookedRow, 'uid'> | undefined)
  return row ? { account: row.account, messageId: row.message_id, kind: row.kind } : null
}

/**
 * `occurrences` each with the kind of booking it is ('flights', 'hotels', …) as its `kind`, for the views to show it: the
 * kind of the mail that booked it, where that is known, else what its title says as Gmail titles them, a stay all day only;
 * and a stay of all day with the times its mail gives to check in and out, and the hotel its title names (`stay`).
 */
export function withBookings(occurrences: Occurrence[]): Occurrence[] {
  const rows = new Map((data().prepare('SELECT uid, kind, times FROM booked').all() as Pick<BookedRow, 'uid' | 'kind' | 'times'>[]).map((r) => [r.uid, r]))
  const titled = (o: Occurrence): EventKind | null =>
    flightOf(o.summary) ? 'flights' : o.allDay && stayOf(o.summary) ? 'hotels' : trainOf(o.summary) ? 'trains' : tableOf(o.summary) ? 'restaurants' : appointmentOf(o.summary) ? 'appointments' : null
  return occurrences.map((o) => {
    const row = rows.get(o.uid)
    const kind = o.kind ?? (row?.kind as EventKind | undefined) ?? titled(o)
    const stay = kind === 'hotels' && o.allDay && row?.times ? { ...JSON.parse(row.times), hotel: stayOf(o.summary) || o.summary } : null
    return kind ? { ...o, kind, ...(stay && { stay }) } : o
  })
}
