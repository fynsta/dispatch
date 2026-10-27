// The Dispatch server's routes (server/routes/link.js): linking to it from the Mac, what it is handed, booking.
import type { App as AppOf } from './routes.js'

/**
 * The Dispatch server this Mac is linked to (see server/link.js): its address, whether it answered when last asked and
 * when, why not, how many accounts and jobs it holds, and how many jobs wait here to be handed to it.
 */
export type ServerState =
  | { linked: false }
  | { linked: true; url: string; public: string | null; reachable: boolean | null; error: string | null; at: string | null; accounts: number; jobs: number; waiting: number }
/**
 * Settings → Booking (see AVAILABILITY.md): `hours` by weekday, 0 Sunday, wall times; `daysOff` days, YYYY-MM-DD; `notice`,
 * `lengths` and `gap` in minutes, `ahead` in days; `busy` whether a calendar counts, where it differs from the
 * default, which is that one shown counts and a hidden one doesn't, so a calendar added later follows it; `bookedIn` the one
 * a booking goes into; `title` with {name} for the booker's; `place` 'meeting' for a Meet or Teams link, else where.
 */
export type BookingSettings = {
  hours: Record<number, [string, string][]>
  daysOff: { from: string; to: string }[]
  notice: number
  ahead: number
  perDay: number | null
  lengths: number[]
  gap: number
  busy: Record<string, boolean>
  bookedIn: string | null
  title: string
  place: string
  notes: string
  name: string
  line: string
}
/** Booking, once there is a server with a public address: the settings, the user's own link, and each account's main calendar. */
export type BookingState =
  | { available: false }
  | { available: true; settings: BookingSettings; personal: { id: string; open: boolean }; url: string; main: Record<string, string> }
/**
 * A link for one message, open until `until`, for meetings of `length` minutes on `days` (all, when none), sent `to`, booked
 * into `calendar`, or Settings → Booking's when null.
 */
export type BookingLink = { id: string; url: string; made: string; until: string; length: number; days: string[]; to: string[]; calendar: string | null }
/** What the picker shows: the free times, what is busy, the hours by weekday and the zone they are in. */
export type FreeTimes = { free: { start: string; end: string }[]; busy: { start: string; end: string; allDay: boolean }[]; hours: Record<number, [string, string][]>; zone: string }

export type Routes = {}
export type App = AppOf<Routes>
