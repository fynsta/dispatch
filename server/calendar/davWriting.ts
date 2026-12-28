import * as caldav from './caldav.ts'
import { addressedAs } from '../mail/identities.ts'
import { ownAddresses } from './answers.ts'
import { answerIn, changeEvent, endingBefore, guestsOf, newEvent, organizes, splitEvent, withoutOccurrence } from './events.ts'
import { calendarOf, first, readEvent, text, tzidOf } from './ical.ts'
import { lastEnd } from './recur.ts'
import { msOf } from '../text/dates.ts'
import type { Component } from '../text/contentlines.ts'
import { replyTo, requestFor } from './invite.ts'
import { t } from '../text/words.ts'
import type { CalendarAccount, Target } from './caldav.ts'
import { EVENT_COLORS } from '../colors.ts'
import type { Answering, EventColor, Rsvp, Which } from '../api/calendar.ts'
import type { Person } from '../api/person.ts'
import type { Account } from '../accounts/accounts.ts'
import type { CalendarRow } from './copy.ts'
import type { Calendar, Draft } from './sources.ts'
import { unreachable } from '../net/reach.ts'

export type Mail = { method: string; ics: string; to: Person[]; summary: string; from?: string }

export const meOf = (account: CalendarAccount) => ({ name: account.name ?? '', address: account.email })

export const davColors = (): EventColor[] => EVENT_COLORS.map((c) => ({ id: c.color, color: c.color, name: t(c.name) }))

const absoluteHref = (calendar: Calendar, href: string) => new URL(href, calendar.remote).href

export async function davCreate(account: CalendarAccount, calendar: Calendar, draft: Draft, { uid } = ({} as { uid?: string })) {
  const made = newEvent(draft, { organizer: meOf(account), ...(uid && { uid }) })
  const href = caldav.hrefFor(calendar.remote, made.uid)
  await caldav.put(account, href, made.ics)
  return { uid: made.uid, href, mail: await invitations(account, calendar, made.ics, made.uid, { guests: guestsOf(made.ics, made.uid, ownAddresses(account)) }) }
}

async function endSeries(account: CalendarAccount, calendar: CalendarRow, resource: Target, ics: string, continuation: string) {
  try {
    return await caldav.put(account, absoluteHref(calendar, resource.href), ics, { etag: resource.etag, create: false })
  } catch (error) {
    if (unreachable(error)) throw error
    const { all, changed = all } = await caldav.changes(account, calendar)
    const now = changed?.find((r) => r.href === resource.href)
    if (now && endsBefore(now.ics, resource)) return { etag: now.etag ?? null }
    await caldav.remove(account, continuation).catch(() => {})
    throw error
  }
}

function endsBefore(ics: string, { uid, key }: Target) {
  const { events = [], zones = [] } = calendarOf(ics) ?? {}
  const master = events.find((e) => text(e, 'UID') === uid && !first(e, 'RECURRENCE-ID'))
  const read = master && readEvent(master, zones)
  const lastStart = read && lastEnd({ ...read, end: read.start }, tzidOf(first(master, 'DTSTART')))
  return Boolean(lastStart && msOf(lastStart) < msOf(key))
}

export async function davUpdate(account: CalendarAccount, calendar: CalendarRow, resource: Target, patch: Draft, { which, uid }: { which: Which; uid?: string }) {
  const split = which === 'following' && splitEvent(resource.ics, resource, patch, { organizer: meOf(account), newUid: uid })
  if (split) {
    const href = caldav.hrefFor(calendar.remote, split.made.uid)
    await caldav.put(account, href, split.made.ics, { create: false })
    const { etag } = await endSeries(account, calendar, resource, split.ics, href)
    const made = { uid: split.made.uid, href }
    const own = ownAddresses(account)
    if (!organizes(split.ics, resource.uid, own)) return { mail: [], made, etag }
    return {
      made,
      etag,
      mail: [
        ...(await invitations(account, calendar, split.ics, resource.uid, { guests: guestsOf(split.ics, resource.uid, own) })),
        ...(await invitations(account, calendar, split.made.ics, split.made.uid, { guests: guestsOf(split.made.ics, split.made.uid, own) })),
      ],
    }
  }
  if (which === 'following') which = 'all'
  const own = ownAddresses(account)
  const before = guestsOf(resource.ics, resource.uid, own)
  const { ics, moved } = changeEvent(resource.ics, resource, patch, { which, organizer: meOf(account) })
  const { etag } = await caldav.put(account, absoluteHref(calendar, resource.href), ics, { etag: resource.etag, create: false })
  if (!organizes(ics, resource.uid, own)) return { mail: [], etag }
  const guests = guestsOf(ics, resource.uid, own)
  const gone = before.filter((b) => !guests.some((g) => g.address === b.address))
  const added = guests.filter((g) => !before.some((b) => b.address === g.address))
  const notified = moved || Array.isArray(patch.guests) || typeof patch.summary === 'string' ? guests : added
  return { etag, mail: [...(await invitations(account, calendar, ics, resource.uid, { guests: notified })), ...(await invitations(account, calendar, resource.ics, resource.uid, { guests: gone, method: 'CANCEL' }))] }
}

