import { randomUUID } from 'node:crypto'
import { block, calendarOf, duration, fileId, first, messageOfMid, midOf, repeatOf, stamp, text, time } from '../calendar/ical.ts'
import { components, contentLine, escapeText, fold, unescape, type Component } from '../text/contentlines.ts'
import { t } from '../text/words.ts'
import type { Fields } from './tasks.ts'

/*
 * Tasks as iCalendar VTODOs, for CalDAV task lists (see tasks.ts): reads them, creates new ones and changes existing
 * ones, preserving properties Dispatch doesn't know, as events.ts does for events.
 *
 * Files are inline ATTACH lines, added by `attach` ({ name, type, content as base64 }) and removed by `detach` (a file ID).
 * Fields: { title, notes, due, remind, repeat, important, done, parent, messageId }.
 * - `due`: a day (YYYY-MM-DD), an ISO instant or null.
 * - `remind`: an instant, written as an alarm at that time, or null.
 * - `repeat`: an RRULE (see repeatOf in ical.ts) or null.
 * - `done`: whether the task is done.
 * - `parent`: the UID of the task this is a step of, or null.
 * - `messageId`: the source mail's Message-ID, written as an RFC 2392 `mid:` URL.
 */

const PRODID = 'PRODID:-//Dispatch//Dispatch//EN'
// PRIORITY 1, which Apple's Reminders and Thunderbird show as high. A task that stops being important loses any PRIORITY 1 to 4.
const IMPORTANT = 1

/** Changes to a VTODO: task fields plus a file to add (`attach`) or a file ID to remove (`detach`). */
export type Patch = Fields & { messageId?: string | null; attach?: { name: string; type: string; content: string }; detach?: string | null }

/**
 * Reads a VTODO: title and notes; `due` (a YYYY-MM-DD day or an instant); `done` time or null; `remind` instant or null;
 * `repeat` (see repeatOf); `important` (PRIORITY 1 to 4, which covers Apple's and Thunderbird's high and medium);
 * `parent` (UID of the task it is a step of); and `messageId`, the Message-ID of the mail it came from (its `mid:` URL).
 */
export function readTodo(todo: Component, zones: Component[] = []) {
  const due = time(first(todo, 'DUE'), zones)
  const status = text(todo, 'STATUS').toUpperCase()
  const completed = time(first(todo, 'COMPLETED'), zones)
  const priority = Number(text(todo, 'PRIORITY')) || 0
  const parent = todo.lines.find((l) => l.name === 'RELATED-TO' && (l.params.RELTYPE ?? 'PARENT').toUpperCase() === 'PARENT')
  // The first display or audio alarm: an absolute time, or an offset from the due time.
  let remind: string | null = null
  for (const alarm of todo.children.filter((c) => c.name === 'VALARM' && ['DISPLAY', 'AUDIO'].includes(text(c, 'ACTION').toUpperCase()))) {
    const trigger = first(alarm, 'TRIGGER')
    if (trigger?.params.VALUE === 'DATE-TIME') remind = time(trigger, zones)?.at ?? null
    else if (trigger && due) {
      const offset = duration(trigger.value)
      const from = due.allDay ? new Date(`${due.at}T00:00:00`).getTime() : Date.parse(due.at)
      if (offset != null) remind = new Date(from + offset).toISOString()
    }
    if (remind) break
  }
  const attachments = todo.lines
    .filter((l) => l.name === 'ATTACH' && (l.params.ENCODING ?? '').toUpperCase() === 'BASE64')
    .map((l) => {
      const name = l.params.FILENAME || l.params['X-FILENAME'] || 'file'
      return { id: fileId(name, l.value), name, type: l.params.FMTTYPE || 'application/octet-stream', content: l.value, size: Math.floor((l.value.length * 3) / 4) }
    })
  const messageId = messageOfMid(text(todo, 'URL'))
  return {
    uid: text(todo, 'UID'),
    title: text(todo, 'SUMMARY'),
    notes: text(todo, 'DESCRIPTION'),
    due: due?.at ?? null,
    done: status === 'COMPLETED' || completed ? (completed?.at ?? time(first(todo, 'LAST-MODIFIED'), zones)?.at ?? new Date(0).toISOString()) : null,
    cancelled: status === 'CANCELLED',
    important: priority >= 1 && priority <= 4,
    parent: parent ? unescape(parent.value).trim() : null,
    created: time(first(todo, 'CREATED'), zones)?.at ?? null,
    remind,
    repeat: repeatOf(text(todo, 'RRULE')),
    messageId,
    attachments,
  }
}

const line = (raw: string) => ({ ...contentLine(raw), raw })
const write = (calendar: Component) => block(calendar).map(fold).join('\r\n') + '\r\n'

/** A due day or time as a DUE line: a day, or an instant in UTC. */
const dueLine = (due: string) => (due.length === 10 ? `DUE;VALUE=DATE:${due.replace(/-/g, '')}` : `DUE:${stamp(new Date(due))}`)

/** Writes the patch's fields into a VTODO. */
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
    // An old DTSTART after the new due day would be invalid, so it is removed. A task with an RRULE needs one, so it is set to the new day.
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
    // An RRULE needs a DTSTART; Apple's Reminders and others use the due day.
    const due = first(todo, 'DUE')
    set('DTSTART', patch.repeat && due ? due.raw.replace(/^DUE/, 'DTSTART') : null)
  }
  // Adds an inline ATTACH, or removes one by its ID (see fileId); other ATTACH lines are untouched.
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

/** A new task as its own calendar resource: { uid, ics }. */
export function newTodo(fields: Patch, { uid = `${randomUUID()}@dispatch`, now = new Date() } = {}) {
  const [calendar] = components(['BEGIN:VCALENDAR', 'VERSION:2.0', PRODID, 'BEGIN:VTODO', `UID:${uid}`, `CREATED:${stamp(now)}`, 'END:VTODO', 'END:VCALENDAR'].join('\r\n'))
  apply(calendar.children[0], { title: '', notes: '', done: false, ...fields }, now)
  return { uid, ics: write(calendar) }
}

/** The resource's ICS with task `uid` changed by `patch`; throws if the task is no longer in it. */
export function changeTodo(ics: string, uid: string, patch: Patch, { now = new Date() } = {}) {
  const read = calendarOf(ics)
  const todo = read?.todos.find((t) => text(t, 'UID') === uid)
  if (!read || !todo) throw new Error(t('That task is no longer in its list.'))
  apply(todo, patch, now)
  return write(read.calendar)
}
