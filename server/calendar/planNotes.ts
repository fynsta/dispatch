import { isTime } from '../text/dates.ts'
import { notesToMarkdown } from '../text/htmlToMarkdown.ts'
import type { Component } from '../text/contentlines.ts'
import { text } from './ical.ts'

export type Travelling = { version: number; fields: Record<string, string> }

export const MARK = 'dispatch-plan-settings'
const WHOLE = new RegExp(`^${MARK} v(\\d+)((?: [\\w-]+=\\S*)+)$`)
const NEVER_ON_IT = ['RRULE', 'RDATE', 'RECURRENCE-ID', 'ATTENDEE']

export const notesOf = ({ version, fields }: Travelling) => [MARK, `v${version}`, ...Object.entries(fields).map(([name, value]) => `${name}=${value}`)].join(' ')

function fieldOf(written: string): [string, string] {
  const at = written.indexOf('=')
  return [written.slice(0, at), written.slice(at + 1)]
}

export function travellingIn(notes: string): Travelling | null {
  const [, version, written] = notes.trim().replace(/\s+/g, ' ').match(WHOLE) ?? []
  if (!version) return null
  const fields = Object.fromEntries(written.trim().split(' ').map(fieldOf))
  return fields.plan && isTime(fields.changed) ? { version: Number(version), fields } : null
}

export function travellingEvent(events: Component[]): Travelling | null {
  const [event, ...others] = events
  if (!event || others.length || event.lines.some((l) => NEVER_ON_IT.includes(l.name))) return null
  const notes = text(event, 'DESCRIPTION')
  return notes.includes(MARK) ? travellingIn(notesToMarkdown(notes)) : null
}