export async function davRemove(account: CalendarAccount, calendar: Calendar, resource: Target, { which, untold = [] }: { which: Which; untold?: string[] }) {
  const ended = which === 'following' && endingBefore(resource.ics, resource)
  const own = ownAddresses(account)
  if (ended) {
    const { etag } = await caldav.put(account, absoluteHref(calendar, resource.href), ended, { etag: resource.etag, create: false })
    if (!organizes(ended, resource.uid, own)) return { mail: [], etag }
    return { etag, mail: await invitations(account, calendar, ended, resource.uid, { guests: guestsOf(ended, resource.uid, own).filter((g) => !untold.includes(g.address)) }) }
  }
  const ics = resource.repeats && which === 'one' ? withoutOccurrence(resource.ics, resource) : null
  let etag
  if (ics) ({ etag } = await caldav.put(account, absoluteHref(calendar, resource.href), ics, { etag: resource.etag, create: false }))
  else await caldav.remove(account, absoluteHref(calendar, resource.href), { etag: resource.etag })
  if (!organizes(resource.ics, resource.uid, own)) return { mail: [], etag }
  const guests = guestsOf(resource.ics, resource.uid, own).filter((g) => !untold.includes(g.address))
  if (!guests.length) return { mail: [], etag }
  return { etag, mail: await invitations(account, calendar, resource.ics, resource.uid, { guests, method: 'CANCEL', key: ics ? resource.key : null }) }
}

export async function davRespond(account: CalendarAccount, calendar: Calendar, resource: Target, answer: Rsvp, { tell = true, which = 'all' }: { tell?: boolean; which?: Answering } = {}) {
  const alone = which === 'one' && resource.repeats
  const ics = answerIn(resource.ics, resource, ownAddresses(account), answer, { tell, which })
  if (!ics) throw new Error(t('You are not invited to that event.'))
  const { etag } = await caldav.put(account, absoluteHref(calendar, resource.href), ics, { etag: resource.etag, create: false })
  const answered = (calendarOf(ics) as NonNullable<ReturnType<typeof calendarOf>>)
  const read = readEvent((answered.events.find((e) => text(e, 'UID') === resource.uid) as Component), answered.zones)
  const organizer = read?.organizer
  if (!read || !tell || !organizer?.address || (await caldav.schedules(account, calendar.remote))) return { mail: [], etag }
  const me = await addressedAs(account as unknown as Account, read.attendees)
  const alias = me.address !== account.email
  return { etag, mail: [{ method: 'REPLY', ics: replyTo(ics, me, answer, new Date(), alone ? resource.key : null), to: [organizer], summary: text(answered.events[0], 'SUMMARY'), ...(alias && { from: me.address }) }] }
}

async function invitations(account: CalendarAccount, calendar: Calendar, ics: string, uid: string, { guests, method = 'REQUEST', key = null }: { guests: Person[]; method?: string; key?: string | null }): Promise<Mail[]> {
  if (!guests.length || (await caldav.schedules(account, calendar.remote))) return []
  const read = (calendarOf(ics) as NonNullable<ReturnType<typeof calendarOf>>)
  const summary = text(read.events.find((e) => text(e, 'UID') === uid) ?? read.events[0], 'SUMMARY')
  return [{ method, ics: requestFor(ics, uid, { method, key }), to: guests, summary }]
}
