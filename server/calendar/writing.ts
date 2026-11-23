/*
 * Creating, changing, deleting and answering events (see COPY-FIRST.md). The local copy changes immediately to what the
 * server is expected to have, and the server operations queue in calendars.db's `waiting` table, executed in order right
 * after the call returns. When a calendar's queue is done, it is fetched again to pick up what the server actually made.
 * A new event, or the one taking over a series from an occurrence on, sits in the copy under a stand-in href
 * (`waiting:…`) until then; queued changes to it are applied to the event that was made.
 */
import { randomUUID } from 'node:crypto'
import { isAnswer } from './answers.ts'
import { addressesOf } from '../mail/identities.ts'
import * as log from '../log.ts'
import { CALLED_OFF, queue, REFUSED, SAID, standIn, standsIn, waitingTable, type Ran } from '../queue.ts'
import { hookable } from '../hookable.ts'
import { hereZone } from '../text/dates.ts'
import { dayIn } from '../text/zones.ts'
import { clamped } from './rrule.ts'
import { t } from '../text/words.ts'
import { refusal } from '../refusal.ts'
import { calendarRow, current, data, fetchWhole, fromId, idOf, inTransaction, keepReminders, list, ownReminders, putInCopy, rename, UNFOLDED } from './copy.ts'
import { keptBy } from './reminders.ts'
import { eventDraft, mayChange, movable } from './drafted.ts'
import { meOf, type Mail } from './davWriting.ts'
import { answerIn, changeEvent, endingBefore, newEvent, splitEvent, untilFor, withoutOccurrence } from './events.ts'
import { calendarOf, day, text } from './ical.ts'
import * as mscal from './mscal.ts'
import { event } from './reading.ts'
import { kindOf, ownerOf, SUBSCRIPTION, writerOf } from './sources.ts'
import type { Answering, CalendarEvent, Rsvp, Which } from '../api/calendar.js'
import type { CalendarRow, OccurrenceRow, WaitingRow, Resource, ResourceRow } from './copy.ts'
import type { Draft, Proposal, Written } from './sources.ts'
import type { Broadcast } from '../events.js'
import type { CalendarAccount as Account, Target } from './caldav.ts'
import { phrase } from '../text/i18n.ts'

/**
 * A queued server operation as stored in `waiting`, with the event's `title` for notices. A "this and following" change
 * also stores the stand-in href of the event it `made` and the reminders Dispatch keeps (`ours`, `kept`).
 */
export type Action = { title?: string; resource?: Target; made?: string | null; ours?: number[]; kept?: number[] } & ({ kind: 'create'; href: string; uid: string; draft: Draft } | { kind: 'update'; resource: Target; patch: Draft; which: Which } | { kind: 'remove'; resource: Target; which: Which; untold: string[] } | { kind: 'respond'; resource: Target; answer: Rsvp; tell: boolean; which?: Answering; proposal?: Proposal } | { kind: 'move'; resource: Target; to: string })
export type Done = { uid: string | null; mail: Mail[] }

const written = hookable<{ changed: Broadcast; notice: (text: string, alert?: boolean) => void; mailGuests: (account: Account, mail: Mail[]) => Promise<void> }>({ changed: () => {}, notice: () => {}, mailGuests: async () => {} })
const hooks = written.hooks

/**
 * Sets the callbacks: `changed(event)` broadcasts a { type: 'calendar' } event (with `renamed`, { [stand-in occurrence
 * ID]: real ID }, once a stand-in's event exists), `notice(text, alert)` shows a notice and `mailGuests(account, mail)`
 * sends the guests' mail.
 */
export const onWrite = written.onWrite

let refresh: (id: string, options: { queue: boolean }) => Promise<boolean> = async (): Promise<boolean> => false

/** Sets the function (calendars.ts `refresh`) that re-fetches a calendar once its queued operations are done. */
export const fetchesWith = (given: typeof refresh) => (refresh = given)

// --- Checked at once

