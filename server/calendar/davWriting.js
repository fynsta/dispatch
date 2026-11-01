// Writing to CalDAV calendars: an event's resource written whole, and its guests mailed unless the server tells them itself.
import * as caldav from './caldav.js'
import { addressesOf, identities } from '../accounts/identities.js'
import { answerIn, changeEvent, endingBefore, guestsOf, newEvent, organizes, splitEvent, withoutOccurrence } from './events.js'
import { calendarOf, readEvent, text } from './ical.js'
import { replyTo, requestFor } from './invite.js'
import { t } from '../words.js'

export const meOf = (account) => ({ name: account.name ?? '', address: account.email })

export const absoluteHref = (calendar, href) => new URL(href, calendar.remote).href

/*
 * Each returns what the queue (writing.js) goes on with: the mail for guests, the event made, `{ uid, href }`, and the ETag
 * the resource changed has now, which what waits to change it next is put with.
 */

export async function davCreate(account, calendar, draft, { uid } = /** @type {{ uid?: string }} */ ({})) {
  const made = newEvent(draft, { organizer: meOf(account), ...(uid && { uid }) })
  const href = caldav.hrefFor(calendar.remote, made.uid)
  await caldav.put(account, href, made.ics)
  return { uid: made.uid, href, mail: await invitations(account, calendar, made.ics, made.uid, { guests: guestsOf(made.ics, made.uid, account.email) }) }
}

export async function davUpdate(account, calendar, resource, patch, { which }) {
  // From an occurrence on, the event ends before it and another takes over, made beside it, whose guests are asked to it.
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
  const told = moved || Array.isArray(patch.guests) || typeof patch.summary === 'string' ? guests : added
  return { etag, mail: [...(await invitations(account, calendar, ics, resource.uid, { guests: told })), ...(await invitations(account, calendar, resource.ics, resource.uid, { guests: gone, method: 'CANCEL' }))] }
}

export async function davRemove(account, calendar, resource, { which, untold = [] }) {
  // From an occurrence on, the event ends before it; guests hear of it as a change to the event, as it is.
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

export async function davRespond(account, calendar, resource, answer, { tell = true } = {}) {
  const mine = new Set(addressesOf(account))
  const ics = answerIn(resource.ics, resource.uid, mine, answer, { tell })
  if (!ics) throw new Error(t('You are not invited to that event.'))
  const { etag } = await caldav.put(account, absoluteHref(calendar, resource.href), ics, { etag: resource.etag, create: false })
  const read = readEvent(calendarOf(ics).events.find((e) => text(e, 'UID') === resource.uid), calendarOf(ics).zones)
  const organizer = read?.organizer
  if (!tell || !organizer?.address || (await caldav.schedules(account, calendar.remote))) return { mail: [], etag }
  // The answer is from the address invited, which may be another of the account's than its own.
  const invited = read.attendees.find((a) => mine.has(a.address))
  const alias = invited && invited.address !== account.email.toLowerCase() && invited
  const named = alias && (await identities(account).catch(() => [])).find((i) => i.email === alias.address)?.name
  const me = alias ? { name: named || alias.name || account.name || '', address: alias.address } : meOf(account)
  return { etag, mail: [{ method: 'REPLY', ics: replyTo(ics, me, answer), to: [organizer], summary: text(calendarOf(ics).events[0], 'SUMMARY'), ...(alias && { from: me.address }) }] }
}

/** What to mail `guests` of an event of one's own: its invitation, or that it is called off, unless the server mails them. */
export async function invitations(account, calendar, ics, uid, { guests, method = 'REQUEST', key = null }) {
  if (!guests.length || (await caldav.schedules(account, calendar.remote))) return []
  const read = calendarOf(ics)
  const summary = text(read.events.find((e) => text(e, 'UID') === uid) ?? read.events[0], 'SUMMARY')
  return [{ method, ics: requestFor(ics, uid, { method, key }), to: guests, summary }]
}
