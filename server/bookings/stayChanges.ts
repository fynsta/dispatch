import { keepStays, keptStays, staysBesides, unreadStays } from '../mail/cacheBookings.ts'
import type { Besides } from '../mail/cacheBookings.ts'
import type { TaskMail } from '../api/tasks.ts'
import { domainOf } from '../text/addresses.ts'
import { related } from '../trust/domains.ts'
import { sameName } from './bookings.ts'
import { staysIn } from './hotels.ts'
import type { Hotel } from '../api/bookings.ts'

export type SaidOfStays = { booked: Hotel[]; cancelled: Hotel[] }

type Mine = { address?: string; sent: string }

const saidOf = (stays: Hotel[]): SaidOfStays => ({ booked: stays.filter((s) => !s.cancelled).map(bare), cancelled: stays.filter((s) => s.cancelled).map(bare) })

const bare = ({ event, change, was, cancelled, ...stay }: Hotel): Hotel => stay

export function withStayChanges(accountId: string, mail: { messageId?: string | null; sent?: Date | string | null; address?: string }, stays: Hotel[]): Hotel[] {
  keepStays(accountId, mail.messageId, mail.sent, saidOf(stays))
  const booked = stays.filter((s) => !s.cancelled)
  if (!booked.length || !mail.messageId) return stays
  const phrases = [...new Set(booked.map((s) => s.reference ?? s.name))]
  for (const other of unreadStays(accountId, phrases)) keepStays(accountId, other.messageId, other.date, staysIn(other))
  return stayChangesFor(stays, { address: mail.address, sent: new Date(mail.sent ?? Date.now()).toISOString() }, staysBesides(accountId, mail.messageId))
}

export function stayHistoryOf(accountId: string, messageId: string, stay: Hotel): { booked: TaskMail; changed: TaskMail | null } | null {
  const all = keptStays(accountId)
  const own = all.find((m) => m.mail.messageId === messageId)
  if (!own) return null
  const first = all.find((m) => m === own || m.booked.some((b) => sameStay(stay, b, own, m))) ?? own
  const booked = first.booked.find((b) => sameStay(stay, b, own, first)) ?? stay
  return { booked: first.mail, changed: since(booked, first, all.filter((m) => m.sent > first.sent))?.mail ?? null }
}

export function stayChangesFor(stays: Hotel[], mail: Mine, others: Besides<SaidOfStays>[]): Hotel[] {
  return stays.map((stay) => {
    if (stay.cancelled) return stay
    const change = since(stay, mail, others.filter((o) => o.sent > mail.sent))
    const was = before(stay, mail, others.filter((o) => o.sent < mail.sent))
    return { ...stay, ...(change && { change }), ...(was && { was }) }
  })
}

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

function before(stay: Hotel, mail: Mine, earlier: Besides<SaidOfStays>[]): Hotel['was'] {
  const last = earlier.findLast((o) => o.booked.some((b) => sameStay(stay, b, mail, o)))
  const found = last?.booked.find((b) => sameStay(stay, b, mail, last))
  return last && stay.hotelReference && found?.hotelReference !== stay.hotelReference ? { mail: last.mail, hotelReference: found?.hotelReference } : undefined
}

function sameStay(stay: Hotel, other: Hotel, mail: Mine, from: Mine) {
  if (stay.reference && other.reference) return stay.reference === other.reference
  return related(domainOf(mail.address), domainOf(from.address)) && stay.checkIn.slice(0, 10) === other.checkIn.slice(0, 10) && sameName(stay.name, other.name)
}
