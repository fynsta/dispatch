import { randomUUID } from 'node:crypto'
import { isAnswer, ownAddresses } from './answers.ts'
import { accountName } from '../accounts/names.ts'
import * as log from '../log.ts'
import { CALLED_OFF, queue, SAID, standIn, standsIn, waitingTable, type Ran } from '../queue.ts'
import { hookable } from '../hookable.ts'
import { hereZone, later } from '../text/dates.ts'
import { dayIn } from '../text/zones.ts'
import { clamped } from './rrule.ts'
import { t } from '../text/words.ts'
import { refusal } from '../refusal.ts'
import { calendarRow, current, data, fetchWhole, fromId, hrefsWith, idOf, inTransaction, putInCopy, renamed, resourceOf, UNFOLDED } from './copy.ts'
import { keptBy } from './reminders.ts'
import { keepReminders, ownReminders } from './choices.ts'
import { meOf, type Mail } from './davWriting.ts'
import { answerIn, changeEvent, endingBefore, newEvent, splitEvent, untilFor, withoutOccurrence } from './events.ts'
import { calendarOf, text } from './ical.ts'
import * as mscal from './mscal.ts'
import { event } from './reading.ts'
import { kindOf, ownerOf, writerOf } from './sources.ts'
import { SUBSCRIPTION } from './subscriptions.ts'
import type { Answering, CalendarEvent, GoneEvent, Rsvp, Which } from '../api/calendar.ts'
import type { CalendarRow, OccurrenceRow, WaitingRow, Resource } from './copy.ts'
import type { Draft, Proposal, Written } from './sources.ts'
import type { Broadcast } from '../events.ts'
import type { CalendarAccount as Account, Target } from './caldav.ts'
import { phrase } from '../text/i18n.ts'

export type Action = { title?: string; resource?: Target; made?: string | null; ours?: number[]; kept?: number[] } & ({ kind: 'create'; href: string; uid: string; draft: Draft; movedFrom?: Target } | { kind: 'update'; resource: Target; patch: Draft; which: Which; uid?: string } | { kind: 'remove'; resource: Target; which: Which; untold: string[] } | { kind: 'respond'; resource: Target; answer: Rsvp; tell: boolean; which?: Answering; proposal?: Proposal } | { kind: 'move'; resource: Target; to: string })
export type Done = { uid: string | null; mail: Mail[] }

const written = hookable<{ changed: Broadcast; notice: (text: string, alert?: boolean) => void; mailGuests: (account: Account, mail: Mail[]) => Promise<void> }>({ changed: () => {}, notice: () => {}, mailGuests: async () => {} })
const hooks = written.hooks

export const onWrite = written.onWrite

let refresh: (id: string, options: { queue: boolean }) => Promise<boolean> = async (): Promise<boolean> => false

export const fetchesWith = (given: typeof refresh) => (refresh = given)

function partsOf(calendarId: string) {
  const calendar = calendarRow(calendarId)
  if (!calendar) throw new Error(t('That calendar no longer exists.'))
  const kind = kindOf(calendar)
  const account = calendar.source === SUBSCRIPTION ? null : (ownerOf(calendar.source) as Account | null)
  return { calendar, kind, account, writer: writerOf(kind) }
}

function writerFor(calendarId: string) {
  const { calendar, kind, account, writer } = partsOf(calendarId)
  if (!account || !writer || !calendar.writable) throw new Error(t('{name} cannot be changed from Dispatch.', { name: calendar.name }))
  return { calendar, kind, account, writer }
}

function answererFor(calendarId: string) {
  const { calendar, kind, account, writer } = partsOf(calendarId)
  if (!account || !writer) throw new Error(t('That invitation cannot be answered from its calendar.'))
  return { calendar, kind, account, writer }
}

function targetOf(id: string): { target: Target; read: CalendarEvent } {
  id = current(id)
  const name = fromId(id)
  const row = name && resourceOf(name.calendar, name.href)
  const read = row && event(id)
  if (!name || !row || !read) throw new Error(t('That event is no longer in the calendar.'))
  return { target: { ...name, was: { start: read.start, end: read.end ?? read.start }, repeats: read.repeats, ics: row.ics, etag: row.etag }, read }
}

