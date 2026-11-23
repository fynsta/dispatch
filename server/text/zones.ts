import { DAY_MS } from './dates.ts'

/* Clocks in IANA time zones, for the server and the window alike: what an instant shows on a zone's clock, and back. */

const formats: Map<string, Intl.DateTimeFormat | null> = new Map()

/** The runtime's formatter for the clock in `zone`, to the second; null for a zone it doesn't know. */
function clockOf(zone: string) {
  if (!formats.has(zone)) {
    try {
      formats.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }))
    } catch {
      formats.set(zone, null)
    }
  }
  return formats.get(zone) ?? null
}

/** An instant as a YYYYMMDDTHHMMSS wall time in the IANA zone `zone`; null for an unknown zone. */
export function wallIn(instant: number | string | Date, zone: string) {
  const format = clockOf(zone)
  if (!format) return null
  const parts = Object.fromEntries(format.formatToParts(new Date(instant)).map((p) => [p.type, p.value]))
  return `${parts.year}${parts.month}${parts.day}T${parts.hour}${parts.minute}${parts.second}`
}

/** The YYYY-MM-DD day of a YYYYMMDD… wall time. */
export const dayOfWall = (wall: string) => `${wall.slice(0, 4)}-${wall.slice(4, 6)}-${wall.slice(6, 8)}`

/** An instant as the time on the clock in the known IANA zone `zone`, as bookings write it: '2026-04-03T10:40'. */
export function localTimeIn(instant: number | string | Date, zone: string) {
  const wall = wallIn(instant, zone) as string
  return `${dayOfWall(wall)}T${wall.slice(9, 11)}:${wall.slice(11, 13)}`
}

/** The YYYY-MM-DD day an instant falls on in the known IANA zone `zone`. */
export const dayIn = (instant: number | string | Date, zone: string) => dayOfWall(wallIn(instant, zone) as string)

/** Whether the runtime knows this IANA zone. */
export const knownZone = (zone: string | null | undefined) => Boolean(zone) && clockOf(zone as string) != null

/** A YYYYMMDDTHHMMSS wall time as ms, its digits read as UTC. */
export const wallMs = (wall: string) => Date.UTC(+wall.slice(0, 4), +wall.slice(4, 6) - 1, +wall.slice(6, 8), +wall.slice(9, 11), +wall.slice(11, 13), +wall.slice(13, 15))

/** An instant as the time on the clock in the known IANA zone `zone`, in ms with its digits read as UTC. */
export const clockMs = (instant: number | string, zone: string) => wallMs(wallIn(instant, zone) as string)

const offsets = new Map<string, Intl.DateTimeFormat>()
/** A zone's UTC offset at an instant in Date header form, e.g. "+0900". */
export function offsetIn(zone: string, at: number) {
  if (!offsets.has(zone)) offsets.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' }))
  const name = offsets.get(zone)!.formatToParts(new Date(at)).find((p) => p.type === 'timeZoneName')?.value ?? ''
  const [, sign = '+', hours = '00', minutes = '00'] = name.match(/GMT([+-])(\d\d):(\d\d)/) ?? []
  return `${sign}${hours}${minutes}`
}

let zones: string[] | null = null
/** Every IANA zone the runtime knows; UTC alone where it can't list them. */
export const allZones = () => (zones ??= (Intl as { supportedValuesOf?: (key: 'timeZone') => string[] }).supportedValuesOf?.('timeZone') ?? ['UTC'])

/** A zone as people read it: "America/New_York" is "America/New York". */
export const zoneText = (zone: string) => zone.replace(/_/g, ' ')

/** `zone` if the runtime knows it, else `fallback`. */
export const zoneOr = (zone: string, fallback: string) => (knownZone(zone) ? zone : fallback)

/**
 * The instant (ms) a wall time stands for on the clock in the IANA zone `zone`: given as ms with its digits read as UTC,
 * or as '2026-11-17T11:02'. A wall time shown twice (clocks put back) is its first occurrence (RFC 5545, 3.3.5), and one
 * skipped (clocks put forward) the hour after. An unknown zone reads it as UTC.
 */
export function instantOf(wall: number | string, zone: string) {
  const at = typeof wall === 'string' ? Date.parse(`${wall}Z`) : wall
  if (!knownZone(zone)) return at
  const offsetAt = (instant: number) => wallMs(wallIn(instant, zone) as string) - instant
  // Of the offsets a day either side, the largest one valid at the instant it gives.
  const holding = [offsetAt(at - DAY_MS), offsetAt(at + DAY_MS)].filter((o) => offsetAt(at - o) === o)
  if (holding.length) return at - Math.max(...holding)
  // The offset at the wall time read as UTC is close enough to find the instant, and the offset there is the right one.
  return at - offsetAt(at - offsetAt(at))
}
