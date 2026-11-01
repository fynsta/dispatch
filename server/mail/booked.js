import { listAccounts } from '../accounts/accounts.js'
import { addressesOf } from '../accounts/identities.js'
import * as calendars from '../calendar/calendars.js'
import { linkOf } from '../calendar/links.js'
import * as cache from './cache.js'
import * as mail from './mail.js'
import { sourceOf } from './sources.js'

const DAY_MS = 86_400_000

/** A message of an account's, as the list has it, as a link to it. */
const mailOf = (m, accountId) => ({ messageId: m.messageId, accountId, subject: m.subject || null, from: m.from?.name || m.from?.address || null, address: m.from?.address ?? null, date: m.date })

// How many of each search's messages, newest first, are read for the event.
const READ = 5

/**
 * What an event books, by how Gmail titles each kind, and the words to find its mail by: a flight's number as mail writes
 * it ("QR 124", "QR124", "QR096", "QR0096"), else the name its title gives. A ticket's event is titled by its game or
 * concert alone, so only one Gmail made is taken for one. Null for none.
 */
function bookedBy(event) {
  const flight = calendars.flightOf(event.summary)
  if (flight) return { kind: 'flights', words: [`"${flight.join(' ')}"`, ...new Set([1, 3, 4].map((n) => flight[0] + flight[1].padStart(n, '0')))] }
  const named = (kind, name) => name && { kind, words: [`"${name.replace(/"/g, '')}"`] }
  return (
    (event.allDay && named('hotels', calendars.stayOf(event.summary))) ||
    named('trains', calendars.trainOf(event.summary)) ||
    named('restaurants', calendars.tableOf(event.summary)) ||
    named('appointments', calendars.appointmentOf(event.summary)) ||
    (event.fromGmail && named('tickets', event.summary)) ||
    null
  )
}

/**
 * The mail that booked an event as Gmail puts bookings in the calendar: the message whose bookings of the event's kind,
 * read as its cards read them (flights.js, hotels.js, trains.js, reservations.js), have this event. Looked for by
 * `bookedBy`'s words in mail from a little over a year before the event to just after it, as a mail's card looks for its
 * events, in the event's account first; or the mail the event links to, as a copy of Gmail's does, or that was found for
 * it before (links.js). `writtenTo` as
 * sources.js's message takes it. With the mail, what of it the event is where it was found by that; null where no mail has it.
 * @returns {Promise<import('../api/calendar.js').Booking | null>}
 */
export async function bookingOf(id, writtenTo) {
  const event = calendars.event(id)
  if (!event) return null
  // A copy of Gmail's keeps the mail it came from, whatever it is called now.
  const linked = event.mail && listAccounts().map((a) => cache.withMessageId(a.id, event.mail)).find(Boolean)
  if (linked) return { mail: mailOf(linked, linked.accountId) }
  // What of a message the event is, as its card reads it.
  const bookedIn = async (accountId, m, kind) =>
    (await sourceOf(accountId)
      .message(m.folder, m.uid, { peek: true, writtenTo })
      .catch(() => null))?.[kind]?.find((b) => b.event?.id === event.id)
  // One found before, by a mail's card or the search below, while that mail is still here.
  const known = linkOf(event.uid)
  const kept = known && cache.withMessageId(known.account, known.messageId)
  if (kept) {
    const booked = await bookedIn(known.account, kept, known.kind)
    return { mail: mailOf(kept, known.account), ...(booked && { kind: known.kind, booked }) }
  }
  const by = bookedBy(event)
  if (!by) return null
  const start = Date.parse(event.start)
  const day = (ms) => new Date(ms).toISOString().slice(0, 10)
  const query = `${by.words.join(' OR ')} after:${day(start - 401 * DAY_MS)} before:${day(start + 4 * DAY_MS)}`
  const owner = calendars.list().find((c) => c.id === event.calendar)?.source
  const accounts = listAccounts().toSorted((a, b) => Number(b.id === owner) - Number(a.id === owner))
  for (const account of accounts) {
    for (const m of await mail.search(account, 'INBOX', query, addressesOf(account), READ).catch(() => [])) {
      if (!m.messageId) continue
      // Reading it keeps its links, so that this is not looked for again.
      const booked = await bookedIn(account.id, m, by.kind)
      if (booked) return { mail: mailOf(m, account.id), kind: by.kind, booked }
    }
  }
  return null
}