function ruled(draft: Draft, event: { allDay?: boolean; timeZone?: string | null; start?: string }): Draft {
  if (!draft.repeat) return draft
  const allDay = draft.allDay ?? event.allDay
  const zone = draft.timeZone ?? event.timeZone ?? (allDay ? undefined : hereZone())
  const start = draft.start ?? event.start
  const repeat = start ? clamped(draft.repeat, allDay || !zone ? start.slice(0, 10) : dayIn(start, zone)) : draft.repeat
  return { ...draft, ...(zone && !allDay && draft.start && { timeZone: zone }), repeat: untilFor(repeat, { allDay, zone }) }
}

function changeCopyFirst(calendarId: string, work: () => Parameters<typeof putInCopy>[1]) {
  try {
    putInCopy(calendarId, work())
  } catch (error) {
    log.warn('calendars: could not change the copy first', { calendar: calendarId, error })
  }
}

function othersInSeries(calendarId: string, resource: Target) {
  const read = calendarOf(resource.ics)?.events[0]
  const series = read && text(read, mscal.SERIES)
  if (!series) return []
  return (data()
      .prepare(
        `SELECT r.href, r.ics, o.uid, o.key, o.start, o.end FROM resources r JOIN occurrences o ON o.calendar = r.calendar AND o.href = r.href
       WHERE r.calendar = ? AND r.href != ? AND instr(${UNFOLDED}, ?) > 0`,
      )
      .all(calendarId, resource.href, mscal.seriesLine(series)) as (Pick<OccurrenceRow, 'href' | 'uid' | 'key' | 'start' | 'end'> & { ics: string })[])
}

const apartInExchange = (calendarId: string, others: ReturnType<typeof othersInSeries>) =>
  others.filter((s) => mscal.apart(s.ics)).map((o) => targetOf(idOf({ ...o, calendar: calendarId })).target)

const dayMs = (at: string) => Date.parse(at.slice(0, 10))

function shiftedWith(s: { start: string; end: string }, was: { start: string }, shown: { start: string }, allDay: boolean) {
  const by = Date.parse(shown.start) - Date.parse(was.start)
  return { start: later(s.start, by), end: later(s.end, by), allDay }
}

function movedAlong(s: { start: string }, was: { start: string }, shown: { start: string; end?: string }, allDay: boolean) {
  const start = later(shown.start, dayMs(s.start) - dayMs(was.start))
  return { start, end: later(start, Date.parse(shown.end ?? shown.start) - Date.parse(shown.start)), allDay }
}

export async function colorsOf(calendarId: string) {
  const { account, writer } = writerFor(calendarId)
  return (await writer.colors?.(account)) ?? []
}

export async function create(calendarId: string, draft: Draft, { movedFrom }: { movedFrom?: Target } = {}) {
  const { calendar, account, writer } = writerFor(calendarId)
  const kept = Array.isArray(draft.reminders) ? keptBy(writer.REMINDERS, draft.reminders) : null
  const uid = `${randomUUID()}@dispatch`
  const href = standIn()
  changeCopyFirst(calendarId, () => ({ set: [{ href, ics: newEvent(ruled(draft, draft), { organizer: meOf(account), uid }).ics }] }))
  const done = wait(calendar, { kind: 'create', href, uid, draft: ruled(kept ? { ...draft, reminders: kept.theirs } : draft, draft), ours: kept?.ours ?? [], ...(movedFrom && { movedFrom }), title: draft.summary })
  const [shown] = occurrencesAt(calendarId, href)
  return { id: shown ? idOf(shown) : null, idAt: (key: string) => idOf({ calendar: calendarId, href, uid, key }), done }
}

