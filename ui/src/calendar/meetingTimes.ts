
import { locale, t } from '../i18n'
import { clock } from '../times'
import type { Invite } from '../../../server/api/calendar.js'

const day = (date: Date) => date.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
/** Local midnight of a YYYY-MM-DD day. */
const local = (iso: string) => new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)))

/** Formats an event's time: "Thu, 22 Oct 2026 · 10:00 – 11:00", or its day(s) when all-day. */
export function when({ start, end, allDay }: Pick<Invite, 'start' | 'end'> & { allDay?: boolean }) {
  if (allDay) {
    const first = local(start)
    // An all-day end is the day after the last day.
    const last = end ? local(end) : first
    if (end) last.setDate(last.getDate() - 1)
    return last > first ? t('{first} – {last}, all day', { first: day(first), last: day(last) }) : t('{day}, all day', { day: day(first) })
  }
  const oneDay = dayAndHours({ start, end })
  if (oneDay) return `${oneDay.day} · ${oneDay.hours}`
  const [from, to] = [new Date(start), new Date(end!)]
  return `${day(from)}, ${clock(from)} – ${day(to)}, ${clock(to)}`
}

/** A timed event within one day as its day and hours: "Thu, 22 Oct 2026" and "10:00 – 11:00"; null for any other. */
export function dayAndHours({ start, end, allDay }: Pick<Invite, 'start' | 'end'> & { allDay?: boolean }) {
  if (allDay) return null
  const from = new Date(start)
  if (!end) return { day: day(from), hours: clock(from) }
  const to = new Date(end)
  return from.toDateString() === to.toDateString() ? { day: day(from), hours: `${clock(from)} – ${clock(to)}` } : null
}
