import { flightsBesides, keepFlights, keptFlights, unreadAbout } from '../mail/cacheBookings.ts'
import type { Besides } from '../mail/cacheBookings.ts'
import { domainOf } from '../text/addresses.ts'
import { related } from '../trust/domains.ts'
import { cancelledIn, flightsOf, referenceIn } from './flights.ts'
import { numbersIn, tripIn } from './itineraries.ts'
import type { TaskMail } from '../api/tasks.js'
import type { Flight } from '../api/mail.js'
import type { Mail } from './bookings.ts'
import { DAY_MS } from '../text/dates.ts'

/** Flight data in a message: flights booked, flights cancelled (number, plus departure day if given), booking codes, and flights mentioned by number only. */
export type Said = { booked: Flight[]; cancelled: { airline: string; number: string; departs: string | null }[]; codes: string[]; named: string[] }

type Change = NonNullable<Flight['change']>
type Was = NonNullable<Flight['was']>

/*
 * Tracks what became of the flights a message books, from later mail about the same booking: a new time, number or day,
 * or a cancellation (`change`); and from earlier mail, what they were before (`was`). The card still shows what its own
 * message says, with the other version beside it and the mail that says so. What each message says is stored in the
 * mail cache (cacheBookings.ts); mail naming the same flights is read from the cache the first time it is needed.
 *
 * Two mails are about the same booking when they give the same booking code or come from the same sender domain, or when
 * mail from one sender names the flight with the other's code (Booking.com's mail gives the code of the airline booking
 * it made through Gotogate, whose mail uses that code).
 */
// How many days an airline moves a flight at most and keeps its number and route, as TAP does by two.
const MOVED_DAYS = 3
// Maximum rounds of searching for other mail; a flight that gets a new number is searched again by that number.
const ROUNDS = 3
// How long after a message the booking's other sender sends the same news: Gotogate's mail comes seconds after Booking.com's.
const SAME_NEWS_MS = 15 * 60_000

/** What a message says of flights, as cacheBookings.ts stores it; `booked` are the flights it books, as flightsIn reads them. */
export function saidOf(mail: Mail, booked: Flight[] = flightsOf(mail)): Said {
  return {
    booked: booked.map(bare),
    cancelled: cancelledIn(mail),
    codes: [...new Set([...booked.map((f) => f.reference), referenceIn(mail)].filter((c): c is string => Boolean(c)))],
    named: numbersIn(mail),
  }
}

/** A flight as the message states it, without the fields derived for its card. */
const bare = ({ event, span, change, was, cancelled, ...flight }: Flight): Flight => flight

/**
 * Stores what the message `mail` ({ messageId, sent, address, html, text, subject }) says about `flights`, and returns
 * them with `change` and `was` set where other mail about the same booking says something different.
 */
export function withChanges(accountId: string, mail: Mail & { messageId?: string | null; sent?: Date | string | null; address?: string }, flights: Flight[]): Flight[] {
  const booked = flights.filter((f) => !f.cancelled)
  const said = saidOf({ ...mail, date: mail.sent }, booked)
  keepFlights(accountId, mail.messageId, mail.sent, said)
  if (!booked.length || !mail.messageId) return flights
  const asked = new Set<string>()
  for (let round = 0; round < ROUNDS; round++) {
    const others = flightsBesides(accountId, mail.messageId)
    const same = others.flatMap((m) => m.booked).filter((f) => booked.some((g) => sameFlight(g, f)))
    const numbers = [...new Set([...booked, ...same].map((f) => `${f.airline}${f.number}`))].filter((n) => !asked.has(n))
    if (!numbers.length) break
    numbers.forEach((n) => asked.add(n))
    readMailAbout(accountId, numbers)
  }
  return changesFor(flights, { ...said, address: mail.address ?? '', sent: new Date(mail.sent ?? Date.now()).toISOString() }, flightsBesides(accountId, mail.messageId))
}

/** Stores what the cached mail naming one of the flight `numbers` ("QR124") says, for the mail not read yet. */
function readMailAbout(accountId: string, numbers: string[]) {
  for (const other of unreadAbout(accountId, numbers)) keepFlights(accountId, other.messageId, other.date, saidOf(other))
}

