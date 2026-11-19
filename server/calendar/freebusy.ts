import { settings } from '../settings.ts'
import { hereZone } from '../text/dates.ts'
import { dayIn, freeTimes, instantAt } from './availability.ts'
import { between } from './calendars.ts'
import { calendarRow, msOf } from './copy.ts'
import { kindOf, ownerOf, writerOf } from './sources.ts'
import type { CalendarAccount } from './caldav.ts'
import { DAY } from './ical.ts'
import type { FreeBusy } from '../api/calendar.js'

/*
 * Free/busy for the event editor: guests' busy times from the provider of the event's calendar, the user's own from
 * the local copy, and the slots where everyone is free.
 */

// Days queried from the event's day on: enough to find a common free slot, few enough to ask often.
const DAYS = 7

/**
 * Busy times for the week starting on the day of an event (`start` to `end`, ISO instants) in `calendar` with `guests`
 * (addresses). `you` is the user's busy time, ignoring the event itself (`uid`) and declined events. `guests` maps each
 * address to its busy times, null when its calendar can't be seen or the provider offers no free/busy. `free` lists
 * slots as long as the event where everyone is free, within the weekday hours of Settings → Booking.
 */
export async function freeBusy({ calendar, guests, start, end, uid }: { calendar: string; guests: string[]; start: string; end: string; uid?: string }, now = Date.now()): Promise<FreeBusy> {
  const zone = hereZone()
  const from = (instantAt(dayIn(msOf(start), zone), '00:00', zone, { forward: true }) as number)
  const to = from + DAYS * DAY
  const you = between(from, to)
    .filter((o) => o.busy && o.uid !== uid && o.answer !== 'declined')
    .map((o) => ({ start: o.start, end: o.end, allDay: o.allDay }))
  const source = calendarRow(calendar)?.source
  const provider = source ? writerOf(kindOf(source)) : null
  const guestBusy = provider?.busy && guests.length ? await provider.busy((ownerOf(source as string) as CalendarAccount), guests, new Date(from).toISOString(), new Date(to).toISOString()) : {}
  const busyByGuest = Object.fromEntries(guests.map((g) => [g, guestBusy[g] ?? null]))
  const length = Math.round((msOf(end) - msOf(start)) / 60_000)
  const slotSettings = { ...settings().booking?.settings, zone, notice: 0, ahead: DAYS + 1, perDay: null, gap: 0 }
  const busy = [...you, ...Object.values(busyByGuest).flatMap((spans) => spans ?? [])]
  const free = freeTimes(slotSettings, { busy, now: Math.max(now, from), length, step: 30 }).filter((f) => msOf(f.start) < to)
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString(), you, guests: busyByGuest, free }
}
