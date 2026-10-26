/*
 * Events made, changed, deleted and answered (see COPY-FIRST.md): the copy changes at once, as the calendar's server will
 * have it, and what is to be done there waits in calendars.db's `waiting`, in order, done at once behind the answer. Once
 * a calendar's are all done, it is fetched again, which brings what the server made of them. A new event, or the one that
 * takes over a series from an occurrence on, is in the copy under a stand-in (`waiting:…`) until then; what waits to change
 * it meanwhile is done to the event made.
 */
import { randomUUID } from 'node:crypto'
import { addressesOf } from '../accounts/identities.js'
import * as log from '../log.js'
import { unreachable } from '../mail/reach.js'
import { phrase, t } from '../words.js'
import { SUBSCRIPTION, calendarRow, data, event, fromId, idOf, keepReminders, keptBy, kindOf, list, ownReminders, ownerOf, putInCopy, refresh, writerOf } from './calendars.js'
import { meOf } from './davWriting.js'
import { answerIn, changeEvent, endingBefore, newEvent, splitEvent, untilFor, withoutOccurrence } from './events.js'
import { calendarOf, day, text } from './ical.js'
import * as mscal from './mscal.js'

const STAND_IN = 'waiting:'
const standIn = () => `${STAND_IN}${randomUUID()}`
/** Whether a resource's href is a stand-in's, for an event its server has not made yet. */
export const standsIn = (href) => href.startsWith(STAND_IN)

// The occurrence IDs stand-ins had, and those of the events made in their place, for what still asks by the old one.
const renamedIds = new Map()
/** An occurrence's ID now: the made event's, for a stand-in's that has gone. */
export const current = (id) => renamedIds.get(id) ?? id

// What the windows are told, the notices, and the mail for guests: index.js's (see onWrite).
let hooks = { changed: () => {}, notice: () => {}, mailGuests: async () => {} }

/**
 * Has the copy's changes told (`changed(event)`, a { type: 'calendar' } event, with `renamed`, { [stand-in's occurrence
 * ID]: the made one's }, once a stand-in has its event), notices said (`notice(text, alert)`) and the guests' mail sent
 * (`mailGuests(account, mail)`).
 */
export const onWrite = (given) => (hooks = { ...hooks, ...given })

// --- Checked at once

/** The account a calendar belongs to, and how to write to it; throws for one Dispatch cannot write to, or answer in. */
function writerFor(calendarId, { answering = false } = {}) {
  const calendar = calendarRow(calendarId)
  if (!calendar) throw new Error(t('That calendar no longer exists.'))
  const kind = kindOf(calendar.source)
  const account = calendar.source !== SUBSCRIPTION && ownerOf(calendar.source)
  if (answering && (!account || !writerOf(kind))) throw new Error(t('That invitation cannot be answered from its calendar.'))
  if (!account || !writerOf(kind) || (!calendar.writable && !answering)) throw new Error(t('{name} cannot be changed from Dispatch.', { name: calendar.name }))
  return { calendar, account, kind, writer: writerOf(kind) }
}

/** An occurrence by its ID, with the resource it is in: { calendar, href, uid, key, was: { start, end }, repeats, ics, etag }. */
function resourceFor(id) {
  id = current(id)
  const name = fromId(id)
  const row = name && data().prepare('SELECT ics, etag FROM resources WHERE calendar = ? AND href = ?').get(name.calendar, name.href)
  const occurrence = row && event(id)
  if (!occurrence) throw new Error(t('That event is no longer in the calendar.'))
  return { ...name, was: { start: occurrence.start, end: occurrence.end ?? occurrence.start }, repeats: occurrence.repeats, ics: row.ics, etag: row.etag }
}

/** The calendars events can be made in, by name. */
export const writable = () => list().filter((c) => c.writable && c.source !== SUBSCRIPTION && writerOf(kindOf(c.source)))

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

