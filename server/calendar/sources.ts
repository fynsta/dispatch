import { calendarChoices } from './choices.ts'
import { listAccounts } from '../accounts/accounts.ts'
import * as caldav from './caldav.ts'
import * as gcal from './gcal.ts'
import * as mscal from './mscal.ts'
import * as birthdays from './birthdays.ts'
import { BIRTHDAYS } from './birthdays.ts'
import { subscriptionCalendars, subscriptionChanges } from './subscriptions.ts'
import { davCreate, davRemove, davRespond, davUpdate } from './davWriting.ts'
import type { Answering } from '../api/calendar.js'

/*
 * Where calendars come from, by kind: subscriptions Dispatch fetches itself (an .ics or webcal:// address), and the
 * calendars of accounts, from their host's CalDAV server (caldav.js), Google's (gcal.js) or Microsoft's (mscal.js).
 *
 * A source of calendars, by its kind: calendars(owner) → [{ remote, name, color, writable }], what it has, and
 * changes(owner, calendar) → { cursor, name?, color?, all?: [{ href, etag, ics }], changed?: [...], removed?: [href] }, what
 * is new since `calendar.cursor`, all of it when `all` is given; `calendar` also has `etags` ({ [href]: etag }, those kept)
 * and `stored(href)`, a resource's iCalendar as it is kept.
 */

/**
 * A source's calendar, and what changed in one, as caldav.js has them; a subscription's names no color, and may give its
 * calendar's name and color with what changed.
 */
export type Account = import('./caldav.ts').CalendarAccount

export type Subscription = import('./choices.ts').Subscription

export type CalendarRow = import('./copy.ts').CalendarRow

export type Synced = import('./caldav.ts').Synced

export type RemoteCalendar = Omit<import('./caldav.ts').RemoteCalendar, 'color'> & { color?: string | null }

export type Changes = import('./caldav.ts').Changes & { name?: string | null; color?: string | null }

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
 * Lets accounts of a kind ('caldav', …) bring their calendars: `of(account)` says whether one has any, `source` is as
 * above, and may write as the sources below do.
 */
export function addSource(kind: string, of: (account: Account | Subscription | null | undefined) => boolean, source: Omit<Source, 'of'>) {
  kinds[kind] = { ...source, of }
}

/** The source of a kind's calendars. */
export const sourceOf = (kind: string) => kinds[kind]

/** The kind of an account's calendars, if it has any. */
export const kindOfAccount = (account: Account | Subscription | null | undefined) =>
  Object.keys(kinds).find((k) => k !== SUBSCRIPTION && kinds[k].of?.(account))

/**
 * Who owns the calendars of a source: a subscription, or an account.
 */
export function ownerOf(source: string | undefined, id?: string): Account | Subscription | null {
  if (source === SUBSCRIPTION) return calendarChoices().subscriptions.find((s) => s.id === id) ?? null
  if (source === BIRTHDAYS) return {} as Account
  return listAccounts().find((a: Account) => a.id === source) ?? null
}

export const kindOf = (source: string | undefined) =>
  source === SUBSCRIPTION || source === BIRTHDAYS ? source : kindOfAccount(ownerOf(source))

/*
 * Events made, changed, deleted and answered in a calendar of an account, through its source (see writing.ts, which keeps
 * them in the copy first). A CalDAV server that does not schedule leaves telling guests to Dispatch: what to mail is
 * returned as `mail`, [{ method, ics, to: [{ name, address }], summary }], for the account to send.
 *
 * What a writer did: the event it made (`href`, `uid`), the resource's new `etag`, the `mail`, and for a change from an
 * occurrence on, the event `made` to take over the series.
 */

export type Which = import('../api/calendar.js').Which

export type Draft = Partial<import('../api/calendar.js').EventDraft>

export type Target = import('./caldav.ts').Target

export type Mail = import('./davWriting.ts').Mail

export type Written = { href?: string; uid?: string | null; etag?: string | null; mail?: Mail[]; made?: Written | null }

export type Proposal = { start: string; end: string; comment?: string }

export type Writer = {
create(account: Account,calendar: CalendarRow,draft: Draft,options: { uid?: string} ): Promise<Written|void>
update(account: Account,calendar: CalendarRow,resource: Target,patch: Draft,options: { which: Which} ): Promise<Written|void>
remove(account: Account,calendar: CalendarRow,resource: Target,options: { which: Which; untold?: string[]} ): Promise<Written|void>
respond(account: Account,calendar: CalendarRow,resource: Target,answer: import('../api/calendar.js').Rsvp,options: { tell?: boolean; proposal?: Proposal; which?: Answering} ): Promise<Written|void>
busy?(account: Account,addresses: string[],from: string,to: string): Promise<Record<string,{ start: string; end: string} []|null>>
}

const writers: Record<string, Writer> = {
  caldav: { create: davCreate, update: davUpdate, remove: davRemove, respond: davRespond },
  google: gcal,
  microsoft: mscal,
}
// A source added by addSource writes with its own create, update, remove and respond, if it has them. Google's and
// Microsoft's also say when guests are busy (`busy`, see freebusy.js).
export const writerOf = (kind: string | undefined) =>
  kind ? (writers[kind] ?? (kinds[kind]?.create ? (kinds[kind] as Writer) : null)) : null
