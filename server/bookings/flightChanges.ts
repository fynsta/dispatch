import { flightsBesides, keepFlights, unreadAbout } from '../mail/cacheBookings.ts'
import type { Besides, Said } from '../mail/cacheBookings.ts'
import { related } from '../trust/domains.ts'
import { cancelledIn, flightsOf, referenceIn } from './flights.ts'
import type { Flight, Mail } from './flights.ts'
import { numbersIn } from './itineraries.ts'

type Change = NonNullable<Flight['change']>
type Was = NonNullable<Flight['was']>

/*
 * What became of the flights a message books, as mail of the same booking that came after says: a new time, number or
 * day, or that it is cancelled (`change`); and what they were before, as the mail of it that came before says (`was`).
 * The card still shows what its message says, with the other beside it and the mail that says so. What each message says
 * is kept with the copy of mail (cacheBookings.ts); mail that names the same flights is read from the copy the first time
 * it is asked for.
 *
 * Mail is of the same booking where it gives the same booking code, or comes from the same sender's domain, or where
 * mail from one's sender names the flight with the other's code, as Booking.com's mail does the code of the one it
 * booked through, which writes as Gotogate.
 */

const DAY_MS = 86_400_000
// How many rounds of looking for other mail: a flight given a new number is looked for again by that one.
const ROUNDS = 3

/**
 * What a message says of flights, as cacheBookings.ts keeps it, `booked` those it books as flightsIn reads them.
 */
export function saidOf({ html, text, subject, date }: Mail, booked: Flight[] = flightsOf({ html, text, subject, date })): Said {
  return {
    booked: booked.map(bare),
    cancelled: cancelledIn({ html, text, subject, date }),
    codes: [...new Set([...booked.map((f) => f.reference), referenceIn({ html, text })].filter((c): c is string => Boolean(c)))],
    named: numbersIn({ html, text, subject }),
  }
}

/** A flight as a message says it, without what is worked out for its card. */
const bare = ({ event, span, change, was, ...flight }: Flight): Flight => flight

/**
 * `flights`, those the message `mail` books ({ messageId, sent, address, html, text, subject }), each with what became of
 * it since and what it was before, where other mail of the same booking says other than it does; keeping what it says.
 */
export function withChanges(accountId: string, mail: Mail & { messageId?: string | null; sent?: Date | string | null; address?: string }, flights: Flight[]): Flight[] {
  const said = saidOf({ ...mail, date: mail.sent }, flights)
  keepFlights(accountId, mail.messageId, mail.sent, said)
  if (!flights.length || !mail.messageId) return flights
  const asked = new Set<string>()
  for (let round = 0; round < ROUNDS; round++) {
    const others = flightsBesides(accountId, mail.messageId)
    const same = others.flatMap((m) => m.booked).filter((f) => flights.some((g) => sameFlight(g, f)))
    const numbers = [...new Set([...flights, ...same].map((f) => `${f.airline}${f.number}`))].filter((n) => !asked.has(n))
    if (!numbers.length) break
    numbers.forEach((n) => asked.add(n))
    for (const other of unreadAbout(accountId, numbers)) keepFlights(accountId, other.messageId, other.date, saidOf(other))
  }
  return changesFor(flights, { ...said, address: mail.address ?? '', sent: new Date(mail.sent ?? Date.now()).toISOString() }, flightsBesides(accountId, mail.messageId))
}

/** A message's flights as `changesFor` weighs them: what it says, who sent it and when. */
type Mine = Omit<Besides, 'mail'>

/**
 * `flights`, those `mail` books, each with what the other mail of its booking says (`others`, oldest first, as
 * flightsBesides gives them) where that is other than `mail` says: since, `change`, `{ mail, cancelled }` or `{ mail }`
 * with what is new of its `number`, `departs` and `arrives`, `mail` the last that changed it; before, `was`, `{ mail }`
 * with what its `number`, `departs` and `arrives` were, `mail` the last before it.
 */
export function changesFor(flights: Flight[], mail: Mine, others: Besides[]): Flight[] {
  return flights.map((flight) => {
    const ours = others.filter((o) => sameBooking(mail, o, others, flight))
    const change = since(flight, ours.filter((o) => o.sent > mail.sent))
    const was = before(flight, ours.filter((o) => o.sent < mail.sent))
    return { ...flight, ...(change && { change }), ...(was && { was }) }
  })
}

