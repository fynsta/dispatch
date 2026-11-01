import { randomInt } from 'node:crypto'
import { Resolver } from 'node:dns/promises'
import { freeTimes, isFree, settled } from './availability.ts'
import { DAY } from './ical.ts'
import { readData, writeData } from '../files.ts'
import { fold } from '../fold.ts'
import * as log from '../log.ts'
import { isAddress } from '../mail/addresses.ts'
import { language, t } from '../words.ts'

/*
 * Booking time with the user, on a Dispatch server of their own (see AVAILABILITY.md): their booking link, which always
 * works, and links for one message, booked once. The Mac hands over the settings and the link (`configure`); the server
 * makes the links for one message, offers the free times, books and cancels. Kept in booking.json:
 *
 *   { settings, personal: { id, open }, address,
 *     links: [{ id, made, until, length, days, to: [address], calendar, booked: null | { at, start, uid } }],
 *     bookings: [{ token, link, made, start, end, calendar, uid, name, address }] }
 *
 * What it does to calendars and mail goes through `deps`, which index.js gives it (`start`):
 *   counting(busy)                  the ids of the calendars that count: those `busy` says, else those shown
 *   busy(from, to, calendars)       what takes up the time in those calendars (ids): [{ start, end, allDay }]
 *   refresh(calendars)              fetches them now; true when every one was fetched
 *   create(calendar, draft)         makes the event and sends its invitation; { uid }
 *   occurrence(calendar, uid)       the event as it is now, or null once it has gone
 *   remove(calendar, uid, { untold }) deletes it, telling the guests but those `untold`
 *   notice(text)                    tells the Mac
 *   mailOwner(calendar, mail)       mails { subject, text, replyTo } to the account the calendar is in, from itself
 *   takesMail(domain)               whether mail can reach addresses there (`takesMail` below)
 */

export type Busy = import('./availability.ts').Busy

export type Link = { id: string; made: string; until: string; length: number; days: string[]; to: string[]; calendar: string | null; booked: null | { at: string; start: string; uid: string | null } }

export type Booking = { token: string; link: string; made: string; start: string; end: string; calendar: string; uid: string | null; name: string; address: string }

export type Data = { settings: (import('../api/link.js').BookingSettings & { zone: string }) | null; personal: { id: string; open: boolean } | null; address: string | null; links: Link[]; bookings: Booking[] }

export type Deps = {
counting: (busy: Record<string,boolean>) => string[]
busy: (from: number,to: number,calendars: string[]) => Busy[]
refresh: (calendars: string[]) => Promise<boolean>
create: (calendar: string,draft: Partial<import('../api/calendar.js').EventDraft>) => Promise<{ uid: string|null} >
occurrence: (calendar: string,uid: string) => { start: string} |null
remove: (calendar: string,uid: string,options?: { untold?: string[]} ) => Promise<void>
notice: (text: string) => void
mailOwner: (calendar: string,mail: { subject: string; text: string; replyTo?: string} ) => Promise<void>
takesMail: (domain: string) => Promise<boolean>
}

/**
 * A link open to book, by `find`: the user's own, or one for one message, with what it offers and the calendar it books into.
 */
export type Open = { kind: 'personal' | 'message'; id: string; lengths: number[]; days?: string[]; to?: string[]; until?: string; calendar: string | null }

const bookingData = () => readData('booking.json', {})
const saveBookingData = (data: Partial<Data>) => writeData('booking.json', data)

// Random letters that can't be mistaken for each other: no 0, 1, i, l or o.
const LETTERS = '23456789abcdefghjkmnpqrstuvwxyz'
export const randomLetters = (n: number) => Array.from({ length: n }, () => LETTERS[randomInt(LETTERS.length)]).join('')

/**
 * A new booking link: the start of a name, or 'o' for one message's, and six random letters.
 */
export function linkId(name: string) {
  const word = fold(name)
    .match(/[a-z]+/)?.[0]
    ?.slice(0, 16)
  return `${word || 'book'}-${randomLetters(6)}`
}

