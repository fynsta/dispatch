import { data, UNFOLDED, type ResourceRow } from './copy.ts'
import { addressOf, calendarOf, first, time, tzidOf } from './ical.ts'
import { windowsZones } from './data/windows-zones.js'
import { knownZone } from '../text/zones.ts'
import type { Component } from '../text/contentlines.ts'

export const ianaZone = (name: string | null | undefined) => (!name ? null : knownZone(name) ? name : ((windowsZones as Record<string, string>)[name] ?? null))

const placeless = (zone: string) => zone === 'UTC' || zone.startsWith('Etc/')

export function organizerZone(event: Component, zones: Component[] = []) {
  const line = first(event, 'ORGANIZER')
  const organizer = line && addressOf(line)
  const start = first(event, 'DTSTART')
  const zone = ianaZone(tzidOf(start))
  const at = Date.parse(time(start, zones)?.at ?? '')
  return organizer && zone && !placeless(zone) && !Number.isNaN(at) ? { address: organizer, zone, at } : null
}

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
