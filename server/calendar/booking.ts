import { randomInt } from 'node:crypto'
import { Resolver } from 'node:dns/promises'
import { freeTimes, isFree, settled, type Busy } from './availability.ts'
import { DAY_MS, isDay } from '../text/dates.ts'
import { readData, writeData } from '../files.ts'
import { fold } from '../text/fold.ts'
import * as log from '../log.ts'
import { domainOf, isAddress } from '../text/addresses.ts'
import { refusal } from '../refusal.ts'
import { language, t } from '../text/words.ts'
import type { BookingLink, BookingLinkFields, BookingSettings } from '../api/link.js'
import type { EventDraft } from '../api/calendar.js'
import type { Form } from './bookpage.ts'

/*
 * Booking time with the user, on the user's own Dispatch server (see AVAILABILITY.md): their personal booking link, which
 * is always open, and single-use links for one message. The desktop app hands over the settings and the personal link
 * (`configure`); the server creates the single-use links, offers free times, and books and cancels. Stored in booking.json:
 *
 *   { settings, personal: { id, open }, address,
 *     links: [{ id, made, until, length, days, to: [address], calendar, booked: null | { at, start, uid } }],
 *     bookings: [{ token, link, made, start, end, calendar, uid, name, address }] }
 *
 * Calendar and mail access goes through `deps`, supplied at startup (`start`):
 *   counting(busy)                  IDs of the calendars that count: as `busy` overrides, else the visible ones
 *   busy(from, to, calendars)       busy times in those calendar IDs: [{ start, end, allDay }]
 *   refresh(calendars)              fetches them now; true when every one was fetched
 *   create(calendar, draft)         creates the event and sends its invitation; { uid }
 *   occurrence(calendar, uid)       the event as it is now, or null once it is gone
 *   remove(calendar, uid, { untold }) deletes it, notifying the guests except those `untold`
 *   notice(text)                    notifies the desktop app
 *   mailOwner(calendar, mail)       mails { subject, text, replyTo } to the account that owns the calendar, from itself
 *   takesMail(domain)               whether mail can reach addresses at the domain (`takesMail` below)
 */

export type Link = { id: string; made: string; until: string; length: number; days: string[]; to: string[]; calendar: string | null; booked: null | { at: string; start: string; uid: string | null } }

export type Booking = { token: string; link: string; made: string; start: string; end: string; calendar: string; uid: string | null; name: string; address: string }

export type Data = { settings: (BookingSettings & { zone: string }) | null; personal: { id: string; open: boolean } | null; address: string | null; links: Link[]; bookings: Booking[] }

export type Deps = {
counting: (busy: Record<string,boolean>) => string[]
busy: (from: number,to: number,calendars: string[]) => Busy[]
refresh: (calendars: string[]) => Promise<boolean>
create: (calendar: string,draft: Partial<EventDraft>) => Promise<{ uid: string|null} >
occurrence: (calendar: string,uid: string) => { start: string} |null
remove: (calendar: string,uid: string,options?: { untold?: string[]} ) => Promise<void>
notice: (text: string) => void
mailOwner: (calendar: string,mail: { subject: string; text: string; replyTo?: string} ) => Promise<void>
takesMail: (domain: string) => Promise<boolean>
}

/** An open link as returned by `find`: the personal link or a single-use one, with its offered lengths and target calendar. */
export type Open = { kind: 'personal' | 'message'; id: string; lengths: number[]; days?: string[]; to?: string[]; until?: string; calendar: string | null }

const bookingData = () => readData('booking.json', {})
const saveBookingData = (data: Partial<Data>) => writeData('booking.json', data)

// Alphabet without easily confused characters (no 0, 1, i, l or o).
const LETTERS = '23456789abcdefghjkmnpqrstuvwxyz'
export const randomLetters = (n: number) => Array.from({ length: n }, () => LETTERS[randomInt(LETTERS.length)]).join('')

/** A new link ID: the start of `name` (default 'book') and six random letters. */
export function linkId(name: string) {
  const word = fold(name)
    .match(/[a-z]+/)?.[0]
    ?.slice(0, 16)
  return `${word || 'book'}-${randomLetters(6)}`
}

const MINUTE = 60_000
// A single-use link expires two weeks after it is made (a booking's cancel token, when its meeting is over).
const RUNS = 14 * DAY_MS
const MOST_GUESTS = 2
const HOURLY = 5
const LIMITS = { one: 60, all: 600 }