/** The calendar's account and writer; throws when Dispatch can't write to the calendar, or answer invitations in it. */
function writerFor(calendarId: string, { answering = false } = {}) {
  const calendar = calendarRow(calendarId)
  if (!calendar) throw new Error(t('That calendar no longer exists.'))
  const kind = kindOf(calendar.source)
  const account = calendar.source !== SUBSCRIPTION && (ownerOf(calendar.source) as Account | null)
  const writer = writerOf(kind)
  if (answering && (!account || !writer)) throw new Error(t('That invitation cannot be answered from its calendar.'))
  if (!account || !writer || (!calendar.writable && !answering)) throw new Error(t('{name} cannot be changed from Dispatch.', { name: calendar.name }))
  return { calendar, account, kind, writer }
}

/** An occurrence with its resource: { calendar, href, uid, key, was: { start, end }, repeats, ics, etag }. */
function resourceFor(id: string): Target {
  id = current(id)
  const name = fromId(id)
  const row = name && (data().prepare('SELECT ics, etag FROM resources WHERE calendar = ? AND href = ?').get(name.calendar, name.href) as Pick<ResourceRow, 'ics' | 'etag'> | undefined)
  const occurrence = row && event(id)
  if (!name || !row || !occurrence) throw new Error(t('That event is no longer in the calendar.'))
  return { ...name, was: { start: occurrence.start, end: occurrence.end ?? occurrence.start }, repeats: occurrence.repeats, ics: row.ics, etag: row.etag }
}

/** The calendars where events can be created. */
export const writable = () => list().filter((c) => c.writable)

/**
 * Adjusts a draft's repeat rule to end consistently with its times (see untilFor) and to keep to the last day of short
 * months (see clamped), falling back to the times of `event`. A repeating timed event gets a time zone (this machine's
 * if it has none); without one its occurrences would keep their UTC time and shift on the clock at daylight saving changes.
 */
function ruled(draft: Draft, event: { allDay?: boolean; timeZone?: string | null; start?: string }): Draft {
  if (!draft.repeat) return draft
  const allDay = draft.allDay ?? event.allDay
  const zone = draft.timeZone ?? event.timeZone ?? (allDay ? undefined : hereZone())
  const start = draft.start ?? event.start
  const repeat = start ? clamped(draft.repeat, allDay || !zone ? start.slice(0, 10) : dayIn(start, zone)) : draft.repeat
  return { ...draft, ...(zone && !allDay && draft.start && { timeZone: zone }), repeat: untilFor(repeat, { allDay, zone }) }
}

/** Applies `work`'s guess of the server's result to the copy; if it fails, the copy waits for the next fetch. */
function guess(calendarId: string, work: () => Parameters<typeof putInCopy>[1]) {
  try {
    putInCopy(calendarId, work())
  } catch (error) {
    log.warn('calendars: could not change the copy first', { calendar: calendarId, error })
  }
}

// The line by which each occurrence of a Microsoft series names it, whole, so that no longer ID starting with it matches.
const seriesLine = (series: string) => `${mscal.SERIES}:${series}\r\n`

/**
 * The other resources of the Microsoft series that `resource` belongs to (mscal.ts stores one resource per occurrence),
 * as [{ href, ics, uid, key, start, end }].
 */
function siblings(calendarId: string, resource: Target) {
  const read = calendarOf(resource.ics)?.events[0]
  const series = read && text(read, mscal.SERIES)
  if (!series) return []
  return (data()
      .prepare(
        `SELECT r.href, r.ics, o.uid, o.key, o.start, o.end FROM resources r JOIN occurrences o ON o.calendar = r.calendar AND o.href = r.href
       WHERE r.calendar = ? AND r.href != ? AND instr(${UNFOLDED}, ?) > 0`,
      )
      .all(calendarId, resource.href, seriesLine(series)) as (Pick<OccurrenceRow, 'href' | 'uid' | 'key' | 'start' | 'end'> & { ics: string })[])
}

/**
 * The occurrences of a Microsoft series changed apart, which Exchange doesn't answer with the series, unlike Google:
 * answering all of it answers each alone.
 */
const apartInExchange = (calendarId: string, others: ReturnType<typeof siblings>) =>
  others.filter((s) => mscal.apart(s.ics)).map((o) => resourceFor(idOf({ ...o, calendar: calendarId })))

const later = (at: string, by: number) => (at.length === 10 ? day(Date.parse(at) + by) : new Date(Date.parse(at) + by).toISOString())

const dayMs = (at: string) => Date.parse(at.slice(0, 10))

