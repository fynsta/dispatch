/*
 * What a new-mail notification shows of a message: what the reader's cards make of it where it is an invitation, a
 * guest's answer, a bounce, a read receipt, a booking or a code, else the start of its text.
 */

import { dayOf } from '../text/dates.ts'
import { clock, dayText } from '../text/days.ts'
import { locale, t, tn } from '../text/words.ts'
import { answerCounts, saidBy } from '../calendar/answerWords.ts'
import { notDelivered, receivedBy, WHY } from '../mail/reportWords.ts'
import { domainOf } from '../text/addresses.ts'
import type { Invite } from '../api/calendar.js'
import type { Booked } from '../api/mail.js'
import type { Settings } from '../api/settings.js'
import type { Found } from '../mail/reading.ts'

/** When something starts, as notifications say it: its day if all-day, else its day and time. */
export function startText({ start, allDay }: Pick<Invite, 'start' | 'allDay'>, now = new Date()) {
  if (allDay) return dayText(dayOf(start), now, { t, locale })
  const at = new Date(start)
  return t('{day}, {time}', { day: dayText(at, now, { t, locale }), time: clock(at, { locale }) })
}

// A booking's times are its own clock's, a day alone where it gives no time.
const bookedText = (start: string, now: Date) => startText({ start, allDay: start.length === 10 }, now)

/** What became something else, as "before → after"; just `after` where it stayed or nothing came before. */
const changed = (before: string | undefined, after: string) => (before && before !== after ? `${before} → ${after}` : after)

export type Glance = { preview: string; code?: string; original?: string }

type Glanced = Pick<Found, 'bounce' | 'receipt' | 'code' | 'flights' | 'hotels' | 'others'> & { invite: Invite | null }

/**
 * An invitation's time and place, with those it moves the meeting from or a guest proposes it be moved from; for a
 * guest's answer, what they said and how many are coming.
 */
function inviteText(invite: Invite, now: Date) {
  if (invite.method === 'REPLY') return [...invite.attendees.map((a) => saidBy(a, { t })), invite.comment, invite.guests && invite.guests.length > 1 && answerCounts(invite.guests, { t })]
  const was = invite.was && startText({ start: invite.was.start, allDay: invite.allDay }, now)
  return [invite.cancelled ? t('Cancelled') : invite.comment, changed(was, startText(invite, now)), invite.location && changed(invite.was?.location, invite.location)]
}

/** What a booking is in a line: what, when and where, said to be cancelled where the message cancels it. */
function bookingText(kind: string, booked: Record<string, any>, now: Date) {
  const said: Record<keyof Booked, () => unknown[]> = {
    flights: () => [`${booked.airline} ${booked.number}`, bookedText(booked.departs, now), `${booked.from.code ?? booked.from.name} → ${booked.to.code ?? booked.to.name}`],
    hotels: () => [booked.name, `${bookedText(booked.checkIn, now)} → ${bookedText(booked.checkOut, now)}`],
    trains: () => [`${booked.from.name} → ${booked.to.name}`, bookedText(booked.departs, now)],
    buses: () => said.trains(),
    restaurants: () => [booked.name, bookedText(booked.start, now)],
    tickets: () => said.restaurants(),
    appointments: () => said.restaurants(),
  }
  return [booked.cancelled && t('Cancelled'), ...(said[kind as keyof Booked]?.() ?? [])]
}

/** What the cards say of a message, as a list of parts, with the code to copy or the original message to find. */
function cardOf({ invite, bounce, receipt, code, flights, hotels, others }: Glanced, now: Date): { said: unknown[]; code?: string; original?: string } | null {
  if (bounce) {
    const [one] = bounce.recipients
    const why = bounce.recipients.length === 1 && one.reason && WHY[one.reason] && t(WHY[one.reason], { domain: domainOf(one.address) })
    return { said: [notDelivered(bounce, { t, tn }), why], original: bounce.original?.messageId ?? undefined }
  }
  if (receipt) return { said: [receivedBy(receipt, { t })], original: receipt.original?.messageId ?? undefined }
  if (invite) return { said: inviteText(invite, now) }
  const [booking] = Object.entries({ flights, hotels, ...others }).flatMap(([kind, found]) => (found as object[]).map((booked) => bookingText(kind, booked, now)))
  if (booking) return { said: booking }
  if (code) return { said: [code], code }
  return null
}

/**
 * What a notification shows of a message: what `found` (as the reader's `enrich` finds it) makes of it, else its
 * `snippet`, on one line, with a code to copy and the Message-ID of the user's own message a bounce or receipt is
 * about. Neither text nor code where Settings → Notifications hides previews.
 */
export function glanceOf({ notifications = {} }: Settings, { snippet }: { snippet?: string }, found?: Glanced | null | false, now = new Date()): Glance {
  const card = found ? cardOf(found, now) : null
  const original = card?.original ? { original: card.original } : {}
  if (notifications.preview === false) return { preview: '', ...original }
  const text = (card ? card.said.filter(Boolean).join(' · ') : (snippet ?? '')).replace(/\s+/g, ' ').trim()
  return { preview: text.length > 140 ? `${text.slice(0, 139).trimEnd()}…` : text, ...(card?.code && { code: card.code }), ...original }
}