/** What the mail after a flight's says became of it; null where that is what its own says. */
function since(flight: Flight, later: Besides[]): Change | null {
  let now: { mail: Besides; cancelled?: true } | null = null
  let current = flight
  for (const mail of later) {
    if (mail.cancelled.some((c) => cancels(c, current, mail.sent))) now = { mail, cancelled: true }
    const found = mail.booked.find((f) => sameFlight(current, f))
    if (!found) continue
    const next = { ...found, departs: closer(current.departs, found.departs), arrives: closer(current.arrives, found.arrives) }
    // A mail that says no more than what holds, as a reminder does, changes nothing, nor says so.
    if (now?.cancelled || Object.keys(changedOf(current, next)).length) now = { mail }
    current = next
  }
  if (!now) return null
  if (now.cancelled) return { mail: now.mail.mail, cancelled: true }
  const changed = changedOf(flight, current)
  return Object.keys(changed).length ? { mail: now.mail.mail, ...changed } : null
}

/** What the last mail before a flight's said of it, where that is other than its own says; null else. */
function before(flight: Flight, earlier: Besides[]): Was | null {
  for (const mail of [...earlier].reverse()) {
    const found = mail.booked.find((f) => sameFlight(f, flight))
    if (!found) continue
    const changed = changedOf(flight, found)
    return Object.keys(changed).length ? { mail: mail.mail, ...changed } : null
  }
  return null
}

/** Of what two mails say of a time, the later's, but where it gives only the same day, as a reminder does. */
const closer = <T extends string | undefined>(was: T, now: string | undefined): T | string => (!now ? was : was && now.length < was.length && was.startsWith(now) ? was : now)

/** What `other` says of a flight other than `flight` does: its number, and its times where both give them as closely. */
function changedOf(flight: Flight, other: Flight) {
  const differ = (a: string | undefined, b: string | undefined) => a && b && a !== b && (a.length === b.length || a.slice(0, 10) !== b.slice(0, 10))
  return {
    ...(other.number !== flight.number && { number: other.number }),
    ...(differ(flight.departs, other.departs) && { departs: other.departs }),
    ...(differ(flight.arrives, other.arrives) && { arrives: other.arrives }),
  }
}

/**
 * Whether two mails are of the same booking of `flight`: they give the same code, or come from the same sender's domain,
 * or mail from one's sender that names the flight gives the other's code. Mail that gives another code is another booking's.
 */
export function sameBooking(a: Mine, b: Mine, all: Mine[], flight: Flight) {
  const shared = (x: string[], y: string[]) => x.some((code) => y.includes(code))
  if (a.codes.length && b.codes.length) return shared(a.codes, b.codes)
  if (related(domainOf(a.address), domainOf(b.address))) return true
  const names = (m: Mine) => m.named.includes(`${flight.airline}${flight.number}`) || m.booked.some((f) => sameFlight(flight, f))
  const vouches = (x: Mine, y: Mine) => all.some((c) => c.codes.length && names(c) && related(domainOf(c.address), domainOf(x.address)) && shared(c.codes, y.codes))
  return vouches(a, b) || vouches(b, a)
}

const domainOf = (address: string | undefined) => String(address ?? '').split('@').pop()?.toLowerCase() ?? ''

/**
 * Whether a flight a later mail books is `flight`, perhaps moved: the same airline's flight of the same number leaving on
 * the same day or the next or the one before, or of another number between the same airports on the same day.
 */
export function sameFlight(flight: Flight, later: Flight) {
  if (flight.airline !== later.airline) return false
  if (flight.reference && later.reference && flight.reference !== later.reference) return false
  const apart = Math.abs(Date.parse(flight.departs.slice(0, 10)) - Date.parse(later.departs.slice(0, 10)))
  if (flight.number === later.number) return apart <= DAY_MS
  return apart === 0 && Boolean(flight.from.code) && flight.from.code === later.from.code && Boolean(flight.to.code) && flight.to.code === later.to.code
}

/** Whether a flight a mail sent at `sent` cancels is `flight`: the same number, on its day, or leaving after the mail came where it gives none. */
function cancels(cancelled: Said['cancelled'][number], flight: Flight, sent: string) {
  if (cancelled.airline !== flight.airline || cancelled.number !== flight.number) return false
  return cancelled.departs ? cancelled.departs.slice(0, 10) === flight.departs.slice(0, 10) : flight.departs.slice(0, 10) >= String(sent).slice(0, 10)
}
