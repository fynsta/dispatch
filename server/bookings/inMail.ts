import * as calendars from '../calendar/calendars.ts'
import { eventsIn } from '../calendar/invite.ts'
import { checked } from '../mail/checked.ts'
import type { MailAccount } from '../mail/imap.ts'
import type { Parsed } from '../mail/messages.ts'
import { providerOf } from '../mail/providers.ts'
import type { Person } from '../api/mail.js'
import { GMAIL_ADDS } from './bookings.ts'
import { inFull, withChanges } from './flightChanges.ts'
import { flightsIn, spanned } from './flights.ts'
import { hotelsIn } from './hotels.ts'
import { busesIn } from './buses.ts'
import { bookedEvents, flightEvents, stayEvents } from './inCalendar.ts'
import { passesOf } from './passes.ts'
import { appointmentsIn, restaurantsIn, ticketsIn } from './reservations.ts'
import { withStayChanges } from './stayChanges.ts'
import { trainsIn } from './trains.ts'

const READERS = { trains: trainsIn, buses: busesIn, restaurants: restaurantsIn, tickets: ticketsIn, appointments: appointmentsIn }

export const BOOKED = ['flights', 'hotels', ...(Object.keys(READERS) as (keyof typeof READERS)[])] as const

/** Until when Gmail may still add this mail's booking to the calendar, so we fetch calendars more often; null if it won't. */
export function gmailAddsUntil(account: MailAccount, date: string | Date | undefined, bookings: { event?: unknown }[]) {
  const until = new Date(date ?? NaN).getTime() + GMAIL_ADDS
  if (!providerOf(account).addsBookings || !(until > Date.now()) || !bookings.some((b) => !b.event)) return null
  // No Gmail events at all means "Events from Gmail" is off.
  if (!calendars.gmailMakesEvents(account.id)) return null
  return new Date(until).toISOString()
}

export async function bookedIn(parsed: Parsed, account: MailAccount, from: Person | undefined) {
  const sender = from?.address?.toLowerCase()
  const said = { html: parsed.html, text: parsed.text, subject: parsed.subject, date: parsed.date }
  const mine = { messageId: parsed.messageId, sent: parsed.date }
  const passes = await passesOf(parsed.attachments)
  const flights = checked(
    'its flights',
    () => {
      const named = { ...said, sender: from?.name }
      const read = flightsIn({ ...named, passes, events: eventsIn(parsed.attachments) }, flightEvents, (made) => inFull(account.id, { ...named, ...mine }, made)).map(spanned)
      return withChanges(account.id, { ...named, ...mine, address: sender }, read)
    },
    [],
  )
  const hotels = checked('its hotels', () => withStayChanges(account.id, { ...mine, address: sender }, hotelsIn(said, stayEvents)), [])
  const others = Object.fromEntries(
    Object.entries(READERS).flatMap(([kind, readIn]) => {
      const found = checked(`its ${kind}`, () => readIn(said, (from, to, items) => bookedEvents(kind, from, to, items)), [])
      return found.length ? [[kind, found]] : []
    }),
  )
  return { flights, hotels, others }
}
