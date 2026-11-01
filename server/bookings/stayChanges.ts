import { keepStays, staysBesides, unreadStays } from '../mail/cacheBookings.ts'
import type { Besides, SaidOfStays } from '../mail/cacheBookings.ts'
import { related } from '../trust/domains.ts'
import { sameName } from './bookings.ts'
import { staysIn } from './hotels.ts'
import type { Hotel } from './hotels.ts'

/*
 * What became of the stays a message books, as mail of the same booking that came after says: that it is cancelled
 * (`change`). The card still shows what its message says, with the mail that cancelled it. What each message says is kept
 * with the copy of mail (cacheBookings.ts); mail that gives the same booking's number is read from the copy the first time
 * it is asked for.
 *
 * A stay in other mail is the same where both give the booking's number and it is the same, whoever sent it, as the hotel
 * may write of a booking made through Booking.com; else where it comes from the same sender's domain, for the same hotel on
 * the same day in.
 */

/** The message whose stays these are, with the address it is from and when it was sent. */
type Mine = { address?: string; sent: string }

/** What a message says of stays, as cacheBookings.ts keeps it, from those hotelsIn reads: those it books and cancels. */
const saidOf = (stays: Hotel[]): SaidOfStays => ({ booked: stays.filter((s) => !s.cancelled).map(bare), cancelled: stays.filter((s) => s.cancelled).map(bare) })

/** A stay as a message says it, without what is worked out for its card. */
const bare = ({ event, change, cancelled, ...stay }: Hotel): Hotel => stay

/**
 * `stays`, those the message `mail` books or cancels ({ messageId, sent, address }), each it books with what became of it
 * since, where later mail of the same booking cancels it; keeping what it says.
 */
export function withStayChanges(accountId: string, mail: { messageId?: string | null; sent?: Date | string | null; address?: string }, stays: Hotel[]): Hotel[] {
  keepStays(accountId, mail.messageId, mail.sent, saidOf(stays))
  const booked = stays.filter((s) => !s.cancelled)
  if (!booked.length || !mail.messageId) return stays
  const references = [...new Set(booked.map((s) => s.reference).filter((r) => r !== undefined))]
  for (const other of unreadStays(accountId, references)) keepStays(accountId, other.messageId, other.date, staysIn(other))
  return stayChangesFor(stays, { address: mail.address, sent: new Date(mail.sent ?? Date.now()).toISOString() }, staysBesides(accountId, mail.messageId))
}

/**
 * `stays`, those `mail` books, each with what the other mail of its booking that came after says (`others`, oldest first,
 * as staysBesides gives them): `change`, `{ mail, cancelled }`, `mail` the last that cancelled it, where none booked it
 * again since.
 */
export function stayChangesFor(stays: Hotel[], mail: Mine, others: Besides<SaidOfStays>[]): Hotel[] {
  return stays.map((stay) => {
    if (stay.cancelled) return stay
    let change: Hotel['change'] = undefined
    for (const other of others.filter((o) => o.sent > mail.sent)) {
      if (other.cancelled.some((c) => sameStay(stay, c, mail, other))) change = { mail: other.mail, cancelled: true }
      else if (other.booked.some((b) => sameStay(stay, b, mail, other))) change = undefined
    }
    return change ? { ...stay, change } : stay
  })
}

/** Whether `other`, a stay the mail `from` says, is `stay`, which `mail` books. */
function sameStay(stay: Hotel, other: Hotel, mail: Mine, from: Mine) {
  if (stay.reference && other.reference) return stay.reference === other.reference
  return related(domainOf(mail.address), domainOf(from.address)) && stay.checkIn.slice(0, 10) === other.checkIn.slice(0, 10) && sameName(stay.name, other.name)
}

const domainOf = (address: string | undefined) => String(address ?? '').split('@').pop()!.toLowerCase()
