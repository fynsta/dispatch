import { dayOf, daysBetween, hereZone } from '../../server/text/dates.ts'
import { instantOf, localTimeIn, zoneText } from '../../server/text/zones.ts'
import { locale, t } from './i18n'
import { clock } from './times'

/* Clocks in other time zones, as the window shows them: an event's time there, a guest's or a contact's. */

/** Date (YYYY-MM-DD) and time (HH:MM) of an instant on the wall clock in `zone`. */
export function wallOf(at: Date, zone = hereZone()) {
  const time = localTimeIn(at, zone)
  return { date: time.slice(0, 10), time: time.slice(11) }
}

/** The instant at which the wall clock in `zone` shows the given date and time. */
export const instantIn = (date: string, time: string, zone = hereZone()) => new Date(instantOf(`${date}T${time}`, zone))

/** City of a zone: "America/New_York" is "New York". */
export const zoneName = (zone: string) => zoneText(zone).split('/').pop()!

/** Waking hours (8:00 to 20:00) in minutes; times outside count as early or late. */
const UP = [8 * 60, 20 * 60]

/**
 * The clock in `zone` at an instant: its wall time, the hour as said, whether that is in waking hours, its day offset from
 * the date in `from`, and whether it shows the same as the clock there (`same`).
 */
export function clockIn(at: Date, zone: string, from = hereZone()) {
  const wall = wallOf(at, zone)
  const here = wallOf(at, from)
  const minutes = Number(wall.time.slice(0, 2)) * 60 + Number(wall.time.slice(3))
  const days = daysBetween(dayOf(here.date), dayOf(wall.date))
  return { wall, text: hourIn(at, zone), up: minutes >= UP[0] && minutes <= UP[1], days, same: wall.date === here.date && wall.time === here.time }
}

/** The time in `zone` at `now`: "16:40", "02:10 tomorrow"; null when it matches the local time. */
export function theirTime(zone: string, now: Date) {
  const { wall, days, same } = clockIn(now, zone)
  if (same) return null
  const time = clock(new Date(`${wall.date}T${wall.time}:00`))
  return days > 0 ? t('{time} tomorrow', { time }) : days < 0 ? t('{time} yesterday', { time }) : time
}

/** The time on the clock in `zone` at an instant; minutes only when not :00 (zones like India's). */
export function hourIn(at: Date, zone: string) {
  const whole = wallOf(at, zone).time.endsWith(':00')
  return new Intl.DateTimeFormat(locale(), { hour: 'numeric', ...(!whole && { minute: '2-digit' }), timeZone: zone }).format(at)
}

/** A zone's UTC offset at an instant: "UTC+9", "UTC−3:30", "UTC". */
const offsetName = (at: Date, zone: string) =>
  (new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'shortOffset' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT').replace('GMT', 'UTC').replace('-', '−')

/** City of the zone, or its UTC offset when the zone was inferred from mail times and names no place. */
export const placeName = (where: { zone: string; by: string }, at: Date) => (where.by === 'mail' ? offsetName(at, where.zone) : zoneName(where.zone))
