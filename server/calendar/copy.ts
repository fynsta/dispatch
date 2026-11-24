import { join } from 'node:path'
import { calendarChoices, saveCalendarChoices } from './choices.ts'
import { findAccount } from '../accounts/accounts.ts'
import { isAnswer, ownAddresses } from './answers.ts'
import { FROM_GMAIL, GUESTS_MODIFY, isMine, NO_ALARM } from './events.ts'
import { mayChange } from './drafted.ts'
import { addressOf, alarmsIn, calendarOf, first, statusOf, text, time } from './ical.ts'
import { msOf } from '../text/dates.ts'
import type { Component } from '../text/contentlines.ts'
import { dataDir } from '../platform.ts'
import { standIns } from '../queue.ts'
import { lazyStore, openStore } from '../store.ts'
import { applyChanges, fetched, type Changes, type Kind } from '../syncing.ts'
import { expand } from './recur.ts'
import { AHEAD, BEHIND, MONTH } from './span.ts'
import { BIRTHDAYS } from './birthdays.ts'
import { kindOf, SUBSCRIPTION, writerOf } from './sources.ts'
import type { CalendarInfo, Occurrence, Rsvp } from '../api/calendar.js'

const VERSION = 18
const SCHEMA = `
  CREATE TABLE calendars (
    id TEXT PRIMARY KEY,
    -- 'subscription', or the ID of the account whose calendar it is.
    source TEXT NOT NULL,
    remote TEXT NOT NULL, name TEXT NOT NULL, color TEXT, writable INTEGER NOT NULL DEFAULT 0, main INTEGER NOT NULL DEFAULT 0,
    cursor TEXT, checked TEXT, failures INTEGER NOT NULL DEFAULT 0, error TEXT,
    -- A subscription its site said is gone (410), fetched only by hand, or not to be fetched before then, as its site asks by Retry-After.
    gone INTEGER NOT NULL DEFAULT 0, due TEXT
  );
  CREATE TABLE resources (calendar TEXT NOT NULL, href TEXT NOT NULL, etag TEXT, ics TEXT NOT NULL, PRIMARY KEY (calendar, href));
  CREATE TABLE occurrences (
    calendar TEXT NOT NULL, href TEXT NOT NULL, uid TEXT NOT NULL,
    -- The occurrence as a RECURRENCE-ID names it: when the event's rule has it start.
    key TEXT NOT NULL,
    start TEXT NOT NULL, end TEXT NOT NULL, all_day INTEGER NOT NULL, start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL,
    summary TEXT NOT NULL, location TEXT NOT NULL, status TEXT NOT NULL,
    -- Whether it takes up the time (not TRANSPARENT, nor cancelled), and how the calendar's owner answered it, if invited.
    busy INTEGER NOT NULL, answer TEXT, repeats INTEGER NOT NULL,
    -- How long before it starts to remind of it, in ms, each time, as JSON, '[]' for never; null for Dispatch's own. The
    -- longest of them, to look for those due by. Whether it is the calendar owner's own, which they organize or nobody
    -- does, rather than an invitation, which only its organizer changes.
    alarms TEXT, lead INTEGER, mine INTEGER NOT NULL DEFAULT 1,
    -- Whether the user may change its time (drafted.ts mayChange).
    reschedulable INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY (calendar, href, uid, key)
  );
  CREATE INDEX occurrences_by_time ON occurrences (start_ms, end_ms);
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  -- Which message booked an event, by the event's UID, the booking's kind (flights, hotels, …) and what the message
  -- says of it, as JSON, once found (see links.ts).
  CREATE TABLE booked (uid TEXT PRIMARY KEY, account TEXT NOT NULL, message_id TEXT NOT NULL, kind TEXT NOT NULL, booking TEXT NOT NULL);
`
const WAITING =
  'CREATE TABLE IF NOT EXISTS waiting (seq INTEGER PRIMARY KEY AUTOINCREMENT, calendar TEXT NOT NULL, action TEXT NOT NULL)'

export type CalendarRow = { id: string; source: string; remote: string; name: string; color: string | null; writable: number; main: number; cursor: string | null; checked: string | null; failures: number; error: string | null; gone: number; due: string | null }