/**
 * The flights `made` from Gmail's events for the message `mail`, in full as other mail books them, keeping their
 * events; a flight no other mail books stays as made. Of the versions other mail gives, it takes the one whose trip
 * leaves and lands when `mail` says it does (as Booking.com's mail gives only the whole trip's times), else the one
 * that held when `mail` was sent or was sent minutes after it, else the first after.
 */
export function inFull(accountId: string, mail: Pick<Mail, 'html' | 'text'> & { messageId?: string | null; sent?: Date | string | null }, made: Flight[]): Flight[] {
  if (!mail.messageId) return made
  readMailAbout(accountId, made.map((f) => `${f.airline}${f.number}`))
  const versions = flightsBesides(accountId, mail.messageId)
    .map((other) => ({ sent: other.sent, flights: made.map((f) => other.booked.find((b) => sameFlight(f, b))) }))
    .filter((v) => v.flights.some(Boolean))
  const trip = tripIn({ ...mail, date: mail.sent })
  const takesTrip = (v: (typeof versions)[number]) =>
    v.flights.every(Boolean) && v.flights[0]!.departs === trip?.departs && v.flights.at(-1)!.arrives === trip?.arrives
  const fitting = versions.filter(takesTrip)
  const among = fitting.length ? fitting : versions
  const latest = new Date(new Date(mail.sent ?? Date.now()).getTime() + SAME_NEWS_MS).toISOString()
  const chosen = among.filter((v) => v.sent <= latest).at(-1) ?? among[0]
  return made.map((f, i) => (chosen?.flights[i] ? { ...chosen.flights[i], event: f.event } : f))
}

/**
 * Of a flight that the message `messageId` books, the mail of its booking that booked it first (`booked`) and the last
 * that changed it since (`changed`, null where none did), from what the copy of mail keeps; null where it keeps nothing
 * of that message.
 */
export function historyOf(accountId: string, messageId: string, flight: Flight): { booked: TaskMail; changed: TaskMail | null } | null {
  const all = keptFlights(accountId)
  const own = all.find((m) => m.mail.messageId === messageId)
  if (!own) return null
  const of = all.filter((m) => m === own || (sameBooking(own, m, all, flight) && m.booked.some((b) => sameFlight(b, flight) || sameFlight(flight, b))))
  const [first, ...later] = of
  const booked = first.booked.find((b) => sameFlight(b, flight) || sameFlight(flight, b)) ?? flight
  return { booked: first.mail, changed: since(booked, later)?.mail ?? null }
}

/** A message's flights as `changesFor` compares them: what it says, who sent it and when. */
type Mine = Omit<Besides, 'mail'>

/**
 * Adds to each booked flight of `mail` what the other mail of its booking says (`others`, oldest first, as flightsBesides
 * returns them) when that differs. `change` is later news: `{ mail, cancelled }` or `{ mail }` with the new `number`,
 * `departs` and `arrives`, where `mail` is the last one that changed it. `was` is earlier state: `{ mail }` with the
 * previous `number`, `departs` and `arrives`, where `mail` is the last one before.
 */
export function changesFor(flights: Flight[], mail: Mine, others: Besides[]): Flight[] {
  return flights.map((flight) => {
    if (flight.cancelled) return flight
    const ofBooking = others.filter((o) => sameBooking(mail, o, others, flight))
    const change = since(flight, ofBooking.filter((o) => o.sent > mail.sent))
    const was = before(flight, ofBooking.filter((o) => o.sent < mail.sent), mail.sent)
    return { ...flight, ...(change && { change }), ...(was && { was }) }
  })
}

/** What later mail says became of the flight; null when it matches what the flight's own mail says. */
function since(flight: Flight, later: Besides[]): Change | null {
  let latest: { mail: Besides; cancelled?: true } | null = null
  let current = flight
  for (const mail of later) {
    if (mail.cancelled.some((c) => cancels(c, current, mail.sent))) latest = { mail, cancelled: true }
    const found = mail.booked.find((f) => sameFlight(current, f))
    if (!found) continue
    const next = { ...found, departs: closer(current.departs, found.departs), arrives: closer(current.arrives, found.arrives) }
    // A mail that restates what already holds (a reminder, say) is neither a change nor reported as one.
    if (latest?.cancelled || Object.keys(changedOf(current, next)).length) latest = { mail }
    current = next
  }
  if (!latest) return null
  if (latest.cancelled) return { mail: latest.mail.mail, cancelled: true }
  const changed = changedOf(flight, current)
  return Object.keys(changed).length ? { mail: latest.mail.mail, ...changed } : null
}

