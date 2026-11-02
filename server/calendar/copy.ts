import { join } from 'node:path'
import { calendarChoices, saveCalendarChoices } from './choices.ts'
import { listAccounts } from '../accounts/accounts.ts'
import { addressesOf } from '../accounts/identities.ts'
import { NO_ALARM } from './events.ts'
import { calendarOf, DAY, duration, first, text } from './ical.ts'
import { dataDir } from '../platform.ts'
import { standIns } from '../queue.ts'
import { openStore } from '../store.ts'
import { expand } from './recur.ts'
import { BIRTHDAYS } from './birthdays.ts'
import { SUBSCRIPTION } from './sources.ts'

/*
 * Local copy of the calendars' events in cache/calendars.db. Like the mail copy it can be rebuilt from the servers, so a
 * new schema version starts it over. Which calendars the user follows and their names, colors and hidden state live
 * separately in calendars.json (see choices.ts).
 *
 * Each calendar stores its events as the server gives them, one iCalendar text per resource (a CalDAV file, or a
 * subscription's whole calendar), plus the occurrences they produce from six months back to eighteen months ahead,
 * which the views read. Occurrences further out are computed from the resources on demand.
 */

// Version history. 5: fetch every calendar again, for meetings cancelled in Outlook that Microsoft calendars used to
// drop. 6: reminders of subscription events, kept only when the feed gives them. 7: times in Outlook zones defined
// without daylight saving. 8: every reminder of an event, not just the first. 9: only adds `waiting`, which a version-8
// file may already have. 10: Gmail-made events, without the placeholder note Google gives instead of their content.
// 11: adds `booked`. 12: drops Google's own birthday events, which the Birthdays calendar covers. 13: adds a stay's
// times to `booked`.
const VERSION = 14
const SCHEMA = `
  CREATE TABLE calendars (
    id TEXT PRIMARY KEY,
    -- 'subscription', or the ID of the account whose calendar it is.
    source TEXT NOT NULL,
    remote TEXT NOT NULL, name TEXT NOT NULL, color TEXT, writable INTEGER NOT NULL DEFAULT 0,
    cursor TEXT, checked TEXT, failures INTEGER NOT NULL DEFAULT 0, error TEXT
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
    PRIMARY KEY (calendar, href, uid, key)
  );
  CREATE INDEX occurrences_by_time ON occurrences (start_ms, end_ms);
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  -- Which message booked an event, by the event's UID, the booking's kind (flights, hotels, …), once found (see links.ts);
  -- for a stay, when one may check in and must check out, as JSON, where the mail gives the times.
  CREATE TABLE booked (uid TEXT PRIMARY KEY, account TEXT NOT NULL, message_id TEXT NOT NULL, kind TEXT NOT NULL, times TEXT);
`
// Actions queued for a calendar's server (see writing.ts). They are the user's changes, so they survive a rebuild of the copy.
const WAITING =
  'CREATE TABLE IF NOT EXISTS waiting (seq INTEGER PRIMARY KEY AUTOINCREMENT, calendar TEXT NOT NULL, action TEXT NOT NULL)'

export type CalendarRow = { id: string; source: string; remote: string; name: string; color: string | null; writable: number; cursor: string | null; checked: string | null; failures: number; error: string | null }

export type ResourceRow = { calendar: string; href: string; etag: string | null; ics: string }

export type OccurrenceRow = { calendar: string; href: string; uid: string; key: string; start: string; end: string; all_day: number; start_ms: number; end_ms: number; summary: string; location: string; status: string; busy: number; answer: string | null; repeats: number; alarms: string | null; lead: number | null; mine: number }

export type BookedRow = { uid: string; account: string; message_id: string; kind: string; times: string | null }

export type WaitingRow = { seq: number; calendar: string; action: string }
export type Window = { from: number; to: number }
export type DatabaseSync = import('node:sqlite').DatabaseSync
export type CalendarInfo = import('../api/calendar.js').CalendarInfo
export type Occurrence = import('../api/calendar.js').Occurrence
export type Component = import('./ical.ts').Component

export const MONTH = 30 * DAY
// Occurrences are stored from BEHIND ago to AHEAD from now, and recomputed once a month.
const BEHIND = 6 * MONTH
const AHEAD = 18 * MONTH

