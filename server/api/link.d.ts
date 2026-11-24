// The Dispatch server's routes the window calls (server/routes/link.ts): linking to it from the Mac, and booking. What
// the server receives from the Mac is in api/handing.d.ts.
import type { Bounce } from './mail.js'
import type { App as AppOf } from './routes.js'

/**
 * The Dispatch server this Mac is linked to (server/link.ts): its address, whether it answered at the last attempt (and
 * when, or the error), how many accounts and jobs it holds, and how many jobs still wait here to be handed over.
 */
export type ServerState =
  | { linked: false }
  | { linked: true; url: string; public: string | null; reachable: boolean | null; error: string | null; at: string | null; accounts: number; jobs: number; waiting: number }
/**
 * Settings → Booking (AVAILABILITY.md): `hours` by weekday (0 is Sunday) as wall-clock times; `daysOff` ranges as
 * YYYY-MM-DD; `notice`, `lengths` and `gap` in minutes, `ahead` in days; `busy` records only calendars that differ from
 * the default (a shown calendar counts, a hidden one doesn't), so calendars added later follow the default; `bookedIn`
 * is the calendar bookings go into; `title` may use {name} for the booker's name; `place` is 'meeting' for a Meet or Teams
 * link, else a location.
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
/** Booking, available once there is a server with a public address: the settings, the user's own link, and each account's main calendar. */
export type BookingState =
  | { available: false }
  | { available: true; settings: BookingSettings; personal: { id: string; open: boolean }; url: string; main: Record<string, string> }
/**
 * A link for one message, open until `until`, for meetings of `length` minutes on `days` (any day when empty), sent
 * `to`, booking into `calendar` (Settings → Booking's when null). `booked` is always null because only links still open are returned.
 */
export type BookingLink = { id: string; url: string; made: string; until: string; length: number; days: string[]; to: string[]; calendar: string | null; booked: null }
/** What the picker shows: free times, busy times, the hours by weekday and their time zone. */
export type FreeTimes = { free: { start: string; end: string }[]; busy: { start: string; end?: string; allDay: boolean }[]; hours: Record<number, [string, string][]>; zone: string }
/** The fields a link for one message is created with. */
export type BookingLinkFields = Pick<BookingLink, 'length' | 'days' | 'to' | 'calendar'>
/** Changes Settings → Booking can send: some of the settings, and whether the user's own link is open. */
export type BookingChanges = Partial<BookingSettings> & { personal?: { open: boolean } }
/**
 * What the server receives of Settings → Booking: the settings plus this Mac's time zone, the user's own link and the
 * public address. `settings: null` removes them, and every link and booking with them.
 */
export type BookingHanded = { settings: null } | { settings: BookingSettings & { zone: string }; personal: { id: string; open: boolean }; address: string | null }

/** A snoozed message that came back (server/mail/woken.ts), dated by when it woke. */
export type Woken = { accountId: string; folder: string; messageId: string; at: string }

export type Routes = {
  // On the Mac, for Settings → Dispatch server. Linking and unlinking are refused with a message; unlinking with `anyway` isn't.
  'GET /api/server': { answer: ServerState }
  'POST /api/server': { body: { url: string; token: string }; answer: ServerState }
  'DELETE /api/server': { body: { anyway?: boolean }; answer: ServerState }
  // '' removes the public address; `answers` says whether a Dispatch server's booking pages answered there.
  'PUT /api/server/public': { body: { address: string }; answer: { public: string | null; answers: boolean | null } }
  'GET /api/booking': { answer: BookingState }
  'PUT /api/booking': { body: BookingChanges; answer: {} }
  'POST /api/booking/renew': { answer: {} }
  // Forwarded to the server's /api/link/booking routes (api/handing.d.ts).
  'GET /api/booking/links': { answer: BookingLink[] }
  'POST /api/booking/links': { body: BookingLinkFields; answer: BookingLink }
  'DELETE /api/booking/links/:id': { answer: {} }
  'POST /api/booking/cancel': { body: { token: string; untold?: string[] }; answer: { gone: boolean } }
  'GET /api/booking/free': { query: { length: string; calendar?: string }; answer: FreeTimes }
  // The event a bounced invitation was for, found from the addresses it couldn't reach and when it bounced.
  'POST /api/bounce/invitation': { body: { recipients: { address: string }[]; original: { uid: string | null } | null; at?: string }; answer: Bounce['invitation'] }
}
export type App = AppOf<Routes>
