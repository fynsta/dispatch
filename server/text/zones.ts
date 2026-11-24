import { DAY_MS } from './dates.ts'

const formats: Map<string, Intl.DateTimeFormat | null> = new Map()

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

export function wallIn(instant: number | string | Date, zone: string) {
  const format = clockOf(zone)
  if (!format) return null
  const parts = Object.fromEntries(format.formatToParts(new Date(instant)).map((p) => [p.type, p.value]))
  return `${parts.year}${parts.month}${parts.day}T${parts.hour}${parts.minute}${parts.second}`
}

export const dayOfWall = (wall: string) => `${wall.slice(0, 4)}-${wall.slice(4, 6)}-${wall.slice(6, 8)}`

export function localTimeIn(instant: number | string | Date, zone: string) {
  const wall = wallIn(instant, zone) as string
  return `${dayOfWall(wall)}T${wall.slice(9, 11)}:${wall.slice(11, 13)}`
}

export const dayIn = (instant: number | string | Date, zone: string) => dayOfWall(wallIn(instant, zone) as string)

export const knownZone = (zone: string | null | undefined) => Boolean(zone) && clockOf(zone as string) != null

export const wallMs = (wall: string) => Date.UTC(+wall.slice(0, 4), +wall.slice(4, 6) - 1, +wall.slice(6, 8), +wall.slice(9, 11), +wall.slice(11, 13), +wall.slice(13, 15))

export const clockMs = (instant: number | string, zone: string) => wallMs(wallIn(instant, zone) as string)

export const offsetMs = (instant: number, zone: string) => clockMs(instant, zone) - instant

const offsets = new Map<string, Intl.DateTimeFormat>()
export function offsetIn(zone: string, at: number) {
  if (!offsets.has(zone)) offsets.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' }))
  const name = offsets.get(zone)!.formatToParts(new Date(at)).find((p) => p.type === 'timeZoneName')?.value ?? ''
  const [, sign = '+', hours = '00', minutes = '00'] = name.match(/GMT([+-])(\d\d):(\d\d)/) ?? []
  return `${sign}${hours}${minutes}`
}

let zones: string[] | null = null
export const allZones = () => (zones ??= (Intl as { supportedValuesOf?: (key: 'timeZone') => string[] }).supportedValuesOf?.('timeZone') ?? ['UTC'])

export const zoneText = (zone: string) => zone.replace(/_/g, ' ')

export const zoneOr = (zone: string, fallback: string) => (knownZone(zone) ? zone : fallback)

export function instantOf(wall: number | string, zone: string) {
  const at = typeof wall === 'string' ? Date.parse(`${wall}Z`) : wall
  if (!knownZone(zone)) return at
  const offsetAt = (instant: number) => offsetMs(instant, zone)
  const holding = [offsetAt(at - DAY_MS), offsetAt(at + DAY_MS)].filter((o) => offsetAt(at - o) === o)
  if (holding.length) return at - Math.max(...holding)
  return at - offsetAt(at - offsetAt(at))
}
