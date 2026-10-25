import { app } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { calendarChoices, listAccounts, saveCalendarChoices } from '../accounts/accounts.js'
import * as caldav from './caldav.js'
import * as gcal from './gcal.js'
import { addressesOf, identities } from '../accounts/identities.js'
import * as mscal from './mscal.js'
import { answerIn, changeEvent, endingBefore, guestsOf, newEvent, NO_ALARM, organizes, seriesZone, splitEvent, untilFor, withoutOccurrence } from './events.js'
import { calendarOf, duration, first, knownZone, readEvent, text } from './ical.js'
import { replyTo, requestFor } from './invite.js'
import * as log from '../log.js'
import { matchesEvent } from '../mail/query.js'
import { expand } from './recur.js'
import { t } from '../words.js'

/*
 * The calendars Dispatch shows, and a copy of their events in cache/calendars.db: subscriptions it fetches itself (an .ics
 * or webcal:// address), and the calendars of accounts: from their host's CalDAV server (see caldav.js), Google's (gcal.js) or
 * Microsoft's (mscal.js). Like the copy of mail, this
 * comes back from where it came from, so a new version of it starts again; which calendars the user follows, and how
 * they name, color and hide them, is kept apart in calendars.json (see accounts.js).
 *
 * Each calendar keeps its events as the server gives them, one iCalendar text per resource (a CalDAV server's file, or a
 * subscription's whole calendar), and the occurrences those make from half a year back to a year and a half ahead, which
 * the views read. Further away, occurrences are worked out from the resources when asked for.
 *
 * A source of calendars, by its kind: calendars(owner) → [{ remote, name, color, writable }], what it has, and
 * changes(owner, calendar) → { cursor, name?, color?, all?: [{ href, etag, ics }], changed?: [...], removed?: [href] }, what
 * is new since `calendar.cursor`, all of it when `all` is given; `calendar` also has `etags` ({ [href]: etag }, those kept)
 * and `stored(href)`, a resource's iCalendar as it is kept.
 */

// 5 fetches every calendar again, for the meetings called off in Outlook that Microsoft calendars once left out; 6 for
// the reminders of subscriptions' events, kept only where the feed gives them; 7 for the times in zones Outlook defines
// without summer time; 8 for every reminder an event has, where only the first was kept.
const VERSION = 8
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
`
const MONTH = 30 * 86_400_000
// Occurrences are kept from this long ago to this far ahead, and worked out again a month after.
const BEHIND = 6 * MONTH
const AHEAD = 18 * MONTH
// A subscription is fetched every hour and an account's calendars every five minutes; after failing, twice as long each time, up to a day.
const EVERY = { subscription: 3600_000, account: 5 * 60_000 }
const LONGEST = 24 * 3600_000
const TIMEOUT = 20_000
const LARGEST = 10 * 1024 * 1024
const AGENT = 'Dispatch (calendar; +https://dispatch.fynnstarke.com)'
export const SUBSCRIPTION = 'subscription'

let db = null
const kinds = {
  [SUBSCRIPTION]: { calendars: subscriptionCalendars, changes: subscriptionChanges },
  caldav: { of: caldav.of, calendars: caldav.calendars, changes: caldav.changes },
  google: { of: gcal.of, calendars: gcal.calendars, changes: gcal.changes },
  microsoft: { of: mscal.of, calendars: mscal.calendars, changes: mscal.changes },
}

/**
 * Lets accounts of a kind ('caldav', …) bring their calendars: `of(account)` says whether one has any, `source` is as
 * above, and may write as the sources below do (see Writing).
 */
export function addSource(kind, of, source) {
  kinds[kind] = { ...source, of }
}

/** Opens calendars.db, in `dir` or the copy's folder, making it again when it was made by another version. */
export function open(dir = join(app.getPath('userData'), 'cache')) {
  if (db) return db
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, 'calendars.db')
  db = new DatabaseSync(file)
  if (db.prepare('PRAGMA user_version').get().user_version !== VERSION) {
    db.close()
    for (const suffix of ['', '-wal', '-shm']) rmSync(file + suffix, { force: true })
    db = new DatabaseSync(file)
    db.exec(SCHEMA)
    db.exec(`PRAGMA user_version = ${VERSION}`)
  }
  chmodSync(file, 0o600)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL')
  return db
}

export function close() {
  db?.close()
  db = null
}

const data = () => db ?? open()

function inTransaction(work) {
  data().exec('BEGIN')
  try {
    const result = work()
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
export function list() {
  const { names, colors, hidden, subscriptions } = calendarChoices()
  const urls = Object.fromEntries(subscriptions.map((s) => [s.id, s.url]))
  return data()
    .prepare('SELECT id, source, name, color, writable, error, checked FROM calendars')
    .all()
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

/** Names, colors or hides a calendar, in Dispatch alone: `name` '' gives back the server's name, `color` null its color. */
export function update(id, { name, color, hidden }) {
  if (!data().prepare('SELECT 1 FROM calendars WHERE id = ?').get(id)) throw new Error(t('That calendar no longer exists.'))
  const choices = calendarChoices()
  const changes = {}
  if (typeof name === 'string') {
    const { [id]: _, ...names } = choices.names
    changes.names = name.trim() ? { ...names, [id]: name.trim() } : names
  }
  if (color === null || (typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color))) {
    const { [id]: _, ...colors } = choices.colors
    changes.colors = color ? { ...colors, [id]: color } : colors
  }
  if (typeof hidden === 'boolean') changes.hidden = [...choices.hidden.filter((h) => h !== id), ...(hidden ? [id] : [])]
  saveCalendarChoices(changes)
  return list().find((c) => c.id === id)
}

/** Follows the calendar at `address` (https, http or webcal), fetched at once to see that it is one. */
export async function subscribe(address, { name } = {}) {
  const url = addressOf(address)
  const { subscriptions } = calendarChoices()
  const known = subscriptions.find((s) => s.url === url)
  const followed = list().find((c) => c.id === known?.id)?.name
  if (known) throw new Error(followed ? t('You already follow {name}.', { name: followed }) : t('You already follow that calendar.'))
  const fetched = await get(url)
  const read = calendarOf(fetched.body)
  if (!read) throw new Error(t('There is no calendar at {host}.', { host: hostOf(url) }))
  const subscription = { id: randomUUID(), url, added: new Date().toISOString() }
  saveCalendarChoices({ subscriptions: [...subscriptions, subscription] })
  subscriptionRows([...subscriptions, subscription])
  apply(calendarRow(subscription.id), { ...fromFile(fetched, read), cursor: fetched.etag })
  log.info('calendars: followed', { calendar: subscription.id })
  if (String(name ?? '').trim()) return update(subscription.id, { name })
  return list().find((c) => c.id === subscription.id)
}

/** Stops following a subscription, and forgets its events. */
export function unsubscribe(id) {
  const choices = calendarChoices()
  saveCalendarChoices({ subscriptions: choices.subscriptions.filter((s) => s.id !== id) })
  drop(id)
  log.info('calendars: no longer followed', { calendar: id })
}

/** Forgets the calendars of an account that is removed. */
export function forget(accountId) {
  for (const { id } of data().prepare('SELECT id FROM calendars WHERE source = ?').all(accountId)) drop(id)
}

function drop(id) {
  const choices = calendarChoices()
  const { [id]: _n, ...names } = choices.names
  const { [id]: _c, ...colors } = choices.colors
  saveCalendarChoices({ names, colors, hidden: choices.hidden.filter((h) => h !== id) })
  inTransaction(() => {
    for (const table of ['occurrences', 'resources']) db.prepare(`DELETE FROM ${table} WHERE calendar = ?`).run(id)
    db.prepare('DELETE FROM calendars WHERE id = ?').run(id)
  })
}

const calendarRow = (id) => data().prepare('SELECT * FROM calendars WHERE id = ?').get(id)
const idFor = (source, remote) => `${source}:${createHash('sha1').update(remote).digest('hex').slice(0, 12)}`

/** Keeps a row for each calendar a source has; with `prune`, drops those it no longer has. */
/** Keeps the calendars a source has, and with `prune` drops those it no longer has; returns whether any came or went. */
function ensureRows(source, found, { id = (c) => idFor(source, c.remote), prune = false } = {}) {
  return inTransaction(() => {
    const ids = new Set()
    const before = new Set(db.prepare('SELECT id FROM calendars WHERE source = ?').all(source).map((c) => c.id))
    for (const calendar of found) {
      const calendarId = id(calendar)
      ids.add(calendarId)
      db.prepare(
        `INSERT INTO calendars (id, source, remote, name, color, writable) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET remote = excluded.remote, name = excluded.name, color = coalesce(excluded.color, color), writable = excluded.writable`,
      ).run(calendarId, source, calendar.remote, calendar.name, calendar.color ?? null, calendar.writable ? 1 : 0)
    }
    const gone = prune ? [...before].filter((old) => !ids.has(old)) : []
    for (const old of gone) for (const table of ['occurrences', 'resources', 'calendars']) db.prepare(`DELETE FROM ${table} WHERE ${table === 'calendars' ? 'id' : 'calendar'} = ?`).run(old)
    return gone.length > 0 || [...ids].some((i) => !before.has(i))
  })
}

const subscriptionRows = (subscriptions) =>
  ensureRows(SUBSCRIPTION, subscriptions.flatMap((s) => subscriptionCalendars(s).map((c) => ({ ...c, id: s.id }))), { id: (c) => c.id, prune: true })

// --- Occurrences

/** The span occurrences are kept for, as { from, to } in ms, moved on once a month has passed and worked out again. */
function kept(now = Date.now()) {
  const saved = data().prepare("SELECT value FROM meta WHERE key = 'window'").get()
  const window = saved && JSON.parse(saved.value)
  if (window && now - BEHIND - window.from < MONTH && now - BEHIND >= window.from) return window
  const fresh = { from: now - BEHIND, to: now + AHEAD }
  inTransaction(() => {
    db.prepare("INSERT INTO meta (key, value) VALUES ('window', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(JSON.stringify(fresh))
    db.exec('DELETE FROM occurrences')
    for (const resource of db.prepare('SELECT calendar, href, ics FROM resources').all()) store(resource, fresh)
  })
  return fresh
}

/** Whose answers count in a calendar: the addresses of the account it belongs to, its own and the others it sends from. */
const ownersOf = (source) => {
  const account = listAccounts().find((a) => a.id === source)
  return new Set(account ? addressesOf(account) : [])
}
const owners = new Map()

/** Works out a resource's occurrences in `window` and keeps them. */
function store({ calendar, href, ics }, window) {
  const insert = db.prepare(
    `INSERT OR REPLACE INTO occurrences (calendar, href, uid, key, start, end, all_day, start_ms, end_ms, summary, location, status, busy, answer, repeats, alarms, lead, mine)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const source = data().prepare('SELECT source FROM calendars WHERE id = ?').get(calendar)?.source
  if (!owners.has(source)) owners.set(source, ownersOf(source))
  for (const o of occurrencesIn(ics, window.from, window.to, owners.get(source), source === SUBSCRIPTION)) {
    insert.run(calendar, href, o.uid, o.key, o.start, o.end, o.allDay ? 1 : 0, o.startMs, o.endMs, o.summary, o.location, o.status, o.busy ? 1 : 0, o.answer, o.repeats ? 1 : 0, o.alarms && JSON.stringify(o.alarms), o.alarms?.length ? Math.max(...o.alarms) : null, o.mine ? 1 : 0)
  }
}

