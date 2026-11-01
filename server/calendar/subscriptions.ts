// Subscriptions: calendars fetched from an address as .ics files, and what changed in them.
import { calendarOf, text } from './ical.ts'
import { t } from '../words.ts'
import { notReached } from '../reach.ts'

const TIMEOUT = 20_000
const LARGEST = 10 * 1024 * 1024
const AGENT = 'Dispatch (calendar; +https://dispatch.fynnstarke.com)'

export type Fetched = { body: string; etag: string | null }

export function subscriptionCalendars(subscription: import('./choices.ts').Subscription) {
  return [{ remote: subscription.url, name: hostOf(subscription.url), writable: false }]
}

export async function subscriptionChanges(subscription: import('./choices.ts').Subscription, calendar: { cursor: string | null }) {
  const fetched = await get(subscription.url, { etag: calendar.cursor })
  if (fetched.unchanged === true) return { cursor: calendar.cursor }
  const read = calendarOf(fetched.body)
  if (!read) throw new Error(t('{host} no longer sends a calendar.', { host: hostOf(subscription.url) }))
  return { ...fromFile(fetched, read), cursor: fetched.etag }
}

/**
 * A subscription's calendar is one resource, whose own name and color it may give.
 */
export function fromFile(fetched: Fetched, { calendar }: { calendar: import('./ical.ts').Component }) {
  const color = text(calendar, 'X-APPLE-CALENDAR-COLOR').match(/^#[0-9a-f]{6}/i)?.[0] ?? null
  return { name: text(calendar, 'X-WR-CALNAME') || null, color, all: [{ href: '', etag: fetched.etag, ics: fetched.body }] }
}

/**
 * An address as typed: webcal:// is https://, and one without a scheme is https too.
 */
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

export const hostOf = (url: string) => {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

/**
 * Fetches a calendar as text; with the ETag it last had, `unchanged` when it has not changed.
 */
export async function get(url: string, { etag } = ({} as { etag?: string | null })): Promise<{ unchanged: true } | (Fetched & { unchanged?: false })> {
  const res = await fetch(url, {
    headers: { 'user-agent': AGENT, accept: 'text/calendar, */*;q=0.1', ...(etag && { 'if-none-match': etag }) },
    redirect: 'follow',
    signal: AbortSignal.timeout(TIMEOUT),
  }).catch(notReached(hostOf(url)))
  if (res.status === 304) return { unchanged: true }
  if (!res.ok) throw new Error(t('{host} answered {status}.', { host: hostOf(url), status: `${res.status}${res.statusText ? ` ${res.statusText}` : ''}` }))
  if (Number(res.headers.get('content-length')) > LARGEST) throw new Error(t('The calendar is too large.'))
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of res.body ?? []) {
    size += chunk.length
    if (size > LARGEST) throw new Error(t('The calendar is too large.'))
    chunks.push(chunk)
  }
  return { body: new TextDecoder().decode(Buffer.concat(chunks)), etag: res.headers.get('etag') }
}
