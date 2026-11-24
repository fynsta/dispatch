import { randomUUID } from 'node:crypto'
import { calendarChoices, saveCalendarChoices, type CalendarChoices, type Subscription } from './choices.ts'
import { listAccounts } from '../accounts/accounts.ts'
import { colorOf, givenName } from './requested.ts'
import { defaultReminders } from './reminders.ts'
import * as mscal from './mscal.ts'
import { FROM_GMAIL } from './events.ts'
import { calendarOf, first, readEvent, text } from './ical.ts'
import { onForget } from '../forget.ts'
import { settings } from '../settings.ts'
import * as log from '../log.ts'
import { standsIn } from '../queue.ts'
import { dueAgain, fetchInto, fetchRounds, keepRows, leftAlone, listEach, rowId } from '../syncing.ts'
import { t } from '../text/words.ts'
import { atTyped, type Fetched } from '../net/http.ts'
import { shownHost } from '../net/hosts.ts'
import { fromFile, get, subscriptionCalendars } from './subscriptions.ts'
import { DAY_MS, msOf } from '../text/dates.ts'
import { apply, CALENDARS, calendarRow, data, forgetOwners, idOf, inTransaction, kept, list, occurrencesOfResource, remindersOf, shape, sourcesById, UNFOLDED, type CalendarRow, type OccurrenceRow, type ResourceRow } from './copy.ts'
import { kindOf, kindOfAccount, ownerOf, sourceOf, SUBSCRIPTION, writerOf, type RemoteCalendar } from './sources.ts'
import type { CalendarAccount as Account } from './caldav.ts'
import { fetchesWith, held, retry, waitsIn } from './writing.ts'
import { event } from './reading.ts'
import { onChange as onReach } from '../net/reach.ts'
import type { Loop } from '../scheduler.ts'
import * as birthdays from './birthdays.ts'
import type { CalendarInfo, Occurrence, Routes } from '../api/calendar.js'

const FETCH_EVERY = { subscription: 3600_000, account: 5 * 60_000 }
const LONGEST = DAY_MS

export function update(id: string, { name, color, hidden }: Routes['PATCH /api/calendars/:id']['body']) {
  if (!data().prepare('SELECT 1 FROM calendars WHERE id = ?').get(id))
    throw new Error(t('That calendar no longer exists.'))
  const choices = calendarChoices()
  const changes: Partial<CalendarChoices> = {}
  if (typeof name === 'string') {
    const { [id]: _, ...names } = choices.names
    const given = givenName(name)
    changes.names = given ? { ...names, [id]: given } : names
  }
  if (color !== undefined) {
    const hex = colorOf(color)
    const { [id]: _, ...colors } = choices.colors
    changes.colors = hex ? { ...colors, [id]: hex } : colors
  }
  if (typeof hidden === 'boolean') changes.hidden = [...choices.hidden.filter((h) => h !== id), ...(hidden ? [id] : [])]
  saveCalendarChoices(changes)
  return shownCalendar(id)
}

const shownCalendar = (id: string) => list().find((c) => c.id === id) as CalendarInfo

export async function subscribe(address: string, { name } = ({} as { name?: string })) {
  const { subscriptions } = calendarChoices()
  const refuseKnown = (url: string) => {
    const known = subscriptions.find((s) => s.url === url)
    const followed = list().find((c) => c.id === known?.id)?.name
    if (known) throw new Error(followed ? t('You already follow {name}.', { name: followed }) : t('You already follow that calendar.'))
  }
  const { url, fetched, read } = await atTyped(String(address ?? ''), async (typed) => {
    refuseKnown(typed)
    const fetched = (await get(typed) as Fetched)
    const read = calendarOf(fetched.body)
    if (!read) throw new Error(t('There is no calendar at {host}.', { host: shownHost(typed) }))
    return { url: fetched.moved ?? typed, fetched, read }
  })
  refuseKnown(url)
  const subscription = { id: randomUUID(), url, added: new Date().toISOString() }
  saveCalendarChoices({ subscriptions: [...subscriptions, subscription] })
  subscriptionRows([...subscriptions, subscription])
  apply((calendarRow(subscription.id) as CalendarRow), { ...fromFile(fetched, read), cursor: fetched.etag })
  log.info('calendars: followed', { calendar: subscription.id })
  if (String(name ?? '').trim()) return update(subscription.id, { name })
  return shownCalendar(subscription.id)
}

export function unsubscribe(id: string) {
  const choices = calendarChoices()
  saveCalendarChoices({ subscriptions: choices.subscriptions.filter((s) => s.id !== id) })
  drop(id)
  log.info('calendars: no longer followed', { calendar: id })
}