export async function change(id: string, patch: Draft, { which = 'all' }: { which?: Which } = {}) {
  const { target: resource, read } = targetOf(id)
  if (!Object.keys(patch).every((field) => read.mayChange(field as keyof Draft)))
    throw new Error(read.fromGmail ? t('Gmail made this event, so only its reminders can change. Edit it to make it your own.') : t('Only its organizer can change more than its reminders.'))
  const { calendar, account, writer } = writerFor(resource.calendar)
  if (!resource.repeats) which = 'all'
  const kept = Array.isArray(patch.reminders) ? keptBy(writer.REMINDERS, patch.reminders) : null
  if (kept && which !== 'following') keepReminders(calendar.id, resource.uid, kept.ours)
  const organizer = meOf(account)
  const shown = ruled(patch, read)
  const split = which === 'following' && splitEvent(resource.ics, resource, shown, { organizer })
  const made = split ? standIn() : null
  changeCopyFirst(calendar.id, () => {
    if (split) return { set: [{ href: resource.href, ics: split.ics }, { href: (made as string), ics: split.made.ics }] }
    const changed = changeEvent(resource.ics, resource, shown, { which: which === 'following' ? 'all' : which, organizer }).ics
    const set = [{ href: resource.href, ics: which === 'one' ? mscal.markedApart(changed) : changed }]
    const { repeat: _r, start: _s, end: _e, allDay, timeZone: _t, ...content } = shown
    const nowAllDay = allDay ?? read.allDay
    for (const s of which === 'one' ? [] : othersInSeries(calendar.id, resource).filter((s) => which === 'all' || s.key >= resource.key)) {
      const moved = shown.start && (nowAllDay === read.allDay ? shiftedWith : movedAlong)(s, resource.was, shown as typeof shown & { start: string }, nowAllDay)
      set.push({ href: s.href, ics: changeEvent(s.ics, { uid: s.uid, key: s.key, was: { start: s.start, end: s.end } }, { ...content, ...moved }, { which: 'one', organizer }).ics })
    }
    return { set }
  })
  const ours = kept ? kept.ours : ownReminders(calendar.id, resource.uid)
  const theirs = ruled(kept ? { ...patch, reminders: kept.theirs } : patch, read)
  const now = nowAt(calendar.id, made ?? resource.href, shown.start ?? read.start)
  const done = wait(calendar, { kind: 'update', resource, patch: theirs, which, ...(which === 'following' && { ours, ...(kept && { kept: kept.ours }) }), ...(split && { made, uid: split.made.uid }), title: read.summary })
  return { id: now, done }
}

function nowAt(calendarId: string, href: string, start: string) {
  const found = occurrencesAt(calendarId, href).find((o) => o.start === start)
  return found ? idOf(found) : null
}

function goneOf({ calendar, ics, repeats }: Target, read: CalendarEvent): GoneEvent | null {
  const hasGuests = /^ATTENDEE[;:]/m.test(ics)
  const ruleUnknown = repeats && !read.repeat
  return !read.mine || read.cancelled || hasGuests || ruleUnknown ? null : { calendar, ics, reminders: read.reminders }
}

export async function remove(id: string, { which = 'all', untold = [] }: { which?: Which; untold?: string[] } = {}) {
  const { target: resource, read } = targetOf(id)
  if (!read.mayDelete()) throw new Error(t('Only its organizer can delete this event. Answer No to decline it.'))
  const { calendar } = writerFor(resource.calendar)
  if (!resource.repeats) which = 'all'
  const others = which === 'one' ? [] : othersInSeries(calendar.id, resource).filter((s) => which === 'all' || s.key >= resource.key)
  const gone = which === 'all' && !others.length ? goneOf(resource, read) : null
  if (which === 'all') keepReminders(calendar.id, resource.uid, [])
  changeCopyFirst(calendar.id, () => {
    const left = which === 'following' ? endingBefore(resource.ics, resource) : which === 'one' ? withoutOccurrence(resource.ics, resource) : null
    return { set: left ? [{ href: resource.href, ics: left }] : [], dropped: [...(left ? [] : [resource.href]), ...others.map((s) => s.href)] }
  })
  return { gone, done: wait(calendar, { kind: 'remove', resource, which, untold, title: read.summary }) }
}

const movesItself = (from: ReturnType<typeof writerFor>, to: ReturnType<typeof writerFor>) => from.account.id === to.account.id && Boolean(from.writer.move)

function moving(id: string, calendarId: string) {
  const { target: resource, read } = targetOf(id)
  if (!read.movable()) throw refusal(409, t('Only its organizer can move this event.'))
  const from = writerFor(resource.calendar)
  const to = writerFor(calendarId)
  if (from.calendar.id !== to.calendar.id && !movesItself(from, to) && (read.guests().length || resource.repeats))
    throw refusal(409, t('An event with guests or repeats moves only between calendars of one Google account. Move it in its own calendar app.'))
  return { resource, read, from, to }
}

