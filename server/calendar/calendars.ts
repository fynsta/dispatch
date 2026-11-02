import { createHash, randomUUID } from 'node:crypto'
import { calendarChoices, saveCalendarChoices } from './choices.ts'
import { listAccounts } from '../accounts/accounts.ts'
import * as mscal from './mscal.ts'
import { FROM_GMAIL } from './events.ts'
import { calendarOf, first, readEvent, text } from './ical.ts'
import { onForget } from '../forget.ts'
import * as log from '../log.ts'
import { standsIn } from '../queue.ts'
import { during } from '../stalls.ts'
import { t } from '../words.ts'
import { addressOf, fromFile, get, hostOf, subscriptionCalendars } from './subscriptions.ts'
import { apply, calendarRow, data, forgetOwners, idOf, inTransaction, kept, list, msOf, occurrencesIn, ownReminders, ownersOf, shape, UNFOLDED } from './copy.ts'
import { kindOf, kindOfAccount, ownerOf, sourceOf, SUBSCRIPTION, writerOf } from './sources.ts'
import { fetchesWith, held, retry, waitsIn } from './writing.ts'
import { event } from './reading.ts'
import { onChange as onReach } from '../reach.ts'
import * as scheduler from '../scheduler.ts'
import { languagesOf, patternsFor } from '../mail/languages.ts'
import { sameName } from '../bookings/bookings.ts'
import { matchesStay } from '../bookings/hotels.ts'
import * as birthdays from './birthdays.ts'

export { close, data, idOf, keptBy, list, open } from './copy.ts'
export { addSource, kindOf } from './sources.ts'
export { change, create, onWrite, remove, respond, settled, writable } from './writing.ts'
export { answerOf, event, meetingLink, search } from './reading.ts'

/*
 * The calendars Dispatch shows (sources.ts says where they come from), fetched into the local copy (copy.ts), and the
 * queries the rest of Dispatch makes on them: what is on when, which event a mail booked or invited to, and what to
 * remind of.
 */

// Fetch intervals: subscriptions hourly, account calendars every five minutes. After failures the interval doubles each time, up to a day.
const EVERY = { subscription: 3600_000, account: 5 * 60_000 }
const LONGEST = 24 * 3600_000

export type CalendarRow = import('./copy.ts').CalendarRow

export type OccurrenceRow = import('./copy.ts').OccurrenceRow

export type ResourceRow = import('./copy.ts').ResourceRow

export type CalendarChoices = import('./choices.ts').CalendarChoices

export type Subscription = import('./choices.ts').Subscription

export type Account = import('./sources.ts').Account

export type RemoteCalendar = import('./sources.ts').RemoteCalendar

export type Occurrence = import('../api/calendar.js').Occurrence

// --- The calendars

/** Renames, recolors or hides a calendar, locally in Dispatch only: an empty `name` restores the server's name, a null `color` the server's color. */
export function update(id: string, { name, color, hidden }: import('../api/calendar.js').Routes['PATCH /api/calendars/:id']['body']) {
  if (!data().prepare('SELECT 1 FROM calendars WHERE id = ?').get(id))
    throw new Error(t('That calendar no longer exists.'))
  const choices = calendarChoices()
  const changes: Partial<CalendarChoices> = {}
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
  return shownCalendar(id)
}

/** The listed calendar with this ID; callers have just verified or added it, so it must exist. */
const shownCalendar = (id: string) => list().find((c) => c.id === id) as import('../api/calendar.js').CalendarInfo

/** Subscribes to the calendar at `address` (https, http or webcal), fetching it immediately to check that it is a calendar. */
export async function subscribe(address: string, { name } = ({} as { name?: string })) {
  const url = addressOf(address)
  const { subscriptions } = calendarChoices()
  const known = subscriptions.find((s) => s.url === url)
  const followed = list().find((c) => c.id === known?.id)?.name
  if (known)
    throw new Error(
      followed ? t('You already follow {name}.', { name: followed }) : t('You already follow that calendar.'),
    )
  // Without an ETag the server returns the whole calendar.
  const fetched = (await get(url) as import('./subscriptions.ts').Fetched)
  const read = calendarOf(fetched.body)
  if (!read) throw new Error(t('There is no calendar at {host}.', { host: hostOf(url) }))
  const subscription = { id: randomUUID(), url, added: new Date().toISOString() }
  saveCalendarChoices({ subscriptions: [...subscriptions, subscription] })
  subscriptionRows([...subscriptions, subscription])
  apply((calendarRow(subscription.id) as CalendarRow), { ...fromFile(fetched, read), cursor: fetched.etag })
  log.info('calendars: followed', { calendar: subscription.id })
  if (String(name ?? '').trim()) return update(subscription.id, { name })
  return shownCalendar(subscription.id)
}

