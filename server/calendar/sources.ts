import { calendarChoices, type Subscription } from './choices.ts'
import { listAccounts } from '../accounts/accounts.ts'
import * as caldav from './caldav.ts'
import * as gcal from './gcal.ts'
import * as mscal from './mscal.ts'
import * as birthdays from './birthdays.ts'
import { BIRTHDAYS } from './birthdays.ts'
import { subscriptionCalendars, subscriptionChanges } from './subscriptions.ts'
import { davCreate, davRemove, davRespond, davUpdate, type Mail } from './davWriting.ts'
import type { Answering, EventDraft, Rsvp, Span, Which } from '../api/calendar.js'
import type { CalendarAccount, Synced, Target } from './caldav.ts'
import type { CalendarRow, Resource } from './copy.ts'

/*
 * Where calendars come from, by kind: subscriptions (.ics or webcal:// addresses fetched directly) and account calendars
 * from CalDAV (caldav.ts), Google (gcal.ts) or Microsoft (mscal.ts).
 *
 * A source offers calendars(owner) → [{ remote, name, color, writable }] and
 * changes(owner, calendar) → { cursor, name?, color?, all?: [{ href, etag, ics }], changed?: [...], removed?: [href] },
 * the changes since `calendar.cursor`, or everything when `all` is given. `calendar` also has `etags` ({ [href]: etag }
 * of the stored resources) and `stored(href)`, a stored resource's iCalendar text.
 */

// Types follow caldav.ts. A subscription has no color of its own but its file may give its calendar's name and color.
type Account = CalendarAccount

export type RemoteCalendar = Omit<caldav.RemoteCalendar, 'color'> & { color?: string | null }

export type Changes = caldav.Changes & { name?: string | null; color?: string | null }

export type Source = { of?(account: Account | Subscription | null | undefined): boolean; calendars(owner: Account | Subscription): RemoteCalendar[] | Promise<RemoteCalendar[]>; changes(owner: Account | Subscription, calendar: Synced): Promise<Changes> } & Partial<Writer>

export const SUBSCRIPTION = 'subscription'

const kinds: Record<string, Source> = {
  [SUBSCRIPTION]: { calendars: subscriptionCalendars, changes: subscriptionChanges },
  [BIRTHDAYS]: { calendars: birthdays.calendars, changes: birthdays.changes },
  caldav: { of: caldav.of, calendars: caldav.calendars, changes: caldav.changes },
  google: { of: gcal.of, calendars: gcal.calendars, changes: gcal.changes },
  microsoft: { of: mscal.of, calendars: mscal.calendars, changes: mscal.changes },
}

/**
 * Registers a source for accounts of a kind ('caldav', …). `of(account)` says whether the account has calendars of this
 * kind; `source` may also implement the writer functions below.
 */
export function addSource(kind: string, of: (account: Account | Subscription | null | undefined) => boolean, source: Omit<Source, 'of'>) {
  kinds[kind] = { ...source, of }
}

export const sourceOf = (kind: string) => kinds[kind]

export const kindOfAccount = (account: Account | Subscription | null | undefined) =>
  Object.keys(kinds).find((k) => k !== SUBSCRIPTION && kinds[k].of?.(account))

/** The subscription or account that owns the calendars of a source. */
export function ownerOf(source: string | undefined, id?: string): Account | Subscription | null {
  if (source === SUBSCRIPTION) return calendarChoices().subscriptions.find((s) => s.id === id) ?? null
  if (source === BIRTHDAYS) return {} as Account
  return listAccounts().find((a: Account) => a.id === source) ?? null
}

export const kindOf = (source: string | undefined) =>
  source === SUBSCRIPTION || source === BIRTHDAYS ? source : kindOfAccount(ownerOf(source))

/*
 * Writers create, change, delete and answer events in an account's calendar through its source (writing.ts applies
 * them to the local copy first). A CalDAV server that doesn't schedule leaves notifying guests to Dispatch: the writer
 * returns `mail`, [{ method, ics, to: [{ name, address }], summary }], for the account to send.
 *
 * A writer returns the created event (`href`, `uid`), the resource's new `etag`, the `mail`, and for a "this and
 * following" change the new event `made` that takes over the series.
 */

export type Draft = Partial<EventDraft>

/** A calendar as a writer needs it: where it is on its server. */
export type Calendar = Pick<CalendarRow, 'remote'>

/** What a server answered to a change; `resource`, the event it made as it answered it, for the copy until a fetch lists it. */
export type Written = { href?: string; uid?: string | null; etag?: string | null; mail?: Mail[]; made?: Written | null; resource?: Resource }

export type Proposal = { start: string; end: string; comment?: string }

export type Writer = {
  create(account: Account, calendar: CalendarRow, draft: Draft, options: { uid?: string }): Promise<Written | void>
  update(account: Account, calendar: CalendarRow, resource: Target, patch: Draft, options: { which: Which }): Promise<Written | void>
  remove(account: Account, calendar: CalendarRow, resource: Target, options: { which: Which; untold?: string[] }): Promise<Written | void>
  respond(account: Account, calendar: CalendarRow, resource: Target, answer: Rsvp, options: { tell?: boolean; proposal?: Proposal; which?: Answering }): Promise<Written | void>
  /** Moves an event, whole and as it is, into another of the account's calendars. */
  move?(account: Account, calendar: CalendarRow, resource: Target, to: CalendarRow): Promise<Written | void>
  busy?(account: Account, addresses: string[], from: string, to: string): Promise<Record<string, Span[] | null>>
  /** How many reminders before the start an event keeps there, the nearest first; every reminder when absent. */
  REMINDERS?: number
}

const writers: Record<string, Writer> = {
  caldav: { create: davCreate, update: davUpdate, remove: davRemove, respond: davRespond },
  google: gcal,
  microsoft: mscal,
}
// A source added by addSource writes with its own create, update, remove and respond if it has them. Google and
// Microsoft also report guests' busy times (`busy`, see freebusy.ts).
export const writerOf = (kind: string | undefined) =>
  kind ? (writers[kind] ?? (kinds[kind]?.create ? (kinds[kind] as Writer) : null)) : null