let deps: Deps = {
  counting: () => [],
  busy: () => [],
  refresh: async () => true,
  create: async () => ({ uid: null }),
  occurrence: () => null,
  remove: async () => {},
  notice: () => {},
  mailOwner: async () => {},
  takesMail: (domain) => takesMail(domain),
}

export function start(given: Partial<Deps>) {
  deps = { ...deps, ...given }
}

/**
 * Loads booking.json without bookings that ended more than two days ago. A booking that ended earlier today still
 * counts against the day's limit, although it takes no time and has no cancel link any more (see `standing`).
 */
function load(now = Date.now()): Data {
  const data: Data = { settings: null, personal: null, address: null, links: [], bookings: [], ...bookingData() }
  data.bookings = data.bookings.filter((b) => Date.parse(b.end) > now - 2 * DAY_MS)
  return data
}
const save = (data: Partial<Data>) => saveBookingData(data)

/** Stores the booking settings, personal link and public address from the app; null removes them along with all links and bookings. */
export function configure(given: { settings: Data['settings']; personal?: Data['personal']; address?: string | null } | null | undefined) {
  if (!given?.settings) return save({})
  const data = load()
  save({ ...data, settings: given.settings, personal: given.personal ?? null, address: String(given.address ?? '').replace(/\/+$/, '') || null })
}

const settingsOf = (data: Data) => settled(data.settings ?? undefined)
/** A booking's event title: the settings' template with the booker's name. */
const titleFor = (config: ReturnType<typeof settingsOf>, name: string) => (config.title || '{name}').replace(/\{name\}/g, () => name)
const urlOf = (data: Data, id: string) => `${data.address}/book/${id}`
const cancelLink = (data: Data, token: string) => `${data.address}/book/cancel/${token}`

/** The token of the booking whose cancel link, on the server at `address`, is in `text` (its event's notes); null for none. */
export function bookingIn(text: string, address: string) {
  const found = text.match(/(https?:\/\/\S+?)\/book\/cancel\/([a-z0-9]+)/)
  return found && found[1] === address.replace(/\/+$/, '') ? found[2] : null
}

/**
 * Creates a single-use link for meetings of `length` minutes on `days`, for the recipients in `to`, booking into
 * `calendar` (default: the one Settings → Booking books into).
 */
export function makeLink({ length, days, to, calendar }: BookingLinkFields, now = Date.now()): BookingLink {
  const data = load(now)
  // Without a public address the link would point nowhere.
  if (!data.settings || !data.address) throw refusal(409, t('Booking isn’t set up on the server yet.'))
  const config = settingsOf(data)
  length = Number(length)
  if (!config.lengths.includes(length) && !(length >= 5 && length <= 8 * 60)) throw refusal(400, t('That isn’t a length a meeting can have.'))
  const link: Link & { booked: null } = {
    id: `o-${randomLetters(6)}`,
    made: new Date(now).toISOString(),
    until: new Date(now + RUNS).toISOString(),
    length,
    days: Array.isArray(days) ? days.filter(isDay) : [],
    to: (Array.isArray(to) ? to : []).map((a) => String(a).trim().toLowerCase()).filter(isAddress),
    calendar: typeof calendar === 'string' && calendar ? calendar : null,
    booked: null,
  }
  save({ ...data, links: [...data.links.filter((l) => Date.parse(l.until) > now), link] })
  log.info('booking: made a link for one message', { days: link.days.length })
  return { ...link, url: urlOf(data, link.id) }
}

/** The single-use links that are still open, newest first. */
export function openLinks(now = Date.now()): BookingLink[] {
  const data = load(now)
  return data.links
    .filter((l) => !l.booked && Date.parse(l.until) > now)
    .map((l) => ({ ...l, booked: null, url: urlOf(data, l.id) }))
    .reverse()
}

export function closeLink(id: string) {
  const data = load()
  save({ ...data, links: data.links.filter((l) => l.id !== id) })
}

/** The link with this ID if it is open ({ kind, lengths, days, to, calendar }); null when closed, booked or expired. */
function find(data: Data, id: string, now: number): Open | null {
  if (!data.settings || !data.address) return null
  if (data.personal?.id && data.personal.id === id) return data.personal.open === false ? null : { kind: 'personal', id, lengths: settingsOf(data).lengths, calendar: data.settings.bookedIn }
  const link = data.links.find((l) => l.id === id)
  if (!link || link.booked || Date.parse(link.until) <= now) return null
  return { kind: 'message', id, lengths: [link.length], days: link.days.length ? link.days : undefined, to: link.to, until: link.until, calendar: link.calendar ?? data.settings.bookedIn }
}

