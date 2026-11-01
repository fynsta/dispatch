import { settings } from '../settings.ts'
import { dayIn, freeTimes, instantAt } from './availability.ts'
import { between } from './calendars.ts'
import { calendarRow, msOf } from './copy.ts'
import { kindOf, ownerOf, writerOf } from './sources.ts'
import { DAY } from './ical.ts'

/*
 * When an event's guests are busy, as the event editor shows it: theirs as the provider of the event's calendar knows
 * them, the user's own from the copy, and the times all of them are free.
 */

// The days asked for, from the event's on: enough to find the next time all are free, few enough to ask often.
const DAYS = 7

type Account = import('./sources.ts').Account

/**
 * For an event from `start` to `end` (ISO instants) in `calendar`, with `guests` (addresses), in the week from its day on
 * (`from`, `to`): when the user is busy (`you`), what the event itself (`uid`) and what was declined take up counting as
 * free; when each guest is (`guests`, null where their calendar can't be seen, or the calendar's provider tells no one's);
 * and the times of its length all of them are free (`free`), in the hours Settings → Booking gives each weekday, as for
 * proposing another time.
 */
export async function freeBusy({ calendar, guests, start, end, uid }: { calendar: string; guests: string[]; start: string; end: string; uid?: string }, now = Date.now()): Promise<import('../api/calendar.js').FreeBusy> {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const from = (instantAt(dayIn(msOf(start), zone), '00:00', zone, { forward: true }) as number)
  const to = from + DAYS * DAY
  const you = between(from, to)
    .filter((o) => o.busy && o.uid !== uid && o.answer !== 'declined')
    .map((o) => ({ start: o.start, end: o.end, allDay: o.allDay }))
  const source = calendarRow(calendar)?.source
  const provider = source ? writerOf(kindOf(source)) : null
  const theirs = provider?.busy && guests.length ? await provider.busy((ownerOf((source as string)) as Account), guests, new Date(from).toISOString(), new Date(to).toISOString()) : {}
  const known = Object.fromEntries(guests.map((g) => [g, theirs[g] ?? null]))
  const length = Math.round((msOf(end) - msOf(start)) / 60_000)
  const given = { ...settings().booking?.settings, zone, notice: 0, ahead: DAYS + 1, perDay: null, gap: 0 }
  const busy = [...you, ...Object.values(known).flatMap((spans) => spans ?? [])]
  const free = freeTimes(given, { busy, now: Math.max(now, from), length, step: 30 }).filter((f) => msOf(f.start) < to)
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString(), you, guests: known, free }
}
