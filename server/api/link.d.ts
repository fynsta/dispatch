// The Dispatch server's routes (server/routes/link.js): linking to it from the Mac, what it is handed, booking.
import type { Account } from './accounts.js'
import type { Bounce, Filter, Muted } from './mail.js'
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
 * into `calendar`, or Settings → Booking's when null; `booked` null, as only links still open are given.
 */
export type BookingLink = { id: string; url: string; made: string; until: string; length: number; days: string[]; to: string[]; calendar: string | null; booked: null }
/** What the picker shows: the free times, what is busy, the hours by weekday and the zone they are in. */
export type FreeTimes = { free: { start: string; end: string }[]; busy: { start: string; end?: string; allDay: boolean }[]; hours: Record<number, [string, string][]>; zone: string }
/** What a link for one message is made with. */
export type BookingLinkFields = Pick<BookingLink, 'length' | 'days' | 'to' | 'calendar'>
/** What Settings → Booking changes: some of the settings, and whether the user's own link is open. */
export type BookingChanges = Partial<BookingSettings> & { personal?: { open: boolean } }
/**
 * What the server is handed of Settings → Booking: the settings with this Mac's time zone, the user's own link and the
 * public address; `settings` null takes them away, and every link and booking with them.
 */
export type BookingHanded = { settings: null } | { settings: BookingSettings & { zone: string }; personal: { id: string; open: boolean }; address: string | null }

/** An account as handed to the server, as accounts.js keeps it: with its IMAP and SMTP servers, which the server reads at start. */
export type HandedAccount = Account & { username?: string; imap: { host: string; port: number }; smtp: { host: string; port: number } }
/** A job of schedule.json (see server/mail/schedule.js): a snooze, a message to send later, a reminder of no reply. */
export type Job = { id: string; kind: 'send' | 'snooze' | 'remind' | 'snooze-here'; at: string; [more: string]: unknown }
/** A muted conversation or list as muted.json keeps it, by its own ID, with its subject and the moves waiting offline. */
export type MutedEntry = Muted & { id: string; subject: string; queued?: string[] }
/** Which calendars are followed, named, colored and hidden, and the subscriptions, as accounts.js keeps them. */
export type CalendarChoices = { subscriptions: { id: string; url: string; added: string }[]; names: Record<string, string>; colors: Record<string, string>; hidden: string[] }

export type Routes = {
  // On the Mac, for Settings → Dispatch server. Linking and unlinking are refused in words, unlinking with `anyway` not.
  'GET /api/server': { answer: ServerState }
  'POST /api/server': { body: { url: string; token: string }; answer: ServerState }
  'DELETE /api/server': { body: { anyway?: boolean }; answer: ServerState }
  // '' takes the public address away; `answers`: whether a Dispatch server's booking pages answered at it.
  'PUT /api/server/public': { body: { address: string }; answer: { public: string | null; answers: boolean | null } }
  'GET /api/booking': { answer: BookingState }
  'PUT /api/booking': { body: BookingChanges; answer: {} }
  'POST /api/booking/renew': { answer: {} }
  // Passed on to the server's /api/link/booking routes below.
  'GET /api/booking/links': { answer: BookingLink[] }
  'POST /api/booking/links': { body: BookingLinkFields; answer: BookingLink }
  'DELETE /api/booking/links/:id': { answer: {} }
  'POST /api/booking/cancel': { body: { token: string; untold?: string[] }; answer: { gone: boolean } }
  'GET /api/booking/free': { query: { length: string; calendar?: string }; answer: FreeTimes }
  // The event a bounce's invitation was for, by the addresses it couldn't reach and when it came back.
  'POST /api/bounce/invitation': { body: { recipients: { address: string }[]; original: { uid: string | null } | null; at?: string }; answer: Bounce['invitation'] }

  // On the server, called by the Mac linked to it (server/link.js).
  'GET /api/link': { answer: { dispatch: true; accounts: number; jobs: number } }
  // `secret` for all but a shared mailbox, which opens through the account in `via`.
  'PUT /api/link/accounts/:id': { body: { account: HandedAccount; secret?: string }; answer: {} }
  'DELETE /api/link/accounts/:id': { answer: {} }
  'PUT /api/link/oauth': { body: { clients: Record<string, { clientId: string; clientSecret?: string }> }; answer: {} }
  'PUT /api/link/muted': { body: { muted: MutedEntry[] }; answer: {} }
  // Dispatch's own filters, by account.
  'PUT /api/link/rules': { body: { rules: Record<string, Filter[]> }; answer: {} }
  'GET /api/link/jobs': { answer: Job[] }
  // `taken`: how many were new to it and runnable.
  'POST /api/link/jobs': { body: { jobs: Job[] }; answer: { taken: number } }
  // Gives a job back to the Mac; 404 when it has gone, or is being sent.
  'DELETE /api/link/jobs/:id': { answer: { job: Job } }
  'PUT /api/link/calendars': { body: { choices: CalendarChoices }; answer: {} }
  'PUT /api/link/booking': { body: BookingHanded; answer: {} }
  'GET /api/link/booking/links': { answer: BookingLink[] }
  'POST /api/link/booking/links': { body: BookingLinkFields; answer: BookingLink }
  'DELETE /api/link/booking/links/:id': { answer: {} }
  // `untold`: guests whose invitation came back, who aren't mailed again; `gone`: whether its event had gone already.
  'POST /api/link/booking/cancel/:token': { body: { untold?: string[] }; answer: { gone: boolean } }
  'GET /api/link/booking/free': { query: { length: string; calendar?: string }; answer: FreeTimes }
  // Messages that left a snoozed folder on the Mac.
  'POST /api/link/forget': { body: { accountId: string; folder: string; items: { uid: number; messageId: string | null }[] }; answer: {} }
}
export type App = AppOf<Routes>
