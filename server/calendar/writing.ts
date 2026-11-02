/*
 * Events made, changed, deleted and answered (see COPY-FIRST.md): the copy changes at once, as the calendar's server will
 * have it, and what is to be done there waits in calendars.db's `waiting`, in order, done at once behind the answer. Once
 * a calendar's are all done, it is fetched again, which brings what the server made of them. A new event, or the one that
 * takes over a series from an occurrence on, is in the copy under a stand-in (`waiting:…`) until then; what waits to change
 * it meanwhile is done to the event made.
 */
import { randomUUID } from 'node:crypto'
import { addressesOf } from '../accounts/identities.ts'
import * as log from '../log.ts'
import { queue, standIn, standsIn } from '../queue.ts'
import { phrase, t } from '../words.ts'
import { calendarRow, current, data, fetchWhole, fromId, idOf, keepReminders, keptBy, list, ownReminders, putInCopy, rename } from './copy.ts'
import { meOf } from './davWriting.ts'
import { answeredWith, answeredWithSeries, answerIn, changeEvent, endingBefore, newEvent, splitEvent, untilFor, withoutOccurrence } from './events.ts'
import { calendarOf, day, text } from './ical.ts'
import * as mscal from './mscal.ts'
import { event } from './reading.ts'
import { kindOf, ownerOf, SUBSCRIPTION, writerOf } from './sources.ts'
import type { Answering, CalendarEvent, Rsvp, Which } from '../api/calendar.js'
import type { CalendarRow, OccurrenceRow, WaitingRow } from './copy.ts'
import type { Account, Draft, Mail, Proposal, Target, Written } from './sources.ts'

export type { Mail }

/**
 * What waits for a calendar's server, as `waiting` keeps it: what to do, and the `title` of its event, to say what it was.
 * A change from an occurrence on keeps the stand-in of the event it `made`, and the reminders Dispatch keeps of it.
 */
export type Action = { title?: string; resource?: Target; made?: string | null; ours?: number[]; kept?: number[] } & ({ kind: 'create'; href: string; uid: string; draft: Draft } | { kind: 'update'; resource: Target; patch: Draft; which: Which } | { kind: 'remove'; resource: Target; which: Which; untold: string[] } | { kind: 'respond'; resource: Target; answer: Rsvp; tell: boolean; which?: Answering; proposal?: Proposal })
export type Done = { uid: string | null; mail: Mail[] }

// What the windows are told, the notices, and the mail for guests: index.js's (see onWrite).
let hooks: { changed: import('../events.js').Broadcast; notice: (text: string, alert?: boolean) => void; mailGuests: (account: Account, mail: Mail[]) => Promise<void> } = { changed: () => {}, notice: () => {}, mailGuests: async () => {} }

/**
 * Has the copy's changes told (`changed(event)`, a { type: 'calendar' } event, with `renamed`, { [stand-in's occurrence
 * ID]: the made one's }, once a stand-in has its event), notices said (`notice(text, alert)`) and the guests' mail sent
 * (`mailGuests(account, mail)`).
 */
export const onWrite = (given: Partial<typeof hooks>) => (hooks = { ...hooks, ...given })

let refresh: (id: string, options: { queue: boolean }) => Promise<boolean> = async (): Promise<boolean> => false

/** Has a calendar fetched again with calendars.js's `refresh` once what waited for its server is done. */
export const fetchesWith = (given: typeof refresh) => (refresh = given)

// --- Checked at once

/**
 * The account a calendar belongs to, and how to write to it; throws for one Dispatch cannot write to, or answer in.
 */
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

/**
 * An occurrence by its ID, with the resource it is in: { calendar, href, uid, key, was: { start, end }, repeats, ics, etag }.
 */
