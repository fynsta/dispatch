import { keepStays, staysBesides, unreadStays } from '../mail/cacheBookings.ts'
import type { Besides } from '../mail/cacheBookings.ts'
import { domainOf } from '../text/addresses.ts'
import { related } from '../trust/domains.ts'
import { sameName } from './bookings.ts'
import { staysIn } from './hotels.ts'
import type { Hotel } from '../api/mail.js'

/** Stay data in a message: stays booked and cancelled. */
export type SaidOfStays = { booked: Hotel[]; cancelled: Hotel[] }

/*
 * Tracks what became of the stays a message books, based on later mail about the same booking: currently only that
 * it was cancelled (`change`). The card still shows what its own message says, plus the mail that cancelled it. What each
 * message says about stays is stored in the mail cache (cacheBookings.ts); mail carrying the same booking number is read
 * from the cache the first time it is needed.
 *
 * Two stays in different mails are the same booking when both give the same booking number, whoever sent them (a hotel
 * may write about a Booking.com booking); otherwise when they come from the same sender domain for the same hotel and
 * check-in day.
 */

/** The sender address and send time of the message whose stays are being checked. */
type Mine = { address?: string; sent: string }

/** What a message says of stays, as cacheBookings.ts stores it: the booked and the cancelled ones as read by hotelsIn. */
const saidOf = (stays: Hotel[]): SaidOfStays => ({ booked: stays.filter((s) => !s.cancelled).map(bare), cancelled: stays.filter((s) => s.cancelled).map(bare) })

/** A stay as the message states it, without the fields derived for its card. */
const bare = ({ event, change, cancelled, ...stay }: Hotel): Hotel => stay

/**
 * Stores what the message `mail` ({ messageId, sent, address }) says about `stays`, and returns them with each booked
 * stay's `change` set when later mail about the same booking cancels it.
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
 * Sets `change` ({ mail, cancelled }) on each booked stay when later mail from `others` (oldest first, as staysBesides
 * returns them) cancels it: `mail` is the last cancelling mail, unless a later mail booked it again.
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

/** Whether `other` (a stay stated by the mail `from`) is the same booking as `stay` (booked by `mail`). */
function sameStay(stay: Hotel, other: Hotel, mail: Mine, from: Mine) {
  if (stay.reference && other.reference) return stay.reference === other.reference
  return related(domainOf(mail.address), domainOf(from.address)) && stay.checkIn.slice(0, 10) === other.checkIn.slice(0, 10) && sameName(stay.name, other.name)
}