/** Where a series' occurrence `s` goes when the occurrence `was` moves to `shown`: by the same time. */
function shiftedWith(s: { start: string; end: string }, was: { start: string }, shown: { start: string }, allDay: boolean) {
  const by = Date.parse(shown.start) - Date.parse(was.start)
  return { start: later(s.start, by), end: later(s.end, by), allDay }
}

/** Where a series' occurrence `s` goes when `was` changes between all-day and timed: to the same days apart from `shown`'s, as long. */
function movedAlong(s: { start: string }, was: { start: string }, shown: { start: string; end?: string }, allDay: boolean) {
  const start = later(shown.start, dayMs(s.start) - dayMs(was.start))
  return { start, end: later(start, Date.parse(shown.end ?? shown.start) - Date.parse(shown.start)), allDay }
}

// --- What the user does

/**
 * Creates an event from a draft (see events.ts) in a calendar. Resolves to { id, done }: `id` is the occurrence shown
 * immediately, `done` a promise of { uid, mail } (the UID the server assigned, null when unknown, and the mail sent to
 * guests) that rejects if the server refuses.
 */
export async function create(calendarId: string, draft: Draft) {
  const { calendar, account, writer } = writerFor(calendarId)
  const kept = Array.isArray(draft.reminders) ? keptBy(writer?.REMINDERS, draft.reminders) : null
  const uid = `${randomUUID()}@dispatch`
  const href = standIn()
  guess(calendarId, () => ({ set: [{ href, ics: newEvent(ruled(draft, draft), { organizer: meOf(account), uid }).ics }] }))
  const done = wait(calendar, { kind: 'create', href, uid, draft: ruled(kept ? { ...draft, reminders: kept.theirs } : draft, draft), ours: kept?.ours ?? [], title: draft.summary })
  const shown = (data().prepare('SELECT * FROM occurrences WHERE calendar = ? AND href = ? ORDER BY start_ms LIMIT 1').get(calendarId, href) as OccurrenceRow | undefined)
  return { id: shown ? idOf(shown) : null, done }
}

/**
 * Changes an occurrence. For a repeating event, `which` is 'one' (this occurrence), 'following' (it and later ones) or
 * 'all'. Resolves to { done } like `create`.
 */
export async function change(id: string, patch: Draft, { which = 'all' }: { which?: Which } = {}) {
  const resource = resourceFor(id)
  const read = (event(id) as CalendarEvent)
  if (!Object.keys(patch).every((field) => mayChange(read, field as keyof Draft)))
    throw new Error(read.fromGmail ? t('Gmail made this event, so only its reminders can change. Edit makes it an event of your own.') : t('Only its organizer can change more than its reminders.'))
  const { calendar, account, writer } = writerFor(resource.calendar)
  if (!resource.repeats) which = 'all'
  const kept = Array.isArray(patch.reminders) ? keptBy(writer?.REMINDERS, patch.reminders) : null
  // Dispatch-kept reminders belong to the event that remains after the change: the new event for "this and following".
  if (kept && which !== 'following') keepReminders(calendar.id, resource.uid, kept.ours)
  const organizer = meOf(account)
  const shown = ruled(patch, read)
  const split = which === 'following' && splitEvent(resource.ics, resource, shown, { organizer })
  const made = split ? standIn() : null
  guess(calendar.id, () => {
    if (split) return { set: [{ href: resource.href, ics: split.ics }, { href: (made as string), ics: split.made.ics }] }
    const changed = changeEvent(resource.ics, resource, shown, { which: which === 'following' ? 'all' : which, organizer }).ics
    const set = [{ href: resource.href, ics: which === 'one' ? mscal.markedApart(changed) : changed }]
    // A Microsoft series has one resource per occurrence: the affected siblings get the same content and shift by the same amount.
    const { repeat: _r, start: _s, end: _e, allDay, timeZone: _t, ...content } = shown
    const nowAllDay = allDay ?? read.allDay
    for (const s of which === 'one' ? [] : siblings(calendar.id, resource).filter((s) => which === 'all' || s.key >= resource.key)) {
      const moved = shown.start && (nowAllDay === read.allDay ? shiftedWith : movedAlong)(s, resource.was, shown as typeof shown & { start: string }, nowAllDay)
      set.push({ href: s.href, ics: changeEvent(s.ics, { uid: s.uid, key: s.key, was: { start: s.start, end: s.end } }, { ...content, ...moved }, { which: 'one', organizer }).ics })
    }
    return { set }
  })
  const ours = kept ? kept.ours : ownReminders(calendar.id, resource.uid)
  const theirs = ruled(kept ? { ...patch, reminders: kept.theirs } : patch, read)
  const done = wait(calendar, { kind: 'update', resource, patch: theirs, which, ...(which === 'following' && { ours, ...(kept && { kept: kept.ours }) }), ...(made && { made }), title: read.summary })
  return { done }
}