const MINUTE = 60_000
// A link for one message runs out two weeks after it is made; a booking's token once its meeting is over.
const RUNS = 14 * DAY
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
 * What booking.json holds, without bookings whose meeting was over two days ago: one over earlier today still counts against
 * the day's limit, though it takes no time and has no cancel link any more (see `standing`).
 */
function load(now = Date.now()): Data {
  const data: Data = { settings: null, personal: null, address: null, links: [], bookings: [], ...bookingData() }
  data.bookings = data.bookings.filter((b) => Date.parse(b.end) > now - 2 * DAY)
  return data
}
const save = (data: Partial<Data>) => saveBookingData(data)

/** Whether there is anything to book: settings from the Mac, an address people reach the server by, a calendar to book in. */
export const ready = () => {
  const { settings, address } = load()
  return Boolean(settings?.bookedIn && address)
}

/**
 * Takes the booking settings, the user's own link and the server's public address from the Mac; null takes them all
 * away, and with them every link and booking kept.
 */
export function configure(given: { settings: Data['settings']; personal?: Data['personal']; address?: string | null } | null | undefined) {
  if (!given?.settings) return save({})
  const data = load()
  save({ ...data, settings: given.settings, personal: given.personal ?? null, address: String(given.address ?? '').replace(/\/+$/, '') || null })
}

const settingsOf = (data: Data) => settled(data.settings ?? undefined)
export const urlOf = (data: Data, id: string) => `${data.address}/book/${id}`

/**
 * Makes a link for one message: meetings of `length` minutes on `days`, for the people it goes to, booked into `calendar`,
 * or the one Settings → Booking books into.
 */
export function makeLink({ length, days, to, calendar }: import('../api/link.js').BookingLinkFields, now = Date.now()): import('../api/link.js').BookingLink {
  const data = load(now)
  // Without an address people reach it by, a link would point nowhere.
  if (!data.settings || !data.address) throw Object.assign(new Error(t('Booking isn’t set up on the server yet.')), { status: 409 })
  const s = settingsOf(data)
  length = Number(length)
  if (!s.lengths.includes(length) && !(length >= 5 && length <= 8 * 60)) throw Object.assign(new Error(t('That isn’t a length a meeting can have.')), { status: 400 })
  const link: Link & { booked: null } = {
    id: `o-${randomLetters(6)}`,
    made: new Date(now).toISOString(),
    until: new Date(now + RUNS).toISOString(),
    length,
    days: Array.isArray(days) ? days.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) : [],
    to: (Array.isArray(to) ? to : []).map((a) => String(a).trim().toLowerCase()).filter(isAddress),
    calendar: typeof calendar === 'string' && calendar ? calendar : null,
    booked: null,
  }
  save({ ...data, links: [...data.links.filter((l) => Date.parse(l.until) > now), link] })
  log.info('booking: made a link for one message', { days: link.days.length })
  return { ...link, url: urlOf(data, link.id) }
}

/**
 * The links for one message still open, newest first.
 */