/** The copy as `work` guesses the server will have it; a guess that can't be made leaves the copy to the fetch after. */
function guess(calendarId, work) {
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
function siblings(calendarId, resource) {
  const read = calendarOf(resource.ics)?.events[0]
  const series = read && text(read, mscal.SERIES)
  if (!series) return []
  return data()
    .prepare(
      `SELECT r.href, r.ics, o.uid, o.key, o.start, o.end FROM resources r JOIN occurrences o ON o.calendar = r.calendar AND o.href = r.href
       WHERE r.calendar = ? AND r.href != ? AND instr(r.ics, ?) > 0`,
    )
    .all(calendarId, resource.href, `${mscal.SERIES}:${series}`)
}

const later = (at, by) => (at.length === 10 ? day(Date.parse(at) + by) : new Date(Date.parse(at) + by).toISOString())

// --- What the user does

/**
 * Makes an event from a draft (see events.js) in a calendar; resolves to { id, done }: `id` the occurrence it shows as at
 * once, `done` a promise of { uid, mail }, the event's UID as its server made it (null when it can't be told) and the mail
 * its guests were sent, once it is made; it fails as the server refuses.
 */
export async function create(calendarId, draft) {
  const { calendar, account, kind } = writerFor(calendarId)
  const kept = Array.isArray(draft.reminders) ? keptBy(kind, draft.reminders) : null
  const uid = `${randomUUID()}@dispatch`
  const href = standIn()
  guess(calendarId, () => ({ set: [{ href, ics: newEvent(ruled(draft, draft), { organizer: meOf(account), uid }).ics }] }))
  const done = wait(calendar, { kind: 'create', href, uid, draft: ruled(kept ? { ...draft, reminders: kept.theirs } : draft, draft), ours: kept?.ours ?? [], title: draft.summary })
  const shown = data().prepare('SELECT * FROM occurrences WHERE calendar = ? AND href = ? ORDER BY start_ms LIMIT 1').get(calendarId, href)
  return { id: shown ? idOf(shown) : null, done }
}

/**
 * Changes an occurrence: of a repeating event's, `which` 'one' changes it alone, 'following' it and those after it, 'all'
 * every one. Resolves to { done }, as `create` has it.
 */
export async function change(id, patch, { which = 'all' } = {}) {
  const resource = resourceFor(id)
  const read = event(id)
  // As in Google and Outlook, only its organizer changes an event; a guest answers it.
  if (!read.mine) throw new Error(t('Only its organizer can change this event. You can answer it, or copy it into your own calendar.'))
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
    if (split) return { set: [{ href: resource.href, ics: split.ics }, { href: made, ics: split.made.ics }] }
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

/** Deletes an occurrence; of a repeating event's, `which` as `change` has it. Resolves to { done }, as `create` has it. */
export async function remove(id, { which = 'all', untold = [] } = {}) {
  const resource = resourceFor(id)
  // An invitation is declined rather than deleted, as Google and Outlook do, unless it was called off.
  const read = event(id)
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

/** Answers an invitation in a calendar: accepted, tentative or declined. Resolves to { done }, as `create` has it. */
export async function respond(id, answer) {
  if (!['accepted', 'tentative', 'declined'].includes(answer)) throw new Error(t('That is not an answer.'))
  const resource = resourceFor(id)
  const { calendar, account } = writerFor(resource.calendar, { answering: true })
  const mine = new Set(addressesOf(account))
  // A Microsoft series is answered whole.
  guess(calendar.id, () => ({
    set: [resource, ...siblings(calendar.id, resource)].map((r) => ({ href: r.href, ics: answerIn(r.ics, r.uid, mine, answer) })).filter((r) => r.ics),
  }))
  return { done: wait(calendar, { kind: 'respond', resource, answer, title: event(id)?.summary ?? '' }) }
}

// --- The queue

const waitingFor = (id) => data().prepare('SELECT * FROM waiting WHERE calendar = ? ORDER BY seq').all(id)

/** Whether something waits to be done at a calendar's server. */
export const waitsIn = (id) => Boolean(data().prepare('SELECT 1 FROM waiting WHERE calendar = ?').get(id))

// The runs doing what waits, by calendar; the calendars whose server couldn't be reached, until it is; and what each action
// that waits is promised to, by its seq.
const flushing = new Map()
const down = new Set()
const promised = new Map()

/** Whether a calendar's copy is the queue's to change: something waits for its server, or is being done there. */
export const held = (id) => flushing.has(id) || waitsIn(id)

/** Resolves once what waits for every calendar that can be reached is done, and they are fetched again. */
export async function settled() {
  while (flushing.size) await Promise.all(flushing.values())
}

/** Keeps what is to be done at a calendar's server, tells the windows, and starts doing it; resolves as `create` says. */
function wait(calendar, action) {
  const { lastInsertRowid } = data().prepare('INSERT INTO waiting (calendar, action) VALUES (?, ?)').run(calendar.id, JSON.stringify(action))
  const done = new Promise((resolve, reject) => promised.set(Number(lastInsertRowid), { resolve, reject }))
  // Those who don't wait for it hear of a refusal by its notice.
  done.catch(() => {})
  hooks.changed({ type: 'calendar' })
  if (down.has(calendar.id)) log.info('calendars: kept until the server answers', { calendar: calendar.id, kind: action.kind })
  else flush(calendar.id)
  return done
}

/**
 * Does what waits for a calendar, in order, at its server: once it can't be reached, the rest waits for the next round of
 * fetches (calendars.js `start`). Resolves to whether anything was done.
 */
/** Tries again what waits for a calendar's server, unless it is being done just now; as `flush` resolves. */
export const retry = (id) => (flushing.has(id) ? false : flush(id))

export function flush(id) {
  if (!flushing.has(id))
    flushing.set(
      id,
      flushNow(id).finally(() => {
        flushing.delete(id)
        // What came while the calendar was fetched is done now, unless its server can't be reached.
        if (waitsIn(id) && !down.has(id)) flush(id)
      }),
    )
  return flushing.get(id)
}

async function flushNow(id) {
  const calendar = calendarRow(id)
  const account = calendar && ownerOf(calendar.source)
  const owner = account?.email ?? calendar?.name ?? t('A calendar')
  const wasDown = down.has(id)
  const done = []
  const refused = []
  // Each read as it comes to be done, as what was done before it may have changed it.
  for (let next; (next = waitingFor(id)[0]); ) {
    const action = JSON.parse(next.action)
    try {
      done.push({ seq: next.seq, action, result: await replay(id, action) })
      down.delete(id)
    } catch (error) {
      if (unreachable(error)) {
        log.warn('calendars: the server can’t be reached', { calendar: id, error })
        if (!down.has(id)) hooks.notice(t('{owner} can’t be reached. Dispatch makes your changes to its calendar once it can.', { owner }))
        down.add(id)
        break
      }
      log.warn('calendars: the server refused', { calendar: id, kind: action.kind, error })
      refused.push(`${what(action)} (${error.message})`)
      promised.get(next.seq)?.reject(error)
      promised.delete(next.seq)
      // What waits to change an event it would not make fails with it.
      const made = action.kind === 'create' ? action.href : action.made
      if (made) for (const w of waitingFor(id).filter((w) => JSON.parse(w.action).resource?.href === made)) unwait(w.seq, error)
    }
    data().prepare('DELETE FROM waiting WHERE seq = ?').run(next.seq)
  }
  if (!done.length && !refused.length) return false
  // Before the fetch, the occurrences of the stand-ins, to say which event each became.
  const before = done
    .filter((d) => d.result?.made)
    .map((d) => {
      const href = d.action.kind === 'create' ? d.action.href : d.action.made
      return { ...d, shown: href ? occurrencesAt(id, href) : [] }
    })
  // Refused, the copy is fetched whole, as what the copy changed first may not be what its server says has changed.
  if (!down.has(id)) await refresh(id, { queue: true, again: refused.length > 0 })
  const renamed = {}
  for (const d of before) {
    const made = madeIn(id, d.result.made)
    if (!made) continue
    if (d.action.ours?.length) keepReminders(id, made.uid, d.action.ours)
    for (const o of d.shown) {
      const now = data().prepare('SELECT * FROM occurrences WHERE calendar = ? AND uid = ? AND key = ?').get(id, made.uid, o.key)
      if (now) renamedIds.set(idOf(o), (renamed[idOf(o)] = idOf(now)))
    }
    d.uid = made.uid
  }
  for (const d of done) {
    // From an occurrence on, with no event to take over (its first), the reminders Dispatch keeps are the event's.
    if (d.action.kind === 'update' && d.action.kept && !d.result?.made) keepReminders(id, d.action.resource.uid, d.action.kept)
    promised.get(d.seq)?.resolve({ uid: before.find((b) => b.seq === d.seq)?.uid ?? null, mail: d.result?.mail ?? [] })
    promised.delete(d.seq)
  }
  hooks.changed({ type: 'calendar', ...(Object.keys(renamed).length && { renamed }) })
  if (refused.length) hooks.notice(t('{account} would not do this: {refused}.', { account: owner, refused: refused.join('; ') }), true)
  else if (wasDown && !down.has(id)) hooks.notice(t('{owner} is back. What you changed in its calendar meanwhile is done.', { owner }))
  return true
}

/** Drops what waits, failing with `error`. */
function unwait(seq, error) {
  data().prepare('DELETE FROM waiting WHERE seq = ?').run(seq)
  promised.get(seq)?.reject(error)
  promised.delete(seq)
}

/** The occurrences a resource of a calendar's copy has. */
const occurrencesAt = (id, href) => data().prepare('SELECT * FROM occurrences WHERE calendar = ? AND href = ?').all(id, href)

/** Does at a calendar's server what waited for it, and mails its guests; returns what its writer did. */
async function replay(id, action) {
  const { calendar, account, writer } = writerFor(id, { answering: action.kind === 'respond' })
  const resource = action.resource
  if (resource && standsIn(resource.href)) throw new Error(t('it was never made'))
  let result
  if (action.kind === 'create') result = await writer.create(account, calendar, action.draft, { uid: action.uid })
  else if (action.kind === 'update') result = await writer.update(account, calendar, resource, action.patch, { which: action.which })
  else if (action.kind === 'remove') result = await writer.remove(account, calendar, resource, { which: action.which, untold: action.untold })
  else result = await writer.respond(account, calendar, resource, action.answer)
  log.info('calendars: done at the server', { calendar: id, kind: action.kind })
  // Stand-ins named in what waits name the event made now; and what waits to change a resource changes it as it is now.
  const made = action.kind === 'create' ? { from: action.href, to: result } : action.made && { from: action.made, to: result?.made }
  for (const w of waitingFor(id).slice(1)) {
    const next = JSON.parse(w.action)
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
    hooks.notice(t('“{event}” is changed, but its mail could not be sent: {error}', { event: action.title || t('Untitled event'), error: error.message }), true)
  }
  return action.kind === 'create' ? { ...result, made: result ?? {} } : result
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

/** What waited, as a notice says it. */
const what = (action) => {
  const said = { create: phrase('Make “{title}”'), update: phrase('Change “{title}”'), remove: phrase('Delete “{title}”'), respond: phrase('Answer “{title}”') }[action.kind]
  return t(said, { title: action.title || t('Untitled event') })
}
