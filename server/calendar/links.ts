import { appointmentOf, flightOf, stayOf, tableOf, trainOf } from './calendars.ts'
import { data, fromId } from './copy.ts'

export type BookedRow = import('./copy.ts').BookedRow

type Occurrence = import('../api/calendar.js').Occurrence

type EventKind = import('../api/calendar.js').EventKind

/*
 * Records which message booked which event, once a mail's card has matched its event. This lets an event find its
 * mail again without searching mail, even after a rename. Stored in the local calendar copy; when the copy is rebuilt
 * for a new schema version, the next read of each mail restores the links.
 */

/**
 * Records that the events of `bookings` (all of one `kind`, as parsed from a message) were booked by `messageId`.
 * For a hotel stay it also keeps the check-in and check-out times when the mail gives them.
 */
export function keepLinks(accountId: string, messageId: string | null | undefined, kind: string, bookings: { event?: { id: string } | null; checkIn?: string; checkOut?: string }[]) {
  if (!messageId) return
  const keep = data().prepare('INSERT OR REPLACE INTO booked (uid, account, message_id, kind, times) VALUES (?, ?, ?, ?, ?)')
  for (const booking of bookings) {
    const uid = booking.event && fromId(booking.event.id)?.uid
    if (uid) keep.run(uid, accountId, messageId, kind, kind === 'hotels' ? timesOf(booking) : null)
  }
}

/** JSON of { checkIn, checkOut } for those the mail gives a time (not just a date) for; null when neither. */
function timesOf(stay: { checkIn?: string; checkOut?: string }) {
  const times = Object.fromEntries((['checkIn', 'checkOut'] as const).filter((k) => (stay[k]?.length ?? 0) > 10).map((k) => [k, stay[k]]))
  return Object.keys(times).length ? JSON.stringify(times) : null
}

/** The message that booked event `uid` as { account, messageId, kind }, or null when unknown. */
export function linkOf(uid: string) {
  const row = (data().prepare('SELECT account, message_id, kind FROM booked WHERE uid = ?').get(uid) as Omit<BookedRow, 'uid'> | undefined)
  return row ? { account: row.account, messageId: row.message_id, kind: row.kind } : null
}

/**
 * Sets each occurrence's `kind` ('flights', 'hotels', …): the kind of the mail that booked it when known, else guessed
 * from Gmail's title patterns (a hotel stay only when all-day). An all-day stay also gets `stay` with the mail's check-in
 * and check-out times and the hotel named in its title.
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
