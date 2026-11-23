import { flightsBesides, keepFlights, keptFlights, unreadFlights } from '../mail/cacheBookings.ts'
import type { Besides } from '../mail/cacheBookings.ts'
import { domainOf } from '../text/addresses.ts'
import { related } from '../trust/domains.ts'
import { cancelledIn, flightsOf, referenceIn } from './flights.ts'
import { flightNumber } from './airports.ts'
import { numbersIn, tripIn, writtenNumbers } from './itineraries.ts'
import type { TaskMail } from '../api/tasks.js'
import type { Flight } from '../api/mail.js'
import type { Mail } from './bookings.ts'
import { DAY_MS } from '../text/dates.ts'

/** `named` are flights the mail only mentions by number. */
export type Said = { booked: Flight[]; cancelled: { airline: string; number: string; departs: string | null }[]; codes: string[]; named: string[] }

type Change = NonNullable<Flight['change']>
type Was = NonNullable<Flight['was']>

/*
 * Finds what later mail about the same booking changed (`change`) and what earlier mail said before (`was`).
 * Two mails are one booking when their booking codes or sender domains match, or when a sender that names the flight
 * uses the other's code (Booking.com books through Gotogate, whose mail carries that code).
 */

// TAP moves flights by up to two days.
const MOVED_DAYS = 3
// A flight with a new number is searched again by that number.
const ROUNDS = 3
// Gotogate's mail follows Booking.com's within seconds.
const SAME_NEWS_MS = 15 * 60_000

export function saidOf(mail: Mail, booked: Flight[] = flightsOf(mail)): Said {
  return {
    booked: booked.map(bare),
    cancelled: cancelledIn(mail),
    codes: [...new Set([...booked.map((f) => f.reference), referenceIn(mail)].filter((c): c is string => Boolean(c)))],
    named: numbersIn(mail),
  }
}

const bare = ({ event, span, change, was, cancelled, ...flight }: Flight): Flight => flight

/** Stores what the mail says, and sets `change` and `was` where other mail of the booking differs. */
export function withChanges(accountId: string, mail: Mail & { messageId?: string | null; sent?: Date | string | null; address?: string }, flights: Flight[]): Flight[] {
  const booked = flights.filter((f) => !f.cancelled)
  const said = saidOf({ ...mail, date: mail.sent }, booked)
  keepFlights(accountId, mail.messageId, mail.sent, said)
  if (!booked.length || !mail.messageId) return flights
  const asked = new Set<string>()
  for (let round = 0; round < ROUNDS; round++) {
    const others = flightsBesides(accountId, mail.messageId)
    const same = others.flatMap((m) => m.booked).filter((f) => booked.some((g) => sameFlight(g, f)))
    const fresh = [...booked, ...same].filter((f) => !asked.has(flightNumber(f)))
    if (!fresh.length) break
    fresh.forEach((f) => asked.add(flightNumber(f)))
    readMailAbout(accountId, fresh)
  }
  return changesFor(flights, { ...said, address: mail.address ?? '', sent: new Date(mail.sent ?? Date.now()).toISOString() }, flightsBesides(accountId, mail.messageId))
}

function readMailAbout(accountId: string, flights: Flight[]) {
  for (const other of unreadFlights(accountId, [...new Set(flights.flatMap(writtenNumbers))])) keepFlights(accountId, other.messageId, other.date, saidOf(other))
}

/**
 * Replaces flights made from Gmail's events with the fuller ones other mail books. Of several versions it prefers the
 * one matching the trip's times in `mail` (Booking.com gives only those), else the one current when `mail` was sent.
 */
