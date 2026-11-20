import { settings } from '../settings.ts'
import { DAY_MS, hereZone, msOf } from '../text/dates.ts'
import { freeTimes, instantAt, type Busy } from './availability.ts'
import { dayIn } from '../text/zones.ts'
import { between } from './calendars.ts'
import { calendarRow } from './copy.ts'
import { kindOf, ownerOf, writerOf } from './sources.ts'
import type { CalendarAccount } from './caldav.ts'
import type { FreeBusy } from '../api/calendar.js'

/*
 * Free/busy for the event editor: guests' busy times from the provider of the event's calendar, the user's own from
 * the local copy, and the slots where everyone is free; and free times to propose in place of an invitation's.
 */

// Days queried from the event's day on: enough to find a common free slot, few enough to ask often.
const DAYS = 7

/** The user's busy times from `from` to `to` (ms), but for the meeting `uid` itself and what they declined. */
const busyBesides = (from: number, to: number, uid?: string) =>
  between(from, to)
    .filter((o) => o.busy && o.uid !== uid && o.answer !== 'declined')
    .map((o) => ({ start: o.start, end: o.end, allDay: o.allDay }))

/** Free slots as long as the meeting `start` to `end`, every half hour for `days` days from `now`, within the weekday hours of Settings → Booking. */
const freeFor = ({ start, end }: { start: string; end: string }, { busy, days, now }: { busy: Busy[]; days: number; now: number }) =>
  freeTimes({ ...settings().booking?.settings, zone: hereZone(), notice: 0, ahead: days, perDay: null, gap: 0 }, { busy, now, length: Math.round((msOf(end) - msOf(start)) / 60_000), step: 30 })

/**
 * Busy times for the week starting on the day of an event (`start` to `end`, ISO instants) in `calendar` with `guests`
 * (addresses). `you` is the user's busy time, ignoring the event itself (`uid`) and declined events. `guests` maps each
 * address to its busy times, null when its calendar can't be seen or the provider offers no free/busy. `free` lists
 * slots as long as the event where everyone is free, within the weekday hours of Settings → Booking.
 */
export async function freeBusy({ calendar, guests, start, end, uid }: { calendar: string; guests: string[]; start: string; end: string; uid?: string }, now = Date.now()): Promise<FreeBusy> {
  const zone = hereZone()
  const from = (instantAt(dayIn(msOf(start), zone), '00:00', zone, { forward: true }) as number)
  const to = from + DAYS * DAY_MS
  const you = busyBesides(from, to, uid)
  const source = calendarRow(calendar)?.source
  const provider = source ? writerOf(kindOf(source)) : null
  const guestBusy = provider?.busy && guests.length ? await provider.busy((ownerOf(source as string) as CalendarAccount), guests, new Date(from).toISOString(), new Date(to).toISOString()) : {}
  const busyByGuest = Object.fromEntries(guests.map((g) => [g, guestBusy[g] ?? null]))
  const busy = [...you, ...Object.values(busyByGuest).flatMap((spans) => spans ?? [])]
  const free = freeFor({ start, end }, { busy, days: DAYS + 1, now: Math.max(now, from) }).filter((f) => msOf(f.start) < to)
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString(), you, guests: busyByGuest, free }
}

/**
 * Suggests up to three alternative times for a meeting (`start` to `end`, ISO instants), one per day over the next two
 * weeks, within the weekday hours of Settings → Booking (default weekdays 9 to 5). A day gets the meeting's own time of
 * day when free, else its first free slot. The meeting itself (`uid`) and declined events don't count as busy.
 */
export function timesFor({ start, end, uid }: { start: string; end: string; uid?: string }, now = Date.now()) {
  const zone = hereZone()
  const clock = (at: string) => new Date(at).toLocaleTimeString('en-GB', { timeZone: zone })
  const days: Map<string, { start: string; end: string }> = new Map()
  for (const time of freeFor({ start, end }, { busy: busyBesides(now - DAY_MS, now + 15 * DAY_MS, uid), days: 14, now })) {
    if (msOf(time.start) === msOf(start)) continue
    const day = dayIn(msOf(time.start), zone)
    const best = days.get(day)
    if (!best || (clock(time.start) === clock(start) && clock(best.start) !== clock(start))) days.set(day, time)
  }
  return [...days.values()].slice(0, 3)
}
