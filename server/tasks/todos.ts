import { createHash, randomUUID } from 'node:crypto'
import { alarmsIn, calendarOf, dateValue, first, setLine, stamp, text, time } from '../calendar/ical.ts'
import { messageOfLink, midOf } from '../text/addresses.ts'
import { repeatOf } from '../calendar/rrule.ts'
import { components, escapeText, line, PRODID, unescape, written, type Component, type Line } from '../text/contentlines.ts'
import { t } from '../text/words.ts'
import { msOf } from '../text/dates.ts'
import type { Fields } from './tasks.ts'

const PRIORITY_HIGH = 1

export const fileId = (name: string, base64: string) => createHash('sha1').update(`${name}\n${base64}`).digest('hex').slice(0, 16)

const isInlineFile = (l: Line) => l.name === 'ATTACH' && (l.params.ENCODING ?? '').toUpperCase() === 'BASE64'
const inlineFileName = (l: Line) => l.params.FILENAME || l.params['X-FILENAME'] || 'file'

export type Patch = Fields & { messageId?: string | null; attach?: { name: string; type: string; content: string }; detach?: string | null }

export function readTodo(todo: Component, zones: Component[] = []) {
  const due = time(first(todo, 'DUE'), zones)
  const status = text(todo, 'STATUS').toUpperCase()
  const completed = time(first(todo, 'COMPLETED'), zones)
  const priority = Number(text(todo, 'PRIORITY')) || 0
  const parent = todo.lines.find((l) => l.name === 'RELATED-TO' && (l.params.RELTYPE ?? 'PARENT').toUpperCase() === 'PARENT')
  const remind = alarmsIn(todo, zones).map((alarm) => ('at' in alarm ? alarm.at : due ? new Date(msOf(due.at) + alarm.offset).toISOString() : null)).find(Boolean) ?? null
  const attachments = todo.lines.filter(isInlineFile).map((l) => {
    const name = inlineFileName(l)
    return { id: fileId(name, l.value), name, type: l.params.FMTTYPE || 'application/octet-stream', content: l.value, size: Math.floor((l.value.length * 3) / 4) }
  })
  const messageId = messageOfLink(text(todo, 'URL'))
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

const dueLine = (due: string) => (due.length === 10 ? `DUE;VALUE=DATE:${dateValue(due)}` : `DUE:${stamp(new Date(due))}`)

function apply(todo: Component, patch: Patch, now = new Date()) {
  const set = (name: string, raw: string | null) => setLine(todo, name, raw)
  if (typeof patch.title === 'string') set('SUMMARY', `SUMMARY:${escapeText(patch.title.trim())}`)
  if (typeof patch.notes === 'string') set('DESCRIPTION', patch.notes.trim() ? `DESCRIPTION:${escapeText(patch.notes.trim())}` : null)
  if ('due' in patch) {
    set('DUE', patch.due ? dueLine(patch.due) : null)
    if (patch.due && (first(todo, 'DTSTART') || first(todo, 'RRULE'))) set('DTSTART', first(todo, 'RRULE') ? dueLine(patch.due).replace(/^DUE/, 'DTSTART') : null)
  }
  if (typeof patch.important === 'boolean') {
    const priority = Number(text(todo, 'PRIORITY')) || 0
    if (patch.important) set('PRIORITY', `PRIORITY:${PRIORITY_HIGH}`)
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
    const due = first(todo, 'DUE')
    // An RRULE needs a DTSTART; Apple's Reminders and others use the due day.
    set('DTSTART', patch.repeat && due ? due.raw.replace(/^DUE/, 'DTSTART') : null)
  }
  if (patch.attach) {
    const { name, type, content } = patch.attach
    const param = (value: string) => String(value).replace(/["\r\n]/g, '')
    todo.lines.push(line(`ATTACH;ENCODING=BASE64;VALUE=BINARY;FMTTYPE=${param(type)};FILENAME="${param(name)}";X-FILENAME="${param(name)}":${content}`))
  }
  if (patch.detach) {
    todo.lines = todo.lines.filter((l) => !(isInlineFile(l) && fileId(inlineFileName(l), l.value) === patch.detach))
  }
  if ('remind' in patch) {
    todo.children = todo.children.filter((c) => c.name !== 'VALARM')
    if (patch.remind) todo.children.push({ name: 'VALARM', lines: ['ACTION:DISPLAY', 'DESCRIPTION:Reminder', `TRIGGER;VALUE=DATE-TIME:${stamp(new Date(patch.remind))}`].map(line), children: [] })
  }
  set('DTSTAMP', `DTSTAMP:${stamp(now)}`)
  set('LAST-MODIFIED', `LAST-MODIFIED:${stamp(now)}`)
}

export function newTodo(fields: Patch, { uid = `${randomUUID()}@dispatch`, now = new Date() } = {}) {
  const [calendar] = components(['BEGIN:VCALENDAR', 'VERSION:2.0', PRODID, 'BEGIN:VTODO', `UID:${uid}`, `CREATED:${stamp(now)}`, 'END:VTODO', 'END:VCALENDAR'].join('\r\n'))
  apply(calendar.children[0], { title: '', notes: '', done: false, ...fields }, now)
  return { uid, ics: written(calendar) }
}

export function changeTodo(ics: string, uid: string, patch: Patch, { now = new Date() } = {}) {
  const read = calendarOf(ics)
  const todo = read?.todos.find((t) => text(t, 'UID') === uid)
  if (!read || !todo) throw new Error(t('That task is no longer in its list.'))
  apply(todo, patch, now)
  return written(read.calendar)
}
