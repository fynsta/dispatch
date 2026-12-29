import { isDeepStrictEqual } from 'node:util'
import { alarmsOf, keptSpan } from './copy.ts'
import { MINUTE_MS, msOf, nextDay } from '../text/dates.ts'
import * as calendars from './calendars.ts'
import * as log from '../log.ts'
import { seriesZone } from './events.ts'
import { ianaZone } from './iana.ts'
import { calendarOf, colorIn, first, readEvent, text, time, tzidOf } from './ical.ts'
import { datesListed, occurrencesOf } from './recur.ts'
import { draftOf } from './requested.ts'
import * as reading from './reading.ts'
import * as writing from './writing.ts'
import { shownEventColor } from '../colors.ts'
import { refusal } from '../refusal.ts'
import { messageOfLink } from '../text/addresses.ts'
import { notesToMarkdown } from '../text/htmlToMarkdown.ts'
import { t } from '../text/words.ts'
import type { Component } from '../text/contentlines.ts'
import type { Draft } from './sources.ts'
import type { EventColor, GoneEvent } from '../api/calendar.ts'

type Dated = { key: string; draft: Draft }
type Imported = { draft: Draft; starts: number[]; removed: string[]; changed: Dated[]; extra: Dated[] }

function ownEvents(ics: string) {
  const { events = [], zones = [] } = calendarOf(ics) ?? {}
  const masters = new Set(events.filter((e) => !first(e, 'RECURRENCE-ID')).map((e) => text(e, 'UID')))
  const isChange = (e: Component) => Boolean(first(e, 'RECURRENCE-ID')) && masters.has(text(e, 'UID'))
  const changes = Map.groupBy(events.filter(isChange), (e) => text(e, 'UID'))
  return { own: events.filter((e) => !isCancelled(e) && !isChange(e)), changes, zones }
}

export function endsIn(ics: string) {
  const { own, zones } = ownEvents(ics)
  return own.flatMap((event) => {
    const read = readEvent(event, zones)
    return read ? [read.repeat ? null : (read.end ?? read.start)] : []
  })
}

export function eventsToImport(ics: string, colors: EventColor[] = []): { events: Imported[]; failed: number } {
  const { own, changes, zones } = ownEvents(ics)
  const read = own.map((event) => {
    try {
      return imported(event, changes.get(text(event, 'UID')) ?? [], zones, colors)
    } catch (error) {
      log.warn('calendars: could not read an event to import', { error })
      return null
    }
  })
  const readable = read.filter((event) => event !== null)
  return { events: readable, failed: read.length - readable.length }
}

const isCancelled = (event: Component) => text(event, 'STATUS').toUpperCase() === 'CANCELLED'

function imported(event: Component, changes: Component[], zones: Component[], colors: EventColor[]): Imported {
  const { from, to } = keptSpan()
  const draft = draftFrom(event, zones, colors)
  const dated = changes.flatMap((change) => {
    const key = time(first(change, 'RECURRENCE-ID'), zones)?.at
    return key ? [{ key, change }] : []
  })
  const changed = dated.filter(({ change }) => !isCancelled(change)).map(({ key, change }) => ({ key, draft: draftFrom(change, zones, colors) }))
  const removed = [...datesListed('EXDATE', event, zones), ...dated.filter(({ change }) => isCancelled(change))].map(({ key }) => key)
  const { repeat: _repeat, ...once } = draft
  return {
    draft,
    starts: [msOf(draft.start!), ...occurrencesOf(event, zones, from, to).map((o) => o.startMs)],
    removed,
    changed,
    extra: datesListed('RDATE', event, zones)
      .filter((o) => !removed.includes(o.key))
      .map(({ key, start, end }) => changed.find((c) => c.key === key) ?? { key, draft: { ...once, start, end } }),
  }
}

function draftFrom(event: Component, zones: Component[], colors: EventColor[]): Draft {
  const read = readEvent(event, zones)
  if (!read) throw new Error(t('That is not a time an event can have.'))
  const zone = ianaZone(tzidOf(first(event, 'DTSTART'))) ?? seriesZone(event)
  const endZone = ianaZone(tzidOf(first(event, 'DTEND')))
  const reminders = alarmsOf(event, { zones })
  const url = text(event, 'URL')
  const messageId = messageOfLink(url)
  const links = [!messageId && url, read.meeting].filter((link) => link && !read.location.includes(link)) as string[]
  const color = colors.find((c) => shownEventColor(c.color) === shownEventColor(colorIn(event)))
  return draftOf({
    summary: read.summary,
    location: read.location,
    description: links.reduce(withLink, notesToMarkdown(read.description)),
    start: read.start,
    end: read.end ?? (read.allDay ? nextDay(read.start) : read.start),
    allDay: read.allDay,
    timeZone: zone,
    ...(endZone !== zone && { endTimeZone: endZone }),
    files: read.files,
    ...(read.repeat && { repeat: read.repeat }),
    ...(reminders && { reminders: reminders.map((lead) => lead / MINUTE_MS) }),
    ...(messageId && { mail: { messageId, subject: read.summary } }),
    ...(color && { color }),
  })
}

const withLink = (notes: string, link: string) => (notes.includes(link) ? notes : [notes, link].filter(Boolean).join('\n\n'))

async function add(calendarId: string, { draft, removed, changed, extra }: Imported) {
  const made = await writing.create(calendarId, draft)
  const inSeries = (key: string) => reading.event(made.idAt(key)) !== null
  for (const key of removed) if (inSeries(key)) await writing.remove(made.idAt(key), { which: 'one' })
  for (const change of changed) if (inSeries(change.key)) await writing.change(made.idAt(change.key), changesTo(draft, change.draft), { which: 'one' })
  for (const date of extra) if (!inSeries(date.key)) await writing.create(calendarId, date.draft)
}

const TIME_FIELDS = ['start', 'end', 'allDay', 'timeZone', 'endTimeZone']

const changesTo = (was: Draft, now: Draft): Draft =>
  Object.fromEntries(Object.entries(now).filter(([field, value]) => TIME_FIELDS.includes(field) || !isDeepStrictEqual(value, was[field as keyof Draft])))

const colorsFor = (calendarId: string, files: string[]) => (files.some((ics) => /^COLOR[;:]/m.test(ics)) ? writing.colorsOf(calendarId).catch(() => []) : [])

export async function restoreEvent({ calendar, ics, reminders }: GoneEvent) {
  const [event] = eventsToImport(ics, await colorsFor(calendar, [ics])).events
  if (!event) throw new Error(t('That event can no longer be read.'))
  await add(calendar, { ...event, draft: { ...event.draft, ...(reminders && { reminders }) } })
}

export async function importEvents(calendarId: string, files: string[]) {
  const colors = await colorsFor(calendarId, files)
  const read = files.map((ics) => eventsToImport(ics, colors))
  const events = read.flatMap((file) => file.events)
  const failed = read.reduce((sum, file) => sum + file.failed, 0)
  if (!events.length && !failed) throw refusal(400, t('There are no events in this file.'))
  const startOf = (summary: string | undefined, startMs: number) => JSON.stringify([summary, startMs])
  const held = new Set(calendars.startsIn(calendarId).map((o) => startOf(o.summary, o.startMs)))
  let added = 0
  for (const event of events) {
    const starts = event.starts.map((startMs) => startOf(event.draft.summary, startMs))
    if (starts.some((start) => held.has(start))) continue
    await add(calendarId, event)
    starts.forEach((start) => held.add(start))
    added++
  }
  return { added, known: events.length - added, failed }
}