export function inFull(accountId: string, mail: Pick<Mail, 'html' | 'text'> & { messageId?: string | null; sent?: Date | string | null }, made: Flight[]): Flight[] {
  if (!mail.messageId) return made
  readMailAbout(accountId, made)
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

/** The mail that booked the flight first, and the last that changed it. */
export function historyOf(accountId: string, messageId: string, flight: Flight): { booked: TaskMail; changed: TaskMail | null } | null {
  const all = keptFlights(accountId)
  const own = all.find((m) => m.mail.messageId === messageId)
  if (!own) return null
  const of = all.filter((m) => m === own || (sameBooking(own, m, all, flight) && m.booked.some((b) => sameFlight(b, flight) || sameFlight(flight, b))))
  const [first, ...later] = of
  const booked = first.booked.find((b) => sameFlight(b, flight) || sameFlight(flight, b)) ?? flight
  return { booked: first.mail, changed: since(booked, later)?.mail ?? null }
}

type Mine = Omit<Besides, 'mail'>

/** `others` are oldest first. */
export function changesFor(flights: Flight[], mail: Mine, others: Besides[]): Flight[] {
  return flights.map((flight) => {
    if (flight.cancelled) return flight
    const ofBooking = others.filter((o) => sameBooking(mail, o, others, flight))
    const change = since(flight, ofBooking.filter((o) => o.sent > mail.sent))
    const was = before(flight, ofBooking.filter((o) => o.sent < mail.sent), mail.sent)
    return { ...flight, ...(change && { change }), ...(was && { was }) }
  })
}

function since(flight: Flight, later: Besides[]): Change | null {
  let latest: { mail: Besides; cancelled?: true } | null = null
  let current = flight
  for (const mail of later) {
    if (mail.cancelled.some((c) => cancels(c, current, mail.sent))) latest = { mail, cancelled: true }
    const found = mail.booked.find((f) => sameFlight(current, f))
    if (!found) continue
    const next = { ...found, departs: closer(current.departs, found.departs), arrives: closer(current.arrives, found.arrives) }
    // A reminder that repeats what holds is no change.
    if (latest?.cancelled || Object.keys(changedOf(current, next)).length) latest = { mail }
    current = next
  }
  if (!latest) return null
  if (latest.cancelled) return { mail: latest.mail.mail, cancelled: true }
  const changed = changedOf(flight, current)
  return Object.keys(changed).length ? { mail: latest.mail.mail, ...changed } : null
}

/** Mail from minutes before is the same news from the booking's other sender, so it is skipped. */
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

/** The later time, unless it is just the day of the earlier full time, as reminders give. */
const closer = <T extends string | undefined>(was: T, now: string | undefined): T | string => (!now ? was : was && now.length < was.length && was.startsWith(now) ? was : now)

/** A day-only time is compared with a full one by its day. */
function changedOf(flight: Flight, other: Flight) {
  const differ = (a: string | undefined, b: string | undefined) => a && b && a !== b && (a.length === b.length || a.slice(0, 10) !== b.slice(0, 10))
  return {
    ...(other.number !== flight.number && { number: other.number }),
    ...(differ(flight.departs, other.departs) && { departs: other.departs }),
    ...(differ(flight.arrives, other.arrives) && { arrives: other.arrives }),
  }
}

export function sameBooking(mailA: Mine, mailB: Mine, all: Mine[], flight: Flight) {
  const shared = (codesA: string[], codesB: string[]) => codesA.some((code) => codesB.includes(code))
  if (mailA.codes.length && mailB.codes.length) return shared(mailA.codes, mailB.codes)
  if (related(domainOf(mailA.address), domainOf(mailB.address))) return true
  const names = (m: Mine) => m.named.includes(flightNumber(flight)) || m.booked.some((f) => sameFlight(flight, f))
  const vouches = (voucher: Mine, other: Mine) => all.some((c) => c.codes.length && names(c) && related(domainOf(c.address), domainOf(voucher.address)) && shared(c.codes, other.codes))
  return vouches(mailA, mailB) || vouches(mailB, mailA)
}

/** `later` is `flight` if moved: a day either side, up to `MOVED_DAYS` on the same route, or a new number the same day. */
export function sameFlight(flight: Flight, later: Flight) {
  if (flight.airline !== later.airline) return false
  if (flight.reference && later.reference && flight.reference !== later.reference) return false
  const apart = Math.abs(Date.parse(flight.departs.slice(0, 10)) - Date.parse(later.departs.slice(0, 10)))
  const route = Boolean(flight.from.code) && flight.from.code === later.from.code && Boolean(flight.to.code) && flight.to.code === later.to.code
  if (flight.number === later.number) return apart <= DAY_MS || (route && apart <= MOVED_DAYS * DAY_MS)
  return apart === 0 && route
}

/** A cancellation without a day is for a flight leaving after the mail was sent. */
function cancels(cancelled: Said['cancelled'][number], flight: Flight, sent: string) {
  if (cancelled.airline !== flight.airline || cancelled.number !== flight.number) return false
  return cancelled.departs ? cancelled.departs.slice(0, 10) === flight.departs.slice(0, 10) : flight.departs.slice(0, 10) >= String(sent).slice(0, 10)
}
