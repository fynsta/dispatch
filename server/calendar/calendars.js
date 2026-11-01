import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { calendarChoices, saveCalendarChoices } from './choices.js'
import { listAccounts } from '../accounts/accounts.js'
import * as caldav from './caldav.js'
import * as gcal from './gcal.js'
import { addressesOf } from '../accounts/identities.js'
import * as mscal from './mscal.js'
import { FROM_GMAIL, NO_ALARM } from './events.js'
import { calendarOf, DAY, duration, first, readEvent, text } from './ical.js'
import * as log from '../log.js'
import { dataDir } from '../platform.js'
import { during } from '../stalls.js'
import { openStore } from '../store.js'
import { expand } from './recur.js'
import { t } from '../words.js'
import { addressOf, fromFile, get, hostOf, subscriptionCalendars, subscriptionChanges } from './subscriptions.js'
import { davCreate, davRemove, davRespond, davUpdate } from './davWriting.js'
import { held, retry, standsIn, waitsIn } from './writing.js'
import { event } from './reading.js'
import { onChange as onReach } from '../mail/reach.js'
import * as scheduler from '../scheduler.js'
import { languagesOf, patternsFor } from '../mail/languages.js'
import { sameName } from '../bookings/bookings.js'
import { matchesStay } from '../bookings/hotels.js'
import * as birthdays from './birthdays.js'
import { BIRTHDAYS } from './birthdays.js'

export { change, create, onWrite, remove, respond, settled, writable } from './writing.js'
export { answerOf, event, meetingLink, search } from './reading.js'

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
// without summer time; 8 for every reminder an event has, where only the first was kept. 9 only adds `waiting`, which a
// file of 8 may have already; 10 for the events Gmail made, without the note Google gives in place of what they say; 11
// adds `booked`; 12 leaves out the birthdays Google makes, which the Birthdays calendar has; 13 adds a stay's times to `booked`.
const VERSION = 13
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
  -- Which message booked an event, by the event's UID, the booking's kind (flights, hotels, …), once found (see links.js);
  -- for a stay, when one may check in and must check out, as JSON, where the mail gives the times.
  CREATE TABLE booked (uid TEXT PRIMARY KEY, account TEXT NOT NULL, message_id TEXT NOT NULL, kind TEXT NOT NULL, times TEXT);