function resourceFor(id: string): Target {
  id = current(id)
  const name = fromId(id)
  const row = name && (data().prepare('SELECT ics, etag FROM resources WHERE calendar = ? AND href = ?').get(name.calendar, name.href) as Pick<import('./copy.ts').ResourceRow, 'ics' | 'etag'> | undefined)
  const occurrence = row && event(id)
  if (!name || !row || !occurrence) throw new Error(t('That event is no longer in the calendar.'))
  return { ...name, was: { start: occurrence.start, end: occurrence.end ?? occurrence.start }, repeats: occurrence.repeats, ics: row.ics, etag: row.etag }
}

/** The calendars events can be made in, by name. */
export const writable = () => list().filter((c) => c.writable && c.source !== SUBSCRIPTION && writerOf(kindOf(c.source)))

/**
 * A draft whose rule ends as its times are given (see untilFor), those of `event` where the draft gives none. A timed event
 * that repeats is given a zone, this Mac's where it has none, or its occurrences would keep their UTC time through a change
 * to summer time and move on the clock.
 */
function ruled(draft: Draft, event: { allDay?: boolean; timeZone?: string | null }): Draft {
  if (!draft.repeat) return draft
  const allDay = draft.allDay ?? event.allDay
  const zone = draft.timeZone ?? event.timeZone ?? (allDay ? undefined : Intl.DateTimeFormat().resolvedOptions().timeZone)
  return { ...draft, ...(zone && !allDay && draft.start && { timeZone: zone }), repeat: untilFor(draft.repeat, { allDay, zone }) }
}

/**
 * The copy as `work` guesses the server will have it; a guess that can't be made leaves the copy to the fetch after.
 */
function guess(calendarId: string, work: () => Parameters<typeof putInCopy>[1]) {
  try {
    putInCopy(calendarId, work())
  } catch (error) {
    log.warn('calendars: could not change the copy first', { calendar: calendarId, error })
  }
}

/**
 * The other resources of the Microsoft series a resource is an occurrence of (mscal.js keeps one for each), with their
 * occurrence: [{ href, ics, uid, key, start, end }].
 */
function siblings(calendarId: string, resource: Target) {
  const read = calendarOf(resource.ics)?.events[0]
  const series = read && text(read, mscal.SERIES)
  if (!series) return []
  return (data()
      .prepare(
        `SELECT r.href, r.ics, o.uid, o.key, o.start, o.end FROM resources r JOIN occurrences o ON o.calendar = r.calendar AND o.href = r.href
       WHERE r.calendar = ? AND r.href != ? AND instr(r.ics, ?) > 0`,
      )
      .all(calendarId, resource.href, `${mscal.SERIES}:${series}`) as (Pick<OccurrenceRow, 'href' | 'uid' | 'key' | 'start' | 'end'> & { ics: string })[])
}

/** The other occurrences of a Microsoft series that answering all of it answers in the copy (see answeredWithSeries). */
function seriesAnsweredWith(calendarId: string, resource: Target, mine: Set<string>) {
  const kin = siblings(calendarId, resource)
  const series = [resource, ...kin].find((r) => !mscal.apart(r.ics))?.ics
  return kin.filter((s) => !mscal.apart(s.ics) || answeredWithSeries(s.ics, series, mine))
}

/**
 * The occurrences changed apart that answering all of an event answers, which Google and Exchange don't answer with the
 * event: each is answered alone.
 */
function answeredApart(kind: string | undefined, calendarId: string, resource: Target, together: ReturnType<typeof seriesAnsweredWith>, mine: Set<string>) {
  const occurrences = kind === 'google' ? answeredWith(resource.ics, resource.uid, mine).map((key) => ({ ...resource, key })) : together.filter((s) => mscal.apart(s.ics))
  return occurrences.map((o) => resourceFor(idOf({ ...o, calendar: calendarId })))
}

const later = (at: string, by: number) => (at.length === 10 ? day(Date.parse(at) + by) : new Date(Date.parse(at) + by).toISOString())

// --- What the user does

/**
 * Makes an event from a draft (see events.js) in a calendar; resolves to { id, done }: `id` the occurrence it shows as at
 * once, `done` a promise of { uid, mail }, the event's UID as its server made it (null when it can't be told) and the mail
 * its guests were sent, once it is made; it fails as the server refuses.
 */
