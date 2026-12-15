import { titledBooking } from '../bookings/inCalendar.ts'
import { data, fromId, idOf, UNFOLDED, type BookedRow, type OccurrenceKey } from './copy.ts'
import { FROM_GMAIL } from './events.ts'
import { calendarOf, first, text, time } from './ical.ts'
import { kindOf } from './sources.ts'
import { remove } from './writing.ts'
import type { Component } from '../text/contentlines.ts'
import type { EventKind, Occurrence } from '../api/calendar.ts'
import { MINUTE_MS } from '../text/dates.ts'

export function keepLinks(accountId: string, messageId: string | null | undefined, kind: string, bookings: { event?: { id: string } | null }[]) {
  if (!messageId) return
  const keep = data().prepare('INSERT OR REPLACE INTO booked (uid, account, message_id, kind, booking) VALUES (?, ?, ?, ?, ?)')
  for (const booking of bookings) {
    const uid = booking.event && fromId(booking.event.id)?.uid
    if (uid) keep.run(uid, accountId, messageId, kind, JSON.stringify(booking))
  }
}

function timesOf(stay: { checkIn?: string; checkOut?: string }) {
  const times = Object.fromEntries((['checkIn', 'checkOut'] as const).filter((k) => (stay[k]?.length ?? 0) > 10).map((k) => [k, stay[k]]))
  return Object.keys(times).length ? times : null
}

export function linkOf(uid: string) {
  const row = (data().prepare('SELECT account, message_id, kind, booking FROM booked WHERE uid = ?').get(uid) as Omit<BookedRow, 'uid'> | undefined)
  return row ? { account: row.account, messageId: row.message_id, kind: row.kind, booked: JSON.parse(row.booking) } : null
}

export function unlinkedBookings(since: number) {
  const rows = data()
    .prepare(`SELECT o.calendar, o.href, o.uid, min(o.key) AS key, o.summary, o.all_day, instr(${UNFOLDED}, 'URL:mid:') > 0 AS made FROM occurrences o JOIN resources r USING (calendar, href) WHERE o.end_ms > ? AND o.uid NOT IN (SELECT uid FROM booked) GROUP BY o.calendar, o.href, o.uid`)
    .all(since) as (OccurrenceKey & { summary: string; all_day: number; made: number })[]
  return rows.filter((r) => r.made || titledBooking({ summary: r.summary, allDay: Boolean(r.all_day) })).map(idOf)
}

const UNCHANGED_WITHIN_MS = MINUTE_MS

export function replacedByGmail(since: number) {
  const rows = data()
    .prepare('SELECT o.calendar, o.href, o.uid, min(o.key) AS key, o.summary, o.all_day, o.start_ms, r.ics, c.source FROM occurrences o JOIN resources r USING (calendar, href) JOIN calendars c ON c.id = o.calendar WHERE o.end_ms > ? GROUP BY o.calendar, o.href, o.uid')
    .all(since) as (OccurrenceKey & { summary: string; all_day: number; start_ms: number; ics: string; source: string })[]
  const inGoogle = rows.filter((row) => kindOf({ id: row.calendar, source: row.source }) === 'google')
  const booked = inGoogle.flatMap((row) => {
    const titled = titledBooking({ summary: row.summary, allDay: Boolean(row.all_day) })
    const [event] = calendarOf(row.ics)?.events ?? []
    return titled && event ? [{ row, event, same: `${row.calendar} ${titled.kind} ${titled.name} ${row.start_ms}` }] : []
  })
  const madeByGmail = new Set(booked.filter(({ event }) => first(event, FROM_GMAIL)).map(({ same }) => same))
  return booked.filter(({ event, same }) => madeByGmail.has(same) && isUnchangedFromMail(event)).map(({ row }) => idOf(row))
}

export async function dropReplacedByGmail() {
  for (const id of replacedByGmail(Date.now())) await remove(id)
}

function isUnchangedFromMail(event: Component) {
  const [created, modified] = ['CREATED', 'LAST-MODIFIED'].map((name) => Date.parse(time(first(event, name))?.at ?? ''))
  return text(event, 'URL').startsWith('mid:') && modified - created <= UNCHANGED_WITHIN_MS
}

export function withBookings(occurrences: Occurrence[]): Occurrence[] {
  const rows = new Map((data().prepare('SELECT uid, kind, booking FROM booked').all() as Pick<BookedRow, 'uid' | 'kind' | 'booking'>[]).map((r) => [r.uid, r]))
  return occurrences.map((o) => {
    const row = rows.get(o.uid)
    const titled = titledBooking(o)
    const kind = o.kind ?? (row?.kind as EventKind | undefined) ?? titled?.kind ?? null
    const times = kind === 'hotels' && o.allDay && row && timesOf(JSON.parse(row.booking))
    const stay = times ? { ...times, hotel: (titled?.kind === 'hotels' && titled.name) || o.summary } : null
    return kind ? o.with({ kind, ...(stay && { stay }) }) : o
  })
}