`
// What is to be done at a calendar's server, in order (see writing.js): the user's, so kept when the copy is made again.
const WAITING =
  'CREATE TABLE IF NOT EXISTS waiting (seq INTEGER PRIMARY KEY AUTOINCREMENT, calendar TEXT NOT NULL, action TEXT NOT NULL)'
export const MONTH = 30 * DAY
// Occurrences are kept from this long ago to this far ahead, and worked out again a month after.
const BEHIND = 6 * MONTH
const AHEAD = 18 * MONTH
// A subscription is fetched every hour and an account's calendars every five minutes; after failing, twice as long each time, up to a day.
const EVERY = { subscription: 3600_000, account: 5 * 60_000 }
const LONGEST = 24 * 3600_000
export const SUBSCRIPTION = 'subscription'

let db = null
const kinds = {
  [SUBSCRIPTION]: { calendars: subscriptionCalendars, changes: subscriptionChanges },
  [BIRTHDAYS]: { calendars: birthdays.calendars, changes: birthdays.changes },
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

/** Opens calendars.db, in `dir` or the copy's folder, making it again but `waiting` when it was made by another version. */
export function open(dir = join(dataDir(), 'cache')) {
  if (db) return db
  db = openStore(join(dir, 'calendars.db'), {
    version: VERSION,
    schema: `${SCHEMA}${WAITING};`,
    migrations: { 9: WAITING },
    rebuildable: true,
    keep: ['waiting'],
  })
  return db
}

export function close() {
  db?.close()
  db = null
}

export const data = () => db ?? open()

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

/**
 * Names, colors or hides a calendar, in Dispatch alone: `name` '' gives back the server's name, `color` null its color.
 * @param {string} id
 * @param {import('../api/calendar.js').Routes['PATCH /api/calendars/:id']['body']} changed
 */
export function update(id, { name, color, hidden }) {
  if (!data().prepare('SELECT 1 FROM calendars WHERE id = ?').get(id))
    throw new Error(t('That calendar no longer exists.'))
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
export async function subscribe(address, { name } = /** @type {{ name?: string }} */ ({})) {
  const url = addressOf(address)
  const { subscriptions } = calendarChoices()
  const known = subscriptions.find((s) => s.url === url)
  const followed = list().find((c) => c.id === known?.id)?.name
  if (known)
    throw new Error(
      followed ? t('You already follow {name}.', { name: followed }) : t('You already follow that calendar.'),
    )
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
    for (const table of ['occurrences', 'resources', 'waiting'])
      db.prepare(`DELETE FROM ${table} WHERE calendar = ?`).run(id)
    db.prepare('DELETE FROM calendars WHERE id = ?').run(id)
  })
}

export const calendarRow = (id) => data().prepare('SELECT * FROM calendars WHERE id = ?').get(id)
const idFor = (source, remote) => `${source}:${createHash('sha1').update(remote).digest('hex').slice(0, 12)}`

/** Keeps a row for each calendar a source has; with `prune`, drops those it no longer has. */
/** Keeps the calendars a source has, and with `prune` drops those it no longer has; returns whether any came or went. */
function ensureRows(source, found, { id = (c) => idFor(source, c.remote), prune = false } = {}) {
  return inTransaction(() => {
    const ids = new Set()
    const before = new Set(
      db
        .prepare('SELECT id FROM calendars WHERE source = ?')
        .all(source)
        .map((c) => c.id),
    )
    for (const calendar of found) {
      const calendarId = id(calendar)
      ids.add(calendarId)
      db.prepare(
        `INSERT INTO calendars (id, source, remote, name, color, writable) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET remote = excluded.remote, name = excluded.name, color = coalesce(excluded.color, color), writable = excluded.writable`,
      ).run(calendarId, source, calendar.remote, calendar.name, calendar.color ?? null, calendar.writable ? 1 : 0)
    }
    const gone = prune ? [...before].filter((old) => !ids.has(old)) : []
    for (const old of gone)
      for (const table of ['occurrences', 'resources', 'calendars'])
        db.prepare(`DELETE FROM ${table} WHERE ${table === 'calendars' ? 'id' : 'calendar'} = ?`).run(old)
    return gone.length > 0 || [...ids].some((i) => !before.has(i))
  })
}

const subscriptionRows = (subscriptions) =>
  ensureRows(
    SUBSCRIPTION,
    subscriptions.flatMap((s) => subscriptionCalendars(s).map((c) => ({ ...c, id: s.id }))),
    { id: (c) => c.id, prune: true },
  )

// --- Occurrences

/** The span occurrences are kept for, as { from, to } in ms, moved on once a month has passed and worked out again. */
export function kept(now = Date.now()) {
  const saved = data().prepare("SELECT value FROM meta WHERE key = 'window'").get()
  const window = saved && JSON.parse(saved.value)
  if (window && now - BEHIND - window.from < MONTH && now - BEHIND >= window.from) return window
  const fresh = { from: now - BEHIND, to: now + AHEAD }
  inTransaction(() => {
    db.prepare(
      "INSERT INTO meta (key, value) VALUES ('window', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    ).run(JSON.stringify(fresh))
    db.exec('DELETE FROM occurrences')
    for (const resource of db.prepare('SELECT calendar, href, ics FROM resources').all()) store(resource, fresh)
  })
  return fresh
}

/** Whose answers count in a calendar: the addresses of the account it belongs to, its own and the others it sends from. */
export const ownersOf = (source) => {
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

/** The occurrences an iCalendar text makes between two instants, with what the views show of each; `subscribed` for a subscription's. */
export function occurrencesIn(ics, from, to, me = new Set(), subscribed = false) {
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

/** Whether an event is its calendar owner's own: one they organize, or that nobody does; else an invitation. */
export const isMine = (event, me) => {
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
export const ownReminders = (calendar, uid) => calendarChoices().reminders?.[calendar]?.[uid] ?? []

export function keepReminders(calendar, uid, minutes) {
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
export const msOf = (at) => (at.length === 10 ? new Date(`${at}T00:00:00`).getTime() : Date.parse(at))

/** Names an occurrence for the UI, and reads that name back. */
export const idOf = (o) => Buffer.from(JSON.stringify([o.calendar, o.href, o.uid, o.key])).toString('base64url')
export function fromId(id) {
  try {
    const [calendar, href, uid, key] = JSON.parse(Buffer.from(String(id), 'base64url').toString())
    return { calendar, href, uid, key }
  } catch {
    return null
  }
}

export const shape = (o) => ({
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
  ...(o.calendar.startsWith(`${BIRTHDAYS}:`) && { kind: 'birthday' }),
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
      .prepare(
        'SELECT * FROM occurrences WHERE start_ms < ? AND max(end_ms, start_ms + 1) > ? ORDER BY start_ms, all_day DESC, end_ms',
      )
      .all(to, from)
  } else {
    const sources = Object.fromEntries(
      data()
        .prepare('SELECT id, source FROM calendars')
        .all()
        .map((c) => [c.id, c.source]),
    )
    found = data()
      .prepare('SELECT calendar, href, ics FROM resources')
      .all()
      .flatMap((r) =>
        occurrencesIn(r.ics, from, to, ownersOf(sources[r.calendar]), sources[r.calendar] === SUBSCRIPTION).map(
          (o) => ({ ...o, calendar: r.calendar, href: r.href }),
        ),
      )
      .sort((a, b) => a.startMs - b.startMs || Number(b.allDay) - Number(a.allDay) || a.endMs - b.endMs)
  }
  return found.filter((o) => !skip.has(o.calendar)).map(shape)
}

/** What takes up the time from `start` to `end` (ISO instants), but the event `uid`: timed, busy occurrences only. */
export function clashes(start, end, { uid } = /** @type {{ uid?: string }} */ ({})) {
  const [from, to] = [Date.parse(start), Date.parse(end)]
  if (!(from < to)) return []
  return between(from, to).filter(
    (o) => !o.allDay && o.busy && o.uid !== uid && msOf(o.start) < to && msOf(o.end) > from,
  )
}

// --- Syncing

/** Takes a resource out of a calendar's copy, with its occurrences. */
function unkeep(calendarId, href) {
  db.prepare('DELETE FROM resources WHERE calendar = ? AND href = ?').run(calendarId, href)
  db.prepare('DELETE FROM occurrences WHERE calendar = ? AND href = ?').run(calendarId, href)
}

/** @typedef {{ href: string, etag?: string | null, ics: string }} Resource */

/**
 * Keeps a resource in a calendar's copy, and works out its occurrences again; `etag` undefined keeps the one it had.
 * @param {string} calendarId
 * @param {Resource} resource
 * @param {{ from: number, to: number }} window
 */
function keep(calendarId, { href, etag, ics }, window) {
  db.prepare(
    'INSERT INTO resources (calendar, href, etag, ics) VALUES (?, ?, ?, ?) ON CONFLICT (calendar, href) DO UPDATE SET ics = excluded.ics' +
      (etag === undefined ? '' : ', etag = excluded.etag'),
  ).run(calendarId, href, etag ?? null, ics)
  db.prepare('DELETE FROM occurrences WHERE calendar = ? AND href = ?').run(calendarId, href)
  store({ calendar: calendarId, href, ics }, window)
}

/**
 * Changes a calendar's copy as a write will leave it at its server (see writing.js): resources `set`, { href, ics }, and
 * those `dropped`, by href.
 */
export function putInCopy(calendarId, { set = [], dropped = [] }) {
  const window = kept()
  inTransaction(() => {
    for (const href of dropped) unkeep(calendarId, href)
    for (const resource of set) keep(calendarId, { href: resource.href, ics: resource.ics }, window)
  })
}

/**
 * Takes what a source says changed into a calendar: its resources, their occurrences, and its cursor for next time. Those
 * whose href `dropped` says (writing.js's stand-ins) go too.
 * @param {{ id: string }} calendar
 * @param {{ cursor?: string | null, name?: string, color?: string | null, all?: Resource[], changed?: Resource[], removed?: string[] }} changes
 * @param {(href: string) => boolean} [dropped]
 */
function apply(calendar, { cursor, name, color, all, changed = [], removed = [] }, dropped = () => false) {
  const window = kept()
  inTransaction(() => {
    const hrefs = new Set(all?.map((r) => r.href))
    for (const { href } of db.prepare('SELECT href FROM resources WHERE calendar = ?').all(calendar.id))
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

/** Who owns the calendars of a source: a subscription, or an account. */
export function ownerOf(source, id) {
  if (source === SUBSCRIPTION) return calendarChoices().subscriptions.find((s) => s.id === id) ?? null
  if (source === BIRTHDAYS) return {}
  return listAccounts().find((a) => a.id === source) ?? null
}

export const kindOf = (source) =>
  source === SUBSCRIPTION || source === BIRTHDAYS
    ? source
    : accountKinds().find((k) => kinds[k].of(ownerOf(source)))

/** The kinds of source that are accounts'. */
const accountKinds = () => /** @type {(keyof typeof kinds)[]} */ (Object.keys(kinds)).filter((k) => k !== SUBSCRIPTION && k !== BIRTHDAYS)

/**
 * Fetches what changed in one calendar; returns whether anything did. One with changes waiting for its server is left as the
 * copy has it, but by the queue itself (`queue`), which has it fetched once they are done, and its stand-ins dropped for
 * what the server made of them. One without a cursor (see fetchWhole) is fetched whole, its etags too.
 */
export async function refresh(id, { queue = false } = {}) {
  const calendar = calendarRow(id)
  if (!calendar) return false
  const again = !calendar.cursor
  // What waits for its server is tried again instead, which has the calendar fetched after.
  if (!queue && held(id)) return (await retry(id), false)
  const kind = kindOf(calendar.source)
  const owner = ownerOf(calendar.source, id)
  if (!kind || !owner) return false
  const key = `calendars ${id}`
  // The addresses an answer counts for are read again, as one may have been added since.
  owners.delete(calendar.source)
  try {
    const etags = again
      ? {}
      : Object.fromEntries(
          data()
            .prepare('SELECT href, etag FROM resources WHERE calendar = ?')
            .all(id)
            .map((r) => [r.href, r.etag]),
        )
    const stored = (href) =>
      data().prepare('SELECT ics FROM resources WHERE calendar = ? AND href = ?').get(id, href)?.ics
    const changes = await kinds[kind].changes(owner, { ...calendar, etags, stored })
    // Changed meanwhile, it waits for the fetch the queue has done once that change is.
    if (queue ? waitsIn(id) : held(id)) return false
    const changed = apply(calendar, changes, queue ? standsIn : undefined)
    if (log.recovered(key)) log.info('calendars: working again', { calendar: id })
    return changed
  } catch (error) {
    // A calendar deleted at the account's host is not found there any more: ask the account which ones it still has.
    if (
      [404, 410].includes(error.status) &&
      calendar.source !== SUBSCRIPTION &&
      (await discover(calendar.source)) &&
      !calendarRow(id)
    )
      return true
    data()
      .prepare('UPDATE calendars SET checked = ?, failures = failures + 1, error = ? WHERE id = ?')
      .run(new Date().toISOString(), error.message, id)
    log.failing(key, 'calendars: could not fetch', { calendar: id, error })
    return false
  }
}

/**
 * Has a calendar fetched whole the next time it is fetched, and each time after until that works: what the copy changed
 * first may not be what its server says has changed since its cursor.
 */
export const fetchWhole = (id) => data().prepare('UPDATE calendars SET cursor = NULL WHERE id = ?').run(id)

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
  // Whether anyone's birthday is known, for the Birthdays calendar to be there or not.
  if (!source || source === BIRTHDAYS)
    changed = ensureRows(BIRTHDAYS, await birthdays.calendars().catch((error) => (log.warn('calendars: could not read the birthdays', { error }), [])), { prune: true }) || changed
  for (const account of listAccounts().filter((a) => !source || a.id === source)) {
    const kind = accountKinds().find((k) => kinds[k].of(account))
    if (!kind) continue
    try {
      changed = ensureRows(account.id, await kinds[kind].calendars(account), { prune: true }) || changed
    } catch (error) {
      log.failing(`calendars ${account.id}`, 'calendars: could not list an account’s calendars', {
        account: account.id,
        error,
      })
    }
  }
  return changed
}

let timer = null
// Until when (ms) each account's calendars are fetched every round, by account (see hurry).
const hurried = new Map()
// Stops hearing of accounts' servers coming back (see start).
let unheard = () => {}

/** Fetches each calendar when it is due, one at a time, and calls `onChange` when any changed. */
export function start(onChange) {
  if (timer?.running) return
  let busy = false
  let listed = 0
  const round = async () => {
    if (busy) return
    busy = true
    try {
      let changed = false
      if (Date.now() - listed > LONGEST / 4) ((changed = await discover()), (listed = Date.now()))
      for (const calendar of data().prepare('SELECT id, source, checked, failures FROM calendars').all()) {
        const every = hurried.get(calendar.source) > Date.now() ? 0 : EVERY[calendar.source === SUBSCRIPTION ? SUBSCRIPTION : 'account']
        const wait = Math.min(every * 2 ** calendar.failures, LONGEST)
        if (waitsIn(calendar.id) || !calendar.checked || Date.parse(calendar.checked) + wait <= Date.now())
          changed = (await refresh(calendar.id)) || changed
      }
      if (changed) onChange()
    } catch (error) {
      log.warn('calendars: could not check', { error })
    } finally {
      busy = false
    }
  }
  const marked = () => during('calendars', round)
  marked()
  timer = scheduler.every(60_000, marked)
  // An account whose mail server answers again likely has its calendars' back too: what waits for them is tried at once.
  unheard = onReach((accountId, up) => {
    if (!up) return
    for (const { id } of data().prepare('SELECT id FROM calendars WHERE source = ?').all(accountId))
      if (waitsIn(id)) retry(id)
  })
}

/**
 * Fetches an account's calendars each minute rather than every five, until `until` (ms): while a booking waits for the event
 * Gmail makes of it, so that it shows as soon as Gmail has.
 */
export function hurry(source, until) {
  for (const [id, at] of hurried) if (at <= Date.now()) hurried.delete(id)
  hurried.set(source, Math.max(hurried.get(source) ?? 0, until))
}

/**
 * Fetches now what may have changed: one source's calendars, such as an account's when an invitation comes, or all of them.
 * With `list`, or for all of them, asks first which calendars there are.
 */
export async function refreshNow(source, { list = !source } = {}) {
  let changed = list ? await discover(source) : false
  for (const { id } of data()
    .prepare(`SELECT id FROM calendars${source ? ' WHERE source = ?' : ''}`)
    .all(...(source ? [source] : [])))
    changed = (await refresh(id)) || changed
  return changed
}

export function stop() {
  timer?.stop()
  timer = null
  unheard()
}

// --- Writing

/*
 * Events made, changed, deleted and answered in a calendar of an account, through its source (see writing.js, which keeps
 * them in the copy first). A CalDAV server that does not schedule leaves telling guests to Dispatch: what to mail is
 * returned as `mail`, [{ method, ics, to: [{ name, address }], summary }], for the account to send.
 */

const writers = {
  caldav: { create: davCreate, update: davUpdate, remove: davRemove, respond: davRespond },
  google: gcal,
  microsoft: mscal,
}
// A source added by addSource writes with its own create, update, remove and respond, if it has them. Google's and
// Microsoft's also say when guests are busy (`busy`, see freebusy.js).
export const writerOf = (kind) => writers[kind] ?? (kinds[kind]?.create ? kinds[kind] : null)

/**
 * The event whose invitation to `address` came back (bounce.js): the one `uid` names, when the report carries it, else of
 * those that invite that address, the next from `at`, or the last before. Its first occurrence as `between` gives it, with
 * its description; null for none.
 */
export function invitationTo(address, { uid, at = Date.now() } = /** @type {{ uid?: string | null, at?: number }} */ ({})) {
  const found = data()
    .prepare('SELECT calendar, ics FROM resources WHERE instr(lower(ics), ?) > 0')
    .all(address.toLowerCase())
    .flatMap((r) =>
      (calendarOf(r.ics)?.events ?? [])
        .filter((e) => !first(e, 'RECURRENCE-ID'))
        .map((e) => ({ calendar: r.calendar, read: readEvent(e, calendarOf(r.ics).zones) })),
    )
    .filter(
      ({ read }) =>
        read &&
        (uid ? read.uid === uid : read.attendees.some((g) => g.address?.toLowerCase() === address.toLowerCase())),
    )
    .map(({ calendar, read }) => ({ occurrence: occurrenceOf(calendar, read.uid), description: read.description }))
    .filter((f) => f.occurrence)
  const ahead = found
    .filter((f) => Date.parse(f.occurrence.start) >= at)
    .sort((a, b) => Date.parse(a.occurrence.start) - Date.parse(b.occurrence.start))
  const best = ahead[0] ?? found.sort((a, b) => Date.parse(b.occurrence.start) - Date.parse(a.occurrence.start))[0]
  return best ? { ...best.occurrence, description: best.description } : null
}

/** The first occurrence of the event `uid` in a calendar, as `between` gives it; null once it has gone. */
export function occurrenceOf(calendarId, uid) {
  const row = data()
    .prepare('SELECT * FROM occurrences WHERE calendar = ? AND uid = ? ORDER BY start_ms LIMIT 1')
    .get(calendarId, uid)
  return row ? shape(row) : null
}

/** Whether a calendar was fetched the last time it was asked for: one that failed has its error kept. */
export const fetched = (id) => Boolean(calendarRow(id)?.checked) && !calendarRow(id)?.error

/**
 * The occurrence a mail about a called-off event stands for, among those its calendar server has marked called off in
 * the account's own calendars, as `between` gives it: the event `uid`, at `start` when it has more than one; or, for an
 * Outlook mail that carries no invitation, the one titled one of `titles` whose organizer is `organizer`, and that starts
 * at `start` when Exchange gives when. Null unless
 * exactly one is found, so that a mail never stands for an event it is not about.
 */
export function cancelledIn(accountId, { uid, start, titles = [], organizer } = /** @type {{ uid?: string, start?: string, titles?: string[], organizer?: string }} */ ({})) {
  const rows = data()
    .prepare(
      `SELECT o.* FROM occurrences o JOIN calendars c ON c.id = o.calendar WHERE c.source = ? AND o.status = 'cancelled'`,
    )
    .all(accountId)
  let found = []
  if (uid) {
    found = rows.filter((r) => r.uid === uid)
    if (found.length > 1 && start) found = found.filter((r) => r.start === start || r.start_ms === Date.parse(start))
  } else if (organizer) {
    const named = new Set(titles.map((t) => String(t ?? '').trim()).filter(Boolean))
    found = rows.filter(
      (r) =>
        named.has(r.summary.trim()) &&
        (!start || r.start_ms === Date.parse(start)) &&
        event(idOf(r))?.organizer?.address?.toLowerCase() === organizer.toLowerCase(),
    )
  }
  return found.length === 1 ? shape(found[0]) : null
}

/**
 * The occurrence Exchange links to an Outlook invitation, in the account's calendar. When it links to a series master,
 * find the occurrence at the invitation's time by the series ID kept with it.
 */
export function invitedIn(accountId, eventId, start) {
  if (!eventId) return null
  const linked = data()
    .prepare(
      `SELECT o.* FROM occurrences o JOIN calendars c ON c.id = o.calendar WHERE c.source = ? AND o.href = ? AND o.status != 'cancelled' AND o.answer IS NOT NULL`,
    )
    .all(accountId, eventId)
  if (linked.length === 1) return shape(linked[0])
  if (linked.length || !start) return null
  const occurrences = data().prepare(
    `SELECT o.*, r.ics FROM occurrences o JOIN calendars c ON c.id = o.calendar
     JOIN resources r ON r.calendar = o.calendar AND r.href = o.href
     WHERE c.source = ? AND o.start_ms = ? AND o.status != 'cancelled' AND o.answer IS NOT NULL`,
  ).all(accountId, Date.parse(start)).filter((o) => {
    const event = calendarOf(o.ics)?.events[0]
    return event && text(event, mscal.SERIES) === eventId
  })
  return occurrences.length === 1 ? shape(occurrences[0]) : null
}

/**
 * The events in all calendars for the flights `numbers` names ("QR124"), starting from `from` to `to` (ms), as Gmail puts
 * the flights of the mail it reads there, titled "Flight to Doha (QR 124)": each with the flight's number, by when it
 * starts. Those called off are left out.
 */
export function flightEvents(numbers, from, to) {
  if (!numbers.length) return []
  const wanted = new Set(numbers)
  return titled('%(%)%', from, to).flatMap((row) => {
    const number = flightOf(row.summary)
    return number && wanted.has(number.join('')) ? [{ number: number.join(''), event: bookingEvent(shape(row)) }] : []
  })
}

/** The airline and number of the flight an event's title names as Gmail titles them, ['QR', '96']; null for none. */
export function flightOf(summary) {
  const m = String(summary ?? '').match(/\(([A-Z0-9]{2}) ?0*(\d{1,4})\)\s*$/)
  return m ? [m[1], m[2]] : null
}

/**
 * The events in all calendars for hotel stays, starting from `from` to `to` (ms), as Gmail puts the stays of the mail it
 * reads there: all day from the day in to the day out, titled "Stay at Maple Inn", each with the hotel's name. Those called
 * off are left out.
 */
export function stayEvents(from, to, stays = []) {
  return titled('%', from, to).flatMap((row) => {
    const event = shape(row)
    if (!event.allDay) return []
    // An exact hotel and date match needs no translated title prefix.
    if (stays.some((stay) => matchesStay(stay, event.summary, event, true))) return [{ name: event.summary, event: bookingEvent(event) }]
    const name = stayOf(event.summary)
    return name ? [{ name, event: bookingEvent(event) }] : []
  })
}

// What a title names as Gmail titles the bookings of each kind, by the words for it (vocabulary.js).
const TITLES = { trains: 'trainTo', restaurants: 'reservationAt', appointments: 'appointmentWith' }

/**
 * The events in all calendars for the bookings of `kind` ('trains', 'restaurants', 'tickets', 'appointments'), starting
 * from `from` to `to` (ms), as Gmail puts those of the mail it reads there, each with what its title names (see trainOf,
 * tableOf and appointmentOf); for tickets, those titled by the name of one of `booked`, as Gmail titles a game or a concert
 * by its own. Those called off are left out.
 */
export function bookedEvents(kind, from, to, booked = []) {
  return titled('%', from, to).flatMap((row) => {
    const event = shape(row)
    const name = TITLES[kind] ? titledName(TITLES[kind], event.summary) : booked.some((b) => sameName(b.name, event.summary)) && event.summary
    return name ? [{ name, event: bookingEvent(event) }] : []
  })
}

/** A booking's event, with whether Gmail made it, which a card links before a copy the user added too (see bookings.js). */
const bookingEvent = (found) => ({ ...found, fromGmail: Boolean(event(found.id)?.fromGmail) })

/** Whether Gmail puts the bookings of `source`'s mail in its calendars: whether there is an event there it made. */
export const gmailMakesEvents = (source) =>
  Boolean(
    data()
      .prepare('SELECT 1 FROM resources r JOIN calendars c ON c.id = r.calendar WHERE c.source = ? AND r.ics LIKE ? LIMIT 1')
      .get(source, `%${FROM_GMAIL}%`),
  )

/** The hotel an event's title names as Gmail titles stays, "Maple Inn" of "Stay at Maple Inn"; null for none. */
export const stayOf = (summary) => titledName('stay', summary)
/** The station a train goes to, as Gmail titles its event: "München Hbf" of "Train to München Hbf"; null for none. */
export const trainOf = (summary) => titledName(TITLES.trains, summary)
/** The restaurant of a table's event, "Bellavista" of "Reservation at Bellavista"; null for none. */
export const tableOf = (summary) => titledName(TITLES.restaurants, summary)
/** Whom an appointment is with, "Swapfiets" of "Appointment with Swapfiets"; null for none. */
export const appointmentOf = (summary) => titledName(TITLES.appointments, summary)

function titledName(feature, summary) {
  const text = String(summary ?? '')
  const name = patternsFor(feature, languagesOf({ text }))
    .map((p) => text.match(p)?.[1])
    .find(Boolean)
  return name?.trim() || null
}

/**
 * The occurrences in the calendars whose title is `like` (SQL), starting from `from` to `to` (ms), but those called off:
 * those kept, or outside the kept span, as for mail from years ago, worked out from the resources whose text has such a
 * title.
 */
function titled(like, from, to) {
  const window = kept()
  if (from >= window.from && to <= window.to) {
    return data()
      .prepare(
        `SELECT * FROM occurrences WHERE status != 'cancelled' AND start_ms BETWEEN ? AND ? AND summary LIKE ? ORDER BY start_ms`,
      )
      .all(from, to, like)
  }
  const pattern = new RegExp(`^${like.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll('%', '.*')}$`, 'is')
  return data()
    .prepare(
      `SELECT r.calendar, r.href, r.ics, c.source FROM resources r JOIN calendars c ON c.id = r.calendar WHERE r.ics LIKE ?`,
    )
    .all(`%SUMMARY:${like}`)
    .flatMap((r) =>
      occurrencesIn(r.ics, from, to, ownersOf(r.source)).map((o) => ({ ...o, calendar: r.calendar, href: r.href })),
    )
    .filter((o) => o.status !== 'cancelled' && o.startMs >= from && o.startMs <= to && pattern.test(o.summary))
    .sort((a, b) => a.startMs - b.startMs)
}

/**
 * The first occurrence of the event `uid` in an account's calendars that can answer for it, by ID; null when none has it.
 * With `own`, of the account's own event, which it changes: the one `at` (an ISO time) of a repeating one, else the next.
 */
export function inCalendar(accountId, uid, { own = false, at = null } = {}) {
  const rows = data()
    .prepare(
      `SELECT o.calendar, o.href, o.uid, o.key, o.start_ms FROM occurrences o JOIN calendars c ON c.id = o.calendar
       WHERE c.source = ? AND o.uid = ? AND ${own ? 'o.mine = 1' : 'o.answer IS NOT NULL'} ORDER BY o.start_ms`,
    )
    .all(accountId, uid)
  const row = at ? rows.find((r) => msOf(r.key) === msOf(at)) : own ? (rows.find((r) => r.start_ms >= Date.now()) ?? rows.at(-1)) : rows[0]
  return row && writerOf(kindOf(accountId)) ? idOf(row) : null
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
    Object.entries(uids).flatMap(([uid, minutes]) =>
      askOurs.all(calendar, uid, until, until + Math.max(0, ...minutes) * 60_000 + 3_600_000),
    ),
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