export const mayMove = (id: string, calendarId: string) => void moving(id, calendarId)

export async function move(id: string, calendarId: string) {
  const { resource, read, from, to } = moving(id, calendarId)
  if (from.calendar.id === to.calendar.id) return { id, done: Promise.resolve() }
  if (movesItself(from, to)) {
    const moved = idOf({ ...resource, calendar: to.calendar.id })
    changeCopyFirst(from.calendar.id, () => ({ dropped: [resource.href] }))
    changeCopyFirst(to.calendar.id, () => ({ set: [{ href: resource.href, ics: resource.ics }] }))
    follow(id, moved)
    const done = wait(from.calendar, { kind: 'move', resource, to: to.calendar.id, title: read.summary })
    const refreshed = done.finally(() => refresh(to.calendar.id, { queue: false }).then(() => hooks.changed({ type: 'calendar' })))
    refreshed.catch(() => {})
    return { id: moved, done: refreshed }
  }
  const made = await create(calendarId, read.draft(), { movedFrom: resource })
  changeCopyFirst(from.calendar.id, () => ({ dropped: [resource.href] }))
  if (made.id) follow(id, made.id)
  return { id: made.id, done: made.done }
}

function removeMoved(calendarId: string) {
  const { seq, action } = waiting.first(calendarId)!
  if (action.kind !== 'create' || !action.movedFrom) return
  const { movedFrom: resource, title } = action
  const move = take(seq)
  keepReminders(resource.calendar, resource.uid, [])
  const removed = wait({ id: resource.calendar }, { kind: 'remove', resource, which: 'all', untold: [], title })
  if (move) removed.then(move.resolve, move.reject)
}

function follow(id: string, to: string) {
  renamed(id, to)
  hooks.changed({ type: 'calendar', renamed: { [id]: to } })
}

export async function respond(id: string, answer: Rsvp, { tell = true, proposal = null, which = 'all' }: { tell?: boolean; proposal?: Proposal | null; which?: Answering } = {}) {
  if (!isAnswer(answer)) throw new Error(t('That is not an answer.'))
  const { target: resource, read } = targetOf(id)
  if (!resource.repeats) which = 'all'
  if (!proposal && (which === 'one' || !resource.repeats) && read.answer === answer) return { done: Promise.resolve(), given: () => Promise.resolve() }
  const { calendar, account } = answererFor(resource.calendar)
  const mine = ownAddresses(account)
  const others = which === 'one' ? [] : othersInSeries(calendar.id, resource)
  const apart = apartInExchange(calendar.id, others)
  changeCopyFirst(calendar.id, () => ({
    set: [resource, ...others]
      .map((r) => {
        const answered = answerIn(r.ics, r, mine, answer, { tell, which })
        return { href: r.href, ics: answered && which === 'one' && r === resource ? mscal.markedApart(answered) : answered }
      })
      .filter((r): r is Resource => Boolean(r.ics)),
  }))
  const title = read.summary
  const done = wait(calendar, { kind: 'respond', resource, answer, tell, which, ...(proposal && { proposal }), title })
  for (const r of apart) wait(calendar, { kind: 'respond', resource: r, answer, tell, which: 'one', title })
  return { done, given: () => Promise.race([done, flush(calendar.id)]) }
}

const waiting = waitingTable<Action, WaitingRow>(data, 'calendar')

export const waitsIn = waiting.has

const promised: Map<number, { resolve: (done: Done) => void; reject: (error: unknown) => void }> = new Map()

export type Entry = { id: number; calendar: string; action: Action; result?: Written; uid?: string; shown?: OccurrenceRow[] }

const leftAhead: Map<string, ((target: Target) => Target)[]> = new Map()

const asServerHas = (target: Target) => (leftAhead.get(target.calendar) ?? []).reduce((now, asLeft) => asLeft(now), target)

const stillStoodIn: Map<string, Ran<Entry>['done']> = new Map()

const entryOf = (row: { seq: number; calendar: string; action: Action }): Entry => ({ id: row.seq, calendar: row.calendar, action: row.action })

function take(seq: number) {
  const promise = promised.get(seq)
  promised.delete(seq)
  return promise
}

