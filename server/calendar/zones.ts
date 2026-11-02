import { data } from './copy.ts'
import { calendarOf, first, ianaZone, time } from './ical.ts'

type ResourceRow = import('./copy.ts').ResourceRow
type Component = import('./ical.ts').Component

// UTC and Etc/GMT±n name an offset, not a place someone is in.
const placeless = (zone: string) => zone === 'UTC' || zone.startsWith('Etc/')

/**
 * Who organizes an event and the zone its start is given in, with when it starts: as the organizer's calendar set it, so
 * most likely where they are. Null where it names no organizer, or no zone of a place the system knows (Outlook's too).
 */
export function organizerZone(event: Component, zones: Component[] = []) {
  const organizer = first(event, 'ORGANIZER')?.value.replace(/^mailto:/i, '').toLowerCase()
  const start = first(event, 'DTSTART')
  const zone = ianaZone(start?.params.TZID?.replace(/^\//, ''))
  const at = Date.parse(time(start, zones)?.at ?? '')
  return organizer && zone && !placeless(zone) && !Number.isNaN(at) ? { address: organizer, zone, at } : null
}

/**
 * The zone each of `addresses` seems to be in by the events they organize in the calendars' copy, by lowercased address:
 * their latest event's, with when it starts. Those who organize none in a zone of a place are left out.
 */
export function organizersZones(addresses: string[]): Record<string, { zone: string; at: number }> {
  const latest: Record<string, { zone: string; at: number }> = {}
  for (const address of new Set(addresses.map((a) => a.toLowerCase()))) {
    const rows = data().prepare('SELECT ics FROM resources WHERE instr(lower(ics), ?) > 0').all(`mailto:${address}`) as Pick<ResourceRow, 'ics'>[]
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
