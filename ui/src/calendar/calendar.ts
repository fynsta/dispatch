import { useMemo, type CSSProperties } from 'react'
import type { CalendarInfo, Occurrence } from '../../../server/api/calendar.js'
import type { Account } from '../../../server/api/accounts.js'
import { accountName } from '../../../server/accounts/names.ts'
import { addDays, addMonths, monthWeeks, msOf, onDay, sameDay, startOfDay, startOfWeek } from '../../../server/text/dates.ts'
import { meetingService } from '../../../server/calendar/meetings.ts'
import { locale, t } from '../i18n'
import { spanText, type Span } from '../times'
import { stepped } from '../listKeys'
import { colorOf } from '../placing'
import { shownEventColor } from '../../../server/colors.ts'
import { classes } from '../classes'

export const whenAndWhere = (o: Span & { location?: string | null }) => [spanText(o), o.location].filter(Boolean).join(' · ')

export function calendarName(calendar: Pick<CalendarInfo, 'source' | 'name' | 'main' | 'named'>, accounts: Account[]) {
  const account = accounts.find((a) => a.id === calendar.source)
  if (!account) return calendar.name
  const owner = accountName(account)
  return calendar.main && !calendar.named ? owner : `${owner} · ${calendar.name}`
}

export const eventStyle = (color: string, calendar?: string): CSSProperties => ({ '--event': color, ...(calendar && calendar !== color && { '--calendar': calendar }) }) as CSSProperties

export function ownedEventStyle(event: Pick<Occurrence, 'color'>, calendar: CalendarInfo | undefined, accounts: Account[]) {
  const line = colorOf(calendar, accounts)
  return eventStyle(shownEventColor(event.color) ?? line, line)
}

export function useCalendarLooks(calendars: CalendarInfo[], accounts: Account[]) {
  const byId = useMemo(() => new Map(calendars.map((c) => [c.id, c])), [calendars])
  const styleOf = (o: Occurrence) => ownedEventStyle(o, byId.get(o.calendar), accounts)
  return {
    styleOf,
    cardOf: (o: Occurrence) => ({
      style: styleOf(o),
      shownIn: [o.calendar, ...(o.alsoIn ?? [])]
        .flatMap((id) => byId.get(id) ?? [])
        .map((calendar) => ({ id: calendar.id, name: calendarName(calendar, accounts), color: colorOf(calendar, accounts) })),
    }),
  }
}

function stateOf(o: Occurrence) {
  if (o.status === 'cancelled') return ['cancelled']
  if (o.answer === 'declined') return ['declined']
  return [o.answer === 'tentative' && 'tentative', o.answer === 'needs-action' && 'unanswered', !o.busy && 'free']
}

export const eventClass = (o: Occurrence, selected: string | null | undefined, ...kinds: (string | false | null | undefined)[]) =>
  classes(...kinds, o.id === selected && 'selected', ...stateOf(o))

export type Mode = 'day' | 'week' | 'month' | 'agenda'

const DAYS_SHOWN: Record<Exclude<Mode, 'month'>, number> = { day: 1, week: 7, agenda: 14 }

const STAY_PART = 30 * 60_000

export function withStayTimes(list: Occurrence[]): Occurrence[] {
  return list.flatMap((o) => {
    if (!o.stay) return [o]
    const parts = (['checkIn', 'checkOut'] as const).flatMap((part) => {
      const at = o.stay?.[part]
      if (!at) return []
      const start = new Date(at)
      const hotel = o.stay!.hotel
      const summary = part === 'checkIn' ? t('Check-in · {hotel}', { hotel }) : t('Check-out · {hotel}', { hotel })
      return [{ ...o, part, allDay: false, start: start.toISOString(), end: new Date(start.getTime() + STAY_PART).toISOString(), summary }]
    })
    return [o, ...parts]
  })
}

export const movableIn = (writable: Set<string>) => (o: Occurrence) => !o.part && writable.has(o.calendar) && o.reschedulable

export const keyOf = (o: Occurrence) => (o.part ? `${o.id} ${o.part}` : o.id)