/** Deletes an occurrence; `which` works as in `change`. Resolves to { done } like `create`. */
export async function remove(id: string, { which = 'all', untold = [] }: { which?: Which; untold?: string[] } = {}) {
  const resource = resourceFor(id)
  // Like Google and Outlook, an invitation is declined rather than deleted, unless it was cancelled.
  const read = (event(id) as CalendarEvent)
  if (!read.mine && !read.cancelled) throw new Error(t('Only its organizer can delete this event. Answer No to decline it.'))
  const { calendar } = writerFor(resource.calendar)
  if (!resource.repeats) which = 'all'
  if (which === 'all') keepReminders(calendar.id, resource.uid, [])
  guess(calendar.id, () => {
    const left = which === 'following' ? endingBefore(resource.ics, resource) : which === 'one' ? withoutOccurrence(resource.ics, resource) : null
    const gone = which === 'one' ? [] : siblings(calendar.id, resource).filter((s) => which === 'all' || s.key >= resource.key)
    return { set: left ? [{ href: resource.href, ics: left }] : [], dropped: [...(left ? [] : [resource.href]), ...gone.map((s) => s.href)] }
  })
  // Guests in `untold` (those whose invitation bounced) get no cancellation; if only they are invited, nobody is told.
  return { done: wait(calendar, { kind: 'remove', resource, which, untold, title: read.summary }) }
}

const movesItself = (from: ReturnType<typeof writerFor>, to: ReturnType<typeof writerFor>) => from.account.id === to.account.id && Boolean(from.writer.move)

/** Refuses with a 409 where `move` couldn't move the event into the calendar, checked before anything else of it is changed. */
export function mayMove(id: string, calendarId: string) {
  const read = event(id) as CalendarEvent
  if (!movable(read)) throw refusal(409, t('Only its organizer can move this event.'))
  const resource = resourceFor(id)
  const from = writerFor(resource.calendar)
  const to = writerFor(calendarId)
  if (from.calendar.id === to.calendar.id || movesItself(from, to)) return
  if (eventDraft(read).guests.length || resource.repeats) throw refusal(409, t('An event with guests or repeats moves only between calendars of one Google account. Move it in its own calendar app.'))
}

/**
 * Moves an event, all of it, into another calendar. A writer that moves events (Google's) does so within its account,
 * guests and repeats included. Elsewhere the event is made in the other calendar and deleted from its own once made,
 * which an event with guests or repeats can't be: its guests would be invited again, and its series start over.
 * Resolves to { done } like `create`.
 */
export async function move(id: string, calendarId: string) {
  mayMove(id, calendarId)
  const resource = resourceFor(id)
  const read = event(id) as CalendarEvent
  const from = writerFor(resource.calendar)
  const to = writerFor(calendarId)
  if (from.calendar.id === to.calendar.id) return { done: Promise.resolve() }
  if (movesItself(from, to)) {
    guess(from.calendar.id, () => ({ dropped: [resource.href] }))
    guess(to.calendar.id, () => ({ set: [{ href: resource.href, ics: resource.ics }] }))
    follow(id, idOf({ ...resource, calendar: to.calendar.id }))
    const done = wait(from.calendar, { kind: 'move', resource, to: to.calendar.id, title: read.summary })
    // Fetched either way: refused, its guess in the other calendar goes again.
    return { done: done.finally(() => refresh(to.calendar.id, { queue: false }).then(() => hooks.changed({ type: 'calendar' }))) }
  }
  const made = await create(calendarId, eventDraft(read))
  // Left at its server until the other calendar has made it, but shown there alone.
  guess(from.calendar.id, () => ({ dropped: [resource.href] }))
  if (made.id) follow(id, made.id)
  const deleted = made.done.then(
    () => (keepReminders(from.calendar.id, resource.uid, []), wait(from.calendar, { kind: 'remove', resource, which: 'all', untold: [], title: read.summary })),
    (error) => {
      guess(from.calendar.id, () => ({ set: [{ href: resource.href, ics: resource.ics }] }))
      hooks.changed({ type: 'calendar' })
      throw error
    },
  )
  return { done: deleted }
}

