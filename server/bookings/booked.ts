import { getAccount, listAccounts, type Account } from '../accounts/accounts.ts'
import * as calendars from '../calendar/calendars.ts'
import { linkOf, unlinkedBookings } from '../calendar/links.ts'
import { historyOf } from './flightChanges.ts'
import { stayHistoryOf } from './stayChanges.ts'
import { appointmentOf, busOf, flightOf, stayOf, tableOf, trainOf } from './inCalendar.ts'
import * as cached from '../mail/cacheReading.ts'
import { firstFound, sourceOf } from '../mail/sources.ts'
import type { Booked, Flight, Hotel, Summary } from '../api/mail.js'
import type { Booking, CalendarEvent } from '../api/calendar.js'
import type { TaskMail } from '../api/tasks.js'
import * as reading from '../calendar/reading.ts'
import { writtenTo } from '../mail/written.ts'
import { roleOf } from '../mail/folders.ts'

const DAY_MS = 86_400_000

/** Whether `folder` is, or may be, the account's spam or trash, whose mail is read for bookings only when the user opens it. */
const inJunk = async (accountId: string, folder: string) => {
  const account = getAccount(accountId)
  return !account || ['spam', 'trash'].includes((await roleOf(account, folder).catch(() => 'spam')) ?? '')
}

/** Reads the messages `uids` in `folder` as the reader does, which keeps the events they book linked to them. */
export async function readBookings(account: Account, folder: string, uids: number[]) {
  if (await inJunk(account.id, folder)) return
  for (const uid of uids) await sourceOf(account.id).message(folder, uid, { writtenTo }).catch(() => null)
}

// Events whose mail was looked for since Dispatch started.
const tried = new Set<string>()

/**
 * Keeps the booking of each event still to come that looks booked, once a run: from the mail it was made from, as
 * Gmail's are, once the copy has that mail, else from the mail `bookingOf` finds by its title.
 */
export async function linkBookedEvents() {
  for (const id of unlinkedBookings(Date.now())) {
    const event = !tried.has(id) && reading.event(id)
    if (!event || (event.mail && !listAccounts().some((a: Account) => cached.withMessageId(a.id, event.mail)))) continue
    tried.add(id)
    await bookingOf(id, writtenTo).catch(() => null)
  }
}

/** A list summary as a TaskMail link to the message. */
const mailOf = (m: Summary, accountId: string): TaskMail => ({ messageId: m.messageId as string, accountId, subject: m.subject || null, from: m.from?.name || m.from?.address || null, address: m.from?.address ?? null, date: m.date })

/**
 * The kind of booking an event represents (judged from the title patterns Gmail uses) and the search words to find its
 * mail: for flights the number in each way mail writes it ("QR 124", "QR124", "QR096", "QR0096"), otherwise the name from
 * the title. A ticket's event is titled by the game or concert alone, so only events Gmail created count as tickets.
 * Null if the event books nothing.
 */
function bookedBy(event: CalendarEvent): { kind: keyof Booked; words: string[] } | null {
  const flight = flightOf(event.summary)
  if (flight) return { kind: 'flights', words: [`"${flight.join(' ')}"`, ...new Set([1, 3, 4].map((n) => flight[0] + flight[1].padStart(n, '0')))] }
  const named: (kind: keyof Booked, name: string | null | undefined) => { kind: keyof Booked; words: string[] } | null = (kind, name): { kind: keyof Booked; words: string[] } | null => (name ? { kind, words: [`"${name.replace(/"/g, '')}"`] } : null)
  return (
    (event.allDay && named('hotels', stayOf(event.summary))) ||
    named('trains', trainOf(event.summary)) ||
    named('buses', busOf(event.summary)) ||
    named('restaurants', tableOf(event.summary)) ||
    named('appointments', appointmentOf(event.summary)) ||
    (event.fromGmail && named('tickets', event.summary)) ||
    null
  )
}

/**
 * The mail that booked a calendar event: the message whose bookings of the event's kind (parsed as in the message
 * cards: flights, hotels, trains, buses, reservations) include this event. Resolution order: the mail and booking found earlier
 * (calendar/links.ts), without reading the mail again, unless a Gmail-synced event links to another; the mail a
 * Gmail-synced event links to; otherwise a search for `bookedBy`'s words in mail from about a
 * year before the event to just after it, in the event's own account first. Returns the mail and the matching booking
 * where the mail has it; for a flight, the mail is the one that booked it first, with the last that changed it
 * (`changed`). Null if no mail has it. `writtenTo` is passed on to sources' `message`.
 */
export async function bookingOf(id: string, writtenTo: (() => Set<string>) | undefined): Promise<Booking | null> {
  const event = reading.event(id)
  if (!event) return null
  // The booking in the message that matches this event.
  const bookedIn: (accountId: string, m: { folder: string; uid: number }, kind: keyof Booked) => Promise<Booked[keyof Booked][number] | undefined> = async (accountId, m, kind): Promise<Booked[keyof Booked][number] | undefined> =>
    (await inJunk(accountId, m.folder)) ? undefined : (((await sourceOf(accountId)
      .message(m.folder, m.uid, { writtenTo })
      .catch(() => null)) as Booked | null)?.[kind] as Booked[keyof Booked][number][] | undefined)?.find((b) => b.event?.id === event.id)
  // A link recorded earlier (by a message card or the search below), if that mail still exists and is the one Gmail links the event to, if any.
  const known = linkOf(event.uid)
  const kept = known && (!event.mail || known.messageId === event.mail) && cached.withMessageId(known.account, known.messageId)
  if (kept) return bookingIn(known.account, kept, known.kind as keyof Booked, known.booked)
  const by = bookedBy(event)
  // An event synced from Gmail records the Message-ID of its mail, even if the title has since changed.
  const linked = event.mail && listAccounts().map((a: Account) => cached.withMessageId(a.id, event.mail)).find(Boolean)
  if (linked) return bookingIn(linked.accountId, linked, by?.kind, by ? await bookedIn(linked.accountId, linked, by.kind) : undefined)
  if (!by) return null
  const start = Date.parse(event.start)
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)
  const query = `${by.words.join(' OR ')} after:${day(start - 401 * DAY_MS)} before:${day(start + 4 * DAY_MS)}`
  const owner = calendars.accountIdOf(event.calendar)
  const accounts = listAccounts().toSorted((a: Account, b: Account) => Number(b.id === owner) - Number(a.id === owner))
  // Reading the message records the event link, so it isn't searched for again.
  const found = await firstFound(accounts, query, async (account, m) => (m.messageId ? bookedIn(account.id, m, by.kind) : undefined))
  return found && bookingIn(found.account.id, found.m, by.kind, found.found)
}

/**
 * The booking of `booked` (of the kind `kind`) in the message `m`, or of the message alone where it has none; for a
 * flight or a stay, with the mail that booked it first in place of `m` and the last that changed it.
 */
function bookingIn(accountId: string, m: Summary, kind: keyof Booked | undefined, booked: Booked[keyof Booked][number] | undefined): Booking {
  const history =
    !booked || !m.messageId ? null
    : kind === 'flights' ? historyOf(accountId, m.messageId, booked as Flight)
    : kind === 'hotels' ? stayHistoryOf(accountId, m.messageId, booked as Hotel)
    : null
  const first = history && history.booked.messageId !== m.messageId ? history.booked : mailOf(m, accountId)
  return { mail: first, ...(history?.changed && { changed: history.changed }), ...(booked && { kind, booked }) } as Booking
}
