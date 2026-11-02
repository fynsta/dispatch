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
 * The copy of the calendars' events, in cache/calendars.db. Like the copy of mail, this comes back from where it came
 * from, so a new version of it starts again; which calendars the user follows, and how they name, color and hide them, is
 * kept apart in calendars.json (see accounts.ts).
 *
 * Each calendar keeps its events as the server gives them, one iCalendar text per resource (a CalDAV server's file, or a
 * subscription's whole calendar), and the occurrences those make from half a year back to a year and a half ahead, which
 * the views read. Further away, occurrences are worked out from the resources when asked for.
 */

// 5 fetches every calendar again, for the meetings called off in Outlook that Microsoft calendars once left out; 6 for
// the reminders of subscriptions' events, kept only where the feed gives them; 7 for the times in zones Outlook defines
// without summer time; 8 for every reminder an event has, where only the first was kept. 9 only adds `waiting`, which a
// file of 8 may have already; 10 for the events Gmail made, without the note Google gives in place of what they say; 11
// adds `booked`; 12 leaves out the birthdays Google makes, which the Birthdays calendar has; 13 adds a stay's times to
// `booked`.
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
// What is to be done at a calendar's server, in order (see writing.ts): the user's, so kept when the copy is made again.
const WAITING =
  'CREATE TABLE IF NOT EXISTS waiting (seq INTEGER PRIMARY KEY AUTOINCREMENT, calendar TEXT NOT NULL, action TEXT NOT NULL)'

/**
 * The tables' rows.
 */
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
// Occurrences are kept from this long ago to this far ahead, and worked out again a month after.
const BEHIND = 6 * MONTH
const AHEAD = 18 * MONTH

let db: DatabaseSync | null = null

/**
 * Opens calendars.db, in `dir` or the copy's folder, making it again but `waiting` when it was made by another version.
 */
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

/**
 * Does `work(db)` in one transaction, undone whole if it throws.
 */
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
 * The calendars, by name: { id, source, name, color, writable, hidden, error, checked, url }; `color` is a CSS color, set in
 * Dispatch or by the server, else null; `url` is a subscription's address.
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

/**
 * Has a calendar fetched whole the next time it is fetched, and each time after until that works: what the copy changed
 * first may not be what its server says has changed since its cursor.
 */
export const fetchWhole = (id: string) => data().prepare('UPDATE calendars SET cursor = NULL WHERE id = ?').run(id)

// --- Occurrences

/**
 * The span occurrences are kept for, as { from, to } in ms, moved on once a month has passed and worked out again.
 */
export function kept(now = Date.now()): Window {
  const saved = (data().prepare("SELECT value FROM meta WHERE key = 'window'").get() as { value: string } | undefined)
  const window = saved && JSON.parse(saved.value)
  if (window && now - BEHIND - window.from < MONTH && now - BEHIND >= window.from) return window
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

/**
 * Whose answers count in a calendar: the addresses of the account it belongs to, its own and the others it sends from.
 */
export const ownersOf = (source: string | undefined) => {
  const account = listAccounts().find((a: import('../accounts/accounts.ts').Account) => a.id === source)
  return new Set(account ? addressesOf(account) : [])
}
const owners: Map<string | undefined, Set<string>> = new Map()

/** Has the addresses an answer counts for read again, of one source or of all: one may have been added since. */
export const forgetOwners = (source?: string | undefined) => (source === undefined ? owners.clear() : owners.delete(source))

/**
 * Works out a resource's occurrences in `window` and keeps them.
 */
function store({ calendar, href, ics }: Pick<ResourceRow, 'calendar' | 'href' | 'ics'>, window: Window) {
  const insert = data().prepare(
    `INSERT OR REPLACE INTO occurrences (calendar, href, uid, key, start, end, all_day, start_ms, end_ms, summary, location, status, busy, answer, repeats, alarms, lead, mine)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const source = (data().prepare('SELECT source FROM calendars WHERE id = ?').get(calendar) as Pick<CalendarRow, 'source'> | undefined)?.source
  if (!owners.has(source)) owners.set(source, ownersOf(source))
  for (const o of occurrencesIn(ics, window.from, window.to, owners.get(source), source === SUBSCRIPTION)) {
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
 * The occurrences an iCalendar text makes between two instants, with what the views show of each; `subscribed` for a subscription's.
 */
export function occurrencesIn(ics: string, from: number, to: number, me: Set<string> = new Set(), subscribed = false) {
  const read = calendarOf(ics)
  if (!read) return []
  return expand(read.events, read.zones, from, to).map((o) => {
    const status = text(o.event, 'STATUS').toUpperCase()
    const transparent = text(o.event, 'TRANSP').toUpperCase() === 'TRANSPARENT'
    const mine = o.event.lines.find(
      (l) => l.name === 'ATTENDEE' && me.has(l.value.replace(/^mailto:/i, '').toLowerCase()),
    )
    const answer = mine ? (mine.params.PARTSTAT ?? 'NEEDS-ACTION').toLowerCase() : null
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
      mine: isMine(o.event, me),
    }
  })
}

/**
 * Whether an event is its calendar owner's own: one they organize, or that nobody does; else an invitation.
 */
export const isMine = (event: Component, me: Set<string>) => {
  const organizer = first(event, 'ORGANIZER')
  return !organizer || me.has(organizer.value.replace(/^mailto:/i, '').toLowerCase())
}

/**
 * How long before an event starts to remind of it, in ms, each time: as long before its start as each VALARM that shows
 * or sounds says (less than nothing for after it starts, as an all-day event's on the day); [] when it says it has none,
 * or for a subscription's event that says nothing (a feed of holidays or a timetable would remind of every one), and null
 * when it says nothing, for Dispatch's own (see calendars.js `due`).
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
 * What a provider keeps of an event's reminders, in minutes before it: Google five, before it starts; Microsoft one, the
 * nearest before it starts; CalDAV all. Dispatch keeps the others itself (`reminders` in calendars.json, by calendar and
 * UID) and reminds of them (calendars.js `due`).
 */
export function keptBy(kind: string | null | undefined, reminders: number[]) {
  const before = reminders.filter((m) => m >= 0).sort((a, b) => a - b)
  const theirs = kind === 'google' ? before.slice(0, 5) : kind === 'microsoft' ? before.slice(0, 1) : reminders
  return { theirs, ours: reminders.filter((m) => !theirs.includes(m)) }
}

/**
 * The reminders Dispatch keeps of an event itself, in minutes, as `keptBy` leaves them.
 */
export const ownReminders = (calendar: string, uid: string) => calendarChoices().reminders?.[calendar]?.[uid] ?? []

export function keepReminders(calendar: string, uid: string, minutes: number[]) {
  const all = calendarChoices().reminders ?? {}
  const kept = { ...all[calendar] }
  if (minutes.length) kept[uid] = minutes
  else delete kept[uid]
  saveCalendarChoices({ reminders: { ...all, [calendar]: kept } })
}

/** An occurrence's start or end in ms: an instant, or a day's midnight on this Mac. */
export const msOf = (at: string) => (at.length === 10 ? new Date(`${at}T00:00:00`).getTime() : Date.parse(at))

export type OccurrenceKey = Pick<OccurrenceRow, 'calendar' | 'href' | 'uid' | 'key'>

/** Names an occurrence for the UI, and reads that name back. */
export const idOf = (o: OccurrenceKey) => Buffer.from(JSON.stringify([o.calendar, o.href, o.uid, o.key])).toString('base64url')
export function fromId(id: unknown): OccurrenceKey | null {
  try {
    const [calendar, href, uid, key] = JSON.parse(Buffer.from(String(id), 'base64url').toString())
    return { calendar, href, uid, key }
  } catch {
    return null
  }
}

// The occurrence IDs stand-ins had, and those of the events made in their place (see writing.ts).
const ids = standIns()
/** An occurrence's ID now: the made event's, for a stand-in's that has gone. */
export const current = ids.current
/** Has a stand-in's occurrence ID name the made event's occurrence from now on. */
export const rename = ids.renamed

/**
 * An occurrence as the views show it, from its row or as worked out from a resource.
 */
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

/**
 * Takes a resource out of a calendar's copy, with its occurrences.
 */
function unkeep(calendarId: string, href: string) {
  data().prepare('DELETE FROM resources WHERE calendar = ? AND href = ?').run(calendarId, href)
  data().prepare('DELETE FROM occurrences WHERE calendar = ? AND href = ?').run(calendarId, href)
}

export type Resource = { href: string; etag?: string | null; ics: string }

/**
 * Keeps a resource in a calendar's copy, and works out its occurrences again; `etag` undefined keeps the one it had.
 */
function keep(calendarId: string, { href, etag, ics }: Resource, window: Window) {
  data().prepare(
    'INSERT INTO resources (calendar, href, etag, ics) VALUES (?, ?, ?, ?) ON CONFLICT (calendar, href) DO UPDATE SET ics = excluded.ics' +
      (etag === undefined ? '' : ', etag = excluded.etag'),
  ).run(calendarId, href, etag ?? null, ics)
  data().prepare('DELETE FROM occurrences WHERE calendar = ? AND href = ?').run(calendarId, href)
  store({ calendar: calendarId, href, ics }, window)
}

/**
 * Changes a calendar's copy as a write will leave it at its server (see writing.ts): resources `set`, { href, ics }, and
 * those `dropped`, by href.
 */
export function putInCopy(calendarId: string, { set = [], dropped = [] }: { set?: Resource[]; dropped?: string[] }) {
  const window = kept()
  inTransaction(() => {
    for (const href of dropped) unkeep(calendarId, href)
    for (const resource of set) keep(calendarId, { href: resource.href, ics: resource.ics }, window)
  })
}

/**
 * Takes what a source says changed into a calendar: its resources, their occurrences, and its cursor for next time. Those
 * whose href `dropped` says (writing.ts's stand-ins) go too.
 */
export function apply(calendar: { id: string }, { cursor, name, color, all, changed = [], removed = [] }: { cursor?: string | null; name?: string | null; color?: string | null; all?: Resource[]; changed?: Resource[]; removed?: string[] }, dropped: (href: string) => boolean = () => false) {
  const window = kept()
  inTransaction((db) => {
    const hrefs = new Set(all?.map((r) => r.href))
    const kept = (db.prepare('SELECT href FROM resources WHERE calendar = ?').all(calendar.id) as Pick<ResourceRow, 'href'>[])
    for (const { href } of kept)
      if ((all && !hrefs.has(href)) || dropped(href)) removed.push(href)
    for (const href of removed) unkeep(calendar.id, href)
    for (const resource of [...(all ?? []), ...changed])
      keep(calendar.id, { ...resource, etag: resource.etag ?? null }, window)
    db.prepare(
      'UPDATE calendars SET cursor = ?, name = coalesce(?, name), color = coalesce(?, color), checked = ?, failures = 0, error = NULL WHERE id = ?',
    ).run(cursor ?? null, name || null, color ?? null, new Date().toISOString(), calendar.id)
  })
  return Boolean(all || changed.length || removed.length)
}
