import { dayOf, daysBetween, hereZone, minutesOfWall } from '../../server/text/dates.ts'
import { instantOf, localTimeIn, zoneText } from '../../server/text/zones.ts'
import { locale, t } from './i18n'
import { clock } from './times'

export function wallOf(at: Date, zone = hereZone()) {
  const time = localTimeIn(at, zone)
  return { date: time.slice(0, 10), time: time.slice(11) }
}

export const instantIn = (date: string, time: string, zone = hereZone()) => new Date(instantOf(`${date}T${time}`, zone))

export const zoneName = (zone: string) => zoneText(zone).split('/').pop()!

const UP = [8 * 60, 20 * 60]

export function clockIn(at: Date, zone: string, from = hereZone()) {
  const wall = wallOf(at, zone)
  const here = wallOf(at, from)
  const minutes = minutesOfWall(wall.time)
  const days = daysBetween(dayOf(here.date), dayOf(wall.date))
  return { wall, text: hourIn(at, zone), up: minutes >= UP[0] && minutes <= UP[1], days, same: wall.date === here.date && wall.time === here.time }
}

export function theirTime(zone: string, now: Date) {
  const { wall, days, same } = clockIn(now, zone)
  if (same) return null
  const time = clock(new Date(`${wall.date}T${wall.time}:00`))
  return days > 0 ? t('{time} tomorrow', { time }) : days < 0 ? t('{time} yesterday', { time }) : time
}

export function hourIn(at: Date, zone: string) {
  const whole = wallOf(at, zone).time.endsWith(':00')
  return new Intl.DateTimeFormat(locale(), { hour: 'numeric', ...(!whole && { minute: '2-digit' }), timeZone: zone }).format(at)
}

const offsetName = (at: Date, zone: string) =>
  (new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'shortOffset' }).formatToParts(at).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT').replace('GMT', 'UTC').replace('-', '−')

export const placeName = (where: { zone: string; by: string }, at: Date) => (where.by === 'mail' ? offsetName(at, where.zone) : zoneName(where.zone))