/** Unsubscribes and deletes the subscription's events. */
export function unsubscribe(id: string) {
  const choices = calendarChoices()
  saveCalendarChoices({ subscriptions: choices.subscriptions.filter((s) => s.id !== id) })
  drop(id)
  log.info('calendars: no longer followed', { calendar: id })
}

const idsOf = (source: string) => (data().prepare('SELECT id FROM calendars WHERE source = ?').all(source) as Pick<CalendarRow, 'id'>[])

/** Deletes the calendars of a removed account. */
export function forget(accountId: string) {
  for (const { id } of idsOf(accountId)) drop(id)
}
onForget(forget)

function drop(id: string) {
  const choices = calendarChoices()
  const { [id]: _n, ...names } = choices.names
  const { [id]: _c, ...colors } = choices.colors
  saveCalendarChoices({ names, colors, hidden: choices.hidden.filter((h) => h !== id) })
  inTransaction((db) => {
    for (const table of ['occurrences', 'resources', 'waiting'])
      db.prepare(`DELETE FROM ${table} WHERE calendar = ?`).run(id)
    db.prepare('DELETE FROM calendars WHERE id = ?').run(id)
  })
}

const idFor = (source: string, remote: string) => `${source}:${createHash('sha1').update(remote).digest('hex').slice(0, 12)}`

