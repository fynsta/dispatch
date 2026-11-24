import { first } from './ical.ts'
import { block, components } from '../text/contentlines.ts'
import { data, list } from './copy.ts'
import { SUBSCRIPTION } from './sources.ts'

/** Merges a calendar's `resources` (one iCalendar text per event) into one .ics file, with each VTIMEZONE once. */
export function icsOf(resources: string[]) {
  const zones = new Map<string, string>()
  const parts: string[] = []
  for (const text of resources) {
    for (const calendar of components(text).filter((c) => c.name === 'VCALENDAR')) {
      for (const child of calendar.children) {
        if (child.name === 'VTIMEZONE') zones.set(first(child, 'TZID')?.value ?? String(zones.size), block(child).join('\r\n'))
        else parts.push(block(child).join('\r\n'))
      }
    }
  }
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Dispatch//Export//EN', ...zones.values(), ...parts, 'END:VCALENDAR', ''].join('\r\n')
}

/** The local copy's non-empty calendars as { name, ics }. Subscriptions and the generated Birthdays calendar are skipped. */
export function calendarFiles() {
  const resources = data().prepare('SELECT ics FROM resources WHERE calendar = ?')
  return list()
    .filter((c) => c.source !== SUBSCRIPTION)
    .map((c) => ({ name: c.name, resources: (resources.all(c.id) as { ics: string }[]).map((r) => r.ics) }))
    .filter((c) => c.resources.length)
    .map((c) => ({ name: c.name, ics: icsOf(c.resources) }))
}