export function eventAfter(list: Occurrence[], selected: string | null, by: number, now = Date.now()) {
  const ids = [...new Set(list.map((o) => o.id))]
  const at = selected ? ids.indexOf(selected) : -1
  if (at >= 0) return ids[stepped(at, by, ids.length)]
  return list.find((o) => msOf(o.end) > now)?.id ?? ids[0] ?? null
}

export function daysOf(mode: Mode, anchor: Date, first: number): Date[] {
  if (mode === 'month') return monthWeeks(anchor, first)
  const start = mode === 'week' ? startOfWeek(anchor, first) : startOfDay(anchor)
  return Array.from({ length: DAYS_SHOWN[mode] }, (_, i) => addDays(start, i))
}

const WORKDAY_STARTS = 8

export const openingHour = (days: Date[], now = new Date()) => (days.some((day) => sameDay(day, now)) ? Math.max(0, now.getHours() - 1) : WORKDAY_STARTS)

export const drawsHours = (mode: Mode) => mode === 'day' || mode === 'week'

export function step(mode: Mode, anchor: Date, by: number, day = anchor.getDate()) {
  if (mode === 'month') return startOfDay(addMonths(anchor, by, day))
  return addDays(anchor, by * DAYS_SHOWN[mode])
}

export const isAllDay = (o: Occurrence, day: Date) => o.allDay || (msOf(o.start) <= startOfDay(day).getTime() && msOf(o.end) >= addDays(day, 1).getTime())

export type Placed = { occurrence: Occurrence; top: number; height: number; column: number; columns: number }

const SHORTEST = 15

export function layoutDay(occurrences: Occurrence[], day: Date): Placed[] {
  const minutes = (ms: number) => minuteOn(day, ms)
  const timed = occurrences
    .filter((o) => onDay(o, day) && !isAllDay(o, day))
    .map((o) => {
      const top = minutes(msOf(o.start))
      const [from, to] = [msOf(o.start), msOf(o.end)]
      const end = minutes(to) > top || to <= from || to >= addDays(day, 1).getTime() ? minutes(to) : top + (to - from) / 60_000
      return { occurrence: o, top, bottom: Math.max(end, top + SHORTEST) }
    })
    .sort((a, b) => a.top - b.top || b.bottom - a.bottom)
  const placed: Placed[] = []
  let group: (Placed & { bottom: number })[] = []
  let groupEnd = -1
  const close = () => {
    const columns = Math.max(...group.map((p) => p.column)) + 1
    for (const { bottom: _, ...p } of group) placed.push({ ...p, columns })
    group = []
  }
  for (const entry of timed) {
    if (group.length && entry.top >= groupEnd) close()
    const taken = new Set(group.filter((p) => p.bottom > entry.top).map((p) => p.column))
    let column = 0
    while (taken.has(column)) column++
    group.push({ occurrence: entry.occurrence, top: entry.top, height: entry.bottom - entry.top, column, columns: 1, bottom: entry.bottom })
    groupEnd = Math.max(groupEnd, entry.bottom)
  }
  if (group.length) close()
  return placed
}

export function titleOf(mode: Mode, days: Date[]) {
  const [first, last] = [days[0], days.at(-1)!]
  if (mode === 'day') return new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(first)
  if (mode === 'month') return new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric' }).format(days[14])
  return new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'long', year: 'numeric' }).formatRange(first, last)
}


export const spanOf = (days: Date[]) => ({ from: startOfDay(days[0]), to: addDays(days.at(-1)!, 1) })

export const DAY_MINUTES = 24 * 60

export const minutesOfDay = (date: Date) => date.getHours() * 60 + date.getMinutes()

export function minuteOn(day: Date, ms: number) {
  if (ms <= startOfDay(day).getTime()) return 0
  if (ms >= addDays(day, 1).getTime()) return DAY_MINUTES
  return minutesOfDay(new Date(ms)) + (ms % 60_000) / 60_000
}

export const HOUR_LINES = Array.from({ length: 23 }, (_, i) => i + 1)

export const meetingName = (url: string) => meetingService(url) ?? t('the meeting')