/** Has the windows follow an event now shown as `to`, so one open stays open. */
const follow = (id: string, to: string) => hooks.changed({ type: 'calendar', renamed: { [id]: to } })

/**
 * Answers an invitation (accepted, tentative or declined), notifying the organizer unless `tell` is false. For a
 * repeating event, `which` 'one' answers this occurrence only, 'all' every one. Resolves to { done } like `create`. An
 * answer the event already has is skipped, unless a `proposal` of another time ({ start, end, comment }) is given, which
 * only Microsoft calendars accept. `given()` resolves once the server has taken the answer or can't be reached (so it
 * stays queued), and rejects if the server refuses.
 */
export async function respond(id: string, answer: Rsvp, { tell = true, proposal = null, which = 'all' }: { tell?: boolean; proposal?: Proposal | null; which?: Answering } = {}) {
  if (!isAnswer(answer)) throw new Error(t('That is not an answer.'))
  const resource = resourceFor(id)
  if (!resource.repeats) which = 'all'
  const answersOneOccurrence = which === 'one' || !resource.repeats
  if (!proposal && answersOneOccurrence && event(id)?.answer === answer) return { done: Promise.resolve(), given: () => Promise.resolve() }
  const { calendar, account } = writerFor(resource.calendar, { answering: true })
  const mine = new Set(addressesOf(account))
  const others = which === 'one' ? [] : siblings(calendar.id, resource)
  const apart = apartInExchange(calendar.id, others)
  guess(calendar.id, () => ({
    set: [resource, ...others]
      .map((r) => {
        const answered = answerIn(r.ics, r, mine, answer, { tell, which })
        return { href: r.href, ics: answered && which === 'one' && r === resource ? mscal.markedApart(answered) : answered }
      })
      .filter((r): r is Resource => Boolean(r.ics)),
  }))
  const title = event(id)?.summary ?? ''
  const done = wait(calendar, { kind: 'respond', resource, answer, tell, which, ...(proposal && { proposal }), title })
  for (const r of apart) wait(calendar, { kind: 'respond', resource: r, answer, tell, which: 'one', title })
  return { done, given: () => Promise.race([done, flush(calendar.id)]) }
}

// --- The queue

const waiting = waitingTable<Action, WaitingRow>(data, 'calendar')

export const waitsIn = waiting.has

// Promise callbacks for each queued action, by its seq.
const promised: Map<number, { resolve: (done: Done) => void; reject: (error: unknown) => void }> = new Map()

/**
 * A queue entry: the action, the writer's `result` once done, the real event's `uid` once found for a stand-in, and the
 * stand-in's occurrences `shown` before the re-fetch.
 */
export type Entry = { id: number; calendar: string; action: Action; result?: Written; uid?: string; shown?: OccurrenceRow[] }

/**
 * Runs each calendar's queued actions in order against its server (queue.ts). When the server can't be reached, the
 * rest waits briefly or for the next fetch round (calendars.ts `start`). After a run the calendar is re-fetched and each
 * stand-in's occurrences take the IDs of the event that was made.
 */
const entryOf = (row: { seq: number; calendar: string; action: Action }): Entry => ({ id: row.seq, calendar: row.calendar, action: row.action })

/** Drops what waits and puts the calendar's copy back as its server has it, with what waited on an event it would have made. */
function unqueue({ id: seq, calendar, action }: Entry, error: Error) {
  promised.get(seq)?.reject(error)
  promised.delete(seq)
  inTransaction(() => (waiting.drop(seq), fetchWhole(calendar)))
  const made = action.kind === 'create' ? action.href : action.made
  if (made) for (const w of waiting.of(calendar).filter((w) => w.action.resource?.href === made)) unwait(w.seq, error)
}

