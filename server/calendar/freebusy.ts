import { keptBooking } from './bookingSettings.ts'
import { DAY_MS, hereZone, MINUTE_MS, msOf } from '../text/dates.ts'
import { freeTimes, instantAt, type Busy } from './availability.ts'
import { dayIn } from '../text/zones.ts'
import { busyBetween, ofEvent } from './calendars.ts'
import { calendarRow } from './copy.ts'
import { kindOf, ownerOf, writerOf } from './sources.ts'
import type { CalendarAccount } from './caldav.ts'
import type { FreeBusy } from '../api/calendar.ts'

const FREE_BUSY_DAYS = 7

const freeFor = ({ start, end }: { start: string; end: string }, { busy, days, now }: { busy: Busy[]; days: number; now: number }) =>
  freeTimes({ ...keptBooking().settings, zone: hereZone(), notice: 0, ahead: days, perDay: null, gap: 0 }, { busy, now, length: Math.round((msOf(end) - msOf(start)) / MINUTE_MS), step: 30 })

export async function freeBusy({ calendar, guests, start, end, uid }: { calendar: string; guests: string[]; start: string; end: string; uid?: string }, now = Date.now()): Promise<FreeBusy> {
  const zone = hereZone()
  const from = (instantAt(dayIn(msOf(start), zone), '00:00', zone, { forward: true }) as number)
  const to = from + FREE_BUSY_DAYS * DAY_MS
  const you = busyBetween(from, to, { except: ofEvent(uid) })
  const row = calendarRow(calendar)
  const source = row?.source
  const provider = row ? writerOf(kindOf(row)) : null
  const guestBusy = provider?.busy && guests.length ? await provider.busy((ownerOf(source as string) as CalendarAccount), guests, new Date(from).toISOString(), new Date(to).toISOString()) : {}
  const busyByGuest = Object.fromEntries(guests.map((g) => [g, guestBusy[g] ?? null]))
  const busy = [...you, ...Object.values(busyByGuest).flatMap((spans) => spans ?? [])]
  const free = freeFor({ start, end }, { busy, days: FREE_BUSY_DAYS + 1, now: Math.max(now, from) }).filter((f) => msOf(f.start) < to)
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString(), you, guests: busyByGuest, free }
}

export function timesToPropose({ start, end, uid }: { start: string; end: string; uid?: string }, now = Date.now()) {
  const zone = hereZone()
  const clock = (at: string) => new Date(at).toLocaleTimeString('en-GB', { timeZone: zone })
  const days: Map<string, { start: string; end: string }> = new Map()
  for (const time of freeFor({ start, end }, { busy: busyBetween(now - DAY_MS, now + 15 * DAY_MS, { except: ofEvent(uid) }), days: 14, now })) {
    if (msOf(time.start) === msOf(start)) continue
    const day = dayIn(msOf(time.start), zone)
    const best = days.get(day)
    if (!best || (clock(time.start) === clock(start) && clock(best.start) !== clock(start))) days.set(day, time)
  }
  return [...days.values()].slice(0, 3)
}
