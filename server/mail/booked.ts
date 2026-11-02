import { listAccounts } from '../accounts/accounts.ts'
import * as calendars from '../calendar/calendars.ts'
import { linkOf } from '../calendar/links.ts'
import * as cache from './cache.ts'
import { firstFound, sourceOf } from './sources.ts'

const DAY_MS = 86_400_000

export type Booked = import('../api/mail.js').Booked
type Account = import('../accounts/accounts.ts').Account

/** A list summary as a TaskMail link to the message. */
const mailOf: (m: import('../api/mail.js').Summary, accountId: string) => import('../api/tasks.js').TaskMail = (m, accountId): import('../api/tasks.js').TaskMail => ({ messageId: (m.messageId as string),accountId, subject: m.subject || null, from: m.from?.name || m.from?.address || null, address: m.from?.address ?? null, date: m.date })

/**
 * The kind of booking an event represents (judged from the title patterns Gmail uses) and the search words to find its
 * mail: for flights the number in each way mail writes it ("QR 124", "QR124", "QR096", "QR0096"), otherwise the name from
 * the title. A ticket's event is titled by the game or concert alone, so only events Gmail created count as tickets.
 * Null if the event books nothing.
 */
function bookedBy(event: import('../api/calendar.js').CalendarEvent): { kind: keyof Booked; words: string[] } | null {
  const flight = calendars.flightOf(event.summary)
  if (flight) return { kind: 'flights', words: [`"${flight.join(' ')}"`, ...new Set([1, 3, 4].map((n) => flight[0] + flight[1].padStart(n, '0')))] }
  const named: (kind: keyof Booked, name: string | null | undefined) => { kind: keyof Booked; words: string[] } | null = (kind, name): { kind: keyof Booked; words: string[] } | null => (name ? { kind, words: [`"${name.replace(/"/g, '')}"`] } : null)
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
 * The mail that booked a calendar event: the message whose bookings of the event's kind (parsed as in the message
 * cards: flights, hotels, trains, reservations) include this event. Resolution order: the mail a Gmail-synced event
 * links to; the mail found earlier (calendar/links.ts); otherwise a search for `bookedBy`'s words in mail from about a
 * year before the event to just after it, in the event's own account first. Returns the mail and, when found by
 * search, the matching booking; null if no mail has it. `writtenTo` is passed on to sources' `message`.
 */
export async function bookingOf(id: string, writtenTo: (() => Set<string>) | undefined): Promise<import('../api/calendar.js').Booking | null> {
  const event = calendars.event(id)
  if (!event) return null
  // An event synced from Gmail records the Message-ID of its mail, even if the title has since changed.
  const linked = event.mail && listAccounts().map((a: Account) => cache.withMessageId(a.id, event.mail)).find(Boolean)
  if (linked) return { mail: mailOf(linked, linked.accountId) }
  // The booking in the message that matches this event.
  const bookedIn: (accountId: string, m: { folder: string; uid: number }, kind: keyof Booked) => Promise<Booked[keyof Booked][number] | undefined> = async (accountId, m, kind): Promise<Booked[keyof Booked][number] | undefined> =>
    (((await sourceOf(accountId)
      .message(m.folder, m.uid, { peek: true, writtenTo })
      .catch(() => null)) as Booked | null)?.[kind] as Booked[keyof Booked][number][] | undefined)?.find((b) => b.event?.id === event.id)
  // A link recorded earlier (by a message card or the search below), if that mail still exists.
  const known = linkOf(event.uid)
  const kept = known && cache.withMessageId(known.account, known.messageId)
  if (kept) {
    const kind = (known.kind as keyof Booked)
    const booked = await bookedIn(known.account, kept, kind)
    return ({ mail: mailOf(kept, known.account), ...(booked && { kind, booked }) } as import('../api/calendar.js').Booking)
  }
  const by = bookedBy(event)
  if (!by) return null
  const start = Date.parse(event.start)
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)
  const query = `${by.words.join(' OR ')} after:${day(start - 401 * DAY_MS)} before:${day(start + 4 * DAY_MS)}`
  const owner = calendars.accountIdOf(event.calendar)
  const accounts = listAccounts().toSorted((a: Account, b: Account) => Number(b.id === owner) - Number(a.id === owner))
  // Reading the message records the event link, so it isn't searched for again.
  const found = await firstFound(accounts, query, async (account, m) => m.messageId && bookedIn(account.id, m, by.kind))
  return found && ({ mail: mailOf(found.m, found.account.id), kind: by.kind, booked: found.found } as import('../api/calendar.js').Booking)
}
