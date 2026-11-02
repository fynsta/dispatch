// Writes to CalDAV calendars: stores the whole event resource and returns mail for the guests unless the server schedules itself.
import * as caldav from './caldav.ts'
import { addressesOf, identities } from '../accounts/identities.ts'
import { answerIn, changeEvent, endingBefore, guestsOf, newEvent, organizes, splitEvent, withoutOccurrence } from './events.ts'
import { calendarOf, readEvent, text } from './ical.ts'
import { replyTo, requestFor } from './invite.ts'
import { t } from '../words.ts'

export type CalendarAccount = import('./caldav.ts').CalendarAccount

export type Target = import('./caldav.ts').Target

export type Calendar = Pick<import('./copy.ts').CalendarRow, 'remote'>

export type Draft = Partial<import('../api/calendar.js').EventDraft>

export type Person = import('../api/mail.js').Person

export type Mail = { method: string; ics: string; to: Person[]; summary: string; from?: string }

export const meOf = (account: CalendarAccount) => ({ name: account.name ?? '', address: account.email })

export const absoluteHref = (calendar: Calendar, href: string) => new URL(href, calendar.remote).href

/*
 * Each writer returns what the queue (writing.ts) continues with: the mail for guests, the created event `{ uid, href }`,
 * and the changed resource's new ETag, which the next queued change to it is sent with.
 */

export async function davCreate(account: CalendarAccount, calendar: Calendar, draft: Draft, { uid } = ({} as { uid?: string })) {
  const made = newEvent(draft, { organizer: meOf(account), ...(uid && { uid }) })
  const href = caldav.hrefFor(calendar.remote, made.uid)
  await caldav.put(account, href, made.ics)
  return { uid: made.uid, href, mail: await invitations(account, calendar, made.ics, made.uid, { guests: guestsOf(made.ics, made.uid, account.email) }) }
}

export async function davUpdate(account: CalendarAccount, calendar: Calendar, resource: Target, patch: Draft, { which }: { which: import('../api/calendar.js').Which }) {
  // "This and following" ends the event before the occurrence and creates a new event that takes over; its guests are invited to the new one.
  const split = which === 'following' && splitEvent(resource.ics, resource, patch, { organizer: meOf(account) })
  if (split) {
    const { etag } = await caldav.put(account, absoluteHref(calendar, resource.href), split.ics, { etag: resource.etag, create: false })
    const href = caldav.hrefFor(calendar.remote, split.made.uid)
    await caldav.put(account, href, split.made.ics)
    const made = { uid: split.made.uid, href }
    if (!organizes(split.ics, resource.uid, account.email)) return { mail: [], made, etag }
    return {
      made,
      etag,
      mail: [
        ...(await invitations(account, calendar, split.ics, resource.uid, { guests: guestsOf(split.ics, resource.uid, account.email) })),
        ...(await invitations(account, calendar, split.made.ics, split.made.uid, { guests: guestsOf(split.made.ics, split.made.uid, account.email) })),
      ],
    }
  }
  if (which === 'following') which = 'all'
  const before = guestsOf(resource.ics, resource.uid, account.email)
  const { ics, moved } = changeEvent(resource.ics, resource, patch, { which, organizer: meOf(account) })
  const { etag } = await caldav.put(account, absoluteHref(calendar, resource.href), ics, { etag: resource.etag, create: false })
  if (!organizes(ics, resource.uid, account.email)) return { mail: [], etag }
  const guests = guestsOf(ics, resource.uid, account.email)
  const gone = before.filter((b) => !guests.some((g) => g.address === b.address))
  const added = guests.filter((g) => !before.some((b) => b.address === g.address))
  const notified = moved || Array.isArray(patch.guests) || typeof patch.summary === 'string' ? guests : added
  return { etag, mail: [...(await invitations(account, calendar, ics, resource.uid, { guests: notified })), ...(await invitations(account, calendar, resource.ics, resource.uid, { guests: gone, method: 'CANCEL' }))] }
}