export async function create(calendarId: string, draft: Draft) {
  const { calendar, account, kind } = writerFor(calendarId)
  const kept = Array.isArray(draft.reminders) ? keptBy(kind, draft.reminders) : null
  const uid = `${randomUUID()}@dispatch`
  const href = standIn()
  guess(calendarId, () => ({ set: [{ href, ics: newEvent(ruled(draft, draft), { organizer: meOf(account), uid }).ics }] }))
  const done = wait(calendar, { kind: 'create', href, uid, draft: ruled(kept ? { ...draft, reminders: kept.theirs } : draft, draft), ours: kept?.ours ?? [], title: draft.summary })
  const shown = (data().prepare('SELECT * FROM occurrences WHERE calendar = ? AND href = ? ORDER BY start_ms LIMIT 1').get(calendarId, href) as OccurrenceRow | undefined)
  return { id: shown ? idOf(shown) : null, done }
}

/**
 * Changes an occurrence: of a repeating event's, `which` 'one' changes it alone, 'following' it and those after it, 'all'
 * every one. Resolves to { done }, as `create` has it.
 */
export async function change(id: string, patch: Draft, { which = 'all' }: { which?: Which } = {}) {
  const resource = resourceFor(id)
  const read = (event(id) as CalendarEvent)
  // As in Google and Outlook, only its organizer changes an event; a guest answers it.
  if (!read.mine) throw new Error(t('Only its organizer can change this event. You can answer it, or copy it into your own calendar.'))
  if (read.fromGmail && Object.keys(patch).some((k) => k !== 'reminders')) throw new Error(t('Gmail made this event, so only its reminders can change. Edit makes it an event of your own.'))
  const { calendar, account, kind } = writerFor(resource.calendar)
  if (!resource.repeats) which = 'all'
  const kept = Array.isArray(patch.reminders) ? keptBy(kind, patch.reminders) : null
  // The reminders Dispatch keeps are for the event the change leaves them with: the new one, for an occurrence and those after it.
  if (kept && which !== 'following') keepReminders(calendar.id, resource.uid, kept.ours)
  const organizer = meOf(account)
  const shown = ruled(patch, read)
  const split = which === 'following' && splitEvent(resource.ics, resource, shown, { organizer })
  const made = split ? standIn() : null
  guess(calendar.id, () => {
    if (split) return { set: [{ href: resource.href, ics: split.ics }, { href: (made as string), ics: split.made.ics }] }
    const set = [{ href: resource.href, ics: changeEvent(resource.ics, resource, shown, { which: which === 'following' ? 'all' : which, organizer }).ics }]
    // Of a Microsoft series, each occurrence is a resource: those it changes move by as much, and say what it says.
    const { repeat: _r, start: _s, end: _e, allDay, timeZone: _t, ...said } = shown
    const by = shown.start && (allDay ?? read.allDay) === read.allDay ? Date.parse(shown.start) - Date.parse(resource.was.start) : null
    for (const s of which === 'one' ? [] : siblings(calendar.id, resource).filter((s) => which === 'all' || s.key >= resource.key)) {
      const moved = by != null && { start: later(s.start, by), end: later(s.end, by), allDay: read.allDay }
      set.push({ href: s.href, ics: changeEvent(s.ics, { uid: s.uid, key: s.key, was: { start: s.start, end: s.end } }, { ...said, ...moved }, { which: 'one', organizer }).ics })
    }
    return { set }
  })
  const ours = kept ? kept.ours : ownReminders(calendar.id, resource.uid)
  const theirs = ruled(kept ? { ...patch, reminders: kept.theirs } : patch, read)
  const done = wait(calendar, { kind: 'update', resource, patch: theirs, which, ...(which === 'following' && { ours, ...(kept && { kept: kept.ours }) }), ...(made && { made }), title: read.summary })
  return { done }
}