/** Upserts the calendars a source reports and, with `prune`, deletes those it no longer has; returns whether any were added or removed. */
function ensureRows<C extends RemoteCalendar>(source: string, found: C[], { id = (c) => idFor(source, c.remote), prune = false }: { id?: (calendar: C) => string; prune?: boolean } = {}) {
  return inTransaction((db) => {
    const ids: Set<string> = new Set()
    const before = new Set(idsOf(source).map((c) => c.id))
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

const subscriptionRows = (subscriptions: Subscription[]) =>
  ensureRows(
    SUBSCRIPTION,
    subscriptions.flatMap((s) => subscriptionCalendars(s).map((c) => ({ ...c, id: s.id }))),
    { id: (c) => c.id, prune: true },
  )

// --- Occurrences

/**
 * The occurrences of the visible calendars overlapping `from` to `to` (ms), ordered by start with all-day ones first on
 * their day. Ranges outside the kept span are computed from the resources; `hidden` includes hidden calendars too.
 */
export function between(from: number, to: number, { hidden = false } = {}): Occurrence[] {
  const keptSpan = kept()
  const hiddenIds = new Set(hidden ? [] : calendarChoices().hidden)
  let found: Parameters<typeof shape>[0][]
  if (from >= keptSpan.from && to <= keptSpan.to) {
    found = (data()
        .prepare(
          'SELECT * FROM occurrences WHERE start_ms < ? AND max(end_ms, start_ms + 1) > ? ORDER BY start_ms, all_day DESC, end_ms',
        )
        .all(to, from) as OccurrenceRow[])
  } else {
    const sources = Object.fromEntries(
      (data().prepare('SELECT id, source FROM calendars').all() as Pick<CalendarRow, 'id' | 'source'>[]).map((c) => [c.id, c.source]),
    )
    found = (data().prepare('SELECT calendar, href, ics FROM resources').all() as Pick<ResourceRow, 'calendar' | 'href' | 'ics'>[])
      .flatMap((r) =>
        occurrencesIn(r.ics, from, to, ownersOf(sources[r.calendar]), sources[r.calendar] === SUBSCRIPTION).map(
          (o) => ({ ...o, calendar: r.calendar, href: r.href }),
        ),
      )
      .sort((a, b) => a.startMs - b.startMs || Number(b.allDay) - Number(a.allDay) || a.endMs - b.endMs)
  }
  return found.filter((o) => !hiddenIds.has(o.calendar)).map(shape)
}

/** Timed, busy occurrences overlapping `start` to `end` (ISO instants), excluding the event `uid`. */
export function clashes(start: string, end: string, { uid } = ({} as { uid?: string })) {
  const [from, to] = [Date.parse(start), Date.parse(end)]
  if (!(from < to)) return []
  return between(from, to).filter(
    (o) => !o.allDay && o.busy && o.uid !== uid && msOf(o.start) < to && msOf(o.end) > from,
  )
}

// --- Syncing

/**
 * Fetches what changed in one calendar; returns whether anything did. A calendar with changes still queued for its
 * server is left as the copy has it, except when called by the queue itself (`queue`) after finishing them, which
 * replaces its stand-ins with what the server made. A calendar without a cursor (see fetchWhole) is fetched in full.
 */
export async function refresh(id: string, { queue = false } = {}) {
  const calendar = calendarRow(id)
  if (!calendar) return false
  const again = !calendar.cursor
  // Queued changes are retried instead, and the queue fetches the calendar afterwards.
  if (!queue && held(id)) return (await retry(id), false)
  const kind = kindOf(calendar.source)
  const owner = ownerOf(calendar.source, id)
  if (!kind || !owner) return false
  const key = `calendars ${id}`
  forgetOwners(calendar.source)
  try {
    const etags = again
      ? {}
      : Object.fromEntries(
          (data().prepare('SELECT href, etag FROM resources WHERE calendar = ?').all(id) as Pick<ResourceRow, 'href' | 'etag'>[]).map((r) => [r.href, r.etag]),
        )
    const stored = (href: string) =>
      (data().prepare('SELECT ics FROM resources WHERE calendar = ? AND href = ?').get(id, href) as Pick<ResourceRow, 'ics'> | undefined)?.ics
    const changes = await sourceOf(kind).changes(owner, { ...calendar, etags, stored })
    // If a change was queued during the fetch, discard the fetched result; the queue fetches again once that change is done.
    if (queue ? waitsIn(id) : held(id)) return false
    const changed = apply(calendar, changes, queue ? standsIn : undefined)
    if (log.recovered(key)) log.info('calendars: working again', { calendar: id })
    return changed
  } catch (caught) {
    const error = (caught as Error & { status?: number })
    // A calendar deleted at the host returns 404/410: re-list the account's calendars.
    if (
      [404, 410].includes((error.status as number)) &&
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

fetchesWith(refresh)

/** Fetches one calendar now at the user's request; for an account's calendar it first re-lists the account's calendars. */
export async function fetchNow(id: string) {
  const source = calendarRow(id)?.source
  const listed = source && source !== SUBSCRIPTION ? await discover(source) : false
  return (await refresh(id)) || listed
}

/**
 * Re-lists the calendars of each account that has any, or only of `source`, adding new calendars and removing deleted
 * ones; returns whether any changed.
 */
async function discover(source?: string) {
  forgetOwners()
  let changed = source ? false : subscriptionRows(calendarChoices().subscriptions)
  // The Birthdays calendar exists only while someone's birthday is known.
  if (!source || source === birthdays.BIRTHDAYS)
    changed = ensureRows(birthdays.BIRTHDAYS, await birthdays.calendars().catch((error) => (log.warn('calendars: could not read the birthdays', { error }), [])), { prune: true }) || changed
  for (const account of (listAccounts() as Account[]).filter((a) => !source || a.id === source)) {
    const kind = kindOfAccount(account)
    if (!kind) continue
    try {
      changed = ensureRows(account.id, await sourceOf(kind).calendars(account), { prune: true }) || changed
    } catch (error) {
      log.failing(`calendars ${account.id}`, 'calendars: could not list an account’s calendars', {
        account: account.id,
        error,
      })
    }
  }
  return changed
}

let timer: ReturnType<typeof scheduler.every> | null = null
// Per account, until when (ms) its calendars are fetched every round (see hurry).
const hurried: Map<string, number> = new Map()
// Unsubscribes from servers-back-online notifications (see start).
let unheard = () => {}

/** Fetches each calendar when it is due, one at a time, and calls `onChange` when any changed. */
export function start(onChange: () => void) {
  if (timer?.running) return
  let busy = false
  let listed = 0
  const round = async () => {
    if (busy) return
    busy = true
    try {
      let changed = false
      if (Date.now() - listed > LONGEST / 4) ((changed = await discover()), (listed = Date.now()))
      const calendars = (data().prepare('SELECT id, source, checked, failures FROM calendars').all() as Pick<CalendarRow, 'id' | 'source' | 'checked' | 'failures'>[])
      for (const calendar of calendars) {
        const every = (hurried.get(calendar.source) ?? 0) > Date.now() ? 0 : EVERY[calendar.source === SUBSCRIPTION ? SUBSCRIPTION : 'account']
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
  // When an account's mail server is reachable again, its calendar server likely is too: retry queued changes at once.
  unheard = onReach((accountId: string, up: boolean) => {
    if (!up) return
    for (const { id } of idsOf(accountId)) if (waitsIn(id)) retry(id)
  })
}

/** Fetches an account's calendars every minute instead of every five until `until` (ms), while a booking awaits the event Gmail creates for it. */
export function hurry(source: string, until: number) {
  for (const [id, at] of hurried) if (at <= Date.now()) hurried.delete(id)
  hurried.set(source, Math.max(hurried.get(source) ?? 0, until))
}

/**
 * Fetches now what may have changed: one source's calendars (e.g. an account's when an invitation arrives) or all of
 * them. With `list`, or for all sources, it re-lists the calendars first.
 */
export async function refreshNow(source?: string, { list = !source } = {}) {
  let changed = list ? await discover(source) : false
  const calendars = (data()
      .prepare(`SELECT id FROM calendars${source ? ' WHERE source = ?' : ''}`)
      .all(...(source ? [source] : [])) as Pick<CalendarRow, 'id'>[])
  for (const { id } of calendars) changed = (await refresh(id)) || changed
  return changed
}

export function stop() {
  timer?.stop()
  timer = null
  unheard()
}

// --- Events

/**
 * The event whose invitation to `address` bounced (bounce.ts): the one with `uid` when the report carries it, else among
 * the events inviting that address the next one from `at`, or the last before. Returns its first occurrence as
 * `between` does, plus its description; null when none matches.
 */
export function invitationTo(address: string, { uid, at = Date.now() } = ({} as { uid?: string | null, at?: number })) {
  const found = (data().prepare(`SELECT calendar, ics FROM resources WHERE instr(lower(${UNFOLDED}), ?) > 0`).all(address.toLowerCase()) as Pick<ResourceRow, 'calendar' | 'ics'>[])
    .flatMap((r) =>
      (calendarOf(r.ics)?.events ?? [])
        .filter((e) => !first(e, 'RECURRENCE-ID'))
        .map((e) => ({ calendar: r.calendar, read: readEvent(e, (calendarOf(r.ics) as NonNullable<ReturnType<typeof calendarOf>>).zones) })),
    )
    .flatMap(({ calendar, read }) => {
      if (!read || !(uid ? read.uid === uid : read.attendees.some((g) => g.address?.toLowerCase() === address.toLowerCase()))) return []
      const occurrence = occurrenceOf(calendar, read.uid)
      return occurrence ? [{ occurrence, description: read.description }] : []
    })
  const ahead = found
    .filter((f) => Date.parse(f.occurrence.start) >= at)
    .sort((a, b) => Date.parse(a.occurrence.start) - Date.parse(b.occurrence.start))
  const best = ahead[0] ?? found.sort((a, b) => Date.parse(b.occurrence.start) - Date.parse(a.occurrence.start))[0]
  return best ? { ...best.occurrence, description: best.description } : null
}

/** The first occurrence of event `uid` in a calendar, shaped like `between`'s; null once it is gone. */
export function occurrenceOf(calendarId: string, uid: string) {
  const row = (data().prepare('SELECT * FROM occurrences WHERE calendar = ? AND uid = ? ORDER BY start_ms LIMIT 1').get(calendarId, uid) as OccurrenceRow | undefined)
  return row ? shape(row) : null
}

export const accountIdOf = (id: string) => calendarRow(id)?.source

/** Whether the last fetch of the calendar succeeded; a failed fetch leaves its error stored. */
export const fetched = (id: string) => Boolean(calendarRow(id)?.checked) && !calendarRow(id)?.error

/**
 * The occurrence a cancellation mail refers to, among those the account's calendar server marked cancelled, shaped like
 * `between`'s: the event `uid`, at `start` when several match; or, for an Outlook mail without an invitation, the one
 * titled one of `titles` whose organizer is `organizer`, starting at `start` when Exchange gives it. Null unless exactly
 * one matches, so a mail never points at an event it isn't about.
 */
export function cancelledIn(accountId: string, { uid, start, titles = [], organizer } = ({} as { uid?: string, start?: string, titles?: string[], organizer?: string })) {
  const rows = (data()
      .prepare(
        `SELECT o.* FROM occurrences o JOIN calendars c ON c.id = o.calendar WHERE c.source = ? AND o.status = 'cancelled'`,
      )
      .all(accountId) as OccurrenceRow[])
  let found: OccurrenceRow[] = []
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
 * The occurrence Exchange links to an Outlook invitation in the account's calendar. When the link is to a series
 * master, the occurrence at the invitation's time is found through the series ID stored with it.
 */
export function invitedIn(accountId: string, eventId: string | null | undefined, start?: string | null | undefined) {
  if (!eventId) return null
  const linked = (data()
      .prepare(
        `SELECT o.* FROM occurrences o JOIN calendars c ON c.id = o.calendar WHERE c.source = ? AND o.href = ? AND o.status != 'cancelled' AND o.answer IS NOT NULL`,
      )
      .all(accountId, eventId) as OccurrenceRow[])
  if (linked.length === 1) return shape(linked[0])
  if (linked.length || !start) return null
  const occurrences = (data().prepare(
    `SELECT o.*, r.ics FROM occurrences o JOIN calendars c ON c.id = o.calendar
     JOIN resources r ON r.calendar = o.calendar AND r.href = o.href
     WHERE c.source = ? AND o.start_ms = ? AND o.status != 'cancelled' AND o.answer IS NOT NULL`,
  ).all(accountId, Date.parse(start)) as (OccurrenceRow & Pick<ResourceRow, 'ics'>)[]).filter((o) => {
    const event = calendarOf(o.ics)?.events[0]
    return event && text(event, mscal.SERIES) === eventId
  })
  return occurrences.length === 1 ? shape(occurrences[0]) : null
}

/**
 * Events in all calendars for the flights in `numbers` ("QR124") that start from `from` to `to` (ms), as Gmail creates them
 * from mail, titled like "Flight to Doha (QR 124)"; each is returned with its flight number. Cancelled events are
 * excluded.
 */
export function flightEvents(numbers: string[], from: number, to: number) {
  if (!numbers.length) return []
  const wanted = new Set(numbers)
  return titled('%(%)%', from, to).flatMap((row) => {
    const number = flightOf(row.summary)
    return number && wanted.has(number.join('')) ? [{ number: number.join(''), event: bookingEvent(shape(row)) }] : []
  })
}

/** The airline and number in a Gmail-style flight title, e.g. ['QR', '96']; null when the title has none. */
export function flightOf(summary: string | null | undefined) {
  const match = String(summary ?? '').match(/\(([A-Z0-9]{2}) ?0*(\d{1,4})\)\s*$/)
  return match ? [match[1], match[2]] : null
}

/**
 * Events in all calendars for hotel stays from `from` to `to` (ms), as Gmail creates them from mail: all-day from
 * check-in to check-out, titled like "Stay at Pinecrest Inn"; each is returned with the hotel's name. Cancelled events
 * are excluded.
 */
export function stayEvents(from: number, to: number, stays: Parameters<typeof matchesStay>[0][] = []) {
  return titled('%', from, to).flatMap((row) => {
    const event = shape(row)
    if (!event.allDay) return []
    // An exact hotel and date match works without recognizing the (possibly translated) title prefix.
    if (stays.some((stay) => matchesStay(stay, event.summary, event, true))) return [{ name: event.summary, event: bookingEvent(event) }]
    const name = stayOf(event.summary)
    return name ? [{ name, event: bookingEvent(event) }] : []
  })
}

// Vocabulary feature that holds the title patterns Gmail uses for each booking kind (see mail/languages.ts).
const TITLES: Record<string, string> = { trains: 'trainTo', restaurants: 'reservationAt', appointments: 'appointmentWith' }

/**
 * Events in all calendars for bookings of `kind` ('trains', 'restaurants', 'tickets', 'appointments') from `from` to `to`
 * (ms), as Gmail creates them from mail, each with the name its title carries (see trainOf, tableOf, appointmentOf).
 * For tickets, events titled with the name of one of `booked` (Gmail uses the game's or concert's own name). Cancelled
 * events are excluded.
 */
export function bookedEvents(kind: string, from: number, to: number, booked: object[] = []) {
  return titled('%', from, to).flatMap((row) => {
    const event = shape(row)
    const named = (b: object) => 'name' in b && typeof b.name === 'string' && sameName(b.name, event.summary)
    const name = TITLES[kind] ? titledName(TITLES[kind], event.summary) : booked.some(named) && event.summary
    return name ? [{ name, event: bookingEvent(event) }] : []
  })
}

/** A booking's event plus whether Gmail created it; a card prefers a Gmail-made event over a copy the user added (see bookings.ts). */
const bookingEvent = (found: Occurrence) => ({ ...found, fromGmail: Boolean(event(found.id)?.fromGmail) })

/** Whether Gmail adds the bookings from `source`'s mail to its calendars, judged by whether any event it created exists. */
export const gmailMakesEvents = (source: string) =>
  Boolean(
    data()
      .prepare('SELECT 1 FROM resources r JOIN calendars c ON c.id = r.calendar WHERE c.source = ? AND r.ics LIKE ? LIMIT 1')
      .get(source, `%${FROM_GMAIL}%`),
  )

export type Title = string | null | undefined

/** The hotel in a Gmail stay title: "Pinecrest Inn" from "Stay at Pinecrest Inn"; null if it doesn't match. */
export const stayOf = (summary: Title) => titledName('stay', summary)
/** The destination in a Gmail train title: "München Hbf" from "Train to München Hbf"; null if it doesn't match. */
export const trainOf = (summary: Title) => titledName(TITLES.trains, summary)
/** The restaurant in a Gmail table title: "Bellavista" from "Reservation at Bellavista"; null if it doesn't match. */
export const tableOf = (summary: Title) => titledName(TITLES.restaurants, summary)
/** The other party in a Gmail appointment title: "Swapfiets" from "Appointment with Swapfiets"; null if it doesn't match. */
export const appointmentOf = (summary: Title) => titledName(TITLES.appointments, summary)

function titledName(feature: string, summary: Title) {
  const text = String(summary ?? '')
  const name = patternsFor(feature, languagesOf({ text }))
    .map((p) => text.match(p)?.[1])
    .find(Boolean)
  return name?.trim() || null
}

/**
 * Non-cancelled occurrences starting from `from` to `to` (ms) whose title matches `like` (an SQL pattern): the stored
 * ones, or for ranges outside the kept span (e.g. mail from years ago) computed from resources whose text has such a title.
 */
function titled(like: string, from: number, to: number): Parameters<typeof shape>[0][] {
  const keptSpan = kept()
  if (from >= keptSpan.from && to <= keptSpan.to) {
    return (data()
        .prepare(
          `SELECT * FROM occurrences WHERE status != 'cancelled' AND start_ms BETWEEN ? AND ? AND summary LIKE ? ORDER BY start_ms`,
        )
        .all(from, to, like) as OccurrenceRow[])
  }
  const pattern = new RegExp(`^${like.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll('%', '.*')}$`, 'is')
  return (data()
      .prepare(
        `SELECT r.calendar, r.href, r.ics, c.source FROM resources r JOIN calendars c ON c.id = r.calendar WHERE r.ics LIKE ?`,
      )
      .all(`%SUMMARY:${like}`) as (Pick<ResourceRow, 'calendar' | 'href' | 'ics'> & Pick<CalendarRow, 'source'>)[])
    .flatMap((r) =>
      occurrencesIn(r.ics, from, to, ownersOf(r.source)).map((o) => ({ ...o, calendar: r.calendar, href: r.href })),
    )
    .filter((o) => o.status !== 'cancelled' && o.startMs >= from && o.startMs <= to && pattern.test(o.summary))
    .sort((a, b) => a.startMs - b.startMs)
}

/**
 * The ID of the first occurrence of event `uid` in an account's calendars where the account can answer for it; null when
 * none has it. With `own`, only the account's own events, which it can change: for a repeating one, the occurrence at
 * `at` (an ISO time), else the next.
 */
export function inCalendar(accountId: string, uid: string, { own = false, at = null } = ({} as { own?: boolean, at?: string | null })) {
  const rows = (data()
      .prepare(
        `SELECT o.calendar, o.href, o.uid, o.key, o.start_ms FROM occurrences o JOIN calendars c ON c.id = o.calendar
       WHERE c.source = ? AND o.uid = ? AND ${own ? 'o.mine = 1' : 'o.answer IS NOT NULL'} ORDER BY o.start_ms`,
      )
      .all(accountId, uid) as Pick<OccurrenceRow, 'calendar' | 'href' | 'uid' | 'key' | 'start_ms'>[])
  const row = at ? rows.find((r) => msOf(r.key) === msOf(at)) : own ? (rows.find((r) => r.start_ms >= Date.now()) ?? rows.at(-1)) : rows[0]
  return row && writerOf(kindOf(accountId)) ? idOf(row) : null
}

// --- Reminders

// Default reminder for a timed event with none of its own: ten minutes before. All-day events get none.
const REMINDER = 10 * 60_000

/** An occurrence's reminders in ms before the start: its own plus those Dispatch keeps; null when it has neither. */
function alarmsFor(o: OccurrenceRow): number[] | null {
  const fromEvent = o.alarms ? JSON.parse(o.alarms) : null
  const fromDispatch = ownReminders(o.calendar, o.uid).map((m) => m * 60_000)
  return fromDispatch.length ? [...(fromEvent ?? []), ...fromDispatch] : fromEvent
}

/**
 * The time a reminder `ms` before an occurrence fires. For an all-day occurrence it is measured on the wall clock from
 * the day's midnight, so "9:00 the day before" stays 9:00 across a daylight saving change; the SQL query in `due` allows
 * an extra hour for that.
 */
function alarmAt(o: OccurrenceRow, ms: number) {
  if (!o.all_day) return o.start_ms - ms
  const at = new Date(o.start_ms)
  at.setMinutes(at.getMinutes() - Math.round(ms / 60_000))
  return at.getTime()
}

/**
 * The occurrences with a reminder that fell after `since` and up to `until` (ms), including those Dispatch keeps, in the
 * visible calendars. Cancelled and declined events are skipped, as are those already over by `until` (e.g. when the Mac
 * slept through them); one that has begun and is still running is included, since it can still be joined.
 */
export function due(since: number, until: number) {
  const hiddenIds = new Set(calendarChoices().hidden)
  const ask = data().prepare(
    `SELECT * FROM occurrences WHERE end_ms > ? AND start_ms - coalesce(lead, CASE WHEN all_day THEN NULL ELSE ? END) <= ? + 3600000
     AND status != 'cancelled' AND (answer IS NULL OR answer != 'declined') ORDER BY start_ms`,
  )
  // Events with Dispatch-kept reminders, whose reminders may reach further ahead than the event's own.
  const askOurs = data().prepare(
    `SELECT * FROM occurrences WHERE calendar = ? AND uid = ? AND end_ms > ? AND start_ms <= ? AND status != 'cancelled' AND (answer IS NULL OR answer != 'declined')`,
  )
  const keptRows = Object.entries(calendarChoices().reminders ?? {}).flatMap(([calendar, uids]) =>
    Object.entries(uids).flatMap(([uid, minutes]) =>
      (askOurs.all(calendar, uid, until, until + Math.max(0, ...minutes) * 60_000 + 3_600_000) as OccurrenceRow[]),
    ),
  )
  const seen = new Set()
  return [...(ask.all(until, REMINDER, until) as OccurrenceRow[]), ...keptRows]
    .filter((o) => !hiddenIds.has(o.calendar))
    .filter((o) => !seen.has(idOf(o)) && seen.add(idOf(o)))
    .sort((a, b) => a.start_ms - b.start_ms)
    .flatMap((o) => {
      const alarms = alarmsFor(o) ?? (o.all_day ? [] : [REMINDER])
      // Several reminders falling due at once produce one notification.
      if (!alarms.some((ms) => alarmAt(o, ms) > since && alarmAt(o, ms) <= until)) return []
      return [{ ...shape(o), meeting: event(idOf(o))?.meeting ?? null }]
    })
}
