import { appointmentOf, data, flightOf, fromId, stayOf, tableOf, trainOf } from './calendars.js'

/*
 * Which message booked which event, kept once a mail's card has found its event (sources.js), so that the event finds
 * its mail again without looking through mail (booked.js), whatever it is called by then. Kept with the copy of the
 * calendars, which a new version makes again; then the next reading of a mail finds them again.
 */

/** Keeps that the events of `bookings` (one kind's, as a message gives them) are those of the message `messageId`. */
export function keepLinks(accountId, messageId, kind, bookings) {
  if (!messageId) return
  const keep = data().prepare('INSERT OR REPLACE INTO booked (uid, account, message_id, kind) VALUES (?, ?, ?, ?)')
  for (const b of bookings) {
    const uid = b.event && fromId(b.event.id)?.uid
    if (uid) keep.run(uid, accountId, messageId, kind)
  }
}

/** The message that booked the event `uid`, { account, messageId, kind }; null where none is known. */
export function linkOf(uid) {
  const row = data().prepare('SELECT account, message_id, kind FROM booked WHERE uid = ?').get(uid)
  return row ? { account: row.account, messageId: row.message_id, kind: row.kind } : null
}

/**
 * `occurrences` each with the kind of booking it is ('flights', 'hotels', …) as its `kind`, for the views to show it: the
 * kind of the mail that booked it, where that is known, else what its title says as Gmail titles them, a stay all day only.
 */
export function withBookings(occurrences) {
  const kinds = new Map(data().prepare('SELECT uid, kind FROM booked').all().map((r) => [r.uid, r.kind]))
  const titled = (o) =>
    flightOf(o.summary) ? 'flights' : o.allDay && stayOf(o.summary) ? 'hotels' : trainOf(o.summary) ? 'trains' : tableOf(o.summary) ? 'restaurants' : appointmentOf(o.summary) ? 'appointments' : null
  return occurrences.map((o) => {
    const kind = o.kind ?? kinds.get(o.uid) ?? titled(o)
    return kind ? { ...o, kind } : o
  })
}