/**
 * Deletes an occurrence; of a repeating event's, `which` as `change` has it. Resolves to { done }, as `create` has it.
 */
export async function remove(id: string, { which = 'all', untold = [] }: { which?: Which; untold?: string[] } = {}) {
  const resource = resourceFor(id)
  // An invitation is declined rather than deleted, as Google and Outlook do, unless it was called off.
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
  // Guests `untold`, whose invitation came back, aren't told it is off; with only them invited, nobody is.
  return { done: wait(calendar, { kind: 'remove', resource, which, untold, title: read.summary }) }
}

/**
 * Answers an invitation in a calendar: accepted, tentative or declined, telling the organizer unless not to `tell`; of a
 * repeating event's, `which` 'one' answers this occurrence alone, 'all' every one but those answered apart (see answerIn).
 * Resolves to { done }, as `create` has it; an occurrence's answer is not given again, unless with a `proposal` of another
 * time ({ start, end, comment }), which only a Microsoft calendar's writer takes. `given()` resolves once the server took it,
 * or can't be reached and it waits; it fails as the server refuses.
 */
export async function respond(id: string, answer: Rsvp, { tell = true, proposal = null, which = 'all' }: { tell?: boolean; proposal?: Proposal | null; which?: Answering } = {}) {
  if (!['accepted', 'tentative', 'declined'].includes(answer)) throw new Error(t('That is not an answer.'))
  const resource = resourceFor(id)
  if (!resource.repeats) which = 'all'
  const answersOneOccurrence = which === 'one' || !resource.repeats
  if (!proposal && answersOneOccurrence && event(id)?.answer === answer) return { done: Promise.resolve(), given: () => Promise.resolve() }
  const { calendar, account, kind } = writerFor(resource.calendar, { answering: true })
  const mine = new Set(addressesOf(account))
  const together = which === 'one' ? [] : seriesAnsweredWith(calendar.id, resource, mine)
  const apart = which === 'one' ? [] : answeredApart(kind, calendar.id, resource, together, mine)
  guess(calendar.id, () => ({
    set: [resource, ...together].map((r) => ({ href: r.href, ics: answerIn(r.ics, r, mine, answer, { tell, which }) })).filter((r): r is import('./copy.ts').Resource => Boolean(r.ics)),
  }))
  const title = event(id)?.summary ?? ''
  const done = wait(calendar, { kind: 'respond', resource, answer, tell, which, ...(proposal && { proposal }), title })
  for (const r of apart) wait(calendar, { kind: 'respond', resource: r, answer, tell, which: 'one', title })
  return { done, given: () => Promise.race([done, flush(calendar.id)]) }
}

// --- The queue

const waitingFor = (id: string) => (data().prepare('SELECT * FROM waiting WHERE calendar = ? ORDER BY seq').all(id) as WaitingRow[])

/** Whether something waits to be done at a calendar's server. */
export const waitsIn = (id: string) => Boolean(data().prepare('SELECT 1 FROM waiting WHERE calendar = ?').get(id))

// What each action that waits is promised to, by its seq.
const promised: Map<number, { resolve: (done: Done) => void; reject: (error: unknown) => void }> = new Map()

/**
 * An action done at its server, with what its writer did; `uid` once the event a stand-in stood in for is found, and the
 * stand-in's occurrences `shown` before.
 */
export type Entry = { id: number; calendar: string; action: Action; result?: Written; uid?: string; shown?: OccurrenceRow[] }

/**
 * What waits for each calendar, done in order at its server by queue.js: once it can't be reached, the rest waits a little,
 * or for the next round of fetches (calendars.js `start`). Once a run is done, the calendar is fetched again, and each
 * stand-in's occurrences take the IDs of the event made.
 */