const calendars = queue({
  name: 'calendars',
  // Read fresh when its turn comes, because earlier actions may have changed it.
  next(id: string): Entry | undefined {
    const next = waiting.first(id)
    return next && entryOf(next)
  },
  lines: waiting.lines,
  drop: waiting.drop,
  apply: ({ calendar, action }: Entry) => replay(calendar, action),
  refuse: unqueue,
  listed: () => waiting.all().map((row) => ({ line: row.calendar, entry: entryOf(row) })),
  callOff: (entry: Entry) => (unqueue(entry, new Error(t(CALLED_OFF))), hooks.changed({ type: 'calendar' })),
  async end(id: string, { done, refused, stopped }: Ran<Entry>) {
    if (!done.length && !refused.length) return
    // Capture the stand-ins' occurrences before the fetch, to map each to the event it became.
    const before = done
      .filter((d) => d.result?.made)
      .map((d) => {
        const href = d.action.kind === 'create' ? d.action.href : d.action.made
        return { ...d, shown: href ? occurrencesAt(id, href) : [] }
      })
    if (!stopped) await refresh(id, { queue: true })
    keepUnlisted(id, before.map((d) => d.result?.made))
    const renamed: Record<string, string> = {}
    for (const d of before) {
      const made = madeIn(id, d.result?.made)
      if (!made) continue
      if (d.action.ours?.length) keepReminders(id, made.uid, d.action.ours)
      for (const o of d.shown) {
        const madeOccurrence = (data().prepare('SELECT * FROM occurrences WHERE calendar = ? AND uid = ? AND key = ?').get(id, made.uid, o.key) as OccurrenceRow | undefined)
        if (madeOccurrence) rename(idOf(o), (renamed[idOf(o)] = idOf(madeOccurrence)))
      }
      d.uid = made.uid
    }
    for (const d of done) {
      // "This and following" from the first occurrence creates no new event, so the kept reminders stay with the original event.
      if (d.action.kind === 'update' && d.action.kept && !d.result?.made) keepReminders(id, d.action.resource.uid, d.action.kept)
      promised.get(d.id)?.resolve({ uid: before.find((b) => b.id === d.id)?.uid ?? null, mail: d.result?.mail ?? [] })
      promised.delete(d.id)
    }
    hooks.changed({ type: 'calendar', ...(Object.keys(renamed).length && { renamed }) })
  },
  owner(id: string) {
    const calendar = calendarRow(id)
    return (calendar && ownerOf(calendar.source) as Account | null | undefined)?.email ?? calendar?.name ?? t('A calendar')
  },
  accountOf: (id: string) => calendarRow(id)?.source,
  describe: (action: Action) => describeAction(action),
  notice: (text: string, alert: boolean) => hooks.notice(text, alert),
  words: {
    down: phrase('{owner} can’t be reached. Dispatch makes your changes to its calendar once it can.'),
    back: phrase('{owner} is back. What you changed in its calendar meanwhile is done.'),
    refused: REFUSED,
  },
})

/** Whether the queue owns the calendar's copy: an action is waiting for its server or is being run. */
export const held = (id: string) => calendars.held(id)

/** Resolves once the queues of all reachable calendars are done and the calendars are re-fetched. */
export const settled = calendars.settled

/** Stores an action for the calendar's server, notifies the windows and starts the queue. Resolves like `create`'s `done`. */
function wait(calendar: CalendarRow, action: Action) {
  const seq = waiting.add(calendar.id, action)
  const done: Promise<Done> = new Promise((resolve, reject) => promised.set(seq, { resolve, reject }))
  // Callers that don't await it still learn of a refusal from its notice.
  done.catch(() => {})
  hooks.changed({ type: 'calendar' })
  calendars.soon(calendar.id)
  return done
}

/** Runs a calendar's queued actions in order unless a run is in progress; resolves to whether anything was done. */
export const flush = (id: string) => calendars.start(id).then(({ done, refused }) => done.length + refused.length > 0)

/** Like `flush`, but does nothing (false) while a run is in progress. */
export const retry = (id: string) => (calendars.running(id) ? false : flush(id))

/** Removes a queued action and rejects its promise with `error`. */
function unwait(seq: number, error: unknown) {
  waiting.drop(seq)
  promised.get(seq)?.reject(error)
  promised.delete(seq)
}