export type ResourceRow = { calendar: string; href: string; etag: string | null; ics: string }

export type OccurrenceRow = { calendar: string; href: string; uid: string; key: string; start: string; end: string; all_day: number; start_ms: number; end_ms: number; summary: string; location: string; status: string; busy: number; answer: string | null; repeats: number; alarms: string | null; lead: number | null; mine: number; reschedulable: number }

export type BookedRow = { uid: string; account: string; message_id: string; kind: string; booking: string }

export type WaitingRow = { seq: number; calendar: string; action: string }
export type Window = { from: number; to: number }

export const CALENDARS: Kind = { area: 'calendars', table: 'calendars', one: 'calendar', many: 'calendars' }

export const { open, close, data, inTransaction } = lazyStore((dir: string = join(dataDir(), 'cache')) =>
  openStore(join(dir, 'calendars.db'), {
    version: VERSION,
    schema: `${SCHEMA}${WAITING};`,
    migrations: { 9: WAITING },
    rebuildable: true,
    keep: ['waiting'],
  }),
)

export const UNFOLDED = "replace(replace(ics, char(13, 10, 32), ''), char(13, 10, 9), '')"

export function list(): CalendarInfo[] {
  const { names, colors, hidden, subscriptions } = calendarChoices()
  const urls = Object.fromEntries(subscriptions.map((s) => [s.id, s.url]))
  const rows = (data().prepare('SELECT id, source, name, color, writable, main, error, checked FROM calendars').all() as Pick<CalendarRow, 'id' | 'source' | 'name' | 'color' | 'writable' | 'main' | 'error' | 'checked'>[])
  return rows
    .map((c) => ({
      id: c.id,
      source: c.source,
      name: names[c.id] || c.name,
      color: colors[c.id] ?? c.color ?? null,
      writable: Boolean(c.writable) && c.source !== SUBSCRIPTION && Boolean(writerOf(kindOf(c.source))),
      main: Boolean(c.main),
      reminders: writerOf(kindOf(c.source))?.REMINDERS,
      hidden: hidden.includes(c.id),
      error: c.error,
      checked: c.checked,
      ...(c.source === SUBSCRIPTION && { url: urls[c.id] }),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}

export const calendarRow = (id: string) =>
  (data().prepare('SELECT * FROM calendars WHERE id = ?').get(id) as CalendarRow | undefined)

export const fetchWhole = (id: string) => data().prepare('UPDATE calendars SET cursor = NULL WHERE id = ?').run(id)

export function kept(now = Date.now()): Window {
  const saved = (data().prepare("SELECT value FROM meta WHERE key = 'window'").get() as { value: string } | undefined)
  const span = saved && JSON.parse(saved.value)
  if (span && now - BEHIND - span.from < MONTH && now - BEHIND >= span.from) return span
  const fresh = { from: now - BEHIND, to: now + AHEAD }
  inTransaction((db) => {
    db.prepare(
      "INSERT INTO meta (key, value) VALUES ('window', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    ).run(JSON.stringify(fresh))
    db.exec('DELETE FROM occurrences')
    for (const resource of allResources()) store(resource, fresh)
  })
  return fresh
}

export const allResources = () => data().prepare('SELECT calendar, href, ics FROM resources').all() as Pick<ResourceRow, 'calendar' | 'href' | 'ics'>[]

export const resourceOf = (calendar: string, href: string) => data().prepare('SELECT * FROM resources WHERE calendar = ? AND href = ?').get(calendar, href) as ResourceRow | undefined

export const ownersOf =(source: string | undefined) => ownAddresses(findAccount(source))
const owners: Map<string | undefined, Set<string>> = new Map()

export const forgetOwners = (source?: string | undefined) => (source === undefined ? owners.clear() : owners.delete(source))

function store({ calendar, href, ics }: Pick<ResourceRow, 'calendar' | 'href' | 'ics'>, span: Window) {
  const insert = data().prepare(
    `INSERT OR REPLACE INTO occurrences (calendar, href, uid, key, start, end, all_day, start_ms, end_ms, summary, location, status, busy, answer, repeats, alarms, lead, mine, reschedulable)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const source = (data().prepare('SELECT source FROM calendars WHERE id = ?').get(calendar) as Pick<CalendarRow, 'source'> | undefined)?.source
  if (!owners.has(source)) owners.set(source, ownersOf(source))
  for (const o of occurrencesIn(ics, span.from, span.to, owners.get(source), source === SUBSCRIPTION)) {
    insert.run(
      calendar,
      href,
      o.uid,
      o.key,
      o.start,
      o.end,
      o.allDay ? 1 : 0,
      o.startMs,
      o.endMs,
      o.summary,
      o.location,
      o.status,
      o.busy ? 1 : 0,
      o.answer,
      o.repeats ? 1 : 0,
      o.alarms && JSON.stringify(o.alarms),
      o.alarms?.length ? Math.max(...o.alarms) : null,
      o.mine ? 1 : 0,
      o.reschedulable ? 1 : 0,
    )
  }
}

export function occurrencesIn(ics: string, from: number, to: number, ownAddresses: Set<string> = new Set(), subscribed = false) {
  const read = calendarOf(ics)
  if (!read) return []
  return expand(read.events, read.zones, from, to).map((o) => {
    const status = text(o.event, 'STATUS').toUpperCase()
    const transparent = text(o.event, 'TRANSP').toUpperCase() === 'TRANSPARENT'
    const answer = ownAnswer(o.event, ownAddresses)
    const mine = isMine(o.event, ownAddresses)
    return {
      uid: o.uid,
      key: o.key,
      start: o.start,
      end: o.end,
      allDay: o.allDay,
      startMs: msOf(o.start),
      endMs: msOf(o.end),
      summary: text(o.event, 'SUMMARY'),
      location: text(o.event, 'LOCATION'),
      status: status.toLowerCase() || 'confirmed',
      busy: !transparent && status !== 'CANCELLED' && answer !== 'declined',
      answer,
      repeats: Boolean(first(o.event, 'RRULE') || first(o.event, 'RECURRENCE-ID')),
      alarms: alarmsOf(o.event, { zones: read.zones, subscribed }),
      mine,
      reschedulable: mayChange({ mine, fromGmail: Boolean(first(o.event, FROM_GMAIL)), guestsCanModify: Boolean(first(o.event, GUESTS_MODIFY)) }, 'start'),
    }
  })
}

export const sourcesById = (): Record<string, string> =>
  Object.fromEntries((data().prepare('SELECT id, source FROM calendars').all() as Pick<CalendarRow, 'id' | 'source'>[]).map((c) => [c.id, c.source]))

export const occurrencesOfResource = ({ calendar, href, ics }: Pick<ResourceRow, 'calendar' | 'href' | 'ics'>, from: number, to: number, sources: Record<string, string>) =>
  occurrencesIn(ics, from, to, ownersOf(sources[calendar]), sources[calendar] === SUBSCRIPTION).map((o) => ({ ...o, calendar, href }))


export function ownAnswer(event: Component, ownAddresses: Set<string>): Rsvp | 'needs-action' | null {
  const own = event.lines.find((l) => l.name === 'ATTENDEE' && ownAddresses.has(addressOf(l)))
  if (!own) return null
  const status = statusOf(own)
  return isAnswer(status) ? status : 'needs-action'
}

export function alarmsOf(event: Component, { zones = [], subscribed = false }: { zones?: Component[]; subscribed?: boolean } = {}): number[] | null {
  if (text(event, NO_ALARM).toUpperCase() === 'TRUE') return []
  const start = time(first(event, 'DTSTART'), zones)?.at
  const leads = alarmsIn(event, zones).flatMap((alarm) => ('at' in alarm ? (start ? [msOf(start) - msOf(alarm.at)] : []) : alarm.fromEnd ? [] : [-alarm.offset]))
  const alarms = [...new Set(leads)]
  return alarms.length ? alarms.sort((a, b) => b - a) : subscribed ? [] : null
}

export const ownReminders = (calendar: string, uid: string) => calendarChoices().reminders?.[calendar]?.[uid] ?? []

export function remindersOf(calendar: string, uid: string, alarms: number[] | null) {
  const ours = ownReminders(calendar, uid).map((minutes) => minutes * 60_000)
  return alarms || ours.length ? [...(alarms ?? []), ...ours] : null
}

export function keepReminders(calendar: string, uid: string, minutes: number[]) {
  const all = calendarChoices().reminders ?? {}
  const kept = { ...all[calendar] }
  if (minutes.length) kept[uid] = minutes
  else delete kept[uid]
  saveCalendarChoices({ reminders: { ...all, [calendar]: kept } })
}

export type OccurrenceKey = Pick<OccurrenceRow, 'calendar' | 'href' | 'uid' | 'key'>

export const idOf = (o: OccurrenceKey) => Buffer.from(JSON.stringify([o.calendar, o.href, o.uid, o.key])).toString('base64url')
export function fromId(id: unknown): OccurrenceKey | null {
  try {
    const [calendar, href, uid, key] = JSON.parse(Buffer.from(String(id), 'base64url').toString())
    return { calendar, href, uid, key }
  } catch {
    return null
  }
}

const ids = standIns()
export const current = ids.current
export const rename = ids.renamed

export const shape = (o: OccurrenceKey & Pick<OccurrenceRow, 'start' | 'end' | 'summary' | 'location' | 'status'> & { all_day?: number; allDay?: boolean; busy: number | boolean; answer?: string | null; repeats: number | boolean; mine?: number | boolean; reschedulable?: number | boolean }): Occurrence => ({
  id: idOf(o),
  calendar: o.calendar,
  uid: o.uid,
  start: o.start,
  end: o.end,
  allDay: Boolean(o.all_day ?? o.allDay),
  summary: o.summary,
  location: o.location,
  status: o.status,
  busy: Boolean(o.busy),
  answer: o.answer ?? null,
  repeats: Boolean(o.repeats),
  mine: Boolean(o.mine ?? true),
  reschedulable: Boolean(o.reschedulable ?? true),
  ...(o.calendar.startsWith(`${BIRTHDAYS}:`) && { kind: 'birthday' as const }),
})

function unkeep(calendarId: string, href: string) {
  data().prepare('DELETE FROM resources WHERE calendar = ? AND href = ?').run(calendarId, href)
  data().prepare('DELETE FROM occurrences WHERE calendar = ? AND href = ?').run(calendarId, href)
}

export type Resource = { href: string; etag?: string | null; ics: string }

function keep(calendarId: string, { href, etag, ics }: Resource, span: Window) {
  data().prepare(
    'INSERT INTO resources (calendar, href, etag, ics) VALUES (?, ?, ?, ?) ON CONFLICT (calendar, href) DO UPDATE SET ics = excluded.ics' +
      (etag === undefined ? '' : ', etag = excluded.etag'),
  ).run(calendarId, href, etag ?? null, ics)
  data().prepare('DELETE FROM occurrences WHERE calendar = ? AND href = ?').run(calendarId, href)
  store({ calendar: calendarId, href, ics }, span)
}

export function putInCopy(calendarId: string, { set = [], dropped = [] }: { set?: Resource[]; dropped?: string[] }) {
  const span = kept()
  inTransaction(() => {
    for (const href of dropped) unkeep(calendarId, href)
    for (const resource of set) keep(calendarId, { href: resource.href, ics: resource.ics }, span)
  })
}

export function apply(calendar: { id: string }, { cursor, name, color, ...changes }: { cursor?: string | null; name?: string | null; color?: string | null } & Changes<Resource>, dropped: (href: string) => boolean = () => false) {
  const span = kept()
  return inTransaction((db) => {
    const changed = applyChanges(changes, {
      had: (db.prepare('SELECT href FROM resources WHERE calendar = ?').all(calendar.id) as Pick<ResourceRow, 'href'>[]).map((r) => r.href),
      keys: (resource) => [resource.href],
      drop: (href) => unkeep(calendar.id, href),
      keep: (resource) => keep(calendar.id, { ...resource, etag: resource.etag ?? null }, span),
      dropped,
    })
    fetched(db, CALENDARS, calendar.id, { set: { cursor: cursor ?? null, gone: 0, due: null }, orKept: { name: name || null, color: color ?? null } })
    return changed
  })
}
