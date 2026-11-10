import { keepStays, keptStays, staysBesides, unreadStays } from '../mail/cacheBookings.ts'
import type { Besides } from '../mail/cacheBookings.ts'
import type { TaskMail } from '../api/tasks.js'
import { domainOf } from '../text/addresses.ts'
import { related } from '../trust/domains.ts'
import { sameName } from './bookings.ts'
import { staysIn } from './hotels.ts'
import type { Hotel } from '../api/mail.js'

/** Stay data in a message: stays booked and cancelled. */
export type SaidOfStays = { booked: Hotel[]; cancelled: Hotel[] }

/*
 * Tracks what became of the stays a message books, based on other mail about the same booking: that later mail
 * cancelled it or gave the hotel's new number (`change`), and the number earlier mail gave (`was`). The card still shows
 * what its own message says, plus the mail that changed it. What each message says about stays is stored in the mail
 * cache (cacheBookings.ts); mail naming the same booking number, or the hotel where there is none, is read from the
 * cache the first time it is needed.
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
const bare = ({ event, change, was, cancelled, ...stay }: Hotel): Hotel => stay

/**
 * Stores what the message `mail` ({ messageId, sent, address }) says about `stays`, and returns them with each booked
 * stay's `change` and `was` set where other mail about the same booking says otherwise.
 */
export function withStayChanges(accountId: string, mail: { messageId?: string | null; sent?: Date | string | null; address?: string }, stays: Hotel[]): Hotel[] {
  keepStays(accountId, mail.messageId, mail.sent, saidOf(stays))
  const booked = stays.filter((s) => !s.cancelled)
  if (!booked.length || !mail.messageId) return stays
  const phrases = [...new Set(booked.map((s) => s.reference ?? s.name))]
  for (const other of unreadStays(accountId, phrases)) keepStays(accountId, other.messageId, other.date, staysIn(other))
  return stayChangesFor(stays, { address: mail.address, sent: new Date(mail.sent ?? Date.now()).toISOString() }, staysBesides(accountId, mail.messageId))
}

/**
 * Of a stay that the message `messageId` books, the mail of its booking that booked it first (`booked`) and the last
 * that changed it since (`changed`, null where none did), from what the copy of mail keeps; null where it keeps nothing
 * of that message.
 */
export function stayHistoryOf(accountId: string, messageId: string, stay: Hotel): { booked: TaskMail; changed: TaskMail | null } | null {
  const all = keptStays(accountId)
  const own = all.find((m) => m.mail.messageId === messageId)
  if (!own) return null
  const first = all.find((m) => m === own || m.booked.some((b) => sameStay(stay, b, own, m))) ?? own
  const booked = first.booked.find((b) => sameStay(stay, b, own, first)) ?? stay
  return { booked: first.mail, changed: since(booked, first, all.filter((m) => m.sent > first.sent))?.mail ?? null }
}

/** Sets on each booked stay what the other mail of its booking (`others`, oldest first, as staysBesides returns them) says differently. */
export function stayChangesFor(stays: Hotel[], mail: Mine, others: Besides<SaidOfStays>[]): Hotel[] {
  return stays.map((stay) => {
    if (stay.cancelled) return stay
    const change = since(stay, mail, others.filter((o) => o.sent > mail.sent))
    const was = before(stay, mail, others.filter((o) => o.sent < mail.sent))
    return { ...stay, ...(change && { change }), ...(was && { was }) }
  })
}

/**
 * What `later` mail says became of the stay: cancelled, by the last mail cancelling it unless mail after booked it again;
 * else the hotel's number, where it now differs, with the mail that gave it.
 */
function since(stay: Hotel, mail: Mine, later: Besides<SaidOfStays>[]): Hotel['change'] {
  let cancelling: Besides<SaidOfStays> | undefined
  let numbering: Besides<SaidOfStays> | undefined
  let number = stay.hotelReference
  for (const other of later) {
    if (other.cancelled.some((c) => sameStay(stay, c, mail, other))) {
      cancelling = other
      continue
    }
    const found = other.booked.find((b) => sameStay(stay, b, mail, other))
    if (!found) continue
    cancelling = undefined
    if (found.hotelReference && found.hotelReference !== number) [number, numbering] = [found.hotelReference, other]
  }
  if (cancelling) return { mail: cancelling.mail, cancelled: true }
  return numbering && number !== stay.hotelReference ? { mail: numbering.mail, hotelReference: number } : undefined
}

/** The hotel's number the last of the `earlier` mail of the stay gave, where the stay's own mail gives another. */
function before(stay: Hotel, mail: Mine, earlier: Besides<SaidOfStays>[]): Hotel['was'] {
  const last = earlier.findLast((o) => o.booked.some((b) => sameStay(stay, b, mail, o)))
  const found = last?.booked.find((b) => sameStay(stay, b, mail, last))
  return last && stay.hotelReference && found?.hotelReference !== stay.hotelReference ? { mail: last.mail, hotelReference: found?.hotelReference } : undefined
}

/** Whether `other` (a stay stated by the mail `from`) is the same booking as `stay` (booked by `mail`). */
function sameStay(stay: Hotel, other: Hotel, mail: Mine, from: Mine) {
  if (stay.reference && other.reference) return stay.reference === other.reference
  return related(domainOf(mail.address), domainOf(from.address)) && stay.checkIn.slice(0, 10) === other.checkIn.slice(0, 10) && sameName(stay.name, other.name)
}