export async function davRemove(account: CalendarAccount, calendar: Calendar, resource: Target, { which, untold = [] }: { which: import('../api/calendar.js').Which; untold?: string[] }) {
  // "This and following" shortens the event to end before the occurrence; guests get that as an update, not a cancellation.
  const ended = which === 'following' && endingBefore(resource.ics, resource)
  if (ended) {
    const { etag } = await caldav.put(account, absoluteHref(calendar, resource.href), ended, { etag: resource.etag, create: false })
    if (!organizes(ended, resource.uid, account.email)) return { mail: [], etag }
    return { etag, mail: await invitations(account, calendar, ended, resource.uid, { guests: guestsOf(ended, resource.uid, account.email).filter((g) => !untold.includes(g.address)) }) }
  }
  const ics = resource.repeats && which === 'one' ? withoutOccurrence(resource.ics, resource) : null
  let etag
  if (ics) ({ etag } = await caldav.put(account, absoluteHref(calendar, resource.href), ics, { etag: resource.etag, create: false }))
  else await caldav.remove(account, absoluteHref(calendar, resource.href), { etag: resource.etag })
  if (!organizes(resource.ics, resource.uid, account.email)) return { mail: [], etag }
  const guests = guestsOf(resource.ics, resource.uid, account.email).filter((g) => !untold.includes(g.address))
  if (!guests.length) return { mail: [], etag }
  return { etag, mail: await invitations(account, calendar, resource.ics, resource.uid, { guests, method: 'CANCEL', key: ics ? resource.key : null }) }
}

export async function davRespond(account: CalendarAccount, calendar: Calendar, resource: Target, answer: import('../api/calendar.js').Rsvp, { tell = true, which = 'all' }: { tell?: boolean; which?: import('../api/calendar.js').Answering } = {}) {
  const mine = new Set(addressesOf(account))
  const alone = which === 'one' && resource.repeats
  const ics = answerIn(resource.ics, resource, mine, answer, { tell, which })
  if (!ics) throw new Error(t('You are not invited to that event.'))
  const { etag } = await caldav.put(account, absoluteHref(calendar, resource.href), ics, { etag: resource.etag, create: false })
  const answered = (calendarOf(ics) as NonNullable<ReturnType<typeof calendarOf>>)
  const read = readEvent((answered.events.find((e) => text(e, 'UID') === resource.uid) as import('./ical.ts').Component), answered.zones)
  const organizer = read?.organizer
  if (!read || !tell || !organizer?.address || (await caldav.schedules(account, calendar.remote))) return { mail: [], etag }
  // The reply comes from the address that was invited, which may be one of the account's aliases.
  const invited = read.attendees.find((a) => mine.has(a.address ?? ''))
  const alias = invited && invited.address !== account.email.toLowerCase() && invited
  const aliasName = alias && (await identities(account as unknown as import('../accounts/accounts.ts').Account).catch(() => [])).find((i) => i.email === alias.address)?.name
  const me = alias ? { name: aliasName || alias.name || account.name || '', address: alias.address } : meOf(account)
  return { etag, mail: [{ method: 'REPLY', ics: replyTo(ics, me, answer, new Date(), alone ? resource.key : null), to: [organizer], summary: text(answered.events[0], 'SUMMARY'), ...(alias && { from: me.address }) }] }
}

/** The invitation (or CANCEL) mail for `guests` of an event the user organizes; empty when the server schedules itself. */
export async function invitations(account: CalendarAccount, calendar: Calendar, ics: string, uid: string, { guests, method = 'REQUEST', key = null }: { guests: Person[]; method?: string; key?: string | null }): Promise<Mail[]> {
  if (!guests.length || (await caldav.schedules(account, calendar.remote))) return []
  const read = (calendarOf(ics) as NonNullable<ReturnType<typeof calendarOf>>)
  const summary = text(read.events.find((e) => text(e, 'UID') === uid) ?? read.events[0], 'SUMMARY')
  return [{ method, ics: requestFor(ics, uid, { method, key }), to: guests, summary }]
}