let db: DatabaseSync | null = null

/** Opens calendars.db in `dir` (default: the cache folder); a file of another version is rebuilt, keeping only `waiting`. */
export function open(dir = join(dataDir(), 'cache')): DatabaseSync {
  if (db) return db
  db = openStore(join(dir, 'calendars.db'), {
    version: VERSION,
    schema: `${SCHEMA}${WAITING};`,
    migrations: { 9: WAITING },
    rebuildable: true,
    keep: ['waiting'],
  })
  return (db as DatabaseSync)
}

export function close() {
  db?.close()
  db = null
}

export const data = () => db ?? open()

/** A resource's `ics` in SQL as one line per property, to find what a line longer than 75 bytes says. */
export const UNFOLDED = "replace(replace(ics, char(13, 10, 32), ''), char(13, 10, 9), '')"

/** Runs `work(db)` in one transaction, rolled back if it throws. */
export function inTransaction<T>(work: (db: DatabaseSync) => T) {
  const db = data()
  db.exec('BEGIN')
  try {
    const result = work(db)
    db.exec('COMMIT')
    return result
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

// --- The calendars

/**
 * The calendars sorted by name as { id, source, name, color, writable, hidden, error, checked, url }. `color` is a CSS
 * color set in Dispatch or by the server, else null; `url` is only for subscriptions.
 */
export function list(): CalendarInfo[] {
  const { names, colors, hidden, subscriptions } = calendarChoices()
  const urls = Object.fromEntries(subscriptions.map((s) => [s.id, s.url]))
  const rows = (data().prepare('SELECT id, source, name, color, writable, error, checked FROM calendars').all() as Pick<CalendarRow, 'id' | 'source' | 'name' | 'color' | 'writable' | 'error' | 'checked'>[])
  return rows
    .map((c) => ({
      id: c.id,
      source: c.source,
      name: names[c.id] || c.name,
      color: colors[c.id] ?? c.color ?? null,
      writable: Boolean(c.writable),
      hidden: hidden.includes(c.id),
      error: c.error,
      checked: c.checked,
      ...(c.source === SUBSCRIPTION && { url: urls[c.id] }),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}

export const calendarRow = (id: string) =>
  (data().prepare('SELECT * FROM calendars WHERE id = ?').get(id) as CalendarRow | undefined)

/** Forces a full fetch of the calendar next time, since the copy was changed ahead of the server and a delta from the cursor would miss that. */
export const fetchWhole = (id: string) => data().prepare('UPDATE calendars SET cursor = NULL WHERE id = ?').run(id)

// --- Occurrences

/** The span { from, to } (ms) that occurrences are stored for; moved forward and recomputed once a month has passed. */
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
    const resources = (db.prepare('SELECT calendar, href, ics FROM resources').all() as Pick<ResourceRow, 'calendar' | 'href' | 'ics'>[])
    for (const resource of resources) store(resource, fresh)
  })
  return fresh
}

/** The addresses whose RSVPs count in a calendar: the account's own and its send-as addresses. */
export const ownersOf = (source: string | undefined) => {
  const account = listAccounts().find((a: import('../accounts/accounts.ts').Account) => a.id === source)
  return new Set(account ? addressesOf(account) : [])
}
const owners: Map<string | undefined, Set<string>> = new Map()

/** Clears the cached owner addresses of one source, or of all, because an address may have been added. */
export const forgetOwners = (source?: string | undefined) => (source === undefined ? owners.clear() : owners.delete(source))

/** Computes a resource's occurrences within `span` and stores them. */
function store({ calendar, href, ics }: Pick<ResourceRow, 'calendar' | 'href' | 'ics'>, span: Window) {
  const insert = data().prepare(
    `INSERT OR REPLACE INTO occurrences (calendar, href, uid, key, start, end, all_day, start_ms, end_ms, summary, location, status, busy, answer, repeats, alarms, lead, mine)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
    )
  }
}

/**
 * The occurrences of an iCalendar text between `from` and `to` (ms) with what the views show of each; pass `subscribed`
 * for a subscription's text. `ownAddresses` are the calendar owner's addresses, used to find their RSVP.
 */
export function occurrencesIn(ics: string, from: number, to: number, ownAddresses: Set<string> = new Set(), subscribed = false) {
  const read = calendarOf(ics)
  if (!read) return []
  return expand(read.events, read.zones, from, to).map((o) => {
    const status = text(o.event, 'STATUS').toUpperCase()
    const transparent = text(o.event, 'TRANSP').toUpperCase() === 'TRANSPARENT'
    const ownAttendee = o.event.lines.find(
      (l) => l.name === 'ATTENDEE' && ownAddresses.has(l.value.replace(/^mailto:/i, '').toLowerCase()),
    )
    const answer = ownAttendee ? (ownAttendee.params.PARTSTAT ?? 'NEEDS-ACTION').toLowerCase() : null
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
      alarms: alarmsOf(o.event, subscribed),
      mine: isMine(o.event, ownAddresses),
    }
  })
}

/** Whether the calendar owner owns the event (organizes it, or it has no organizer) rather than being invited. */
export const isMine = (event: Component, ownAddresses: Set<string>) => {
  const organizer = first(event, 'ORGANIZER')
  return !organizer || ownAddresses.has(organizer.value.replace(/^mailto:/i, '').toLowerCase())
}

/**
 * Reminder lead times in ms before the start, one per display or audio VALARM, longest first (negative for an alarm
 * after the start, such as an all-day event's on the day). Returns [] when the event is marked no-alarm, or when a
 * subscription's event has no alarms (a holiday or timetable feed would remind of every entry); null when an ordinary
 * event has none, so Dispatch's own default applies (see calendars.ts `due`).
 */
export function alarmsOf(event: Component, subscribed = false): number[] | null {
  if (text(event, NO_ALARM).toUpperCase() === 'TRUE') return []
  const alarms: number[] = []
  for (const valarm of event.children.filter((c) => c.name === 'VALARM')) {
    if (!['DISPLAY', 'AUDIO'].includes(text(valarm, 'ACTION').toUpperCase())) continue
    const trigger = first(valarm, 'TRIGGER')
    if (!trigger || trigger.params.VALUE === 'DATE-TIME' || trigger.params.RELATED === 'END') continue
    const before = duration(trigger.value)
    if (before != null && !alarms.includes(-before)) alarms.push(-before)
  }
  return alarms.length ? alarms.sort((a, b) => b - a) : subscribed ? [] : null
}

/**
 * Splits reminders (minutes before the start) into those the provider stores (`theirs`: Google up to five before the
 * start, Microsoft the nearest one, CalDAV all) and the rest, which Dispatch keeps itself (`ours`, stored as `reminders`
 * in calendars.json by calendar and UID) and fires (calendars.ts `due`).
 */
export function keptBy(kind: string | null | undefined, reminders: number[]) {
  const before = reminders.filter((m) => m >= 0).sort((a, b) => a - b)
  const theirs = kind === 'google' ? before.slice(0, 5) : kind === 'microsoft' ? before.slice(0, 1) : reminders
  return { theirs, ours: reminders.filter((m) => !theirs.includes(m)) }
}

/** The reminders (minutes) Dispatch keeps itself for an event: the `ours` part of `keptBy`. */
export const ownReminders = (calendar: string, uid: string) => calendarChoices().reminders?.[calendar]?.[uid] ?? []

export function keepReminders(calendar: string, uid: string, minutes: number[]) {
  const all = calendarChoices().reminders ?? {}
  const kept = { ...all[calendar] }
  if (minutes.length) kept[uid] = minutes
  else delete kept[uid]
  saveCalendarChoices({ reminders: { ...all, [calendar]: kept } })
}

/** An occurrence's start or end in ms: an ISO instant, or local midnight for a date-only value. */
export const msOf = (at: string) => (at.length === 10 ? new Date(`${at}T00:00:00`).getTime() : Date.parse(at))

export type OccurrenceKey = Pick<OccurrenceRow, 'calendar' | 'href' | 'uid' | 'key'>

/** Encodes an occurrence's key as the ID the UI uses; `fromId` decodes it. */
export const idOf = (o: OccurrenceKey) => Buffer.from(JSON.stringify([o.calendar, o.href, o.uid, o.key])).toString('base64url')
export function fromId(id: unknown): OccurrenceKey | null {
  try {
    const [calendar, href, uid, key] = JSON.parse(Buffer.from(String(id), 'base64url').toString())
    return { calendar, href, uid, key }
  } catch {
    return null
  }
}

// Maps the occurrence IDs of stand-ins to those of the events made in their place (see writing.ts).
const ids = standIns()
/** The occurrence's current ID: the made event's when the ID belonged to a stand-in that has been replaced. */
export const current = ids.current
/** Records that a stand-in's occurrence ID now means the made event's occurrence. */
export const rename = ids.renamed

/** An occurrence as the views show it, from a stored row or one computed from a resource. */
export const shape = (o: OccurrenceKey & Pick<OccurrenceRow, 'start' | 'end' | 'summary' | 'location' | 'status'> & { all_day?: number; allDay?: boolean; busy: number | boolean; answer?: string | null; repeats: number | boolean; mine?: number | boolean }): Occurrence => ({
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
  ...(o.calendar.startsWith(`${BIRTHDAYS}:`) && { kind: 'birthday' as const }),
})

// --- Changing the copy

function unkeep(calendarId: string, href: string) {
  data().prepare('DELETE FROM resources WHERE calendar = ? AND href = ?').run(calendarId, href)
  data().prepare('DELETE FROM occurrences WHERE calendar = ? AND href = ?').run(calendarId, href)
}

export type Resource = { href: string; etag?: string | null; ics: string }

/** Stores a resource in the copy and recomputes its occurrences; an undefined `etag` keeps the stored one. */
function keep(calendarId: string, { href, etag, ics }: Resource, span: Window) {
  data().prepare(
    'INSERT INTO resources (calendar, href, etag, ics) VALUES (?, ?, ?, ?) ON CONFLICT (calendar, href) DO UPDATE SET ics = excluded.ics' +
      (etag === undefined ? '' : ', etag = excluded.etag'),
  ).run(calendarId, href, etag ?? null, ics)
  data().prepare('DELETE FROM occurrences WHERE calendar = ? AND href = ?').run(calendarId, href)
  store({ calendar: calendarId, href, ics }, span)
}

/**
 * Updates the copy to what a write is expected to leave at the server (see writing.ts): resources to `set`
 * ({ href, ics }) and hrefs to drop.
 */
export function putInCopy(calendarId: string, { set = [], dropped = [] }: { set?: Resource[]; dropped?: string[] }) {
  const span = kept()
  inTransaction(() => {
    for (const href of dropped) unkeep(calendarId, href)
    for (const resource of set) keep(calendarId, { href: resource.href, ics: resource.ics }, span)
  })
}

/**
 * Applies a source's changes to a calendar: stores its resources and their occurrences and saves the cursor for the next
 * sync. Resources whose href satisfies `dropped` (writing.ts stand-ins) are removed too.
 */
export function apply(calendar: { id: string }, { cursor, name, color, all, changed = [], removed = [] }: { cursor?: string | null; name?: string | null; color?: string | null; all?: Resource[]; changed?: Resource[]; removed?: string[] }, dropped: (href: string) => boolean = () => false) {
  const span = kept()
  inTransaction((db) => {
    const hrefs = new Set(all?.map((r) => r.href))
    const existing = (db.prepare('SELECT href FROM resources WHERE calendar = ?').all(calendar.id) as Pick<ResourceRow, 'href'>[])
    for (const { href } of existing)
      if ((all && !hrefs.has(href)) || dropped(href)) removed.push(href)
    for (const href of removed) unkeep(calendar.id, href)
    for (const resource of [...(all ?? []), ...changed])
      keep(calendar.id, { ...resource, etag: resource.etag ?? null }, span)
    db.prepare(
      'UPDATE calendars SET cursor = ?, name = coalesce(?, name), color = coalesce(?, color), checked = ?, failures = 0, error = NULL WHERE id = ?',
    ).run(cursor ?? null, name || null, color ?? null, new Date().toISOString(), calendar.id)
  })
  return Boolean(all || changed.length || removed.length)
}