/** The occurrences an iCalendar text makes between two instants, with what the views show of each; `subscribed` for a subscription's. */
function occurrencesIn(ics, from, to, me = new Set(), subscribed = false) {
  const read = calendarOf(ics)
  if (!read) return []
  return expand(read.events, read.zones, from, to).map((o) => {
    const status = text(o.event, 'STATUS').toUpperCase()
    const transparent = text(o.event, 'TRANSP').toUpperCase() === 'TRANSPARENT'
    const mine = o.event.lines.find((l) => l.name === 'ATTENDEE' && me.has(l.value.replace(/^mailto:/i, '').toLowerCase()))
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

/** Whether an event is its calendar owner's own: one they organize, or that nobody does; else an invitation. */
const isMine = (event, me) => {
  const organizer = first(event, 'ORGANIZER')
  return !organizer || me.has(organizer.value.replace(/^mailto:/i, '').toLowerCase())
}

/**
 * How long before an event starts to remind of it, in ms, each time: as long before its start as each VALARM that shows
 * or sounds says (less than nothing for after it starts, as an all-day event's on the day); [] when it says it has none,
 * or for a subscription's event that says nothing (a feed of holidays or a timetable would remind of every one), and null
 * when it says nothing, for Dispatch's own (see `due`).
 */
export function alarmsOf(event, subscribed = false) {
  if (text(event, NO_ALARM).toUpperCase() === 'TRUE') return []
  const alarms = []
  for (const valarm of event.children.filter((c) => c.name === 'VALARM')) {
    if (!['DISPLAY', 'AUDIO'].includes(text(valarm, 'ACTION').toUpperCase())) continue
    const trigger = first(valarm, 'TRIGGER')
    if (!trigger || trigger.params.VALUE === 'DATE-TIME' || trigger.params.RELATED === 'END') continue
    const before = duration(trigger.value)
    if (before != null && !alarms.includes(-before)) alarms.push(-before)
  }
  return alarms.length ? alarms.sort((a, b) => b - a) : subscribed ? [] : null
}

// Without reminders of its own, a timed event reminds ten minutes before it, and an all-day one never.
export const REMINDER = 10 * 60_000

/**
 * What a provider keeps of an event's reminders, in minutes before it: Google five, before it starts; Microsoft one, the
 * nearest before it starts; CalDAV all. Dispatch keeps the others itself (`reminders` in calendars.json, by calendar and
 * UID) and reminds of them here.
 */
export function keptBy(kind, reminders) {
  const before = reminders.filter((m) => m >= 0).sort((a, b) => a - b)
  const theirs = kind === 'google' ? before.slice(0, 5) : kind === 'microsoft' ? before.slice(0, 1) : reminders
  return { theirs, ours: reminders.filter((m) => !theirs.includes(m)) }
}

/** The reminders Dispatch keeps of an event itself, in minutes, as `keptBy` leaves them. */
const ownReminders = (calendar, uid) => calendarChoices().reminders?.[calendar]?.[uid] ?? []

function keepReminders(calendar, uid, minutes) {
  const all = calendarChoices().reminders ?? {}
  const kept = { ...all[calendar] }
  if (minutes.length) kept[uid] = minutes
  else delete kept[uid]
  saveCalendarChoices({ reminders: { ...all, [calendar]: kept } })
}

/** An occurrence's reminders in ms before it: its own and those Dispatch keeps for it; null where it has neither. */
function alarmsFor(o) {
  const own = o.alarms ? JSON.parse(o.alarms) : null
  const ours = ownReminders(o.calendar, o.uid).map((m) => m * 60_000)
  return ours.length ? [...(own ?? []), ...ours] : own
}

/** An occurrence's start or end in ms: an instant, or a day's midnight on this Mac. */
const msOf = (at) => (at.length === 10 ? new Date(`${at}T00:00:00`).getTime() : Date.parse(at))

/** Names an occurrence for the UI, and reads that name back. */
const idOf = (o) => Buffer.from(JSON.stringify([o.calendar, o.href, o.uid, o.key])).toString('base64url')
function fromId(id) {
  try {
    const [calendar, href, uid, key] = JSON.parse(Buffer.from(String(id), 'base64url').toString())
    return { calendar, href, uid, key }
  } catch {
    return null
  }
}

const shape = (o) => ({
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
})

/**
 * The occurrences of the shown calendars that overlap `from` to `to` (instants, ms), by when they start; all-day ones first
 * on their day. Those outside the kept span are worked out from the resources.
 */
export function between(from, to, { hidden = false } = {}) {
  const window = kept()
  const skip = new Set(hidden ? [] : calendarChoices().hidden)
  let found
  if (from >= window.from && to <= window.to) {
    found = data()
      .prepare('SELECT * FROM occurrences WHERE start_ms < ? AND max(end_ms, start_ms + 1) > ? ORDER BY start_ms, all_day DESC, end_ms')
      .all(to, from)
  } else {
    const sources = Object.fromEntries(data().prepare('SELECT id, source FROM calendars').all().map((c) => [c.id, c.source]))
    found = data()
      .prepare('SELECT calendar, href, ics FROM resources')
      .all()
      .flatMap((r) => occurrencesIn(r.ics, from, to, ownersOf(sources[r.calendar]), sources[r.calendar] === SUBSCRIPTION).map((o) => ({ ...o, calendar: r.calendar, href: r.href })))
      .sort((a, b) => a.startMs - b.startMs || Number(b.allDay) - Number(a.allDay) || a.endMs - b.endMs)
  }
  return found.filter((o) => !skip.has(o.calendar)).map(shape)
}

/** What takes up the time from `start` to `end` (ISO instants), but the event `uid`: timed, busy occurrences only. */
export function clashes(start, end, { uid } = {}) {
  const [from, to] = [Date.parse(start), Date.parse(end)]
  if (!(from < to)) return []
  return between(from, to).filter((o) => !o.allDay && o.busy && o.uid !== uid && msOf(o.start) < to && msOf(o.end) > from)
}

// --- Searching

// How many events a search finds at most, and how far either side of now it looks for those outside the kept span.
const FOUND = 20
const LOOKED = 5 * 12 * MONTH

/** Who an ORGANIZER or ATTENDEE line names, as { name, address }. */
const personOf = (line) => ({ name: line.params.CN?.replace(/^"|"$/g, '') ?? '', address: line.value.replace(/^mailto:/i, '') })

// What each resource's events say, read once for as long as the resource stays the same.
const described = new Map()
function eventsOf({ calendar, href, ics }) {
  const known = described.get(`${calendar}\n${href}`)
  if (known?.ics === ics) return known.events
  const byUid = new Map()
  for (const e of calendarOf(ics)?.events ?? []) {
    const uid = text(e, 'UID')
    const organizer = first(e, 'ORGANIZER')
    const one = byUid.get(uid) ?? { uid, summary: [], location: [], description: [], organizer: organizer ? personOf(organizer) : null, attendees: [] }
    one.summary.push(text(e, 'SUMMARY'))
    one.location.push(text(e, 'LOCATION'))
    one.description.push(text(e, 'DESCRIPTION'))
    one.attendees.push(...e.lines.filter((l) => l.name === 'ATTENDEE').map(personOf))
    byUid.set(uid, one)
  }
  // A repeating event's changed occurrences count with it: what any of them says finds it.
  const joined = (list) => [...new Set(list)].join(' ')
  const events = [...byUid.values()].map((e) => ({ ...e, summary: joined(e.summary), location: joined(e.location), description: joined(e.description) }))
  described.set(`${calendar}\n${href}`, { ics, events })
  return events
}

// Whether a query says when, so that an event may be found at one occurrence and not at another.
const timed = (query) => /(^|\s)-?(before|after|since|older_than|newer_than):/i.test(query)

/**
 * The events of the shown calendars a search finds, in query.js's words (`matchesEvent`): of each, its next occurrence
 * the search finds, else its last one; those to come first, soonest first, then those past, latest first. Calendars of
 * the sources (account IDs) in `except` are left out.
 */
export function search(query, now = new Date(), { except = [] } = {}) {
  if (!query.trim()) return []
  const window = kept(now.getTime())
  const skip = new Set(calendarChoices().hidden)
  const occurrences = Map.groupBy(data().prepare('SELECT * FROM occurrences ORDER BY start_ms').all(), (o) => `${o.calendar}\n${o.href}\n${o.uid}`)
  const sources = Object.fromEntries(data().prepare('SELECT id, source FROM calendars').all().map((c) => [c.id, c.source]))
  const finds = (event, o) => matchesEvent(query, { ...event, start: o.start, allDay: Boolean(o.all_day ?? o.allDay) }, now)
  const coming = []
  const past = []
  for (const resource of data().prepare('SELECT calendar, href, ics FROM resources').all()) {
    if (skip.has(resource.calendar) || except.includes(sources[resource.calendar])) continue
    for (const event of eventsOf(resource)) {
      // Those outside the kept span, worked out a few years either side.
      const all =
        occurrences.get(`${resource.calendar}\n${resource.href}\n${event.uid}`) ??
        occurrencesIn(resource.ics, Math.min(window.from, now.getTime() - LOOKED), Math.max(window.to, now.getTime() + LOOKED), ownersOf(sources[resource.calendar]), sources[resource.calendar] === SUBSCRIPTION)
          .filter((o) => o.uid === event.uid)
          .map((o) => ({ ...o, calendar: resource.calendar, href: resource.href }))
      if (!all.length) continue
      // Without a time, an event is found at every occurrence or at none.
      const hits = timed(query) ? all.filter((o) => finds(event, o)) : finds(event, all[0]) ? all : []
      const next = hits.find((o) => (o.end_ms ?? o.endMs) > now.getTime())
      if (next) coming.push(next)
      else if (hits.length) past.push(hits.at(-1))
    }
  }
  const startOf = (o) => o.start_ms ?? o.startMs
  return [...coming.sort((a, b) => startOf(a) - startOf(b)), ...past.sort((a, b) => startOf(b) - startOf(a))].slice(0, FOUND).map(shape)
}

/**
 * How an account's owner answered an event in its own calendars, as answered anywhere (in Gmail, say): 'accepted',
 * 'tentative', 'declined' or 'needs-action'; null when it isn't there or they aren't invited. A repeating event's first.
 */
export function answerOf(accountId, uid) {
  const row = data()
    .prepare(
      `SELECT o.answer FROM occurrences o JOIN calendars c ON c.id = o.calendar
       WHERE c.source = ? AND o.uid = ? AND o.answer IS NOT NULL ORDER BY o.start_ms LIMIT 1`,
    )
    .get(accountId, uid)
  return row?.answer ?? null
}

// Where meetings are held online, by the hosts their links go to.
const MEETINGS = /^https:\/\/([\w-]+\.)*(zoom\.us|meet\.google\.com|teams\.microsoft\.com|teams\.live\.com|webex\.com|whereby\.com|meet\.jit\.si|facetime\.apple\.com)\//i

/**
 * The link to join a meeting online, from what an event says: a "Join:" line at the start of a line of its description,
 * as Dispatch writes one, whatever the link's host; else its URL, its location or its description, a link to a host that
 * holds meetings.
 */
export function meetingLink(event) {
  const given = text(event, 'DESCRIPTION').match(/^Join: (https?:\/\/\S+)/im)?.[1]
  if (given) return given
  const links = [text(event, 'URL'), text(event, 'LOCATION'), text(event, 'DESCRIPTION'), text(event, 'X-GOOGLE-CONFERENCE')].join(' ').match(/https:\/\/[^\s<>"')\]]+/g) ?? []
  return links.find((l) => MEETINGS.test(l)) ?? null
}

/** An occurrence as the event view shows it: what it says, who comes, and which calendar it is in; null once it has gone. */
export function event(id) {
  const name = fromId(id)
  const resource = name && data().prepare('SELECT ics FROM resources WHERE calendar = ? AND href = ?').get(name.calendar, name.href)
  const read = resource && calendarOf(resource.ics)
  if (!read) return null
  const at = msOf(name.key)
  const occurrence = expand(
    read.events.filter((e) => text(e, 'UID') === name.uid),
    read.zones,
    at - 400 * 86_400_000,
    at + 400 * 86_400_000,
  ).find((o) => o.key === name.key)
  if (!occurrence) return null
  const calendar = list().find((c) => c.id === name.calendar)
  const source = calendarRow(name.calendar)?.source
  const me = ownersOf(source)
  const own = occurrence.event.lines.find((l) => l.name === 'ATTENDEE' && me.has(l.value.replace(/^mailto:/i, '').toLowerCase()))
  const tzid = first(occurrence.event, 'DTSTART')?.params.TZID?.replace(/^\//, '')
  const series = read.events.find((e) => text(e, 'UID') === name.uid && !first(e, 'RECURRENCE-ID')) ?? occurrence.event
  const alarms = alarmsOf(occurrence.event, source === SUBSCRIPTION)
  const ours = ownReminders(name.calendar, occurrence.uid)
  return {
    ...readEvent(occurrence.event, read.zones),
    // Whether Dispatch can change it, and whether it is the account's own or an invitation, and how it was answered.
    writable: Boolean(calendar?.writable && source !== SUBSCRIPTION && writerOf(kindOf(source))),
    kind: kindOf(source) ?? null,
    answer: own ? (own.params.PARTSTAT ?? 'NEEDS-ACTION').toLowerCase() : null,
    mine: isMine(occurrence.event, me),
    // The minutes before it starts it reminds, each time, with those Dispatch keeps; null where it says nothing.
    reminders: alarms || ours.length ? [...(alarms ?? []).map((ms) => Math.round(ms / 60_000)), ...ours] : null,
    // One that repeats in UTC is in UTC, so that the editor and a rule's end count its days as its rule does.
    timeZone: knownZone(tzid) ? tzid : seriesZone(series),
    id,
    calendar: name.calendar,
    calendarName: calendar?.name ?? '',
    start: occurrence.start,
    end: occurrence.end,
    allDay: occurrence.allDay,
    repeats: Boolean(first(occurrence.event, 'RRULE') || first(occurrence.event, 'RECURRENCE-ID')),
    // How it repeats: its series' rule, or the one Graph gives a series, which mscal.js keeps with each occurrence.
    repeat: first(series, 'RRULE')?.value ?? (text(occurrence.event, mscal.RULE) || null),
    url: text(occurrence.event, 'URL') || null,
    meeting: meetingLink(occurrence.event),
  }
}

// --- Syncing

/** Takes what a source says changed into a calendar: its resources, their occurrences, and its cursor for next time. */
function apply(calendar, { cursor, name, color, all, changed = [], removed = [] }) {
  const window = kept()
  inTransaction(() => {
    if (all) {
      const hrefs = new Set(all.map((r) => r.href))
      for (const { href } of db.prepare('SELECT href FROM resources WHERE calendar = ?').all(calendar.id)) if (!hrefs.has(href)) removed.push(href)
    }
    for (const href of removed) {
      db.prepare('DELETE FROM resources WHERE calendar = ? AND href = ?').run(calendar.id, href)
      db.prepare('DELETE FROM occurrences WHERE calendar = ? AND href = ?').run(calendar.id, href)
    }
    for (const resource of [...(all ?? []), ...changed]) {
      db.prepare('INSERT OR REPLACE INTO resources (calendar, href, etag, ics) VALUES (?, ?, ?, ?)').run(calendar.id, resource.href, resource.etag ?? null, resource.ics)
      db.prepare('DELETE FROM occurrences WHERE calendar = ? AND href = ?').run(calendar.id, resource.href)
      store({ calendar: calendar.id, href: resource.href, ics: resource.ics }, window)
    }
    db.prepare('UPDATE calendars SET cursor = ?, name = coalesce(?, name), color = coalesce(?, color), checked = ?, failures = 0, error = NULL WHERE id = ?').run(
      cursor ?? null,
      name || null,
      color ?? null,
      new Date().toISOString(),
      calendar.id,
    )
  })
  return Boolean(all || changed.length || removed.length)
}

/** Who owns the calendars of a source: a subscription, or an account. */
function ownerOf(source, id) {
  if (source === SUBSCRIPTION) return calendarChoices().subscriptions.find((s) => s.id === id) ?? null
  return listAccounts().find((a) => a.id === source) ?? null
}

const kindOf = (source) => (source === SUBSCRIPTION ? SUBSCRIPTION : Object.keys(kinds).find((k) => k !== SUBSCRIPTION && kinds[k].of(ownerOf(source))))

/** Fetches what changed in one calendar; returns whether anything did. */
export async function refresh(id) {
  const calendar = calendarRow(id)
  if (!calendar) return false
  const kind = kindOf(calendar.source)
  const owner = ownerOf(calendar.source, id)
  if (!kind || !owner) return false
  const key = `calendars ${id}`
  // The addresses an answer counts for are read again, as one may have been added since.
  owners.delete(calendar.source)
  try {
    const etags = Object.fromEntries(data().prepare('SELECT href, etag FROM resources WHERE calendar = ?').all(id).map((r) => [r.href, r.etag]))
    const stored = (href) => data().prepare('SELECT ics FROM resources WHERE calendar = ? AND href = ?').get(id, href)?.ics
    const changed = apply(calendar, await kinds[kind].changes(owner, { ...calendar, etags, stored }))
    if (log.recovered(key)) log.info('calendars: working again', { calendar: id })
    return changed
  } catch (error) {
    // A calendar deleted at the account's host is not found there any more: ask the account which ones it still has.
    if ([404, 410].includes(error.status) && calendar.source !== SUBSCRIPTION && (await discover(calendar.source)) && !calendarRow(id)) return true
    data().prepare('UPDATE calendars SET checked = ?, failures = failures + 1, error = ? WHERE id = ?').run(new Date().toISOString(), error.message, id)
    log.failing(key, 'calendars: could not fetch', { calendar: id, error })
    return false
  }
}

/** Fetches one calendar now, as the user asks; an account's asks the account first whether it still has it. */
export async function fetchNow(id) {
  const source = calendarRow(id)?.source
  const listed = source && source !== SUBSCRIPTION ? await discover(source) : false
  return (await refresh(id)) || listed
}

/**
 * Asks each account that has calendars, or the one `source` names, which ones, so that new ones show and removed ones go;
 * returns whether any did.
 */
async function discover(source) {
  owners.clear()
  let changed = source ? false : subscriptionRows(calendarChoices().subscriptions)
  for (const account of listAccounts().filter((a) => !source || a.id === source)) {
    const kind = Object.keys(kinds).find((k) => k !== SUBSCRIPTION && kinds[k].of(account))
    if (!kind) continue
    try {
      changed = ensureRows(account.id, await kinds[kind].calendars(account), { prune: true }) || changed
    } catch (error) {
      log.failing(`calendars ${account.id}`, 'calendars: could not list an account’s calendars', { account: account.id, error })
    }
  }
  return changed
}

let timer = null

/** Fetches each calendar when it is due, one at a time, and calls `onChange` when any changed. */
export function start(onChange) {
  if (timer) return
  let busy = false
  let listed = 0
  const round = async () => {
    if (busy) return
    busy = true
    try {
      let changed = false
      if (Date.now() - listed > LONGEST / 4) (changed = await discover()), (listed = Date.now())
      for (const calendar of data().prepare('SELECT id, source, checked, failures FROM calendars').all()) {
        const every = EVERY[calendar.source === SUBSCRIPTION ? SUBSCRIPTION : 'account']
        const wait = Math.min(every * 2 ** calendar.failures, LONGEST)
        if (!calendar.checked || Date.parse(calendar.checked) + wait <= Date.now()) changed = (await refresh(calendar.id)) || changed
      }
      if (changed) onChange()
    } catch (error) {
      log.warn('calendars: could not check', { error })
    } finally {
      busy = false
    }
  }
  round()
  timer = setInterval(round, 60_000)
  timer.unref?.()
}

/**
 * Fetches now what may have changed: one source's calendars, such as an account's when an invitation comes, or all of them.
 * With `list`, or for all of them, asks first which calendars there are.
 */
export async function refreshNow(source, { list = !source } = {}) {
  let changed = list ? await discover(source) : false
  for (const { id } of data().prepare(`SELECT id FROM calendars${source ? ' WHERE source = ?' : ''}`).all(...(source ? [source] : []))) changed = (await refresh(id)) || changed
  return changed
}

export function stop() {
  clearInterval(timer)
  timer = null
}

// --- Subscriptions

function subscriptionCalendars(subscription) {
  return [{ remote: subscription.url, name: hostOf(subscription.url), writable: false }]
}

async function subscriptionChanges(subscription, calendar) {
  const fetched = await get(subscription.url, { etag: calendar.cursor })
  if (fetched.unchanged) return { cursor: calendar.cursor }
  const read = calendarOf(fetched.body)
  if (!read) throw new Error(t('{host} no longer sends a calendar.', { host: hostOf(subscription.url) }))
  return { ...fromFile(fetched, read), cursor: fetched.etag }
}

/** A subscription's calendar is one resource, whose own name and color it may give. */
function fromFile(fetched, { calendar }) {
  const color = text(calendar, 'X-APPLE-CALENDAR-COLOR').match(/^#[0-9a-f]{6}/i)?.[0] ?? null
  return { name: text(calendar, 'X-WR-CALNAME') || null, color, all: [{ href: '', etag: fetched.etag, ics: fetched.body }] }
}

/** An address as typed: webcal:// is https://, and one without a scheme is https too. */
function addressOf(address) {
  const typed = String(address ?? '').trim().replace(/^webcals?:\/\//i, 'https://')
  let url
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`)
  } catch {
    throw new Error(t('That is not a web address.'))
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error(t('Calendars come from https, http and webcal addresses only.'))
  if (!url.hostname.includes('.') && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') throw new Error(t('That is not a web address.'))
  return url.href
}

const hostOf = (url) => {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

/** Fetches a calendar as text; with the ETag it last had, `unchanged` when it has not changed. */
async function get(url, { etag } = {}) {
  const res = await fetch(url, {
    headers: { 'user-agent': AGENT, accept: 'text/calendar, */*;q=0.1', ...(etag && { 'if-none-match': etag }) },
    redirect: 'follow',
    signal: AbortSignal.timeout(TIMEOUT),
  }).catch((error) => {
    throw new Error(error.name === 'TimeoutError' ? t('{host} took too long to answer.', { host: hostOf(url) }) : t('Could not reach {host}.', { host: hostOf(url) }))
  })
  if (res.status === 304) return { unchanged: true }
  if (!res.ok) throw new Error(t('{host} answered {status}.', { host: hostOf(url), status: `${res.status}${res.statusText ? ` ${res.statusText}` : ''}` }))
  if (Number(res.headers.get('content-length')) > LARGEST) throw new Error(t('The calendar is too large.'))
  const chunks = []
  let size = 0
  for await (const chunk of res.body ?? []) {
    size += chunk.length
    if (size > LARGEST) throw new Error(t('The calendar is too large.'))
    chunks.push(chunk)
  }
  return { body: new TextDecoder().decode(Buffer.concat(chunks)), etag: res.headers.get('etag') }
}

// --- Writing

/*
 * Events made, changed, deleted and answered in a calendar of an account, through its source; then the calendar is fetched
 * again, which brings back what the source made of it. A CalDAV server that does not schedule leaves telling guests to
 * Dispatch: what to mail is returned as `mail`, [{ method, ics, to: [{ name, address }], summary }], for the account to send.
 */

const writers = {
  caldav: { create: davCreate, update: davUpdate, remove: davRemove, respond: davRespond },
  google: gcal,
  microsoft: mscal,
}
// A source added by addSource writes with its own create, update, remove and respond, if it has them.
const writerOf = (kind) => writers[kind] ?? (kinds[kind]?.create ? kinds[kind] : null)

/** The account a calendar belongs to, and how to write to it; throws for one Dispatch cannot write to. */
function writerFor(calendarId) {
  const calendar = calendarRow(calendarId)
  if (!calendar) throw new Error(t('That calendar no longer exists.'))
  const kind = kindOf(calendar.source)
  const account = calendar.source !== SUBSCRIPTION && ownerOf(calendar.source)
  if (!account || !writerOf(kind) || !calendar.writable) throw new Error(t('{name} cannot be changed from Dispatch.', { name: calendar.name }))
  return { calendar, account, kind, writer: writerOf(kind) }
}

/** An occurrence by its ID, with the resource it is in: { href, uid, key, was: { start, end }, repeats, ics, etag }. */
function resourceFor(id) {
  const name = fromId(id)
  const row = name && data().prepare('SELECT ics, etag FROM resources WHERE calendar = ? AND href = ?').get(name.calendar, name.href)
  const occurrence = row && event(id)
  if (!occurrence) throw new Error(t('That event is no longer in the calendar.'))
  return { ...name, was: { start: occurrence.start, end: occurrence.end ?? occurrence.start }, repeats: occurrence.repeats, ics: row.ics, etag: row.etag }
}

/** The calendars events can be made in, by name. */
export const writable = () => list().filter((c) => c.writable && c.source !== SUBSCRIPTION && writerOf(kindOf(c.source)))

/**
 * Makes an event from a draft (see events.js) in a calendar; returns { mail, uid }, `uid` the event's as it came back, or
 * null when the source names it by what it didn't say.
 */
export async function create(calendarId, draft) {
  const { calendar, account, kind, writer } = writerFor(calendarId)
  const kept = Array.isArray(draft.reminders) ? keptBy(kind, draft.reminders) : null
  const result = await writer.create(account, calendar, ruled(kept ? { ...draft, reminders: kept.theirs } : draft, draft))
  log.info('calendars: event made', { calendar: calendarId })
  await refresh(calendarId)
  const made = madeIn(calendarId, result)
  if (kept?.ours.length && made) keepReminders(calendarId, made.uid, kept.ours)
  return { mail: result?.mail ?? [], uid: made?.uid ?? null }
}

/** The event a source made, `{ href }` or `{ uid }`, as the calendar has it once fetched: { uid }, or null if it isn't there. */
function madeIn(calendarId, made) {
  const found = data()
    .prepare('SELECT uid FROM occurrences WHERE calendar = ? AND (href = ? OR uid = ?) LIMIT 1')
    .get(calendarId, made?.href ?? '', made?.uid ?? '')
  if (found || !made?.href) return found ?? null
  // A Microsoft series is the resources of its occurrences, each of which names it.
  const occurrence = data().prepare('SELECT href FROM resources WHERE calendar = ? AND instr(ics, ?) > 0 LIMIT 1').get(calendarId, `${mscal.SERIES}:${made.href}`)
  return (occurrence && data().prepare('SELECT uid FROM occurrences WHERE calendar = ? AND href = ? LIMIT 1').get(calendarId, occurrence.href)) ?? null
}

/**
 * The event whose invitation to `address` came back (bounce.js): the one `uid` names, when the report carries it, else of
 * those that invite that address, the next from `at`, or the last before. Its first occurrence as `between` gives it, with
 * its description; null for none.
 */
export function invitationTo(address, { uid, at = Date.now() } = {}) {
  const found = data()
    .prepare('SELECT calendar, ics FROM resources WHERE instr(lower(ics), ?) > 0')
    .all(address.toLowerCase())
    .flatMap((r) => (calendarOf(r.ics)?.events ?? []).filter((e) => !first(e, 'RECURRENCE-ID')).map((e) => ({ calendar: r.calendar, read: readEvent(e, calendarOf(r.ics).zones) })))
    .filter(({ read }) => read && (uid ? read.uid === uid : read.attendees.some((g) => g.address?.toLowerCase() === address.toLowerCase())))
    .map(({ calendar, read }) => ({ occurrence: occurrenceOf(calendar, read.uid), description: read.description }))
    .filter((f) => f.occurrence)
  const ahead = found.filter((f) => Date.parse(f.occurrence.start) >= at).sort((a, b) => Date.parse(a.occurrence.start) - Date.parse(b.occurrence.start))
  const best = ahead[0] ?? found.sort((a, b) => Date.parse(b.occurrence.start) - Date.parse(a.occurrence.start))[0]
  return best ? { ...best.occurrence, description: best.description } : null
}

/** The first occurrence of the event `uid` in a calendar, as `between` gives it; null once it has gone. */
export function occurrenceOf(calendarId, uid) {
  const row = data().prepare('SELECT * FROM occurrences WHERE calendar = ? AND uid = ? ORDER BY start_ms LIMIT 1').get(calendarId, uid)
  return row ? shape(row) : null
}

/** Whether a calendar was fetched the last time it was asked for: one that failed has its error kept. */
export const fetched = (id) => Boolean(calendarRow(id)?.checked) && !calendarRow(id)?.error

/**
 * A draft whose rule ends as its times are given (see untilFor), those of `event` where the draft gives none. A timed event
 * that repeats is given a zone, this Mac's where it has none, or its occurrences would keep their UTC time through a change
 * to summer time and move on the clock.
 */
function ruled(draft, event) {
  if (!draft.repeat) return draft
  const allDay = draft.allDay ?? event.allDay
  const zone = draft.timeZone ?? event.timeZone ?? (allDay ? undefined : Intl.DateTimeFormat().resolvedOptions().timeZone)
  return { ...draft, ...(zone && !allDay && draft.start && { timeZone: zone }), repeat: untilFor(draft.repeat, { allDay, zone }) }
}

/**
 * Changes an occurrence: of a repeating event's, `which` 'one' changes it alone, 'following' it and those after it, 'all'
 * every one; returns { mail }.
 */
export async function change(id, patch, { which = 'all' } = {}) {
  const resource = resourceFor(id)
  const read = event(id)
  // As in Google and Outlook, only its organizer changes an event; a guest answers it.
  if (!read.mine) throw new Error(t('Only its organizer can change this event. You can answer it, or copy it into your own calendar.'))
  const { calendar, account, kind, writer } = writerFor(resource.calendar)
  const kept = Array.isArray(patch.reminders) ? keptBy(kind, patch.reminders) : null
  // The reminders Dispatch keeps are for the event the change leaves them with: the new one, for an occurrence and those after it.
  const ours = kept ? kept.ours : ownReminders(calendar.id, resource.uid)
  if (kept && which !== 'following') keepReminders(calendar.id, resource.uid, kept.ours)
  const result = await writer.update(account, calendar, resource, ruled(kept ? { ...patch, reminders: kept.theirs } : patch, read), { which: resource.repeats ? which : 'all' })
  log.info('calendars: event changed', { calendar: calendar.id, which })
  await refresh(calendar.id)
  if (which === 'following') {
    const made = result?.made && madeIn(calendar.id, result.made)
    if (made) keepReminders(calendar.id, made.uid, ours)
    else if (kept) keepReminders(calendar.id, resource.uid, kept.ours)
  }
  return { mail: result?.mail ?? [] }
}

/** Deletes an occurrence; of a repeating event's, `which` as `change` has it; returns { mail }. */
export async function remove(id, { which = 'all', untold = [] } = {}) {
  const resource = resourceFor(id)
  // An invitation is declined rather than deleted, as Google and Outlook do, unless it was called off.
  const read = event(id)
  if (!read.mine && !read.cancelled) throw new Error(t('Only its organizer can delete this event. Answer No to decline it.'))
  const { calendar, account, writer } = writerFor(resource.calendar)
  // Guests `untold`, whose invitation came back, aren't told it is off; with only them invited, nobody is.
  const result = await writer.remove(account, calendar, resource, { which: resource.repeats ? which : 'all', untold })
  if (which === 'all' || !resource.repeats) keepReminders(calendar.id, resource.uid, [])
  log.info('calendars: event deleted', { calendar: calendar.id, which, untold: untold.length })
  await refresh(calendar.id)
  return { mail: result?.mail ?? [] }
}

/** Answers an invitation in a calendar: accepted, tentative or declined; returns { mail }. */
export async function respond(id, answer) {
  if (!['accepted', 'tentative', 'declined'].includes(answer)) throw new Error(t('That is not an answer.'))
  const resource = resourceFor(id)
  const calendar = calendarRow(resource.calendar)
  const account = calendar && ownerOf(calendar.source)
  const writer = writerOf(kindOf(calendar?.source))
  if (!account || calendar.source === SUBSCRIPTION || !writer) throw new Error(t('That invitation cannot be answered from its calendar.'))
  const result = await writer.respond(account, calendar, resource, answer)
  log.info('calendars: invitation answered', { calendar: calendar.id, answer })
  await refresh(calendar.id)
  return { mail: result?.mail ?? [] }
}

/**
 * The occurrence a mail about a called-off event stands for, among those its calendar server has marked called off in
 * the account's own calendars, as `between` gives it: the event `uid`, at `start` when it has more than one; or, for an
 * Outlook mail that carries no invitation, the one titled one of `titles` whose organizer is `organizer`, and that starts
 * at `start` when Exchange gives when. Null unless
 * exactly one is found, so that a mail never stands for an event it is not about.
 */
export function cancelledIn(accountId, { uid, start, titles = [], organizer } = {}) {
  const rows = data()
    .prepare(`SELECT o.* FROM occurrences o JOIN calendars c ON c.id = o.calendar WHERE c.source = ? AND o.status = 'cancelled'`)
    .all(accountId)
  let found = []
  if (uid) {
    found = rows.filter((r) => r.uid === uid)
    if (found.length > 1 && start) found = found.filter((r) => r.start === start || r.start_ms === Date.parse(start))
  } else if (organizer) {
    const named = new Set(titles.map((t) => String(t ?? '').trim()).filter(Boolean))
    found = rows.filter((r) => named.has(r.summary.trim()) && (!start || r.start_ms === Date.parse(start)) && event(idOf(r))?.organizer?.address?.toLowerCase() === organizer.toLowerCase())
  }
  return found.length === 1 ? shape(found[0]) : null
}

/** The first occurrence of the event `uid` in an account's calendars that can answer for it, by ID; null when none has it. */
export function inCalendar(accountId, uid) {
  const row = data()
    .prepare(
      `SELECT o.calendar, o.href, o.uid, o.key FROM occurrences o JOIN calendars c ON c.id = o.calendar
       WHERE c.source = ? AND o.uid = ? AND o.answer IS NOT NULL ORDER BY o.start_ms LIMIT 1`,
    )
    .get(accountId, uid)
  return row && writerOf(kindOf(accountId)) ? idOf(row) : null
}

// CalDAV: the resource is written whole, and guests are mailed unless the server tells them itself.

const meOf = (account) => ({ name: account.name ?? '', address: account.email })
const absoluteHref = (calendar, href) => new URL(href, calendar.remote).href

async function davCreate(account, calendar, draft) {
  const { uid, ics } = newEvent(draft, { organizer: meOf(account) })
  await caldav.put(account, caldav.hrefFor(calendar.remote, uid), ics)
  return { uid, mail: await invitations(account, calendar, ics, uid, { guests: guestsOf(ics, uid, account.email) }) }
}

async function davUpdate(account, calendar, resource, patch, { which }) {
  // From an occurrence on, the event ends before it and another takes over, made beside it, whose guests are asked to it.
  const split = which === 'following' && splitEvent(resource.ics, resource, patch, { organizer: meOf(account) })
  if (split) {
    await caldav.put(account, absoluteHref(calendar, resource.href), split.ics, { etag: resource.etag, create: false })
    await caldav.put(account, caldav.hrefFor(calendar.remote, split.made.uid), split.made.ics)
    const made = { uid: split.made.uid }
    if (!organizes(split.ics, resource.uid, account.email)) return { mail: [], made }
    return {
      made,
      mail: [
        ...(await invitations(account, calendar, split.ics, resource.uid, { guests: guestsOf(split.ics, resource.uid, account.email) })),
        ...(await invitations(account, calendar, split.made.ics, split.made.uid, { guests: guestsOf(split.made.ics, split.made.uid, account.email) })),
      ],
    }
  }
  if (which === 'following') which = 'all'
  const before = guestsOf(resource.ics, resource.uid, account.email)
  const { ics, moved } = changeEvent(resource.ics, resource, patch, { which, organizer: meOf(account) })
  await caldav.put(account, absoluteHref(calendar, resource.href), ics, { etag: resource.etag, create: false })
  if (!organizes(ics, resource.uid, account.email)) return { mail: [] }
  const guests = guestsOf(ics, resource.uid, account.email)
  const gone = before.filter((b) => !guests.some((g) => g.address === b.address))
  const added = guests.filter((g) => !before.some((b) => b.address === g.address))
  const told = moved || Array.isArray(patch.guests) || typeof patch.summary === 'string' ? guests : added
  return { mail: [...(await invitations(account, calendar, ics, resource.uid, { guests: told })), ...(await invitations(account, calendar, resource.ics, resource.uid, { guests: gone, method: 'CANCEL' }))] }
}

async function davRemove(account, calendar, resource, { which, untold = [] }) {
  // From an occurrence on, the event ends before it; guests hear of it as a change to the event, as it is.
  const ended = which === 'following' && endingBefore(resource.ics, resource)
  if (ended) {
    await caldav.put(account, absoluteHref(calendar, resource.href), ended, { etag: resource.etag, create: false })
    if (!organizes(ended, resource.uid, account.email)) return { mail: [] }
    return { mail: await invitations(account, calendar, ended, resource.uid, { guests: guestsOf(ended, resource.uid, account.email).filter((g) => !untold.includes(g.address)) }) }
  }
  const ics = resource.repeats && which === 'one' ? withoutOccurrence(resource.ics, resource) : null
  if (ics) await caldav.put(account, absoluteHref(calendar, resource.href), ics, { etag: resource.etag, create: false })
  else await caldav.remove(account, absoluteHref(calendar, resource.href), { etag: resource.etag, create: false })
  if (!organizes(resource.ics, resource.uid, account.email)) return { mail: [] }
  const guests = guestsOf(resource.ics, resource.uid, account.email).filter((g) => !untold.includes(g.address))
  if (!guests.length) return { mail: [] }
  return { mail: await invitations(account, calendar, resource.ics, resource.uid, { guests, method: 'CANCEL', key: ics ? resource.key : null }) }
}

async function davRespond(account, calendar, resource, answer) {
  const mine = new Set(addressesOf(account))
  const ics = answerIn(resource.ics, resource.uid, mine, answer)
  if (!ics) throw new Error(t('You are not invited to that event.'))
  await caldav.put(account, absoluteHref(calendar, resource.href), ics, { etag: resource.etag, create: false })
  const read = readEvent(calendarOf(ics).events.find((e) => text(e, 'UID') === resource.uid), calendarOf(ics).zones)
  const organizer = read?.organizer
  if (!organizer?.address || (await caldav.schedules(account, calendar.remote))) return { mail: [] }
  // The answer is from the address invited, which may be another of the account's than its own.
  const invited = read.attendees.find((a) => mine.has(a.address))
  const alias = invited && invited.address !== account.email.toLowerCase() && invited
  const named = alias && (await identities(account).catch(() => [])).find((i) => i.email === alias.address)?.name
  const me = alias ? { name: named || alias.name || account.name || '', address: alias.address } : meOf(account)
  return { mail: [{ method: 'REPLY', ics: replyTo(ics, me, answer), to: [organizer], summary: text(calendarOf(ics).events[0], 'SUMMARY'), ...(alias && { from: me.address }) }] }
}

/** What to mail `guests` of an event of one's own: its invitation, or that it is called off, unless the server mails them. */
async function invitations(account, calendar, ics, uid, { guests, method = 'REQUEST', key = null }) {
  if (!guests.length || (await caldav.schedules(account, calendar.remote))) return []
  const read = calendarOf(ics)
  const summary = text(read.events.find((e) => text(e, 'UID') === uid) ?? read.events[0], 'SUMMARY')
  return [{ method, ics: requestFor(ics, uid, { method, key }), to: guests, summary }]
}

// --- Reminders

/**
 * When a reminder `ms` before an occurrence comes: for an all-day one, on the clock from its day's midnight, so that the
 * day before at 9:00 is 9:00 also when the clocks change between; the SQL looking for them allows the hour that makes.
 */
function alarmAt(o, ms) {
  if (!o.all_day) return o.start_ms - ms
  const at = new Date(o.start_ms)
  at.setMinutes(at.getMinutes() - Math.round(ms / 60_000))
  return at.getTime()
}

/**
 * The occurrences to remind of whose time to remind came after `since` and by `until` (ms), by any of their reminders, in
 * the calendars shown, but those called off or declined, and those over by `until`, as after the Mac slept through them;
 * one begun and still on is told of, as it may still be joined: those Dispatch keeps too.
 */
export function due(since, until) {
  const skip = new Set(calendarChoices().hidden)
  const ask = data().prepare(
    `SELECT * FROM occurrences WHERE end_ms > ? AND start_ms - coalesce(lead, CASE WHEN all_day THEN NULL ELSE ? END) <= ? + 3600000
     AND status != 'cancelled' AND (answer IS NULL OR answer != 'declined') ORDER BY start_ms`,
  )
  // Those Dispatch keeps reminders of, which may come further ahead than their own.
  const askOurs = data().prepare(
    `SELECT * FROM occurrences WHERE calendar = ? AND uid = ? AND end_ms > ? AND start_ms <= ? AND status != 'cancelled' AND (answer IS NULL OR answer != 'declined')`,
  )
  const ours = Object.entries(calendarChoices().reminders ?? {}).flatMap(([calendar, uids]) =>
    Object.entries(uids).flatMap(([uid, minutes]) => askOurs.all(calendar, uid, until, until + Math.max(0, ...minutes) * 60_000 + 3_600_000)),
  )
  const seen = new Set()
  return [...ask.all(until, REMINDER, until), ...ours]
    .filter((o) => !skip.has(o.calendar))
    .filter((o) => !seen.has(idOf(o)) && seen.add(idOf(o)))
    .sort((a, b) => a.start_ms - b.start_ms)
    .flatMap((o) => {
      const alarms = alarmsFor(o) ?? (o.all_day ? [] : [REMINDER])
      // Two of its reminders due at once remind once.
      if (!alarms.some((ms) => alarmAt(o, ms) > since && alarmAt(o, ms) <= until)) return []
      return [{ ...shape(o), meeting: event(idOf(o))?.meeting ?? null }]
    })
}
