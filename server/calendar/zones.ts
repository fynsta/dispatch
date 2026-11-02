import { data, UNFOLDED } from './copy.ts'
import { calendarOf, first, ianaZone, time } from './ical.ts'

type ResourceRow = import('./copy.ts').ResourceRow
type Component = import('./ical.ts').Component

// UTC and Etc/GMT±n name an offset, not a place someone is in.
const placeless = (zone: string) => zone === 'UTC' || zone.startsWith('Etc/')

/**
 * The organizer's address, the IANA zone of the event's DTSTART (most likely where the organizer is) and its start in ms.
 * Null without an organizer or without a known place zone (Outlook's zone names are mapped too).
 */
export function organizerZone(event: Component, zones: Component[] = []) {
  const organizer = first(event, 'ORGANIZER')?.value.replace(/^mailto:/i, '').toLowerCase()
  const start = first(event, 'DTSTART')
  const zone = ianaZone(start?.params.TZID?.replace(/^\//, ''))
  const at = Date.parse(time(start, zones)?.at ?? '')
  return organizer && zone && !placeless(zone) && !Number.isNaN(at) ? { address: organizer, zone, at } : null
}

/**
 * Guesses where each of `addresses` is from the zone of the latest event they organize in the local calendar copy,
 * keyed by lowercased address, with that event's start. Addresses without such an event are left out.
 */
export function organizersZones(addresses: string[]): Record<string, { zone: string; at: number }> {
  const latest: Record<string, { zone: string; at: number }> = {}
  for (const address of new Set(addresses.map((a) => a.toLowerCase()))) {
    const rows = data().prepare(`SELECT ics FROM resources WHERE instr(lower(${UNFOLDED}), ?) > 0`).all(`mailto:${address}`) as Pick<ResourceRow, 'ics'>[]
    for (const { ics } of rows) {
      const { events = [], zones = [] } = calendarOf(ics) ?? {}
      for (const event of events) {
        const found = organizerZone(event, zones)
        if (found?.address === address && found.at > (latest[address]?.at ?? -Infinity)) latest[address] = { zone: found.zone, at: found.at }
      }
    }
  }
  return latest
}