function unqueue({ id: seq, calendar, action }: Entry, error: Error) {
  take(seq)?.reject(error)
  inTransaction(() => (waiting.drop(seq), fetchWhole(calendar)))
  if (action.kind === 'create' && action.movedFrom) {
    const { calendar: from, href, ics } = action.movedFrom
    changeCopyFirst(from, () => ({ set: [{ href, ics }] }))
  }
  if (action.kind === 'move') {
    const { resource, to } = action
    changeCopyFirst(to, () => ({ dropped: [resource.href] }))
    changeCopyFirst(calendar, () => ({ set: [{ href: resource.href, ics: resource.ics }] }))
    follow(idOf({ ...resource, calendar: to }), idOf(resource))
  }
  const made = action.kind === 'create' ? action.href : action.made
  if (made) for (const w of waiting.of(calendar).filter((w) => w.action.resource?.href === made)) unwait(w.seq, error)
}

const calendars = queue({
  name: 'calendars',
  next(id: string): Entry | undefined {
    const next = waiting.first(id)
    return next && entryOf(next)
  },
  lines: waiting.lines,
  drop: waiting.drop,
  apply: replay,
  refuse: unqueue,
  listed: () => waiting.all().map((row) => ({ line: row.calendar, entry: entryOf(row) })),
  callOff: (entry: Entry) => (unqueue(entry, new Error(t(CALLED_OFF))), hooks.changed({ type: 'calendar' })),
  async end(id: string, { done, refused, stopped }: Ran<Entry>) {
    if (!done.length && !refused.length) return
    const before = [...(stillStoodIn.get(id) ?? []), ...done]
      .filter((d) => d.result?.made)
      .map((d) => {
        const href = d.action.kind === 'create' ? d.action.href : d.action.made
        return { ...d, shown: href ? occurrencesAt(id, href) : [] }
      })
    if (!stopped) await refresh(id, { queue: true })
    keepUnlisted(id, before.map((d) => d.result?.made))
    const renamedIds: Record<string, string> = {}
    for (const d of before) {
      const made = madeIn(id, d.result?.made)
      if (!made) continue
      if (d.action.ours?.length && !d.uid) keepReminders(id, made.uid, d.action.ours)
      for (const o of d.shown) {
        const madeOccurrence = (data().prepare('SELECT * FROM occurrences WHERE calendar = ? AND uid = ? AND key = ?').get(id, made.uid, o.key) as OccurrenceRow | undefined)
        if (madeOccurrence) renamed(idOf(o), (renamedIds[idOf(o)] = idOf(madeOccurrence)))
      }
      d.uid = made.uid
    }
    stillStoodIn.set(id, before.filter((d) => d.shown.some((o) => occurrencesAt(id, o.href).length)))
    if (!waiting.has(id)) leftAhead.delete(id)
    for (const d of done) {
      if (d.action.kind === 'update' && d.action.kept && !d.result?.made) keepReminders(id, d.action.resource.uid, d.action.kept)
      take(d.id)?.resolve({ uid: before.find((b) => b.id === d.id)?.uid ?? null, mail: d.result?.mail ?? [] })
    }
    hooks.changed({ type: 'calendar', ...(Object.keys(renamedIds).length && { renamed: renamedIds }) })
  },
  owner(id: string) {
    const calendar = calendarRow(id)
    const account = calendar && (ownerOf(calendar.source) as Account | null)
    return (account?.email && accountName(account)) || calendar?.name || t('A calendar')
  },
  accountOf: (id: string) => calendarRow(id)?.source,
  describe: (action: Action) => t({ ...SAID, respond: phrase('Answer “{title}”'), move: phrase('Move “{title}”') }[action.kind], { title: action.title || t('Untitled event') }),
  notice: (text: string, alert: boolean) => hooks.notice(text, alert),
})

export const held = (id: string) => calendars.held(id)

export const settled = calendars.settled

function wait(calendar: Pick<CalendarRow, 'id'>, action: Action) {
  if (action.resource) action.resource = asServerHas(action.resource)
  if (action.kind === 'create' && action.movedFrom) action.movedFrom = asServerHas(action.movedFrom)
  const seq = waiting.add(calendar.id, action)
  const done: Promise<Done> = new Promise((resolve, reject) => promised.set(seq, { resolve, reject }))
  done.catch(() => {})
  hooks.changed({ type: 'calendar' })
  calendars.soon(calendar.id)
  return done
}

