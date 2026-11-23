import { join } from 'node:path'
import { calendarChoices, saveCalendarChoices } from './choices.ts'
import { findAccount } from '../accounts/accounts.ts'
import { addressesOf } from '../mail/identities.ts'
import { FROM_GMAIL, GUESTS_MODIFY, isMine, NO_ALARM } from './events.ts'
import { mayChange } from './drafted.ts'
import { addressOf, alarmsIn, calendarOf, first, text, time } from './ical.ts'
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
import type { DatabaseSync } from 'node:sqlite'
import type { CalendarInfo, Occurrence } from '../api/calendar.js'

/*
 * Local copy of the calendars' events in cache/calendars.db. Like the mail copy it can be rebuilt from the servers, so a
 * new schema version starts it over. Which calendars the user follows and their names, colors and hidden state live
 * separately in calendars.json (see choices.ts).
 *
 * Each calendar stores its events as the server gives them, one iCalendar text per resource (a CalDAV file, or a
 * subscription's whole calendar), plus the occurrences they produce within the span of span.ts, recomputed once a month,
 * which the views read. Occurrences further out are computed from the resources on demand.
 */

// Version history. 5: fetch every calendar again, for meetings cancelled in Outlook that Microsoft calendars used to
// drop. 6: reminders of subscription events, kept only when the feed gives them. 7: times in Outlook zones defined
// without daylight saving. 8: every reminder of an event, not just the first. 9: only adds `waiting`, which a version-8
// file may already have. 10: Gmail-made events, without the placeholder note Google gives instead of their content.
// 11: adds `booked`. 12: drops Google's own birthday events, which the Birthdays calendar covers. 13: adds a stay's
// times to `booked`. 15: a subscription's `gone` and `due`. 16: the whole booking in `booked`, in place of a stay's times.
// 17: a calendar's `main`. 18: an occurrence's `reschedulable`.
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
// Actions queued for a calendar's server (see writing.ts). They are the user's changes, so they survive a rebuild of the copy.
const WAITING =
  'CREATE TABLE IF NOT EXISTS waiting (seq INTEGER PRIMARY KEY AUTOINCREMENT, calendar TEXT NOT NULL, action TEXT NOT NULL)'

export type CalendarRow = { id: string; source: string; remote: string; name: string; color: string | null; writable: number; main: number; cursor: string | null; checked: string | null; failures: number; error: string | null; gone: number; due: string | null }

export type ResourceRow = { calendar: string; href: string; etag: string | null; ics: string }

export type OccurrenceRow = { calendar: string; href: string; uid: string; key: string; start: string; end: string; all_day: number; start_ms: number; end_ms: number; summary: string; location: string; status: string; busy: number; answer: string | null; repeats: number; alarms: string | null; lead: number | null; mine: number; reschedulable: number }

export type BookedRow = { uid: string; account: string; message_id: string; kind: string; booking: string }

export type WaitingRow = { seq: number; calendar: string; action: string }
export type Window = { from: number; to: number }

export const CALENDARS: Kind = { area: 'calendars', table: 'calendars', one: 'calendar', many: 'calendars' }

/** Opens calendars.db in `dir` (default: the cache folder); a file of another version is rebuilt, keeping only `waiting`. */
export const { open, close, data, inTransaction } = lazyStore((dir: string = join(dataDir(), 'cache')) =>
  openStore(join(dir, 'calendars.db'), {
    version: VERSION,
    schema: `${SCHEMA}${WAITING};`,
    migrations: { 9: WAITING },
    rebuildable: true,
    keep: ['waiting'],
  }),
)

/** A resource's `ics` in SQL as one line per property, to find what a line longer than 75 bytes says. */
export const UNFOLDED = "replace(replace(ics, char(13, 10, 32), ''), char(13, 10, 9), '')"

// --- The calendars

/**
 * The calendars sorted by name as { id, source, name, color, writable, reminders, hidden, error, checked, url }. `color`
 * is a CSS color set in Dispatch or by the server, else null; `writable` whether Dispatch can change its events; `reminders` is how many its provider keeps; `url` is only
 * for subscriptions.
 */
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
  const account = findAccount(source)
  return new Set(account ? addressesOf(account) : [])
}
const owners: Map<string | undefined, Set<string>> = new Map()

/** Clears the cached owner addresses of one source, or of all, because an address may have been added. */
export const forgetOwners = (source?: string | undefined) => (source === undefined ? owners.clear() : owners.delete(source))

/** Computes a resource's occurrences within `span` and stores them. */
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

/** Each calendar's source, by its ID: the account's ID, 'subscription' or 'birthdays'. */
export const sourcesById = (): Record<string, string> =>
  Object.fromEntries((data().prepare('SELECT id, source FROM calendars').all() as Pick<CalendarRow, 'id' | 'source'>[]).map((c) => [c.id, c.source]))

/** A stored resource's occurrences between `from` and `to` (ms), worked out from its text; `sources` is `sourcesById()`. */
export const occurrencesOfResource = ({ calendar, href, ics }: Pick<ResourceRow, 'calendar' | 'href' | 'ics'>, from: number, to: number, sources: Record<string, string>) =>
  occurrencesIn(ics, from, to, ownersOf(sources[calendar]), sources[calendar] === SUBSCRIPTION).map((o) => ({ ...o, calendar, href }))


/** How the calendar owner answered the event ('accepted', 'needs-action', …); null when they aren't invited. */
export function ownAnswer(event: Component, ownAddresses: Set<string>) {
  const own = event.lines.find((l) => l.name === 'ATTENDEE' && ownAddresses.has(addressOf(l)))
  return own ? (own.params.PARTSTAT ?? 'NEEDS-ACTION').toLowerCase() : null
}

/**
 * Reminder lead times in ms before the start, one per display or audio VALARM (alarmsIn) but those counted from the end,
 * longest first (negative for an alarm after the start, such as an all-day event's on the day); one that names its
 * time comes as long before the event's own start. Returns [] when the event is marked no-alarm, or when a
 * subscription's event has no alarms (a holiday or timetable feed would remind of every entry); null when an ordinary
 * event has none, so Dispatch's own default applies (see calendars.ts `due`).
 */
export function alarmsOf(event: Component, { zones = [], subscribed = false }: { zones?: Component[]; subscribed?: boolean } = {}): number[] | null {
  if (text(event, NO_ALARM).toUpperCase() === 'TRUE') return []
  const start = time(first(event, 'DTSTART'), zones)?.at
  const leads = alarmsIn(event, zones).flatMap((alarm) => ('at' in alarm ? (start ? [msOf(start) - msOf(alarm.at)] : []) : alarm.fromEnd ? [] : [-alarm.offset]))
  const alarms = [...new Set(leads)]
  return alarms.length ? alarms.sort((a, b) => b - a) : subscribed ? [] : null
}

/** The reminders (minutes) Dispatch keeps itself for an event, stored in calendars.json: the `ours` part of reminders.ts's `keptBy`. */
export const ownReminders = (calendar: string, uid: string) => calendarChoices().reminders?.[calendar]?.[uid] ?? []

/** An event's reminders in ms before its start: its `alarms` (see alarmsOf) and those Dispatch keeps; null when it has neither. */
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
