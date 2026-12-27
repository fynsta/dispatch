import { randomUUID } from 'node:crypto'
import { readData, writeData } from '../files.ts'
import * as log from '../log.ts'
import { every } from '../scheduler.ts'
import { isOn, settings, updateSettings } from '../settings.ts'
import { DAY_MS, MINUTE_MS, day, msOf } from '../text/dates.ts'
import { t } from '../text/words.ts'
import { calendarRow, hrefsWith, idOf, resourceOf } from './copy.ts'
import { calendarOf, first, text, time } from './ical.ts'
import { MARK, notesOf, travellingEvent, type Travelling } from './planNotes.ts'
import { batchTimes, planCalendar } from './planning.ts'
import { writableCalendars } from './sources.ts'
import { MONTH } from './span.ts'
import * as writing from './writing.ts'

const FILE = 'plan-settings.json'
const VERSION = 1
const PLACED_AHEAD = 12 * MONTH
const NEAREST = 6 * MONTH
const FURTHEST = 13 * MONTH
const MOST_TRIES = 2
const LOOKED_EVERY = 5 * MINUTE_MS

type Kept = Travelling & { calendar: string; tries: number }
type Found = Travelling & { calendar: string; id: string; start: string }

const lastKept = (): Kept | null => readData(FILE, null)
const keep = (kept: Kept | null) => writeData(FILE, kept)

const changedAt = ({ fields }: Travelling) => Date.parse(fields.changed)
const newest = (found: Found[]): Found | undefined => found.toSorted((a, b) => changedAt(b) - changedAt(a))[0]
const batchesOf = ({ fields }: Travelling) => batchTimes((fields.batches ?? '').split(','))
const isPartOf = (plan: Travelling) => (found: Found) => found.fields.plan === plan.fields.plan

function foundIn(calendar: string): Found[] {
  return hrefsWith(calendar, MARK).flatMap((href) => {
    const { events = [], zones = [] } = calendarOf(resourceOf(calendar, href)?.ics ?? '') ?? {}
    const read = travellingEvent(events)
    const start = read && time(first(events[0], 'DTSTART'), zones)?.at
    return start ? [{ ...read, calendar, start, id: idOf({ calendar, href, uid: text(events[0], 'UID'), key: start }) }] : []
  })
}

function isPlaced({ start }: Found, now: number) {
  const ahead = msOf(start) - now
  return start.length === 10 && ahead > NEAREST && ahead < FURTHEST
}

const orLog = (written: Promise<unknown>) => written.catch((error) => log.warn('plan: could not write the plan’s settings', { error }))

function write(kept: Kept, now: number) {
  keep({ ...kept, tries: kept.tries + 1 })
  const at = now + PLACED_AHEAD
  const draft = { summary: t('Dispatch plan settings'), description: notesOf(kept), start: day(at), end: day(at + DAY_MS), allDay: true, free: true as const, reminders: [] }
  const here = newest(foundIn(kept.calendar).filter(isPartOf(kept)))
  orLog(here ? writing.change(here.id, draft) : writing.create(kept.calendar, draft))
}

function takeOver({ version, fields, calendar }: Found) {
  keep({ version, fields, calendar, tries: 0 })
  updateSettings({ ...(calendar !== settings().planCalendar && { planCalendar: calendar }), planBatches: batchesOf({ version, fields }) })
}

const removeFrom = (left: Kept) => foundIn(left.calendar).filter(isPartOf(left)).forEach(({ id }) => orLog(writing.remove(id)))

function changedHere(calendar: string, last: Kept | null, here: Found | undefined, now: number): Kept {
  const after = Math.max(now, ...[last, here].flatMap((known) => (known ? [changedAt(known) + 1] : [])))
  const fields = { ...last?.fields, plan: last?.fields.plan ?? randomUUID(), changed: new Date(after).toISOString(), batches: batchTimes().join(',') }
  return { version: Math.max(VERSION, last?.version ?? 0), fields, calendar, tries: 0 }
}

function pick(calendar: string, last: Kept | null, now: number) {
  const here = newest(foundIn(calendar))
  if (here && !(last && isPartOf(last)(here) && changedAt(here) <= changedAt(last))) takeOver(here)
  else write(changedHere(calendar, last, here, now), now)
  if (last) removeFrom(last)
}

function keepCurrent(last: Kept, now: number) {
  const here = foundIn(last.calendar)
  const elsewhere = writableCalendars().flatMap((c) => (c.id === last.calendar ? [] : foundIn(c.id).filter(isPartOf(last))))
  const latest = newest([...here, ...elsewhere])
  if (latest && changedAt(latest) > changedAt(last)) {
    takeOver(latest)
    if (latest.calendar !== last.calendar) removeFrom(last)
    return
  }
  if (writing.waitsIn(last.calendar)) return
  const shown = newest(here)
  if (shown && changedAt(shown) === changedAt(last) && isPlaced(shown, now)) return void (last.tries && keep({ ...last, tries: 0 }))
  if (last.tries < MOST_TRIES) write(last, now)
}

function settle(now: number) {
  const last = lastKept()
  if (!settings().planCalendar) return void (last && (keep(null), removeFrom(last)))
  const calendar = planCalendar()
  const row = calendar && calendarRow(calendar)
  if (!row || !row.checked) return
  if (last?.calendar !== calendar) return void (row.failures || pick(calendar, last, now))
  if (String(batchesOf(last)) !== String(batchTimes())) return write(changedHere(calendar, last, newest(foundIn(calendar)), now), now)
  keepCurrent(last, now)
}

export function settlePlanSettings(now = Date.now()) {
  if (!isOn('calendar')) return
  try {
    settle(now)
  } catch (error) {
    log.warn('plan: could not settle the plan’s settings', { error })
  }
}

export function startPlanSettings() {
  every(LOOKED_EVERY, () => settlePlanSettings())
  settlePlanSettings()
}