/**
 * What the last earlier mail said of the flight, when that differs from what the flight's own mail, sent at `sent`,
 * says; else null. Mail saying the same minutes before is the same news from the booking's other sender, and is passed over.
 */
function before(flight: Flight, earlier: Besides[], sent: string): Was | null {
  for (const mail of [...earlier].reverse()) {
    const found = mail.booked.find((f) => sameFlight(f, flight))
    if (!found) continue
    const changed = changedOf(flight, found)
    if (Object.keys(changed).length) return { mail: mail.mail, ...changed }
    if (Date.parse(sent) - Date.parse(mail.sent) > SAME_NEWS_MS) return null
  }
  return null
}

/** Of two mails' statements of a time, the later one, unless it is only the day of the earlier one's full time (as a reminder gives). */
const closer = <T extends string | undefined>(was: T, now: string | undefined): T | string => (!now ? was : was && now.length < was.length && was.startsWith(now) ? was : now)

/** The fields in which `other` differs from `flight`: its number, and its times when both give them to the same precision. */
function changedOf(flight: Flight, other: Flight) {
  const differ = (a: string | undefined, b: string | undefined) => a && b && a !== b && (a.length === b.length || a.slice(0, 10) !== b.slice(0, 10))
  return {
    ...(other.number !== flight.number && { number: other.number }),
    ...(differ(flight.departs, other.departs) && { departs: other.departs }),
    ...(differ(flight.arrives, other.arrives) && { arrives: other.arrives }),
  }
}

/**
 * Whether two mails are about the same booking of `flight`: they give the same booking code, or come from the same
 * sender domain, or mail from one's sender that names the flight gives the other's code. Mail with a different code is
 * another booking's.
 */
export function sameBooking(mailA: Mine, mailB: Mine, all: Mine[], flight: Flight) {
  const shared = (codesA: string[], codesB: string[]) => codesA.some((code) => codesB.includes(code))
  if (mailA.codes.length && mailB.codes.length) return shared(mailA.codes, mailB.codes)
  if (related(domainOf(mailA.address), domainOf(mailB.address))) return true
  const names = (m: Mine) => m.named.includes(`${flight.airline}${flight.number}`) || m.booked.some((f) => sameFlight(flight, f))
  const vouches = (voucher: Mine, other: Mine) => all.some((c) => c.codes.length && names(c) && related(domainOf(c.address), domainOf(voucher.address)) && shared(c.codes, other.codes))
  return vouches(mailA, mailB) || vouches(mailB, mailA)
}

/**
 * Whether a flight booked by a later mail is `flight`, possibly moved: the same airline and number leaving on the same
 * day or a day either side, or up to `MOVED_DAYS` apart between the same airports; or another number between the same
 * airports on the same day.
 */
export function sameFlight(flight: Flight, later: Flight) {
  if (flight.airline !== later.airline) return false
  if (flight.reference && later.reference && flight.reference !== later.reference) return false
  const apart = Math.abs(Date.parse(flight.departs.slice(0, 10)) - Date.parse(later.departs.slice(0, 10)))
  const route = Boolean(flight.from.code) && flight.from.code === later.from.code && Boolean(flight.to.code) && flight.to.code === later.to.code
  if (flight.number === later.number) return apart <= DAY_MS || (route && apart <= MOVED_DAYS * DAY_MS)
  return apart === 0 && route
}

/** Whether the cancellation in a mail sent at `sent` is for `flight`: same number on its day, or, when no day is given, leaving after the mail was sent. */
function cancels(cancelled: Said['cancelled'][number], flight: Flight, sent: string) {
  if (cancelled.airline !== flight.airline || cancelled.number !== flight.number) return false
  return cancelled.departs ? cancelled.departs.slice(0, 10) === flight.departs.slice(0, 10) : flight.departs.slice(0, 10) >= String(sent).slice(0, 10)
}
