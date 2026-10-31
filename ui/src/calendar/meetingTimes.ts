import type { Invite } from '../api'
import { locale, t } from '../i18n'
import { clock } from '../times'

const day = (date: Date) => date.toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
/** A YYYY-MM-DD as that day here. */
const local = (iso: string) => new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)))

/** When an event is: "Thu, 22 Oct 2026 · 10:00 – 11:00", or a day or days, all day. */
export function when({ start, end, allDay }: Pick<Invite, 'start' | 'end'> & { allDay?: boolean }) {
  if (allDay) {
    const first = local(start)
    // An all-day event ends at the start of the day after its last.
    const last = end ? local(end) : first
    if (end) last.setDate(last.getDate() - 1)
    return last > first ? t('{first} – {last}, all day', { first: day(first), last: day(last) }) : t('{day}, all day', { day: day(first) })
  }
  const from = new Date(start)
  if (!end) return `${day(from)} · ${clock(from)}`
  const to = new Date(end)
  return from.toDateString() === to.toDateString() ? `${day(from)} · ${clock(from)} – ${clock(to)}` : `${day(from)}, ${clock(from)} – ${day(to)}, ${clock(to)}`
}
