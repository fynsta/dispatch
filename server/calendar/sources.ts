import { calendarChoices, type Subscription } from './choices.ts'
import { findAccount } from '../accounts/accounts.ts'
import * as caldav from './caldav.ts'
import * as gcal from './gcal.ts'
import * as mscal from './mscal.ts'
import * as birthdays from './birthdays.ts'
import { BIRTHDAYS } from './birthdays.ts'
import { SUBSCRIPTION, subscriptionCalendars, subscriptionChanges } from './subscriptions.ts'
import { davColors, davCreate, davRemove, davRespond, davUpdate, type Mail } from './davWriting.ts'
import { data, type CalendarRow, type Resource } from './copy.ts'
import type { Answering, CalendarInfo, EventColor, EventDraft, Rsvp, Span, Which } from '../api/calendar.js'
import type { CalendarAccount, Synced, Target } from './caldav.ts'

type Account = CalendarAccount

export type RemoteCalendar = Omit<caldav.RemoteCalendar, 'color'> & { color?: string | null }

export type Changes = caldav.Changes & { name?: string | null; color?: string | null }

export type Source = { of?(account: Account | Subscription | null | undefined): boolean; calendars(owner: Account | Subscription): RemoteCalendar[] | Promise<RemoteCalendar[]>; changes(owner: Account | Subscription, calendar: Synced): Promise<Changes> } & Partial<Writer>

const kinds: Record<string, Source> = {
  [SUBSCRIPTION]: { calendars: subscriptionCalendars, changes: subscriptionChanges },
  [BIRTHDAYS]: { calendars: birthdays.calendars, changes: birthdays.changes },
  caldav: { of: caldav.of, calendars: caldav.calendars, changes: caldav.changes },
  google: { of: gcal.of, calendars: gcal.calendars, changes: gcal.changes },
  microsoft: { of: mscal.of, calendars: mscal.calendars, changes: mscal.changes },
}

export function addSource(kind: string, of: (account: Account | Subscription | null | undefined) => boolean, source: Omit<Source, 'of'>) {
  kinds[kind] = { ...source, of }
}

export const sourceOf = (kind: string) => kinds[kind]

export const kindOfAccount = (account: Account | Subscription | null | undefined) =>
  Object.keys(kinds).find((k) => k !== SUBSCRIPTION && kinds[k].of?.(account))

export function ownerOf(source: string | undefined, id?: string): Account | Subscription | null {
  if (source === SUBSCRIPTION) return calendarChoices().subscriptions.find((s) => s.id === id) ?? null
  if (source === BIRTHDAYS) return {} as Account
  return findAccount(source) ?? null
}

export const kindOf = (source: string | undefined) =>
  source === SUBSCRIPTION || source === BIRTHDAYS ? source : kindOfAccount(ownerOf(source))

export type Draft = Partial<EventDraft>

export type Calendar = Pick<CalendarRow, 'remote'>

export type Written = { href?: string; uid?: string | null; etag?: string | null; mail?: Mail[]; made?: Written | null; resource?: Resource }

export type Proposal = { start: string; end: string; comment?: string }

export type Writer = {
  create(account: Account, calendar: CalendarRow, draft: Draft, options: { uid?: string }): Promise<Written | void>
  update(account: Account, calendar: CalendarRow, resource: Target, patch: Draft, options: { which: Which }): Promise<Written | void>
  remove(account: Account, calendar: CalendarRow, resource: Target, options: { which: Which; untold?: string[] }): Promise<Written | void>
  respond(account: Account, calendar: CalendarRow, resource: Target, answer: Rsvp, options: { tell?: boolean; proposal?: Proposal; which?: Answering }): Promise<Written | void>
  move?(account: Account, calendar: CalendarRow, resource: Target, to: CalendarRow): Promise<Written | void>
  busy?(account: Account, addresses: string[], from: string, to: string): Promise<Record<string, Span[] | null>>
  colors?(account: Account): EventColor[] | Promise<EventColor[]>
  REMINDERS?: number
}

const writers: Record<string, Writer> = {
  caldav: { create: davCreate, update: davUpdate, remove: davRemove, respond: davRespond, colors: davColors },
  google: gcal,
  microsoft: mscal,
}
export const writerOf = (kind: string | undefined) =>
  kind ? (writers[kind] ?? (kinds[kind]?.create ? (kinds[kind] as Writer) : null)) : null

export function list(): CalendarInfo[] {
  const { names, colors, hidden, subscriptions } = calendarChoices()
  const urls = Object.fromEntries(subscriptions.map((s) => [s.id, s.url]))
  const rows = data().prepare('SELECT id, source, name, color, writable, main, error, checked FROM calendars').all() as Pick<CalendarRow, 'id' | 'source' | 'name' | 'color' | 'writable' | 'main' | 'error' | 'checked'>[]
  return rows
    .map((c) => ({
      id: c.id,
      source: c.source,
      name: names[c.id] || c.name,
      color: colors[c.id] ?? c.color ?? null,
      writable: Boolean(c.writable) && c.source !== SUBSCRIPTION && Boolean(writerOf(kindOf(c.source))),
      main: Boolean(c.main),
      reminders: writerOf(kindOf(c.source))?.REMINDERS,
      hidden: hidden.includes(c.id),
      error: c.error,
      checked: c.checked,
      ...(c.source === SUBSCRIPTION && { url: urls[c.id] }),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
}
