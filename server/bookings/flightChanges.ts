import { flightsBesides, keepFlights, keptFlights, unreadFlights } from '../mail/cacheBookings.ts'
import type { Besides, SentBetween } from '../mail/cacheBookings.ts'
import { AFTER, completedBy, type Mail } from './bookings.ts'
import { domainOf } from '../text/addresses.ts'
import { related } from '../trust/domains.ts'
import { cancelledIn, flightsOf, referenceIn } from './flights.ts'
import { flightNumber } from './airports.ts'
import { numbersIn, tripIn, writtenNumbers } from './itineraries.ts'
import type { TaskMail } from '../api/tasks.js'
import type { Flight } from '../api/mail.js'
import { DAY_MS } from '../text/dates.ts'

export type Said = { booked: Flight[]; cancelled: { airline: string; number: string; departs: string | null }[]; codes: string[]; named: string[] }

type Change = NonNullable<Flight['change']>
type Was = NonNullable<Flight['was']>

// TAP moves flights by up to two days.
const MOVED_DAYS = 3
const RENUMBER_ROUNDS = 3
// Gotogate's mail follows Booking.com's within seconds.
const SAME_NEWS_MS =15 * 60_000

export function saidOf(mail: Mail, booked: Flight[] = flightsOf(mail)): Said {
  return {
    booked: booked.map(bare),
    cancelled: cancelledIn(mail),
    codes: [...new Set([...booked.map((f) => f.reference), referenceIn(mail)].filter((c): c is string => Boolean(c)))],
    named: numbersIn(mail),
  }
}

const bare = ({ event, span, change, was, cancelled, ...flight }: Flight): Flight => flight

function sentAround(flights: Flight[]): SentBetween {
  const days = flights.map((f) => Date.parse(f.departs.slice(0, 10)))
  return { from: new Date(Math.min(...days) - AFTER).toISOString(), to: new Date(Math.max(...days) + AFTER).toISOString() }
}

export function withChanges(accountId: string, mail: Mail & { messageId?: string | null; sent?: Date | string | null; address?: string }, flights: Flight[]): Flight[] {
  const booked = flights.filter((f) => !f.cancelled)
  const said = saidOf({ ...mail, date: mail.sent }, booked)
  keepFlights(accountId, mail.messageId, mail.sent, said)
  if (!booked.length || !mail.messageId) return flights
  const asked = new Set<string>()
  const around = sentAround(booked)
  for (let round = 0; round < RENUMBER_ROUNDS; round++) {
    const others = flightsBesides(accountId, mail.messageId, around)
    const same = others.flatMap((m) => m.booked).filter((f) => booked.some((g) => sameFlight(g, f)))
    const fresh = [...booked, ...same].filter((f) => !asked.has(flightNumber(f)))
    if (!fresh.length) break
    fresh.forEach((f) => asked.add(flightNumber(f)))
    readMailAbout(accountId, fresh)
  }
  return changesFor(flights, { ...said, address: mail.address ?? '', sent: new Date(mail.sent ?? Date.now()).toISOString() }, flightsBesides(accountId, mail.messageId, around))
}

function readMailAbout(accountId: string, flights: Flight[]) {
  for (const other of unreadFlights(accountId, [...new Set(flights.flatMap(writtenNumbers))])) keepFlights(accountId, other.messageId, other.date, saidOf(other))
}