const idsOf = (source: string) => (data().prepare('SELECT id FROM calendars WHERE source = ?').all(source) as Pick<CalendarRow, 'id'>[])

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

function ensureRows<C extends RemoteCalendar>(source: string, found: C[], { id = (c) => rowId(source, c.remote), prune = false }: { id?: (calendar: C) => string; prune?: boolean } = {}) {
  return inTransaction((db) => {
    const { gone, came } = keepRows(db, CALENDARS, source, found, id)
    for (const calendar of found) db.prepare('UPDATE calendars SET main = ? WHERE id = ?').run(calendar.main ? 1 : 0, id(calendar))
    const pruned = prune ? gone : []
    for (const old of pruned) drop(old)
    return pruned.length > 0 || came
  })
}

const subscriptionRows = (subscriptions: Subscription[]) =>
  ensureRows(
    SUBSCRIPTION,
    subscriptions.flatMap((s) => subscriptionCalendars(s).map((c) => ({ ...c, id: s.id }))),
    { id: (c) => c.id, prune: true },
  )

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
    const sources = sourcesById()
    found = (data().prepare('SELECT calendar, href, ics FROM resources').all() as Pick<ResourceRow, 'calendar' | 'href' | 'ics'>[])
      .flatMap((r) => occurrencesOfResource(r, from, to, sources))
      .sort((a, b) => a.startMs - b.startMs || Number(b.allDay) - Number(a.allDay) || a.endMs - b.endMs)
  }
  return found.filter((o) => !hiddenIds.has(o.calendar)).map(shape)
}

export const counted = (chosen: Record<string, boolean> = settings().booking?.settings?.busy ?? {}) => new Set(list().filter((c) => chosen[c.id] ?? !c.hidden).map((c) => c.id))

export const busyIn = (from: number, to: number, { uid, calendars = counted() }: { uid?: string; calendars?: Set<string> } = {}) =>
  between(from, to, { hidden: true }).filter((o) => o.busy && calendars.has(o.calendar) && o.uid !== uid)

export const busyBetween = (from: number, to: number, given: Parameters<typeof busyIn>[2] = {}) => busyIn(from, to, given).map(({ start, end, allDay }) => ({ start, end, allDay }))

export function clashes(start: string, end: string, { uid } = ({} as { uid?: string })) {
  const [from, to] = [Date.parse(start), Date.parse(end)]
  if (!(from < to)) return []
  return busyIn(from, to, { uid }).filter((o) => msOf(o.start) < to && msOf(o.end) > from)
}

export async function refresh(id: string, { queue = false } = {}) {
  const calendar = calendarRow(id)
  if (!calendar) return false
  const again = !calendar.cursor
  if (!queue && held(id)) return (await retry(id), false)
  const kind = kindOf(calendar.source)
  const owner = ownerOf(calendar.source, id)
  if (!kind || !owner) return false
  forgetOwners(calendar.source)
  return fetchInto(data, CALENDARS, id, {
    changes() {
      const etags = again
        ? {}
        : Object.fromEntries(
            (data().prepare('SELECT href, etag FROM resources WHERE calendar = ?').all(id) as Pick<ResourceRow, 'href' | 'etag'>[]).map((r) => [r.href, r.etag]),
          )
      const stored = (href: string) =>
        (data().prepare('SELECT ics FROM resources WHERE calendar = ? AND href = ?').get(id, href) as Pick<ResourceRow, 'ics'> | undefined)?.ics
      return sourceOf(kind).changes(owner, { ...calendar, etags, stored })
    },
    held: () => (queue ? waitsIn(id) : held(id)),
    apply: (changes) => apply(calendar, changes, queue ? standsIn : undefined),
    ...(calendar.source === SUBSCRIPTION
      ? { leaveAlone: { gone: t('{host} says the calendar is gone. Fetch it by hand to try again.', { host: shownHost(calendar.remote) }), longest: LONGEST } }
      :
        { gone: async () => (await discover(calendar.source)) && !calendarRow(id) }),
  })
}

fetchesWith(refresh)

export async function fetchNow(id: string) {
  const source = calendarRow(id)?.source
  const listed = source && source !== SUBSCRIPTION ? await discover(source) : false
  return (await refresh(id)) || listed
}

async function discover(source?: string) {
  forgetOwners()
  let changed = source ? false : subscriptionRows(calendarChoices().subscriptions)
  if (!source || source === birthdays.BIRTHDAYS)
    changed = ensureRows(birthdays.BIRTHDAYS, await birthdays.calendars().catch((error) => (log.warn('calendars: could not read the birthdays', { error }), [])), { prune: true }) || changed
  const accounts = (listAccounts() as Account[]).filter((a) => !source || a.id === source)
  const calendarsOf = (account: Account) => {
    const kind = kindOfAccount(account)
    return kind ? () => sourceOf(kind).calendars(account) : null
  }
  return (await listEach(CALENDARS, accounts, calendarsOf, (id, found) => ensureRows(id, found, { prune: true }))) || changed
}

