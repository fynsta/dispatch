// Subscriptions: calendars fetched from an address as .ics files, and what changed in them.
import { calendarOf, text } from './ical.ts'
import type { Component } from '../text/contentlines.ts'
import { t } from '../text/words.ts'
import { get as getPage, type Fetched } from '../net/http.ts'
import { shownHost } from '../net/hosts.ts'
import { calendarChoices, saveCalendarChoices, type Subscription } from './choices.ts'

const LARGEST = 10 * 1024 * 1024
const AGENT = 'Dispatch (calendar; +https://dispatch.fynnstarke.com)'

export function subscriptionCalendars(subscription: Subscription) {
  return [{ remote: subscription.url, name: shownHost(subscription.url), writable: false }]
}

export async function subscriptionChanges(subscription: Subscription, calendar: { cursor: string | null }) {
  const fetched = await get(subscription.url, { etag: calendar.cursor })
  if (fetched.moved) follow(subscription, fetched.moved)
  if (fetched.unchanged) return { cursor: calendar.cursor }
  const read = calendarOf(fetched.body)
  if (!read) throw new Error(t('{host} no longer sends a calendar.', { host: shownHost(subscription.url) }))
  return { ...fromFile(fetched, read), cursor: fetched.etag }
}

/** Follows a subscription that moved for good at its new address, unless that address is followed already. */
function follow(subscription: Subscription, moved: string) {
  const { subscriptions } = calendarChoices()
  if (subscriptions.some((s) => s.url === moved)) return
  saveCalendarChoices({ subscriptions: subscriptions.map((s) => (s.id === subscription.id ? { ...s, url: moved } : s)) })
}

/** A subscription's calendar is a single resource; the file may carry its own name and color. */
export function fromFile(fetched: Pick<Fetched, 'body' | 'etag'>,{ calendar }: { calendar: Component }) {
  const color = text(calendar, 'X-APPLE-CALENDAR-COLOR').match(/^#[0-9a-f]{6}/i)?.[0] ?? null
  return { name: text(calendar, 'X-WR-CALNAME') || null, color, all: [{ href: '', etag: fetched.etag, ics: fetched.body }] }
}

/** Normalizes a typed address: webcal:// and a missing scheme both become https://. */
export function addressOf(address: unknown) {
  const typed = String(address ?? '').trim().replace(/^webcals?:\/\//i, 'https://')
  let url
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`)
  } catch {
    throw new Error(t('That is not a web address.'))
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error(t('Calendars come from https, http and webcal addresses only.'))
  if (!url.hostname.includes('.') && url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') throw new Error(t('That is not a web address.'))
  return url.href
}

/** Fetches a calendar the user subscribed to as text. With the previous `etag`, returns `unchanged` on a 304. */
export function get(url: string, { etag }: { etag?: string | null } = {}) {
  return getPage(url, { etag, accept: 'text/calendar, */*;q=0.1', agent: AGENT, largest: LARGEST, own: url })
}
