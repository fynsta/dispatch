import { app } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { calendarChoices, listAccounts, saveCalendarChoices } from './accounts.js'
import * as caldav from './caldav.js'
import * as gcal from './gcal.js'
import * as mscal from './mscal.js'
import { calendarOf, first, readEvent, text } from './ical.js'
import * as log from './log.js'
import { expand } from './recur.js'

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

const VERSION = 1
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

/** Lets accounts of a kind ('caldav', …) bring their calendars: `of(account)` says whether one has any, `source` is as above. */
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
  if (!data().prepare('SELECT 1 FROM calendars WHERE id = ?').get(id)) throw new Error('That calendar no longer exists.')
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
  if (known) throw new Error(`You already follow ${list().find((c) => c.id === known.id)?.name ?? 'that calendar'}.`)
  const fetched = await get(url)
  const read = calendarOf(fetched.body)
  if (!read) throw new Error(`There is no calendar at ${hostOf(url)}.`)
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

/** Whose answers count in a calendar: the addresses of the account it belongs to. */
const ownersOf = (source) => {
  const account = listAccounts().find((a) => a.id === source)
  return new Set(account ? [account.email.toLowerCase()] : [])
}
const owners = new Map()

/** Works out a resource's occurrences in `window` and keeps them. */
function store({ calendar, href, ics }, window) {
  const insert = db.prepare(
    `INSERT OR REPLACE INTO occurrences (calendar, href, uid, key, start, end, all_day, start_ms, end_ms, summary, location, status, busy, answer, repeats)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  const source = data().prepare('SELECT source FROM calendars WHERE id = ?').get(calendar)?.source
  if (!owners.has(source)) owners.set(source, ownersOf(source))
  for (const o of occurrencesIn(ics, window.from, window.to, owners.get(source))) {
    insert.run(calendar, href, o.uid, o.key, o.start, o.end, o.allDay ? 1 : 0, o.startMs, o.endMs, o.summary, o.location, o.status, o.busy ? 1 : 0, o.answer, o.repeats ? 1 : 0)
  }
}

/** The occurrences an iCalendar text makes between two instants, with what the views show of each. */
function occurrencesIn(ics, from, to, me = new Set()) {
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
    }
  })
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
      .flatMap((r) => occurrencesIn(r.ics, from, to, ownersOf(sources[r.calendar])).map((o) => ({ ...o, calendar: r.calendar, href: r.href })))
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

/** The link to join a meeting online, from what an event says: its URL, its location or its description. */
export function meetingLink(event) {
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
  return {
    ...readEvent(occurrence.event, read.zones),
    id,
    calendar: name.calendar,
    calendarName: calendar?.name ?? '',
    start: occurrence.start,
    end: occurrence.end,
    allDay: occurrence.allDay,
    repeats: Boolean(first(occurrence.event, 'RRULE') || first(occurrence.event, 'RECURRENCE-ID')),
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
  if (!read) throw new Error(`${hostOf(subscription.url)} no longer sends a calendar.`)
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
    throw new Error('That is not a web address.')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Calendars come from https, http and webcal addresses only.')
  if (!url.hostname.includes('.') && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') throw new Error('That is not a web address.')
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
    throw new Error(error.name === 'TimeoutError' ? `${hostOf(url)} took too long to answer.` : `Could not reach ${hostOf(url)}.`)
  })
  if (res.status === 304) return { unchanged: true }
  if (!res.ok) throw new Error(`${hostOf(url)} answered ${res.status}${res.statusText ? ` ${res.statusText}` : ''}.`)
  if (Number(res.headers.get('content-length')) > LARGEST) throw new Error('The calendar is too large.')
  const chunks = []
  let size = 0
  for await (const chunk of res.body ?? []) {
    size += chunk.length
    if (size > LARGEST) throw new Error('The calendar is too large.')
    chunks.push(chunk)
  }
  return { body: new TextDecoder().decode(Buffer.concat(chunks)), etag: res.headers.get('etag') }
}