/** What the booking page shows of an open link: name, tagline, lengths, zone and a prefilled address; null if not open. */
export function about(id: string, now = Date.now()) {
  const data = load(now)
  const link = find(data, id, now)
  if (!link) return null
  const config = settingsOf(data)
  return { kind: link.kind, name: config.name || '', line: config.line || '', lengths: link.lengths, zone: config.zone, to: link.to?.length === 1 ? link.to[0] : '' }
}

/**
 * Busy times from yesterday to as far ahead as the settings offer: the calendars that count, the calendar a link books
 * into, and the bookings made, which block time before the calendar shows their events.
 */
function busyFor(data: Data, now: number, calendar: string | null = data.settings?.bookedIn ?? null): Busy[] {
  const config = settingsOf(data)
  const [from, to] = [now - DAY_MS, now + (config.ahead + 2) * DAY_MS]
  const ownBookings = standing(data).map((b) => ({ start: b.start, end: b.end }))
  return [...deps.busy(from, to, deps.counting(config.busy ?? {})), ...(calendar ? deps.busy(from, to, [calendar]) : []), ...ownBookings]
}

/**
 * The bookings that still stand: those whose event is in the calendar at the booked time. A booking whose event the user
 * deleted or moved releases its time; one whose event is unknown (no UID came back) is assumed to stand.
 */
const standing = (data: Data) =>
  data.bookings.filter((b) => {
    if (!b.uid) return true
    const occurrence = deps.occurrence(b.calendar, b.uid)
    return occurrence !== null && Date.parse(occurrence.start) === Date.parse(b.start)
  })
// Start times of standing bookings; they count against a day's limit even after their meetings are over.
const booked = (data: Data) => standing(data).map((b) => b.start)

/** The free times of an open link for a meeting of `length` minutes as [{ start, end }]; empty when the link isn't open. */
export function times(id: string, length: number | string, now = Date.now()) {
  const data = load(now)
  const link = find(data, id, now)
  if (!link || !link.lengths.includes(Number(length))) return []
  const config = settingsOf(data)
  return freeTimes(config, { busy: busyFor(data, now, link.calendar), booked: booked(data), now, length: Number(length), days: link.days })
}

/** For the desktop app's time picker: free times for `length` minutes, the busy times (without titles), each weekday's hours and the zone. */
export function free(length: number | string, now = Date.now(), calendar?: string) {
  const data = load(now)
  if (!data.settings) return { free: [], busy: [], hours: {}, zone: 'UTC' }
  const config = settingsOf(data)
  const busy = busyFor(data, now, calendar || data.settings.bookedIn)
  return {
    free: freeTimes(config, { busy, booked: booked(data), now, length: Number(length) }),
    busy: busy.map(({ start, end, allDay }) => ({ start, end, allDay: Boolean(allDay) })),
    hours: config.hours,
    zone: config.zone,
  }
}

/** An Error with `refused` set to why the booking was refused: 'closed', 'taken', 'later', 'form' or 'address' (unreachable by mail). */
const refused = (why: string, message = why) => Object.assign(new Error(message), { refused: why })

/**
 * Whether mail can reach addresses at `domain`: it has MX records, or else an A/AAAA record to fall back on. A
 * nonexistent domain, one with neither, or one with a null MX ('.') can't receive mail; when DNS doesn't answer, assume it
 * can. DISPATCH_MAIL_DNS=none accepts every domain (the test servers use example.com).
 */
export async function takesMail(domain: string) {
  if (process.env.DISPATCH_MAIL_DNS === 'none') return true
  const dns = new Resolver({ timeout: 3000, tries: 2 })
  const none = (error: any) => ['ENODATA', 'ENOTFOUND'].includes(error.code)
  try {
    const mx = await dns.resolveMx(domain)
    return !(mx.length === 1 && ['', '.'].includes(mx[0].exchange))
  } catch (error) {
    if (!none(error)) return true
  }
  const found = await Promise.all([dns.resolve4(domain), dns.resolve6(domain)].map((p) => p.then((a) => a.length > 0, (error) => !none(error))))
  return found.some(Boolean)
}

/** A name made safe for an event title: one line, no links, at most 60 characters. */
export function cleanName(name: unknown) {
  // The booking page limits names to 60 characters, so a longer one didn't come from it; only the first 500 are scanned because the domain pattern is slow on long text.
  return String(name ?? '')
    .slice(0, 500)
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\b(https?:\/\/|www\.)\S*/gi, ' ')
    .replace(/\S+\.(com|net|org|de|ch|io|ru|cn|xyz|info|biz|top|co|me|app|link|ly)\b\S*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .trim()
}