export function openLinks(now = Date.now()): import('../api/link.js').BookingLink[] {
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

/**
 * A link by its ID, if it is open: { kind, lengths, days, to, calendar }; null for one that is closed, booked or run out.
 */
function find(data: Data, id: string, now: number): Open | null {
  if (!data.settings || !data.address) return null
  if (data.personal?.id && data.personal.id === id) return data.personal.open === false ? null : { kind: 'personal', id, lengths: settingsOf(data).lengths, calendar: data.settings.bookedIn }
  const link = data.links.find((l) => l.id === id)
  if (!link || link.booked || Date.parse(link.until) <= now) return null
  return { kind: 'message', id, lengths: [link.length], days: link.days.length ? link.days : undefined, to: link.to, until: link.until, calendar: link.calendar ?? data.settings.bookedIn }
}

/**
 * What the page shows of an open link: the name, the line, the lengths, the address to fill in; null for none.
 */
export function about(id: string, now = Date.now()) {
  const data = load(now)
  const link = find(data, id, now)
  if (!link) return null
  const s = settingsOf(data)
  return { kind: link.kind, name: s.name || '', line: s.line || '', lengths: link.lengths, zone: s.zone || 'UTC', to: link.to?.length === 1 ? link.to[0] : '' }
}

/**
 * What takes up the time from now as far ahead as the settings offer, in the calendars that count and the one a link books
 * into, and the bookings made, which take theirs before the calendar shows them.
 */
function busyFor(data: Data, now: number, calendar: string | null = data.settings?.bookedIn ?? null): Busy[] {
  const s = settingsOf(data)
  const [from, to] = [now - DAY, now + (s.ahead + 2) * DAY]
  const own = standing(data).map((b) => ({ start: b.start, end: b.end }))
  return [...deps.busy(from, to, deps.counting(s.busy ?? {})), ...(calendar ? deps.busy(from, to, [calendar]) : []), ...own]
}

/**
 * The bookings that still stand: those whose event is in the calendar at the time booked. One the user deleted or moved
 * there gives its time back; one whose event can't be told (it came back without its UID) is taken to stand.
 */
const standing = (data: Data) =>
  data.bookings.filter((b) => {
    if (!b.uid) return true
    const occurrence = deps.occurrence(b.calendar, b.uid)
    return occurrence !== null && Date.parse(occurrence.start) === Date.parse(b.start)
  })
// Those of a day count against its limit though their meetings are over.
const booked = (data: Data) => standing(data).map((b) => b.start)

/**
 * The free times of an open link for a meeting of `length` minutes: [{ start, end }]; none for a link that isn't open.
 */
export function times(id: string, length: number | string, now = Date.now()) {
  const data = load(now)
  const link = find(data, id, now)
  if (!link || !link.lengths.includes(Number(length))) return []
  const s = settingsOf(data)
  return freeTimes(s, { busy: busyFor(data, now, link.calendar), booked: booked(data), now, length: Number(length), days: link.days })
}

/**
 * For the Mac's picker: the free times for a meeting of `length` minutes, what is busy (times only), the hours of each
 * weekday and the zone they are in.
 */
export function free(length: number | string, now = Date.now(), calendar?: string) {
  const data = load(now)
  if (!data.settings) return { free: [], busy: [], hours: {}, zone: 'UTC' }
  const s = settingsOf(data)
  const busy = busyFor(data, now, calendar || data.settings.bookedIn)
  return {
    free: freeTimes(s, { busy, booked: booked(data), now, length: Number(length) }),
    busy: busy.map(({ start, end, allDay }) => ({ start, end, allDay: Boolean(allDay) })),
    hours: s.hours,
    zone: s.zone || 'UTC',
  }
}

/** Why a booking was refused, as the page says it: 'closed', 'taken', 'later', 'form' or 'address' (which no mail reaches). */
const refused = (why: string, message = why) => Object.assign(new Error(message), { refused: why })

/**
 * Whether mail can reach addresses at `domain`: it has mail servers (MX), or, without, an address of its own that takes
 * it in their place. A domain that doesn't exist, has neither, or says it takes no mail (an MX of '.') can't; when DNS
 * doesn't answer, it may. DISPATCH_MAIL_DNS=none takes every domain, for the test servers' example.com.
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

/**
 * A name as it may go into a title: one line, no links, at most 60 characters.
 */
export function cleanName(name: unknown) {
  // The page takes 60 characters; a longer one is not from the page, and only its first part is looked at, as the search for addresses is slow on long text.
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

/** How the Mac's notices and the mail to the user write a time: as the language Dispatch shows does. */
const noticeLocale = () => (language() === 'de' ? 'de' : 'en-GB')

/**
 * A booking's time for the user's mail: "Wed 29 Oct, 14:30–15:30 (Europe/Berlin)".
 */
const spanText = (start: string, end: string, zone: string) =>
  `${whenText(start, zone, noticeLocale())}–${new Intl.DateTimeFormat(noticeLocale(), { timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(end))} (${zone})`

/**
 * The first of `addresses` no mail can reach, by its domain; null when all can be.
 */
async function firstUnreached(addresses: string[]) {
  const domainOf = (a: string) => (a.split('@').pop() as string)
  const domains = [...new Set(addresses.map(domainOf))]
  const takes = new Map(await Promise.all(domains.map(async (d) => ([d, await deps.takesMail(d)] as [string, boolean]))))
  return addresses.find((a) => !takes.get(domainOf(a))) ?? null
}

// Bookings are made one at a time, so that two people can't take the same time.
let queue: Promise<unknown> = Promise.resolve()

/**
 * Books a time on an open link, for { start, length, name, address, guests, note }; returns { start, end, address }, or
 * throws with `refused` saying why. The calendars that count are fetched first, and the time checked against them and the
 * link's rules again, whatever the page offered.
 */
export function book(id: string, form: import('./bookpage.ts').Form, now = Date.now()) {
  const run = queue.then(() => booking(id, form, now))
  queue = run.catch(() => {})
  return run
}

async function booking(id: string, form: import('./bookpage.ts').Form, now: number) {
  const data = load(now)
  const link = find(data, id, now)
  if (!link) throw refused('closed')
  const s = settingsOf(data)
  const name = cleanName(form.name)
  const address = String(form.address ?? '').trim().toLowerCase()
  const guests = [...new Set((Array.isArray(form.guests) ? form.guests : [form.guests]).map((g) => String(g ?? '').trim().toLowerCase()).filter(Boolean))]
  if (!name || !isAddress(address) || guests.length > MOST_GUESTS || !guests.every(isAddress)) throw refused('form')
  const length = Number(form.length)
  if (!link.lengths.includes(length)) throw refused('taken')
  const unreached = await firstUnreached([address, ...guests])
  if (unreached) throw Object.assign(refused('address'), { address: unreached })
  if (link.kind === 'personal' && data.bookings.filter((b) => b.link === id && Date.parse(b.made) > now - 3600_000).length >= HOURLY) throw refused('later')
  const counting = deps.counting(s.busy ?? {})
  if (!(await deps.refresh(counting)) || (link.calendar && !(await deps.refresh([link.calendar])))) throw refused('later', 'A calendar that counts could not be fetched.')
  if (!isFree(s, String(form.start), length, { busy: busyFor(data, now, link.calendar), booked: booked(data), now, days: link.days, anyLength: true })) throw refused('taken')
  const start = new Date(Date.parse(String(form.start))).toISOString()
  const calendar = (link.calendar as string)
  const end = new Date(Date.parse(start) + length * MINUTE).toISOString()
  const token = randomLetters(20)
  const cancelUrl = `${data.address}/book/cancel/${token}`
  const draft = {
    summary: (s.title || '{name}').replace(/\{name\}/g, () => name).slice(0, 200),
    start,
    end,
    allDay: false,
    timeZone: s.zone,
    ...(s.place === 'meeting' ? { meeting: true } : s.place ? { location: s.place } : {}),
    description: [s.notes, `To cancel: ${cancelUrl}`].filter(Boolean).join('\n\n'),
    guests: [{ name, address }, ...guests.map((g) => ({ name: '', address: g }))],
  }
  const { uid } = await deps.create(calendar, draft)
  // Whatever happened meanwhile, the booking is read again before it is kept.
  const after = load(now)
  after.bookings.push({ token, link: id, made: new Date(now).toISOString(), start, end, calendar, uid, name, address })
  if (link.kind === 'message') after.links = after.links.map((l) => (l.id === id ? { ...l, booked: { at: new Date(now).toISOString(), start, uid } } : l))
  save(after)
  log.info('booking: booked', { link: link.kind, guests: guests.length })
  const note = String(form.note ?? '').trim().slice(0, 1000)
  // The note is the Mac's alone: never in the event, which goes to the guests, nor in the mail.
  const when = whenText(start, s.zone || 'UTC', noticeLocale())
  deps.notice(note ? t('{name} booked {when}: “{note}”', { name, when, note }) : t('{name} booked {when}.', { name, when }))
  // And a mail, which reaches the user's phone too and stays: what was booked, by whom, and their note, answered to them.
  // It is the user's, in the language Dispatch shows; the event, which goes to the guests, isn't.
  await deps.mailOwner(calendar, {
    subject: t('Booked: {event}, {when}', { event: draft.summary, when }),
    replyTo: address,
    text: [
      t('{name} ({address}) booked {span}.', { name, address, span: spanText(start, end, s.zone || 'UTC') }),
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
 * A booking by its cancel token: { name, start, end, zone, gone } where `gone` says it was deleted or moved meanwhile; null for none.
 */
export function cancelling(token: string, now = Date.now()) {
  const data = load(now)
  const b = data.bookings.find((x) => x.token === token && Date.parse(x.end) > now)
  if (!b) return null
  const s = settingsOf(data)
  const occurrence = b.uid ? deps.occurrence(b.calendar, b.uid) : null
  return { name: s.name || '', title: (s.title || '{name}').replace(/\{name\}/g, () => b.name), start: b.start, end: b.end, zone: s.zone || 'UTC', gone: !occurrence || Date.parse(occurrence.start) !== Date.parse(b.start), link: b.link === data.personal?.id ? urlOf(data, b.link) : null }
}

/**
 * Cancels the booking `token` names: deletes its event, which tells the guests, gives a link for one message its time back
 * while it runs, and tells the Mac. Returns what `cancelling` does; a booking already gone is only forgotten. Guests
 * `untold`, whose invitation came back, aren't told; cancelled by the `owner` from the Mac, the owner isn't either.
 */
export async function cancel(token: string, now: number = Date.now(), { untold = [], owner = false }: { untold?: string[]; owner?: boolean } = {}) {
  const was = cancelling(token, now)
  if (!was) throw refused('closed')
  const data = load(now)
  const b = (data.bookings.find((x) => x.token === token) as Booking)
  // One that isn't gone has its event, by its UID.
  if (!was.gone) await deps.remove(b.calendar, (b.uid as string), { untold })
  const after = load(now)
  after.bookings = after.bookings.filter((x) => x.token !== token)
  after.links = after.links.map((l) => (l.id === b.link && l.booked ? { ...l, booked: null } : l))
  save(after)
  if (!was.gone && !owner) {
    deps.notice(t('{name} cancelled {when}.', { name: b.name, when: whenText(b.start, was.zone, noticeLocale()) }))
    await deps.mailOwner(b.calendar, {
      subject: t('Cancelled: {event}, {when}', { event: was.title, when: whenText(b.start, was.zone, noticeLocale()) }),
      ...(b.address && { replyTo: b.address }),
      text: b.address
        ? t('{name} ({address}) cancelled {span}. It is gone from your calendar.', { name: b.name, address: b.address, span: spanText(b.start, b.end, was.zone) })
        : t('{name} cancelled {span}. It is gone from your calendar.', { name: b.name, span: spanText(b.start, b.end, was.zone) }),
    })
  }
  log.info('booking: cancelled', { gone: was.gone })
  return was
}

// Requests to /book, by address, in the last minute; in memory only.
const hits: Map<string, number[]> = new Map()
let all: number[] = []

/**
 * Whether a request to /book from `ip` is within the limits: 60 a minute from one address, 600 from all.
 */
export function allowed(ip: string, now = Date.now()) {
  const since = now - MINUTE
  all = all.filter((t) => t > since)
  const mine = (hits.get(ip) ?? []).filter((t) => t > since)
  if (mine.length >= LIMITS.one || all.length >= LIMITS.all) return false
  mine.push(now)
  all.push(now)
  hits.set(ip, mine)
  if (hits.size > 10_000) for (const [key, times] of hits) if (!times.some((t) => t > since)) hits.delete(key)
  return true
}

export function resetLimits() {
  hits.clear()
  all = []
}
