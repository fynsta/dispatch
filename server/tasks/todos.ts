import { randomUUID } from 'node:crypto'
import { block, calendarOf, components, contentLine, escapeText, fileId, first, fold, midOf, stamp, text } from '../calendar/ical.ts'
import { t } from '../words.ts'

/*
 * Tasks written as iCalendar VTODOs, for the task lists kept on CalDAV servers (see tasks.js): a new one, and one changed,
 * keeping what Dispatch does not know of it as it came, as events.js does for events.
 *
 * Its files are inline ATTACH lines, added by `attach` ({ name, type, content }, base64) and taken away by `detach`, a
 * file's ID. What the user gives a task, its fields: { title, notes, due, remind, important, done, parent, messageId }. `due` is a
 * day (YYYY-MM-DD), an ISO instant, or null for none; `remind` an instant to remind of it at, as an alarm at that time,
 * or null; `repeat` an RRULE (see repeatOf in ical.js), or null; `done` whether it is done; `parent` the UID of the task it is a step of, or null; `messageId` the Message-ID
 * of the mail it came from, written as an RFC 2392 `mid:` URL.
 */

const PRODID = 'PRODID:-//Dispatch//Dispatch//EN'
// What Apple's Reminders and Thunderbird call high priority; a task no longer important loses any of 1 to 4.
const IMPORTANT = 1

export type Component = import('../calendar/ical.ts').Component
/**
 * What a task's VTODO is changed by: its fields, and a file to add or the ID of one to take away.
 */
export type Patch = import('./tasks.ts').Fields & { messageId?: string | null; attach?: { name: string; type: string; content: string }; detach?: string | null }

const line = (raw: string) => ({ ...contentLine(raw), raw })
const write = (calendar: Component) => block(calendar).map(fold).join('\r\n') + '\r\n'

/** A due day or time as a DUE line: a day, or an instant in UTC. */
const dueLine = (due: string) => (due.length === 10 ? `DUE;VALUE=DATE:${due.replace(/-/g, '')}` : `DUE:${stamp(new Date(due))}`)

/**
 * Takes a task's fields into a VTODO.
 */
function apply(todo: Component, patch: Patch, now = new Date()) {
  const set = (name: string, raw: string | null) => {
    const at = todo.lines.findIndex((l) => l.name === name)
    todo.lines = todo.lines.filter((l) => l.name !== name)
    if (raw != null) todo.lines.splice(at < 0 ? todo.lines.length : at, 0, line(raw))
  }
  if (typeof patch.title === 'string') set('SUMMARY', `SUMMARY:${escapeText(patch.title.trim())}`)
  if (typeof patch.notes === 'string') set('DESCRIPTION', patch.notes.trim() ? `DESCRIPTION:${escapeText(patch.notes.trim())}` : null)
  if ('due' in patch) {
    set('DUE', patch.due ? dueLine(patch.due) : null)
    // A start after the new due day would make the task wrong; a start is Dispatch's to leave out, but for a rule, which
    // needs one: that is the new day.
    if (patch.due && (first(todo, 'DTSTART') || first(todo, 'RRULE'))) set('DTSTART', first(todo, 'RRULE') ? dueLine(patch.due).replace(/^DUE/, 'DTSTART') : null)
  }
  if (typeof patch.important === 'boolean') {
    const priority = Number(text(todo, 'PRIORITY')) || 0
    if (patch.important) set('PRIORITY', `PRIORITY:${IMPORTANT}`)
    else if (priority >= 1 && priority <= 4) set('PRIORITY', null)
  }
  if (typeof patch.done === 'boolean') {
    set('STATUS', `STATUS:${patch.done ? 'COMPLETED' : 'NEEDS-ACTION'}`)
    set('COMPLETED', patch.done ? `COMPLETED:${stamp(now)}` : null)
    set('PERCENT-COMPLETE', patch.done ? 'PERCENT-COMPLETE:100' : null)
  }
  if ('parent' in patch) {
    todo.lines = todo.lines.filter((l) => !(l.name === 'RELATED-TO' && (l.params.RELTYPE ?? 'PARENT').toUpperCase() === 'PARENT'))
    if (patch.parent) todo.lines.push(line(`RELATED-TO;RELTYPE=PARENT:${escapeText(patch.parent)}`))
  }
  if ('messageId' in patch) set('URL', patch.messageId ? `URL:${midOf(patch.messageId)}` : null)
  if ('repeat' in patch) {
    set('RRULE', patch.repeat ? `RRULE:${patch.repeat}` : null)
    // A rule repeats from a start, which Apple's Reminders and others give as the day it is due.
    const due = first(todo, 'DUE')
    set('DTSTART', patch.repeat && due ? due.raw.replace(/^DUE/, 'DTSTART') : null)
  }
  // A file added, as an inline ATTACH, or taken away by its ID (see fileId); other ATTACH lines stay as they came.
  if (patch.attach) {
    const { name, type, content } = patch.attach
    const param = (value: string) => String(value).replace(/["\r\n]/g, '')
    todo.lines.push(line(`ATTACH;ENCODING=BASE64;VALUE=BINARY;FMTTYPE=${param(type)};FILENAME="${param(name)}";X-FILENAME="${param(name)}":${content}`))
  }
  if (patch.detach) {
    todo.lines = todo.lines.filter((l) => !(l.name === 'ATTACH' && (l.params.ENCODING ?? '').toUpperCase() === 'BASE64' && fileId(l.params.FILENAME || l.params['X-FILENAME'] || 'file', l.value) === patch.detach))
  }
  if ('remind' in patch) {
    todo.children = todo.children.filter((c) => c.name !== 'VALARM')
    if (patch.remind) todo.children.push({ name: 'VALARM', lines: ['ACTION:DISPLAY', 'DESCRIPTION:Reminder', `TRIGGER;VALUE=DATE-TIME:${stamp(new Date(patch.remind))}`].map(line), children: [] })
  }
  set('DTSTAMP', `DTSTAMP:${stamp(now)}`)
  set('LAST-MODIFIED', `LAST-MODIFIED:${stamp(now)}`)
}

/**
 * A new task from its fields, as a calendar of its own: { uid, ics }.
 */
export function newTodo(fields: Patch, { uid = `${randomUUID()}@dispatch`, now = new Date() } = {}) {
  const [calendar] = components(['BEGIN:VCALENDAR', 'VERSION:2.0', PRODID, 'BEGIN:VTODO', `UID:${uid}`, `CREATED:${stamp(now)}`, 'END:VTODO', 'END:VCALENDAR'].join('\r\n'))
  apply(calendar.children[0], { title: '', notes: '', done: false, ...fields }, now)
  return { uid, ics: write(calendar) }
}

/**
 * A task's resource with the task `uid` in it changed by `patch`; throws if it is no longer there.
 */
export function changeTodo(ics: string, uid: string, patch: Patch, { now = new Date() } = {}) {
  const read = calendarOf(ics)
  const todo = read?.todos.find((t) => text(t, 'UID') === uid)
  if (!read || !todo) throw new Error(t('That task is no longer in its list.'))
  apply(todo, patch, now)
  return write(read.calendar)
}
