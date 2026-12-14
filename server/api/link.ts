// The Dispatch server's routes the window calls (server/routes/link.ts): linking to it from the Mac, and booking. What
// the server receives from the Mac is in api/handing.ts.
import * as v from 'valibot'
import { nothing, type Contracts } from './contract.ts'
import { Bounce } from './mail.ts'

/**
 * The Dispatch server this Mac is linked to (server/link.ts): its address, whether it answered at the last attempt (and
 * when, or the error), how many accounts and jobs it holds, and how many jobs still wait here to be handed over.
 */
export const ServerState = v.union([
  v.object({ linked: v.literal(false) }),
  v.object({
    linked: v.literal(true),
    url: v.string(),
    public: v.nullable(v.string()),
    reachable: v.nullable(v.boolean()),
    error: v.nullable(v.string()),
    at: v.nullable(v.string()),
    accounts: v.number(),
    jobs: v.number(),
    waiting: v.number(),
  }),
])
export type ServerState = v.InferOutput<typeof ServerState>
const Hours = v.record(v.string(), v.array(v.tuple([v.string(), v.string()])))
/**
 * Settings → Booking (AVAILABILITY.md): `hours` by weekday (0 is Sunday) as wall-clock times; `daysOff` ranges as
 * YYYY-MM-DD; `notice`, `lengths` and `gap` in minutes, `ahead` in days; `busy` records only calendars that differ from
 * the default (a shown calendar counts, a hidden one doesn't), so calendars added later follow the default; `bookedIn`
 * is the calendar bookings go into; `title` may use {name} for the booker's name; `place` is 'meeting' for a Meet or Teams
 * link, else a location.
 */
export const BookingSettings = v.object({
  hours: Hours,
  daysOff: v.array(v.object({ from: v.string(), to: v.string() })),
  notice: v.number(),
  ahead: v.number(),
  perDay: v.nullable(v.number()),
  lengths: v.array(v.number()),
  gap: v.number(),
  busy: v.record(v.string(), v.boolean()),
  bookedIn: v.nullable(v.string()),
  title: v.string(),
  place: v.string(),
  notes: v.string(),
  name: v.string(),
  line: v.string(),
})
export type BookingSettings = v.InferOutput<typeof BookingSettings>
const PersonalLink = v.object({ id: v.string(), open: v.boolean() })
/** Booking, available once there is a server with a public address: the settings, the user's own link, and each account's main calendar. */
export const BookingState = v.union([
  v.object({ available: v.literal(false) }),
  v.object({ available: v.literal(true), settings: BookingSettings, personal: PersonalLink, url: v.string(), main: v.record(v.string(), v.string()) }),
])
export type BookingState = v.InferOutput<typeof BookingState>
/**
 * A link for one message, open until `until`, for meetings of `length` minutes on `days` (any day when empty), sent
 * `to`, booking into `calendar` (Settings → Booking's when null). `booked` is always null because only links still open are returned.
 */
export const BookingLink = v.object({ id: v.string(), url: v.string(), made: v.string(), until: v.string(), length: v.number(), days: v.array(v.string()), to: v.array(v.string()), calendar: v.nullable(v.string()), booked: v.null() })
export type BookingLink = v.InferOutput<typeof BookingLink>
/** What the picker shows: free times, busy times, the hours by weekday and their time zone. */
export const FreeTimes = v.object({
  free: v.array(v.object({ start: v.string(), end: v.string() })),
  busy: v.array(v.object({ start: v.string(), end: v.optional(v.string()), allDay: v.boolean() })),
  hours: Hours,
  zone: v.string(),
})
export type FreeTimes = v.InferOutput<typeof FreeTimes>
export const FreeTimesAsked = v.object({ length: v.string(), calendar: v.optional(v.string()) })
/** The fields a link for one message is created with. */
export const BookingLinkFields = v.pick(BookingLink, ['length', 'days', 'to', 'calendar'])
export type BookingLinkFields = v.InferOutput<typeof BookingLinkFields>
/** Changes Settings → Booking can send: some of the settings, and whether the user's own link is open. */
export const BookingChange = v.object({ ...v.partial(BookingSettings).entries, personal: v.optional(v.object({ open: v.boolean() })) })
export type BookingChange = v.InferOutput<typeof BookingChange>
/**
 * What the server receives of Settings → Booking: the settings plus this Mac's time zone, the user's own link and the
 * public address. `settings: null` removes them, and every link and booking with them.
 */
export const BookingHanded = v.union([
  v.object({ settings: v.null() }),
  v.object({ settings: v.object({ ...BookingSettings.entries, zone: v.string() }), personal: PersonalLink, address: v.nullable(v.string()) }),
])
export type BookingHanded = v.InferOutput<typeof BookingHanded>

/** A snoozed message that came back (server/mail/woken.ts), dated by when it woke. */
export const Woken = v.object({ accountId: v.string(), folder: v.string(), messageId: v.string(), at: v.string() })
export type Woken = v.InferOutput<typeof Woken>

export const routes = {
  // On the Mac, for Settings → Dispatch server. Linking and unlinking are refused with a message; unlinking with `anyway` isn't.
  'GET /api/server': { answer: ServerState },
  'POST /api/server': { body: v.object({ url: v.string(), token: v.string() }), answer: ServerState },
  'DELETE /api/server': { body: v.object({ anyway: v.optional(v.boolean()) }), answer: ServerState },
  // '' removes the public address; `answers` says whether a Dispatch server's booking pages answered there.
  'PUT /api/server/public': { body: v.object({ address: v.string() }), answer: v.object({ public: v.nullable(v.string()), answers: v.nullable(v.boolean()) }) },
  'GET /api/booking': { answer: BookingState },
  'PUT /api/booking': { body: BookingChange, answer: nothing },
  'POST /api/booking/renew': { answer: nothing },
  // Forwarded to the server's /api/link/booking routes (api/handing.ts).
  'GET /api/booking/links': { answer: v.array(BookingLink) },
  'POST /api/booking/links': { body: BookingLinkFields, answer: BookingLink },
  'DELETE /api/booking/links/:id': { answer: nothing },
  'POST /api/booking/cancel': { body: v.object({ token: v.string(), untold: v.optional(v.array(v.string())) }), answer: v.object({ gone: v.boolean() }) },
  'GET /api/booking/free': { query: FreeTimesAsked, answer: FreeTimes },
  // The event a bounced invitation was for, found from the addresses it couldn't reach and when it bounced.
  'POST /api/bounce/invitation': {
    body: v.object({ recipients: v.array(v.object({ address: v.string() })), original: v.nullable(v.object({ uid: v.nullable(v.string()) })), at: v.optional(v.string()) }),
    answer: Bounce.entries.invitation,
  },
} satisfies Contracts
