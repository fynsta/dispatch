import { block, components, first } from './ical.ts'
import { data, list } from './copy.ts'
import { SUBSCRIPTION } from './sources.ts'

/**
 * One calendar as a single .ics file: every event and task its resources hold, as the server gave them, with each time
 * zone they use once. `resources` are the iCalendar texts, one per event.
 */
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

/**
 * The calendars of the user's accounts, each { name, ics }, from the copy of them: the ones that hold events. Subscriptions
 * are other people's calendars, and the Birthdays calendar is made from the contacts, so neither is one.
 */
export function calendarFiles() {
  const resources = data().prepare('SELECT ics FROM resources WHERE calendar = ?')
  return list()
    .filter((c) => c.source !== SUBSCRIPTION)
    .map((c) => ({ name: c.name, resources: (resources.all(c.id) as { ics: string }[]).map((r) => r.ics) }))
    .filter((c) => c.resources.length)
    .map((c) => ({ name: c.name, ics: icsOf(c.resources) }))
}
