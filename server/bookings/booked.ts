import { firstOf, getAccount, listAccounts, type Account } from '../accounts/accounts.ts'
import * as calendars from '../calendar/calendars.ts'
import { linkOf, unlinkedBookings } from '../calendar/links.ts'
import { historyOf } from './flightChanges.ts'
import { stayHistoryOf } from './stayChanges.ts'
import { titledBooking } from './inCalendar.ts'
import * as cached from '../mail/cacheReading.ts'
import { firstFound, sourceOf } from '../mail/sources.ts'
import type { Booked, Flight, Hotel, Summary } from '../api/mail.js'
import type { Booking, CalendarEvent } from '../api/calendar.js'
import type { TaskMail } from '../api/tasks.js'
import * as reading from '../calendar/reading.ts'
import { writtenTo } from '../mail/written.ts'
import { roleOf } from '../mail/folders.ts'
import { displayName } from '../text/addresses.ts'
import { DAY_MS, day } from '../text/dates.ts'

const inJunk = async (accountId: string, folder: string) => {
  const account = getAccount(accountId)
  return !account || ['spam', 'trash'].includes((await roleOf(account, folder).catch(() => 'spam')) ?? '')
}

export async function readBookings(account: Account, folder: string, uids: number[]) {
  if (await inJunk(account.id, folder)) return
  for (const uid of uids) await sourceOf(account.id).message(folder, uid, { writtenTo }).catch(() => null)
}

const tried = new Set<string>()

export async function linkBookedEvents() {
  for (const id of unlinkedBookings(Date.now())) {
    const event = !tried.has(id) && reading.event(id)
    if (!event || (event.mail && !cached.withMessageIdAnywhere(event.mail))) continue
    tried.add(id)
    await bookingOf(id, writtenTo).catch(() => null)
  }
}

const mailOf = (m: Summary, accountId: string): TaskMail => ({ messageId: m.messageId as string, accountId, subject: m.subject || null, from: displayName(m.from ?? {}) || null, address: m.from?.address ?? null, date: m.date })

function bookedBy(event: CalendarEvent): { kind: keyof Booked; words: string[] } | null {
  const titled = titledBooking(event) ?? (event.fromGmail && event.summary ? { kind: 'tickets' as const, name: event.summary } : null)
  if (!titled) return null
  if (titled.kind !== 'flights') return { kind: titled.kind, words: [`"${titled.name.replace(/"/g, '')}"`] }
  const [airline, number] = titled.name.split(' ')
  return { kind: 'flights', words: [`"${titled.name}"`, ...new Set([1, 3, 4].map((n) => airline + number.padStart(n, '0')))] }
}

export async function bookingOf(id: string, writtenTo: (() => ReadonlyMap<string, string>) | undefined): Promise<Booking | null> {
  const event = reading.event(id)
  if (!event) return null
  const bookedIn: (accountId: string, m: { folder: string; uid: number }, kind: keyof Booked) => Promise<Booked[keyof Booked][number] | undefined> = async (accountId, m, kind): Promise<Booked[keyof Booked][number] | undefined> =>
    (await inJunk(accountId, m.folder)) ? undefined : (((await sourceOf(accountId)
      .message(m.folder, m.uid, { writtenTo })
      .catch(() => null)) as Booked | null)?.[kind] as Booked[keyof Booked][number][] | undefined)?.find((b) => b.event?.id === event.id)
  const known = linkOf(event.uid)
  const kept = known && (!event.mail || known.messageId === event.mail) && cached.withMessageId(known.account, known.messageId)
  if (kept) return bookingIn(known.account, kept, known.kind as keyof Booked, known.booked)
  const by = bookedBy(event)
  const linked = event.mail && cached.withMessageIdAnywhere(event.mail)
  if (linked) return bookingIn(linked.accountId, linked, by?.kind, by ? await bookedIn(linked.accountId, linked, by.kind) : undefined)
  if (!by) return null
  const start = Date.parse(event.start)
  const query = `${by.words.join(' OR ')} after:${day(start - 401 * DAY_MS)} before:${day(start + 4 * DAY_MS)}`
  const owner = calendars.accountIdOf(event.calendar)
  const accounts = firstOf(listAccounts(), owner)
  const found = await firstFound(accounts, query, async (account, m) => (m.messageId ? bookedIn(account.id, m, by.kind) : undefined))
  return found && bookingIn(found.account.id, found.m, by.kind, found.found)
}

function bookingIn(accountId: string, m: Summary, kind: keyof Booked | undefined, booked: Booked[keyof Booked][number] | undefined): Booking {
  const history =
    !booked || !m.messageId ? null
    : kind === 'flights' ? historyOf(accountId, m.messageId, booked as Flight)
    : kind === 'hotels' ? stayHistoryOf(accountId, m.messageId, booked as Hotel)
    : null
  const first = history && history.booked.messageId !== m.messageId ? history.booked : mailOf(m, accountId)
  return { mail: first, ...(history?.changed && { changed: history.changed }), ...(booked && { kind, booked }) } as Booking
}