let timer: Loop | null = null
const hurried: Map<string, number> = new Map()
let stopListeningToReach = () => {}

export function start(onChange: () => void) {
  if (timer?.running) return
  timer = fetchRounds(CALENDARS, {
    list: () => discover(),
    longest: LONGEST,
    rows: () => data().prepare('SELECT id, source, checked, failures, gone, due FROM calendars').all() as Pick<CalendarRow, 'id' | 'source' | 'checked' | 'failures' | 'gone' | 'due'>[],
    due: (calendar) => waitsIn(calendar.id) || (!leftAlone(calendar) && dueAgain(calendar, (hurried.get(calendar.source) ?? 0) > Date.now() ? 0 : FETCH_EVERY[calendar.source === SUBSCRIPTION ? SUBSCRIPTION : 'account'], LONGEST)),
    refresh: (id) => refresh(id),
    changed: onChange,
  })
  stopListeningToReach = onReach((accountId: string, up: boolean) => {
    if (!up) return
    for (const { id } of idsOf(accountId)) if (waitsIn(id)) retry(id)
    hurry(accountId, Date.now() + 2 * 60_000)
  })
}

export function hurry(source: string, until: number) {
  for (const [id, at] of hurried) if (at <= Date.now()) hurried.delete(id)
  hurried.set(source, Math.max(hurried.get(source) ?? 0, until))
}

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
  stopListeningToReach()
}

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

export function occurrenceOf(calendarId: string, uid: string) {
  const row = (data().prepare('SELECT * FROM occurrences WHERE calendar = ? AND uid = ? ORDER BY start_ms LIMIT 1').get(calendarId, uid) as OccurrenceRow | undefined)
  return row ? shape(row) : null
}

export const accountIdOf = (id: string) => calendarRow(id)?.source

export const fetched = (id: string) => Boolean(calendarRow(id)?.checked) && !calendarRow(id)?.error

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

export const gmailMakesEvents = (source: string) =>
  Boolean(
    data()
      .prepare('SELECT 1 FROM resources r JOIN calendars c ON c.id = r.calendar WHERE c.source = ? AND r.ics LIKE ? LIMIT 1')
      .get(source, `%${FROM_GMAIL}%`),
  )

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

const defaultAlarms = (allDay: boolean) => defaultReminders(allDay).map((minutes) => minutes * 60_000)

function alarmAt(o: OccurrenceRow, ms: number) {
  if (!o.all_day) return o.start_ms - ms
  const at = new Date(o.start_ms)
  at.setMinutes(at.getMinutes() - Math.round(ms / 60_000))
  return at.getTime()
}

export function due(since: number, until: number) {
  const hiddenIds = new Set(calendarChoices().hidden)
  const ask = data().prepare(
    `SELECT * FROM occurrences WHERE end_ms > ? AND start_ms - coalesce(lead, CASE WHEN all_day THEN NULL ELSE ? END) <= ? + 3600000
     AND status != 'cancelled' AND (answer IS NULL OR answer != 'declined') ORDER BY start_ms`,
  )
  const askOurs = data().prepare(
    `SELECT * FROM occurrences WHERE calendar = ? AND uid = ? AND end_ms > ? AND start_ms <= ? AND status != 'cancelled' AND (answer IS NULL OR answer != 'declined')`,
  )
  const keptRows = Object.entries(calendarChoices().reminders ?? {}).flatMap(([calendar, uids]) =>
    Object.entries(uids).flatMap(([uid, minutes]) =>
      (askOurs.all(calendar, uid, until, until + Math.max(0, ...minutes) * 60_000 + 3_600_000) as OccurrenceRow[]),
    ),
  )
  const seen = new Set()
  return [...(ask.all(until, Math.max(0, ...defaultAlarms(false)), until) as OccurrenceRow[]), ...keptRows]
    .filter((o) => !hiddenIds.has(o.calendar))
    .filter((o) => !seen.has(idOf(o)) && seen.add(idOf(o)))
    .sort((a, b) => a.start_ms - b.start_ms)
    .flatMap((o) => {
      const alarms = remindersOf(o.calendar, o.uid, o.alarms ? JSON.parse(o.alarms) : null) ?? defaultAlarms(Boolean(o.all_day))
      if (!alarms.some((ms) => alarmAt(o, ms) > since && alarmAt(o, ms) <= until)) return []
      return [{ ...shape(o), meeting: event(idOf(o))?.meeting ?? null }]
    })
}