export function inFull(accountId: string, mail: Pick<Mail, 'html' | 'text'> & { messageId?: string | null; sent?: Date | string | null }, made: Flight[]): Flight[] {
  if (!mail.messageId) return made
  readMailAbout(accountId, made)
  const versions = flightsBesides(accountId, mail.messageId, sentAround(made))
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

export function historyOf(accountId: string, messageId: string, flight: Flight): { booked: TaskMail; changed: TaskMail | null } | null {
  const all = keptFlights(accountId, sentAround([flight]))
  const own = all.find((m) => m.mail.messageId === messageId)
  if (!own) return null
  const isThisFlight = (b: Flight) => sameFlight(b, flight) || sameFlight(flight, b)
  const ofBooking = bookedWith(own, flight, all)
  const [first, ...later] = all.filter((m) => m === own || (m.booked.some(isThisFlight) && ofBooking(m)))
  const booked = first.booked.find(isThisFlight) ?? flight
  return { booked: first.mail, changed: since(booked, later)?.mail ?? null }
}

type Mine = Omit<Besides, 'mail'>

export function changesFor(flights: Flight[], mail: Mine, others: Besides[]): Flight[] {
  return flights.map((flight) => {
    if (flight.cancelled) return flight
    const ofBooking = others.filter(bookedWith(mail, flight, others))
    const earlier = ofBooking.filter((o) => o.sent < mail.sent)
    const later = ofBooking.filter((o) => o.sent > mail.sent)
    const told = [...[...earlier].reverse(), ...later].reduce(filledFrom, flight)
    const change = since(told, later)
    const was = before(told, earlier, mail.sent)
    return { ...told, ...(change && { change }), ...(was && { was }) }
  })
}

function filledFrom(flight: Flight, other: Mine): Flight {
  const found = other.booked.find((f) => sameFlight(flight, f))
  if (!found) return flight
  const { arrives, minutes, ...rest } = found
  const sameTimes = found.departs === flight.departs
  return completedBy(flight, { ...rest, ...(sameTimes && { arrives, minutes }), departs: flight.departs, number: flight.number })
}

function since(flight: Flight, later: Besides[]): Change | null {
  let latest: { mail: Besides; cancelled?: true } | null = null
  let current = flight
  for (const mail of later) {
    if (mail.cancelled.some((c) => cancels(c, current, mail.sent))) latest = { mail, cancelled: true }
    const found = mail.booked.find((f) => sameFlight(current, f))
    if (!found) continue
    const next = { ...found, departs: closer(current.departs, found.departs), arrives: closer(current.arrives, found.arrives) }
    if (latest?.cancelled || Object.keys(changedOf(current, next)).length) latest = { mail }
    current = next
  }
  if (!latest) return null
  if (latest.cancelled) return { mail: latest.mail.mail, cancelled: true }
  const changed = changedOf(flight, current)
  return Object.keys(changed).length ? { mail: latest.mail.mail, ...changed } : null
}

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

const closer = <T extends string | undefined>(was: T, now: string | undefined): T | string => (!now ? was : was && now.length < was.length && was.startsWith(now) ? was : now)

function changedOf(flight: Flight, other: Flight) {
  const differ = (a: string | undefined, b: string | undefined) => a && b && a !== b && (a.length === b.length || a.slice(0, 10) !== b.slice(0, 10))
  return {
    ...(other.number !== flight.number && { number: other.number }),
    ...(differ(flight.departs, other.departs) && { departs: other.departs }),
    ...(differ(flight.arrives, other.arrives) && { arrives: other.arrives }),
    ...(flight.seat && other.seat && flight.seat !== other.seat && { seat: other.seat }),
  }
}

function bookedWith(mail: Mine, flight: Flight, all: Mine[]) {
  const shared = (codesA: string[], codesB: string[]) => codesA.some((code) => codesB.includes(code))
  const sameSender = (a: Mine, b: Mine) => related(domainOf(a.address), domainOf(b.address))
  const namesFlight = (m: Mine) => m.named.includes(flightNumber(flight)) || m.booked.some((f) => sameFlight(flight, f))
  const vouchers = all.filter((c) => c.codes.length && namesFlight(c))
  const vouchingForMail = vouchers.filter((c) => sameSender(c, mail))
  const givingMailsCode = vouchers.filter((c) => shared(c.codes, mail.codes))
  return (other: Mine) => {
    if (mail.codes.length && other.codes.length) return shared(mail.codes, other.codes)
    return sameSender(mail, other) || vouchingForMail.some((c) => shared(c.codes, other.codes)) || givingMailsCode.some((c) => sameSender(c, other))
  }
}

export function sameFlight(flight: Flight, later: Flight) {
  if (flight.airline !== later.airline) return false
  if (flight.reference && later.reference && flight.reference !== later.reference) return false
  const apart = Math.abs(Date.parse(flight.departs.slice(0, 10)) - Date.parse(later.departs.slice(0, 10)))
  const route = Boolean(flight.from.code) && flight.from.code === later.from.code && Boolean(flight.to.code) && flight.to.code === later.to.code
  if (flight.number === later.number) return apart <= DAY_MS || (route && apart <= MOVED_DAYS * DAY_MS)
  return apart === 0 && route
}

function cancels(cancelled: Said['cancelled'][number], flight: Flight, sent: string) {
  if (cancelled.airline !== flight.airline || cancelled.number !== flight.number) return false
  return cancelled.departs ? cancelled.departs.slice(0, 10) === flight.departs.slice(0, 10) : flight.departs.slice(0, 10) >= String(sent).slice(0, 10)
}