const occurrencesAt = (id: string, href: string) =>
  (data().prepare('SELECT * FROM occurrences WHERE calendar = ? AND href = ?').all(id, href) as OccurrenceRow[])

/** Performs a queued action at the calendar's server and mails the guests; returns the writer's result. */
async function replay(id: string, action: Action): Promise<Written | void> {
  const { calendar, account, writer } = writerFor(id, { answering: action.kind === 'respond' })
  const resource = action.resource
  if (resource && standsIn(resource.href)) throw new Error(t('it was never made'))
  let result
  if (action.kind === 'create') result = await writer.create(account, calendar, action.draft, { uid: action.uid })
  else if (action.kind === 'update') result = await writer.update(account, calendar, action.resource, action.patch, { which: action.which })
  else if (action.kind === 'remove') result = await writer.remove(account, calendar, action.resource, { which: action.which, untold: action.untold })
  else if (action.kind === 'move') result = await writer.move!(account, calendar, action.resource, writerFor(action.to).calendar)
  else result = await writer.respond(account, calendar, action.resource, action.answer, { tell: action.tell !== false, which: action.which ?? 'all', ...(action.proposal && { proposal: action.proposal }) })
  log.info('calendars: done at the server', { calendar: id, kind: action.kind })
  // Later queued actions that reference a stand-in now reference the event that was made; those on the same resource get its new ETag.
  const made = action.kind === 'create' ? { from: action.href, to: result } : action.made && { from: action.made, to: result?.made }
  for (const { seq, action: next } of waiting.of(id).slice(1)) {
    if (!next.resource) continue
    if (made && next.resource.href === made.from && made.to?.href) next.resource = { ...next.resource, href: made.to.href, ...(made.to.uid && { uid: made.to.uid }), etag: made.to.etag ?? null }
    else if (resource && next.resource.href === resource.href) next.resource = { ...next.resource, etag: result?.etag ?? null }
    else continue
    waiting.set(seq, next)
  }
  // The change stands even if the mail fails; the user gets a notice.
  try {
    await hooks.mailGuests(account, result?.mail ?? [])
  } catch (error) {
    log.warn('calendars: could not mail the guests', { calendar: id, error })
    hooks.notice(t('“{event}” is changed, but its mail could not be sent: {error}', { event: action.title || t('Untitled event'), error: (error as Error).message }), true)
  }
  return action.kind === 'create' ? { ...result, made: result ?? {} } : result
}

/**
 * Puts in the copy each event made that the fetch after it didn't list, as its server answered it, since that fetch
 * took its stand-in away.
 */
function keepUnlisted(calendarId: string, made: (Written | null | undefined)[]) {
  const unlisted = made.flatMap((m) => (m?.resource && !madeIn(calendarId, m) ? [m.resource] : []))
  if (unlisted.length) putInCopy(calendarId, { set: unlisted })
}

/** Finds the event a source reported as made (`{ href }` or `{ uid }`) in the fetched calendar; returns { uid } or null. */
function madeIn(calendarId: string, made: Written | null | undefined): Pick<OccurrenceRow, 'uid'> | null {
  const found = (data()
      .prepare('SELECT uid FROM occurrences WHERE calendar = ? AND (href = ? OR uid = ?) LIMIT 1')
      .get(calendarId, made?.href ?? '', made?.uid ?? '') as Pick<OccurrenceRow, 'uid'> | undefined)
  if (found || !made?.href) return found ?? null
  // A Microsoft series is the set of its occurrences' resources, each of which carries the series ID.
  const occurrence = (data().prepare(`SELECT href FROM resources WHERE calendar = ? AND instr(${UNFOLDED}, ?) > 0 LIMIT 1`).get(calendarId, seriesLine(made.href)) as Pick<OccurrenceRow, 'href'> | undefined)
  return (occurrence && data().prepare('SELECT uid FROM occurrences WHERE calendar = ? AND href = ? LIMIT 1').get(calendarId, occurrence.href) as Pick<OccurrenceRow, 'uid'> | undefined) ?? null
}

const describeAction = (action: Action) => t({ ...SAID, respond: phrase('Answer “{title}”'), move: phrase('Move “{title}”') }[action.kind], { title: action.title || t('Untitled event') })
