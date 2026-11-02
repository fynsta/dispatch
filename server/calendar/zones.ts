import { data } from './copy.ts'
import { calendarOf, first, knownZone, time } from './ical.ts'

type ResourceRow = import('./copy.ts').ResourceRow

// UTC and Etc/GMT±n name an offset, not a place someone is in.
const placeless = (zone: string) => zone === 'UTC' || zone.startsWith('Etc/')

/**
 * The zone each of `addresses` (lowercased) seems to be in, as the events they organize in the calendars' copy give their
 * time in: their latest event's start's. Those who organize none, or none in a zone the system knows, are left out.
 */
export function organizersZones(addresses: string[]): Record<string, string> {
  const wanted = new Set(addresses.map((a) => a.toLowerCase()))
  const latest = new Map<string, { zone: string; at: number }>()
  for (const address of wanted) {
    const rows = data().prepare('SELECT ics FROM resources WHERE instr(lower(ics), ?) > 0').all(`mailto:${address}`) as Pick<ResourceRow, 'ics'>[]
    for (const { ics } of rows) {
      const { events = [], zones = [] } = calendarOf(ics) ?? {}
      for (const event of events) {
        if (first(event, 'ORGANIZER')?.value.replace(/^mailto:/i, '').toLowerCase() !== address) continue
        const start = first(event, 'DTSTART')
        const zone = start?.params.TZID?.replace(/^\//, '')
        const at = Date.parse(time(start, zones)?.at ?? '')
        if (!zone || !knownZone(zone) || placeless(zone) || !(at > (latest.get(address)?.at ?? -Infinity))) continue
        latest.set(address, { zone, at })
      }
    }
  }
  return Object.fromEntries([...latest].map(([address, { zone }]) => [address, zone]))
}