const whenText = (start: string, zone: string, locale = 'en-GB') =>
  new Intl.DateTimeFormat(locale, { timeZone: zone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
    .format(new Date(start))

/** Locale for times in the app's notices and mail to the user, following Dispatch's language. */
const noticeLocale = () => (language() === 'de' ? 'de' : 'en-GB')

/** A booking's time for the user's mail, e.g. "Wed 29 Oct, 14:30–15:30 (Europe/Berlin)". */
const spanText = (start: string, end: string, zone: string) =>
  `${whenText(start, zone, noticeLocale())}–${new Intl.DateTimeFormat(noticeLocale(), { timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(end))} (${zone})`

/** The first of `addresses` whose domain can't receive mail; null when all can. */
async function firstUnreached(addresses: string[]) {
  const domains = [...new Set(addresses.map(domainOf))]
  const takes = new Map(await Promise.all(domains.map(async (d) => ([d, await deps.takesMail(d)] as [string, boolean]))))
  return addresses.find((a) => !takes.get(domainOf(a))) ?? null
}

// Bookings run one at a time so two people can't take the same slot.
let queue: Promise<unknown> = Promise.resolve()

/**
 * Books a time on an open link from the form { start, length, name, address, guests, note }; returns { start, end,
 * address } or throws an error with `refused` set. The counting calendars are fetched first and the time is rechecked
 * against them and the link's rules, whatever the page offered.
 */
export function book(id: string, form: Form, now = Date.now()) {
  const run = queue.then(() => booking(id, form, now))
  queue = run.catch(() => {})
  return run
}

async function booking(id: string, form: Form, now: number) {
  const data = load(now)
  const link = find(data, id, now)
  if (!link) throw refused('closed')
  const config = settingsOf(data)
  const name = cleanName(form.name)
  const address = String(form.address ?? '').trim().toLowerCase()
  const guests = [...new Set((Array.isArray(form.guests) ? form.guests : [form.guests]).map((g) => String(g ?? '').trim().toLowerCase()).filter(Boolean))]
  if (!name || !isAddress(address) || guests.length > MOST_GUESTS || !guests.every(isAddress)) throw refused('form')
  const length = Number(form.length)
  if (!link.lengths.includes(length)) throw refused('taken')
  const unreached = await firstUnreached([address, ...guests])
  if (unreached) throw Object.assign(refused('address'), { address: unreached })
  if (link.kind === 'personal' && data.bookings.filter((b) => b.link === id && Date.parse(b.made) > now - 3600_000).length >= HOURLY) throw refused('later')
  const counting = deps.counting(config.busy ?? {})
  if (!(await deps.refresh(counting)) || (link.calendar && !(await deps.refresh([link.calendar])))) throw refused('later', 'A calendar that counts could not be fetched.')
  if (!isFree(config, String(form.start), length, { busy: busyFor(data, now, link.calendar), booked: booked(data), now, days: link.days, anyLength: true })) throw refused('taken')
  const start = new Date(Date.parse(String(form.start))).toISOString()
  const calendar = (link.calendar as string)
  const end = new Date(Date.parse(start) + length * MINUTE).toISOString()
  const token = randomLetters(20)
  const cancelUrl = cancelLink(data, token)
  const draft = {
    summary: titleFor(config, name).slice(0, 200),
    start,
    end,
    allDay: false,
    timeZone: config.zone,
    ...(config.place === 'meeting' ? { meeting: true } : config.place ? { location: config.place } : {}),
    description: [config.notes, `To cancel: ${cancelUrl}`].filter(Boolean).join('\n\n'),
    guests: [{ name, address }, ...guests.map((g) => ({ name: '', address: g }))],
  }
  const { uid } = await deps.create(calendar, draft)
  // booking.json is reloaded before saving, since it may have changed during the awaits above.
  const after = load(now)
  after.bookings.push({ token, link: id, made: new Date(now).toISOString(), start, end, calendar, uid, name, address })
  if (link.kind === 'message') after.links = after.links.map((l) => (l.id === id ? { ...l, booked: { at: new Date(now).toISOString(), start, uid } } : l))
  save(after)
  log.info('booking: booked', { link: link.kind, guests: guests.length })
  const note = String(form.note ?? '').trim().slice(0, 1000)
  // The note stays out of the event, which goes to the guests.
  const when = whenText(start, config.zone, noticeLocale())
  deps.notice(note ? t('{name} booked {when}: “{note}”', { name, when, note }) : t('{name} booked {when}.', { name, when }))
  // Also mail the owner, so the booking reaches their phone and stays in the inbox; replies go to the booker. This mail
  // is in Dispatch's language and includes the note; the event, which goes to the guests, does not.
  await deps.mailOwner(calendar, {
    subject: t('Booked: {event}, {when}', { event: draft.summary, when }),
    replyTo: address,
    text: [
      t('{name} ({address}) booked {span}.', { name, address, span: spanText(start, end, config.zone) }),
      guests.length ? t('Guests: {guests}', { guests: guests.join(', ') }) : '',
      note ? t('Note: “{note}”', { note }) : '',
      guests.length
        ? t('It is in your calendar, and the invitation went to them. Answering this mail answers {name}.', { name })
        : t('It is in your calendar, and the invitation went to {name}. Answering this mail answers {name}.', { name }),
      t('To cancel it: {link}', { link: cancelUrl }),
    ]
      .filter(Boolean)
      .join('\n\n'),
  })
  return { start, end, address }
}

/**
 * A booking by its cancel token as { name, start, end, zone, gone, ... }, where `gone` means its event was deleted or
 * moved since; null when no booking has the token.
 */
export function cancelling(token: string, now = Date.now()) {
  const data = load(now)
  const stored = data.bookings.find((x) => x.token === token && Date.parse(x.end) > now)
  if (!stored) return null
  const config = settingsOf(data)
  const occurrence = stored.uid ? deps.occurrence(stored.calendar, stored.uid) : null
  return { name: config.name || '', title: titleFor(config, stored.name), start: stored.start, end: stored.end, zone: config.zone, gone: !occurrence || Date.parse(occurrence.start) !== Date.parse(stored.start), link: stored.link === data.personal?.id ? urlOf(data, stored.link) : null }
}

/**
 * Cancels the booking with this `token`: deletes its event (which notifies the guests), reopens a single-use link while it
 * is still valid, and notifies the app. Returns what `cancelling` does; a booking whose event is already gone is just
 * forgotten. Guests in `untold` (those whose invitation bounced) aren't notified, and neither is the owner when `owner`
 * cancels from the app.
 */
export async function cancel(token: string, now: number = Date.now(), { untold = [], owner = false }: { untold?: string[]; owner?: boolean } = {}) {
  const was = cancelling(token, now)
  if (!was) throw refused('closed')
  const data = load(now)
  const stored = (data.bookings.find((x) => x.token === token) as Booking)
  // A booking that isn't gone still has its event, found by UID.
  if (!was.gone) await deps.remove(stored.calendar, (stored.uid as string), { untold })
  const after = load(now)
  after.bookings = after.bookings.filter((x) => x.token !== token)
  after.links = after.links.map((l) => (l.id === stored.link && l.booked ? { ...l, booked: null } : l))
  save(after)
  if (!was.gone && !owner) {
    deps.notice(t('{name} cancelled {when}.', { name: stored.name, when: whenText(stored.start, was.zone, noticeLocale()) }))
    await deps.mailOwner(stored.calendar, {
      subject: t('Cancelled: {event}, {when}', { event: was.title, when: whenText(stored.start, was.zone, noticeLocale()) }),
      ...(stored.address && { replyTo: stored.address }),
      text: stored.address
        ? t('{name} ({address}) cancelled {span}. It is gone from your calendar.', { name: stored.name, address: stored.address, span: spanText(stored.start, stored.end, was.zone) })
        : t('{name} cancelled {span}. It is gone from your calendar.', { name: stored.name, span: spanText(stored.start, stored.end, was.zone) }),
    })
  }
  log.info('booking: cancelled', { gone: was.gone })
  return was
}

// Request times of the last minute for /book, per IP and overall; in memory only.
const hits: Map<string, number[]> = new Map()
let allHits: number[] = []

/** Whether a request to /book from `ip` is within the rate limits: 60 a minute per address, 600 overall. */
export function allowed(ip: string, now = Date.now()) {
  const since = now - MINUTE
  allHits = allHits.filter((at) => at > since)
  const fromIp = (hits.get(ip) ?? []).filter((at) => at > since)
  if (fromIp.length >= LIMITS.one || allHits.length >= LIMITS.all) return false
  fromIp.push(now)
  allHits.push(now)
  hits.set(ip, fromIp)
  if (hits.size > 10_000) for (const [key, times] of hits) if (!times.some((at) => at > since)) hits.delete(key)
  return true
}

export function resetLimits() {
  hits.clear()
  allHits = []
}
