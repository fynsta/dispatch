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
import { apply, calendarRow, data, forgetOwners, idOf, inTransaction, kept, list, msOf, occurrencesIn, ownReminders, ownersOf, shape } from './copy.ts'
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
 * The calendars Dispatch shows (sources.js says where from), fetched into their copy (copy.js), and what the rest of
 * Dispatch asks of them: what is on when, what a mail booked or was invited to, and what to remind of.
 */

// A subscription is fetched every hour and an account's calendars every five minutes; after failing, twice as long each time, up to a day.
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

/**
 * Names, colors or hides a calendar, in Dispatch alone: `name` '' gives back the server's name, `color` null its color.
 */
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

/** A calendar as listed, one that is there: the callers have just checked or added it. */
const shownCalendar = (id: string) => list().find((c) => c.id === id) as import('../api/calendar.js').CalendarInfo

/**
 * Follows the calendar at `address` (https, http or webcal), fetched at once to see that it is one.
 */
export async function subscribe(address: string, { name } = ({} as { name?: string })) {
  const url = addressOf(address)
  const { subscriptions } = calendarChoices()
  const known = subscriptions.find((s) => s.url === url)
  const followed = list().find((c) => c.id === known?.id)?.name
  if (known)
    throw new Error(
      followed ? t('You already follow {name}.', { name: followed }) : t('You already follow that calendar.'),
    )
  // Asked without an ETag, the calendar comes whole.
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

/**
 * Stops following a subscription, and forgets its events.
 */
export function unsubscribe(id: string) {
  const choices = calendarChoices()
  saveCalendarChoices({ subscriptions: choices.subscriptions.filter((s) => s.id !== id) })
  drop(id)
  log.info('calendars: no longer followed', { calendar: id })
}

const idsOf = (source: string) => (data().prepare('SELECT id FROM calendars WHERE source = ?').all(source) as Pick<CalendarRow, 'id'>[])

/**
 * Forgets the calendars of an account that is removed.
 */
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

/**
 * Keeps the calendars a source has, and with `prune` drops those it no longer has; returns whether any came or went.
 */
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
 * The occurrences of the shown calendars that overlap `from` to `to` (instants, ms), by when they start; all-day ones first
 * on their day. Those outside the kept span are worked out from the resources.
 */
export function between(from: number, to: number, { hidden = false } = {}): Occurrence[] {
  const window = kept()
  const skip = new Set(hidden ? [] : calendarChoices().hidden)
  let found: Parameters<typeof shape>[0][]
  if (from >= window.from && to <= window.to) {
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
  return found.filter((o) => !skip.has(o.calendar)).map(shape)
}

/**
 * What takes up the time from `start` to `end` (ISO instants), but the event `uid`: timed, busy occurrences only.
 */
export function clashes(start: string, end: string, { uid } = ({} as { uid?: string })) {
  const [from, to] = [Date.parse(start), Date.parse(end)]
  if (!(from < to)) return []
  return between(from, to).filter(
    (o) => !o.allDay && o.busy && o.uid !== uid && msOf(o.start) < to && msOf(o.end) > from,
  )
}

// --- Syncing

/**
 * Fetches what changed in one calendar; returns whether anything did. One with changes waiting for its server is left as the
 * copy has it, but by the queue itself (`queue`), which has it fetched once they are done, and its stand-ins dropped for
 * what the server made of them. One without a cursor (see fetchWhole) is fetched whole, its etags too.
 */
export async function refresh(id: string, { queue = false } = {}) {
  const calendar = calendarRow(id)
  if (!calendar) return false
  const again = !calendar.cursor
  // What waits for its server is tried again instead, which has the calendar fetched after.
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
    // Changed meanwhile, it waits for the fetch the queue has done once that change is.
    if (queue ? waitsIn(id) : held(id)) return false
    const changed = apply(calendar, changes, queue ? standsIn : undefined)
    if (log.recovered(key)) log.info('calendars: working again', { calendar: id })
    return changed
  } catch (caught) {
    const error = (caught as Error & { status?: number })
    // A calendar deleted at the account's host is not found there any more: ask the account which ones it still has.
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

/**
 * Fetches one calendar now, as the user asks; an account's asks the account first whether it still has it.
 */
export async function fetchNow(id: string) {
  const source = calendarRow(id)?.source
  const listed = source && source !== SUBSCRIPTION ? await discover(source) : false
  return (await refresh(id)) || listed
}

/**
 * Asks each account that has calendars, or the one `source` names, which ones, so that new ones show and removed ones go;
 * returns whether any did.
 */
async function discover(source?: string) {
  forgetOwners()
  let changed = source ? false : subscriptionRows(calendarChoices().subscriptions)
  // Whether anyone's birthday is known, for the Birthdays calendar to be there or not.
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
// Until when (ms) each account's calendars are fetched every round, by account (see hurry).
const hurried: Map<string, number> = new Map()
// Stops hearing of accounts' servers coming back (see start).
let unheard = () => {}

/**
 * Fetches each calendar when it is due, one at a time, and calls `onChange` when any changed.
 */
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
  // An account whose mail server answers again likely has its calendars' back too: what waits for them is tried at once.
  unheard = onReach((accountId: string, up: boolean) => {
    if (!up) return
    for (const { id } of idsOf(accountId)) if (waitsIn(id)) retry(id)
  })
}

/**
 * Fetches an account's calendars each minute rather than every five, until `until` (ms): while a booking waits for the event
 * Gmail makes of it, so that it shows as soon as Gmail has.
 */
export function hurry(source: string, until: number) {
  for (const [id, at] of hurried) if (at <= Date.now()) hurried.delete(id)
  hurried.set(source, Math.max(hurried.get(source) ?? 0, until))
}

/**
 * Fetches now what may have changed: one source's calendars, such as an account's when an invitation comes, or all of them.
 * With `list`, or for all of them, asks first which calendars there are.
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
 * The event whose invitation to `address` came back (bounce.ts): the one `uid` names, when the report carries it, else of
 * those that invite that address, the next from `at`, or the last before. Its first occurrence as `between` gives it, with
 * its description; null for none.
 */
export function invitationTo(address: string, { uid, at = Date.now() } = ({} as { uid?: string | null, at?: number })) {
  const found = (data().prepare('SELECT calendar, ics FROM resources WHERE instr(lower(ics), ?) > 0').all(address.toLowerCase()) as Pick<ResourceRow, 'calendar' | 'ics'>[])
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

/**
 * The first occurrence of the event `uid` in a calendar, as `between` gives it; null once it has gone.
 */
export function occurrenceOf(calendarId: string, uid: string) {
  const row = (data().prepare('SELECT * FROM occurrences WHERE calendar = ? AND uid = ? ORDER BY start_ms LIMIT 1').get(calendarId, uid) as OccurrenceRow | undefined)
  return row ? shape(row) : null
}

/** The ID of the account a calendar is in, by the calendar's ID. */
export const accountIdOf = (id: string) => calendarRow(id)?.source

/** Whether a calendar was fetched the last time it was asked for: one that failed has its error kept. */
export const fetched = (id: string) => Boolean(calendarRow(id)?.checked) && !calendarRow(id)?.error

/**
 * The occurrence a mail about a called-off event stands for, among those its calendar server has marked called off in
 * the account's own calendars, as `between` gives it: the event `uid`, at `start` when it has more than one; or, for an
 * Outlook mail that carries no invitation, the one titled one of `titles` whose organizer is `organizer`, and that starts
 * at `start` when Exchange gives when. Null unless
 * exactly one is found, so that a mail never stands for an event it is not about.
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
 * The occurrence Exchange links to an Outlook invitation, in the account's calendar. When it links to a series master,
 * find the occurrence at the invitation's time by the series ID kept with it.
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
 * The events in all calendars for the flights `numbers` names ("QR124"), starting from `from` to `to` (ms), as Gmail puts
 * the flights of the mail it reads there, titled "Flight to Doha (QR 124)": each with the flight's number, by when it
 * starts. Those called off are left out.
 */
export function flightEvents(numbers: string[], from: number, to: number) {
  if (!numbers.length) return []
  const wanted = new Set(numbers)
  return titled('%(%)%', from, to).flatMap((row) => {
    const number = flightOf(row.summary)
    return number && wanted.has(number.join('')) ? [{ number: number.join(''), event: bookingEvent(shape(row)) }] : []
  })
}

/**
 * The airline and number of the flight an event's title names as Gmail titles them, ['QR', '96']; null for none.
 */
export function flightOf(summary: string | null | undefined) {
  const m = String(summary ?? '').match(/\(([A-Z0-9]{2}) ?0*(\d{1,4})\)\s*$/)
  return m ? [m[1], m[2]] : null
}

/**
 * The events in all calendars for hotel stays, starting from `from` to `to` (ms), as Gmail puts the stays of the mail it
 * reads there: all day from the day in to the day out, titled "Stay at Pinecrest Inn", each with the hotel's name. Those called
 * off are left out.
 */
export function stayEvents(from: number, to: number, stays: Parameters<typeof matchesStay>[0][] = []) {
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
const TITLES: Record<string, string> = { trains: 'trainTo', restaurants: 'reservationAt', appointments: 'appointmentWith' }

/**
 * The events in all calendars for the bookings of `kind` ('trains', 'restaurants', 'tickets', 'appointments'), starting
 * from `from` to `to` (ms), as Gmail puts those of the mail it reads there, each with what its title names (see trainOf,
 * tableOf and appointmentOf); for tickets, those titled by the name of one of `booked`, as Gmail titles a game or a concert
 * by its own. Those called off are left out.
 */
export function bookedEvents(kind: string, from: number, to: number, booked: object[] = []) {
  return titled('%', from, to).flatMap((row) => {
    const event = shape(row)
    const named = (b: object) => 'name' in b && typeof b.name === 'string' && sameName(b.name, event.summary)
    const name = TITLES[kind] ? titledName(TITLES[kind], event.summary) : booked.some(named) && event.summary
    return name ? [{ name, event: bookingEvent(event) }] : []
  })
}

/** A booking's event, with whether Gmail made it, which a card links before a copy the user added too (see bookings.js). */
const bookingEvent = (found: Occurrence) => ({ ...found, fromGmail: Boolean(event(found.id)?.fromGmail) })

/** Whether Gmail puts the bookings of `source`'s mail in its calendars: whether there is an event there it made. */
export const gmailMakesEvents = (source: string) =>
  Boolean(
    data()
      .prepare('SELECT 1 FROM resources r JOIN calendars c ON c.id = r.calendar WHERE c.source = ? AND r.ics LIKE ? LIMIT 1')
      .get(source, `%${FROM_GMAIL}%`),
  )

export type Title = string | null | undefined

/** The hotel an event's title names as Gmail titles stays, "Pinecrest Inn" of "Stay at Pinecrest Inn"; null for none. */
export const stayOf = (summary: Title) => titledName('stay', summary)
/** The station a train goes to, as Gmail titles its event: "München Hbf" of "Train to München Hbf"; null for none. */
export const trainOf = (summary: Title) => titledName(TITLES.trains, summary)
/** The restaurant of a table's event, "Bellavista" of "Reservation at Bellavista"; null for none. */
export const tableOf = (summary: Title) => titledName(TITLES.restaurants, summary)
/** Whom an appointment is with, "Swapfiets" of "Appointment with Swapfiets"; null for none. */
export const appointmentOf = (summary: Title) => titledName(TITLES.appointments, summary)

function titledName(feature: string, summary: Title) {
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
function titled(like: string, from: number, to: number): Parameters<typeof shape>[0][] {
  const window = kept()
  if (from >= window.from && to <= window.to) {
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
 * The first occurrence of the event `uid` in an account's calendars that can answer for it, by ID; null when none has it.
 * With `own`, of the account's own event, which it changes: the one `at` (an ISO time) of a repeating one, else the next.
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

// Without reminders of its own, a timed event reminds ten minutes before it, and an all-day one never.
const REMINDER = 10 * 60_000

/**
 * An occurrence's reminders in ms before it: its own and those Dispatch keeps for it; null where it has neither.
 */
function alarmsFor(o: OccurrenceRow): number[] | null {
  const own = o.alarms ? JSON.parse(o.alarms) : null
  const ours = ownReminders(o.calendar, o.uid).map((m) => m * 60_000)
  return ours.length ? [...(own ?? []), ...ours] : own
}

/**
 * When a reminder `ms` before an occurrence comes: for an all-day one, on the clock from its day's midnight, so that the
 * day before at 9:00 is 9:00 also when the clocks change between; the SQL looking for them allows the hour that makes.
 */
function alarmAt(o: OccurrenceRow, ms: number) {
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
export function due(since: number, until: number) {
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
      (askOurs.all(calendar, uid, until, until + Math.max(0, ...minutes) * 60_000 + 3_600_000) as OccurrenceRow[]),
    ),
  )
  const seen = new Set()
  return [...(ask.all(until, REMINDER, until) as OccurrenceRow[]), ...ours]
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