export const flush = (id: string) => calendars.start(id).then(({ done, refused }) => done.length + refused.length > 0)

export const retry = (id: string) => (calendars.running(id) ? false : flush(id))

function unwait(seq: number, error: unknown) {
  waiting.drop(seq)
  take(seq)?.reject(error)
}

const occurrencesAt = (id: string, href: string) =>
  (data().prepare('SELECT * FROM occurrences WHERE calendar = ? AND href = ? ORDER BY start_ms').all(id, href) as OccurrenceRow[])

async function replay({ id: replayed, calendar: id, action }: Entry): Promise<Written | void> {
  const { calendar, account, writer } = (action.kind === 'respond' ? answererFor : writerFor)(id)
  const resource = action.resource
  if (resource && standsIn(resource.href)) throw new Error(t('it was never made'))
  let result
  if (action.kind === 'create') result = await writer.create(account, calendar, action.draft, { uid: action.uid })
  else if (action.kind === 'update') result = await writer.update(account, calendar, action.resource, action.patch, { which: action.which, uid: action.uid })
  else if (action.kind === 'remove') result = await writer.remove(account, calendar, action.resource, { which: action.which, untold: action.untold })
  else if (action.kind === 'move') result = await writer.move!(account, calendar, action.resource, writerFor(action.to).calendar)
  else result = await writer.respond(account, calendar, action.resource, action.answer, { tell: action.tell, which: action.which ?? 'all', ...(action.proposal && { proposal: action.proposal }) })
  log.info('calendars: done at the server', { calendar: id, kind: action.kind })
  const made = action.kind === 'create' ? { from: action.href, to: result } : action.made && { from: action.made, to: result?.made }
  const asLeft = (target: Target): Target => {
    if (made && target.href === made.from && made.to?.href) return { ...target, href: made.to.href, ...(made.to.uid && { uid: made.to.uid }), etag: made.to.etag ?? null }
    return resource && target.href === resource.href && target.etag === resource.etag ? { ...target, etag: result?.etag ?? null } : target
  }
  leftAhead.set(id, [...(leftAhead.get(id) ?? []), asLeft])
  for (const { seq, calendar: line, action: next } of waiting.all()) {
    if (seq === replayed) continue
    if (line === id && next.resource) next.resource = asLeft(next.resource)
    else if (next.kind === 'create' && next.movedFrom?.calendar === id) next.movedFrom = asLeft(next.movedFrom)
    else continue
    waiting.set(seq, next)
  }
  try {
    await hooks.mailGuests(account, result?.mail ?? [])
  } catch (error) {
    log.warn('calendars: could not mail the guests', { calendar: id, error })
    hooks.notice(t('“{event}” is changed, but its mail could not be sent: {error}', { event: action.title || t('Untitled event'), error: (error as Error).message }), true)
  }
  if (action.kind !== 'create') return result
  removeMoved(id)
  return { ...result, made: result ?? {} }
}

function keepUnlisted(calendarId: string, made: (Written | null | undefined)[]) {
  const unlisted = made.flatMap((m) => (m?.resource && !madeIn(calendarId, m) ? [m.resource] : []))
  if (unlisted.length) putInCopy(calendarId, { set: unlisted })
}

function madeIn(calendarId: string, made: Written | null | undefined): Pick<OccurrenceRow, 'uid'> | null {
  const found = (data()
      .prepare('SELECT uid FROM occurrences WHERE calendar = ? AND (href = ? OR uid = ?) LIMIT 1')
      .get(calendarId, made?.href ?? '', made?.uid ?? '') as Pick<OccurrenceRow, 'uid'> | undefined)
  if (found || !made?.href) return found ?? null
  const [occurrence] = hrefsWith(calendarId, mscal.seriesLine(made.href))
  if (!occurrence) return null
  return (data().prepare('SELECT uid FROM occurrences WHERE calendar = ? AND href = ? LIMIT 1').get(calendarId, occurrence) as Pick<OccurrenceRow, 'uid'> | undefined) ?? null
}