const calendars = queue({
  name: 'calendars',
  // Each read as it comes to be done, as what was done before it may have changed it.
  next(id: string): Entry | undefined {
    const next = waitingFor(id)[0]
    return next && { id: next.seq, calendar: id, action: JSON.parse(next.action) }
  },
  lines: () => (data().prepare('SELECT calendar FROM waiting ORDER BY seq').all() as Pick<WaitingRow, 'calendar'>[]).map((w) => w.calendar),
  drop: (seq: number) => data().prepare('DELETE FROM waiting WHERE seq = ?').run(seq),
  apply: ({ calendar, action }: Entry) => replay(calendar, action),
  refuse({ id: seq, calendar, action }: Entry, error: Error) {
    promised.get(seq)?.reject(error)
    promised.delete(seq)
    fetchWhole(calendar)
    // What waits to change an event it would not make fails with it.
    const made = action.kind === 'create' ? action.href : action.made
    if (made) for (const w of waitingFor(calendar).filter((w) => JSON.parse(w.action).resource?.href === made)) unwait(w.seq, error)
  },
  async end(id: string, { done, refused, stopped }: import('../queue.ts').Ran<Entry>) {
    if (!done.length && !refused.length) return
    // Before the fetch, the occurrences of the stand-ins, to say which event each became.
    const before = done
      .filter((d) => d.result?.made)
      .map((d) => {
        const href = d.action.kind === 'create' ? d.action.href : d.action.made
        return { ...d, shown: href ? occurrencesAt(id, href) : [] }
      })
    if (!stopped) await refresh(id, { queue: true })
    const renamed: Record<string, string> = {}
    for (const d of before) {
      const made = madeIn(id, d.result?.made)
      if (!made) continue
      if (d.action.ours?.length) keepReminders(id, made.uid, d.action.ours)
      for (const o of d.shown) {
        const now = (data().prepare('SELECT * FROM occurrences WHERE calendar = ? AND uid = ? AND key = ?').get(id, made.uid, o.key) as OccurrenceRow | undefined)
        if (now) rename(idOf(o), (renamed[idOf(o)] = idOf(now)))
      }
      d.uid = made.uid
    }
    for (const d of done) {
      // From an occurrence on, with no event to take over (its first), the reminders Dispatch keeps are the event's.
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
  describe: (action: Action) => what(action),
  notice: (text: string, alert: boolean) => hooks.notice(text, alert),
  words: {
    down: phrase('{owner} can’t be reached. Dispatch makes your changes to its calendar once it can.'),
    back: phrase('{owner} is back. What you changed in its calendar meanwhile is done.'),
    refused: phrase('{account} would not do this: {refused}.'),
  },
})

/** Whether a calendar's copy is the queue's to change: something waits for its server, or is being done there. */
export const held = (id: string) => calendars.held(id)

/** Resolves once what waits for every calendar that can be reached is done, and they are fetched again. */
export const settled = calendars.settled

/**
 * Keeps what is to be done at a calendar's server, tells the windows, and starts doing it; resolves as `create` says.
 */
function wait(calendar: CalendarRow, action: Action) {
  const { lastInsertRowid } = data().prepare('INSERT INTO waiting (calendar, action) VALUES (?, ?)').run(calendar.id, JSON.stringify(action))
  const done: Promise<Done> = new Promise((resolve, reject) => promised.set(Number(lastInsertRowid), { resolve, reject }))
  // Those who don't wait for it hear of a refusal by its notice.
  done.catch(() => {})
  hooks.changed({ type: 'calendar' })
  calendars.soon(calendar.id)
  return done
}

/** Does what waits for a calendar, in order, at its server, unless it is being done already; resolves to whether anything was done. */
export const flush = (id: string) => calendars.start(id).then(({ done, refused }) => done.length + refused.length > 0)

/** Tries again what waits for a calendar's server, unless it is being done just now; as `flush` resolves. */
export const retry = (id: string) => (calendars.running(id) ? false : flush(id))

/**
 * Drops what waits, failing with `error`.
 */
function unwait(seq: number, error: unknown) {
  data().prepare('DELETE FROM waiting WHERE seq = ?').run(seq)
  promised.get(seq)?.reject(error)
  promised.delete(seq)
}

/** The occurrences a resource of a calendar's copy has. */
const occurrencesAt = (id: string, href: string) =>
  (data().prepare('SELECT * FROM occurrences WHERE calendar = ? AND href = ?').all(id, href) as OccurrenceRow[])

/**
 * Does at a calendar's server what waited for it, and mails its guests; returns what its writer did.
 */
async function replay(id: string, action: Action): Promise<Written | void> {
  const { calendar, account, writer } = writerFor(id, { answering: action.kind === 'respond' })
  const resource = action.resource
  if (resource && standsIn(resource.href)) throw new Error(t('it was never made'))
  let result
  if (action.kind === 'create') result = await writer.create(account, calendar, action.draft, { uid: action.uid })
  else if (action.kind === 'update') result = await writer.update(account, calendar, action.resource, action.patch, { which: action.which })
  else if (action.kind === 'remove') result = await writer.remove(account, calendar, action.resource, { which: action.which, untold: action.untold })
  else result = await writer.respond(account, calendar, action.resource, action.answer, { tell: action.tell !== false, which: action.which ?? 'all', ...(action.proposal && { proposal: action.proposal }) })
  log.info('calendars: done at the server', { calendar: id, kind: action.kind })
  // Stand-ins named in what waits name the event made now; and what waits to change a resource changes it as it is now.
  const made = action.kind === 'create' ? { from: action.href, to: result } : action.made && { from: action.made, to: result?.made }
  for (const w of waitingFor(id).slice(1)) {
    const next: Action = JSON.parse(w.action)
    if (!next.resource) continue
    if (made && next.resource.href === made.from && made.to?.href) next.resource = { ...next.resource, href: made.to.href, ...(made.to.uid && { uid: made.to.uid }), etag: made.to.etag ?? null }
    else if (resource && next.resource.href === resource.href) next.resource = { ...next.resource, etag: result?.etag ?? null }
    else continue
    data().prepare('UPDATE waiting SET action = ? WHERE seq = ?').run(JSON.stringify(next), w.seq)
  }
  // The change stands whether or not its mail goes, which is told of.
  try {
    await hooks.mailGuests(account, result?.mail ?? [])
  } catch (error) {
    log.warn('calendars: could not mail the guests', { calendar: id, error })
    hooks.notice(t('“{event}” is changed, but its mail could not be sent: {error}', { event: action.title || t('Untitled event'), error: (error as Error).message }), true)
  }
  return action.kind === 'create' ? { ...result, made: result ?? {} } : result
}

/**
 * The event a source made, `{ href }` or `{ uid }`, as the calendar has it once fetched: { uid }, or null if it isn't there.
 */
function madeIn(calendarId: string, made: Written | null | undefined): Pick<OccurrenceRow, 'uid'> | null {
  const found = (data()
      .prepare('SELECT uid FROM occurrences WHERE calendar = ? AND (href = ? OR uid = ?) LIMIT 1')
      .get(calendarId, made?.href ?? '', made?.uid ?? '') as Pick<OccurrenceRow, 'uid'> | undefined)
  if (found || !made?.href) return found ?? null
  // A Microsoft series is the resources of its occurrences, each of which names it.
  const occurrence = (data().prepare('SELECT href FROM resources WHERE calendar = ? AND instr(ics, ?) > 0 LIMIT 1').get(calendarId, `${mscal.SERIES}:${made.href}`) as Pick<OccurrenceRow, 'href'> | undefined)
  return (occurrence && data().prepare('SELECT uid FROM occurrences WHERE calendar = ? AND href = ? LIMIT 1').get(calendarId, occurrence.href) as Pick<OccurrenceRow, 'uid'> | undefined) ?? null
}

/** What waited, as a notice says it. */
const what = (action: Action) => {
  const said = { create: phrase('Make “{title}”'), update: phrase('Change “{title}”'), remove: phrase('Delete “{title}”'), respond: phrase('Answer “{title}”') }[action.kind]
  return t(said, { title: action.title || t('Untitled event') })
}
